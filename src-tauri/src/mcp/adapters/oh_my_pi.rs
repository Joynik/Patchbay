use super::{Adapter, Entries, read_json, update_json};
use serde_json::Value;
use std::path::{Path, PathBuf};

pub struct OhMyPi;

impl Adapter for OhMyPi {
    fn encode(&self, connection: &super::Connection) -> Result<Value, String> {
        let mut value = super::encode_standard(connection);
        value["type"] = match connection {
            super::Connection::Sse { .. } => return Err("SSE is unavailable for this agent".into()),
            super::Connection::Http { .. } => "http",
            super::Connection::Stdio { .. } => "stdio",
        }
        .into();
        Ok(value)
    }
    fn path(&self, folder: &Path, _home: &Path) -> PathBuf {
        folder.join("mcp.json")
    }
    fn read(&self, source: &str) -> Result<Entries, String> {
        read_json(source, "mcpServers")
    }
    fn update(&self, source: &str, key: &str, value: Option<Value>) -> Result<String, String> {
        update_json(source, "mcpServers", key, value)
    }
}
