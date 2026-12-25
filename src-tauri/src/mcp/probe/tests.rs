use super::*;
use std::{
    io::{BufRead, BufReader as SyncReader, Read, Write},
    net::{TcpListener, TcpStream},
    thread,
};

fn reply(version: &str) -> Value {
    json!({
        "jsonrpc":"2.0",
        "id":1,
        "result":{
            "protocolVersion": version,
            "capabilities": {},
            "serverInfo": {"name":"fixture", "version":"1.0"}
        }
    })
}

#[test]
fn stdio_checks_initialization_instead_of_treating_process_start_as_success() {
    let fixture = tempfile::tempdir().unwrap();
    let script = fixture.path().join("mcp");
    std::fs::write(
        &script,
        format!(
            r#"IFS= read -r request
printf '%s\n' "$request" > "$1"
printf '%s\n' '{}'
read -r notification
"#,
            reply("2025-11-25")
        ),
    )
    .unwrap();
    let captured = fixture.path().join("request.json");
    let runtime = tauri::async_runtime::block_on;
    runtime(async {
        assert_eq!(
            check(&Connection::Stdio {
                command: "/bin/sh".into(),
                args: vec![
                    script.to_str().unwrap().into(),
                    captured.to_str().unwrap().into()
                ],
            })
            .await,
            Ok(())
        );
        let request: Value = serde_json::from_slice(&std::fs::read(captured).unwrap()).unwrap();
        assert_eq!(request["method"], "initialize");
        assert_eq!(request["id"], 1);
        assert_eq!(request["jsonrpc"], "2.0");
        assert_eq!(request["params"]["protocolVersion"], "2025-11-25");
        for (response, expected) in [
            (
                json!({"jsonrpc":"2.0","id":1,"result":{}}),
                ProbeError::InvalidResponse,
            ),
            (
                json!({"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"Unsupported"}}),
                ProbeError::Protocol,
            ),
        ] {
            assert_eq!(
                check(&Connection::Stdio {
                    command: "/bin/sh".into(),
                    args: vec![
                        "-c".into(),
                        r#"read -r request; printf '%s\n' "$1""#.into(),
                        "fixture".into(),
                        response.to_string()
                    ],
                })
                .await,
                Err(expected)
            );
        }
        assert_eq!(
            check(&Connection::Stdio {
                command: "/usr/bin/true".into(),
                args: vec![]
            })
            .await,
            Err(ProbeError::NoResponse)
        );
    });
}

fn request(
    listener: &TcpListener,
    target: &str,
    session: Option<&str>,
) -> (TcpStream, Option<Value>) {
    listener.set_nonblocking(true).unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(4);
    let mut stream = loop {
        match listener.accept() {
            Ok((stream, _)) => break stream,
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                assert!(
                    std::time::Instant::now() < deadline,
                    "Timed out waiting for {target}"
                );
                thread::sleep(Duration::from_millis(5));
            }
            Err(error) => panic!("Cannot accept {target}: {error}"),
        }
    };
    stream.set_nonblocking(false).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(4)))
        .unwrap();
    let mut read = SyncReader::new(&mut stream);
    let mut line = String::new();
    read.read_line(&mut line).unwrap();
    assert!(line.starts_with(target), "{line}");
    let mut length = 0;
    let mut sessions = Vec::new();
    loop {
        line.clear();
        read.read_line(&mut line).unwrap();
        if line.trim().is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.eq_ignore_ascii_case("content-length") {
                length = value.trim().parse().unwrap();
            } else if name.eq_ignore_ascii_case("mcp-session-id") {
                sessions.push(value.trim().to_owned());
            }
        }
    }
    assert_eq!(sessions, session.as_slice(), "{target}");
    let body = if length > 0 {
        let mut body = vec![0; length];
        read.read_exact(&mut body).unwrap();
        Some(serde_json::from_slice(&body).unwrap())
    } else {
        None
    };
    (stream, body)
}

fn empty(mut stream: TcpStream, status: &str) {
    write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    )
    .unwrap();
}

#[test]
fn probes_http_json_and_sse_and_reports_authorization() {
    for legacy in [false, true] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/mcp", listener.local_addr().unwrap());
        let fixture = thread::spawn(move || {
            let mut events = if legacy {
                let (mut stream, _) = request(&listener, "GET /mcp ", None);
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\nevent: endpoint\r\ndata: /messages\r\n\r\n").unwrap();
                Some(stream)
            } else {
                None
            };
            let target = if legacy {
                "POST /messages "
            } else {
                "POST /mcp "
            };
            let (mut stream, body) = request(&listener, target, None);
            let init = body.unwrap();
            assert_eq!(init["method"], "initialize");
            assert_eq!(init["id"], 1);
            assert_eq!(init["jsonrpc"], "2.0");
            assert_eq!(
                init["params"]["protocolVersion"],
                if legacy { "2024-11-05" } else { "2025-11-25" }
            );
            if let Some(events) = events.as_mut() {
                empty(stream, "202 Accepted");
                write!(
                    events,
                    "event: message\r\ndata: {}\r\n\r\n",
                    reply("2024-11-05")
                )
                .unwrap();
            } else {
                let body = reply("2025-11-25").to_string();
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nMcp-Session-Id: fixture\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
            let (stream, body) = request(&listener, target, (!legacy).then_some("fixture"));
            assert_eq!(
                body.unwrap(),
                json!({"jsonrpc":"2.0","method":"notifications/initialized"})
            );
            empty(stream, "202 Accepted");
            if !legacy {
                empty(
                    request(&listener, "DELETE /mcp ", Some("fixture")).0,
                    "204 No Content",
                );
            }
        });
        let connection = if legacy {
            Connection::Sse { url }
        } else {
            Connection::http(url)
        };
        let result = tauri::async_runtime::block_on(check(&connection));
        fixture.join().unwrap();
        assert_eq!(result, Ok(()));
    }

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/mcp", listener.local_addr().unwrap());
    let fixture =
        thread::spawn(move || empty(request(&listener, "POST /mcp ", None).0, "401 Unauthorized"));
    let result = tauri::async_runtime::block_on(check(&Connection::http(url)));
    fixture.join().unwrap();
    assert_eq!(result, Err(ProbeError::Unauthorized));
}

#[test]
fn audit_grandchild() {
    let dir = tempfile::tempdir().unwrap();
    let script = dir.path().join("launcher");
    let marker = dir.path().join("marker");
    std::fs::write(
        &script,
        format!(
            r#"read -r init
( /bin/sleep 0.35; echo alive > "$1" ) </dev/null >/dev/null 2>&1 &
printf '%s\n' '{}'
read -r notified
wait
"#,
            reply("2025-11-25")
        ),
    )
    .unwrap();
    tauri::async_runtime::block_on(async {
        check(&Connection::Stdio {
            command: "/bin/sh".into(),
            args: vec![script.display().to_string(), marker.display().to_string()],
        })
        .await
        .unwrap();
    });
    assert!(!marker.exists());
    std::thread::sleep(std::time::Duration::from_millis(700));
    assert!(
        !marker.exists(),
        "Descendant of launcher was still running after check returned"
    );
}
