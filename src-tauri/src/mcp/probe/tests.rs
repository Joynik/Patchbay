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
            "read -r request\ncase \"$request\" in *initialize*) ;; *) exit 1;; esac\nprintf '%s\\n' '{}'\nread -r notification\n",
            reply("2025-11-25")
        ),
    )
    .unwrap();
    let runtime = tauri::async_runtime::block_on;
    runtime(async {
        assert_eq!(
            check(&Connection::Stdio {
                command: "/bin/sh".into(),
                args: vec![script.to_str().unwrap().into()],
            })
            .await,
            Ok(())
        );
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

fn request(listener: &TcpListener, target: &str) -> (TcpStream, Option<Value>) {
    let (mut stream, _) = listener.accept().unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(4)))
        .unwrap();
    let mut read = SyncReader::new(&mut stream);
    let mut line = String::new();
    read.read_line(&mut line).unwrap();
    assert!(line.starts_with(target), "{line}");
    let mut length = 0;
    loop {
        line.clear();
        read.read_line(&mut line).unwrap();
        if line.trim().is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':')
            && name.eq_ignore_ascii_case("content-length")
        {
            length = value.trim().parse().unwrap();
        }
    }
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
                let (mut stream, _) = request(&listener, "GET /mcp ");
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
            let (mut stream, body) = request(&listener, target);
            assert_eq!(body.unwrap()["method"], "initialize");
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
            let (stream, body) = request(&listener, target);
            assert_eq!(body.unwrap()["method"], "notifications/initialized");
            empty(stream, "202 Accepted");
            if !legacy {
                empty(request(&listener, "DELETE /mcp ").0, "204 No Content");
            }
        });
        let connection = if legacy {
            Connection::Sse { url }
        } else {
            Connection::http(url)
        };
        assert_eq!(tauri::async_runtime::block_on(check(&connection)), Ok(()));
        fixture.join().unwrap();
    }

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/mcp", listener.local_addr().unwrap());
    let fixture =
        thread::spawn(move || empty(request(&listener, "POST /mcp ").0, "401 Unauthorized"));
    assert_eq!(
        tauri::async_runtime::block_on(check(&Connection::http(url))),
        Err(ProbeError::Unauthorized)
    );
    fixture.join().unwrap();
}
