mod environment;
mod http;

use super::Connection;
use serde::Serialize;
use serde_json::{Value, json};
use std::{env, path::PathBuf, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::Command,
    time::timeout,
};

const LIMIT: usize = 256 * 1024;
const DEADLINE: Duration = Duration::from_secs(10);

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", content = "status", rename_all = "snake_case")]
pub enum ProbeError {
    Unavailable,
    Launch,
    NoResponse,
    InvalidResponse,
    Protocol,
    Unauthorized,
    Network,
    HttpStatus(u16),
    Timeout,
}

pub async fn check(connection: &Connection) -> Result<(), ProbeError> {
    connection
        .validate_input(None)
        .map_err(|_| ProbeError::Unavailable)?;
    timeout(DEADLINE, async {
        match connection {
            Connection::Stdio { command, args } => stdio(command, args).await,
            Connection::Http { url, headers } => http::check(url, false, Some(headers)).await,
            Connection::Sse { url } => http::check(url, true, None).await,
        }
    })
    .await
    .map_err(|_| ProbeError::Timeout)?
}

fn initialize(protocol: &str) -> Value {
    json!({
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {
            "protocolVersion": protocol,
            "capabilities": {},
            "clientInfo": { "name": "Patchbay", "version": env!("CARGO_PKG_VERSION") }
        }
    })
}

fn initialized() -> Value {
    json!({"jsonrpc":"2.0", "method":"notifications/initialized"})
}

fn response(message: &Value) -> Result<Option<&str>, ProbeError> {
    if message["id"] != 1 {
        return Ok(None);
    }
    if message["jsonrpc"] != "2.0" {
        return Err(ProbeError::InvalidResponse);
    }
    if message.get("error").is_some() {
        return Err(ProbeError::Protocol);
    }
    let result = &message["result"];
    if !result["capabilities"].is_object()
        || !result["serverInfo"]["name"].is_string()
        || !result["serverInfo"]["version"].is_string()
    {
        return Err(ProbeError::InvalidResponse);
    }
    result["protocolVersion"]
        .as_str()
        .filter(|version| {
            matches!(
                *version,
                "2024-11-05" | "2025-03-26" | "2025-06-18" | "2025-11-25"
            )
        })
        .map(Some)
        .ok_or(ProbeError::Protocol)
}

// Dropping a launcher alone can leave its server running after a timeout.
#[cfg(unix)]
struct ProbeGroup(rustix::process::Pid);

#[cfg(unix)]
impl Drop for ProbeGroup {
    fn drop(&mut self) {
        let _ = rustix::process::kill_process_group(self.0, rustix::process::Signal::KILL);
    }
}

async fn stdio(command: &str, args: &[String]) -> Result<(), ProbeError> {
    let mut process = Command::new(command);
    let mut paths = env::var_os("PATH")
        .map(|value| env::split_paths(&value).collect::<Vec<_>>())
        .unwrap_or_default();
    paths.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].map(PathBuf::from));
    if let Ok(path) = env::join_paths(paths) {
        process.env("PATH", path);
    }
    #[cfg(unix)]
    process.process_group(0);
    let mut child = process
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| ProbeError::Launch)?;
    #[cfg(unix)]
    let _group = ProbeGroup(
        child
            .id()
            .and_then(|id| i32::try_from(id).ok())
            .and_then(rustix::process::Pid::from_raw)
            .ok_or(ProbeError::Launch)?,
    );
    let mut input = child.stdin.take().ok_or(ProbeError::Launch)?;
    let output = child.stdout.take().ok_or(ProbeError::Launch)?;
    let mut lines = BufReader::new(output.take(LIMIT as u64)).lines();
    input
        .write_all(format!("{}\n", initialize("2025-11-25")).as_bytes())
        .await
        .map_err(|_| ProbeError::NoResponse)?;
    while let Some(line) = lines
        .next_line()
        .await
        .map_err(|_| ProbeError::InvalidResponse)?
    {
        let message = serde_json::from_str(&line).map_err(|_| ProbeError::InvalidResponse)?;
        if response(&message)?.is_some() {
            input
                .write_all(format!("{}\n", initialized()).as_bytes())
                .await
                .map_err(|_| ProbeError::NoResponse)?;
            return Ok(());
        }
    }
    Err(ProbeError::NoResponse)
}

#[cfg(test)]
mod tests;
