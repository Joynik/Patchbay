use super::{Adapter, Connection, Entries, HeaderTemplate, claude_code::ClaudeCode};
use serde_json::Value;
use std::path::{Path, PathBuf};

pub struct Bb;

impl Adapter for Bb {
    fn supports_global(&self) -> bool {
        false
    }

    fn path(&self, folder: &Path, _home: &Path) -> PathBuf {
        folder.join(".mcp.json")
    }

    fn project_path(&self, root: &Path) -> Option<PathBuf> {
        Some(root.join(".mcp.json"))
    }

    fn supports_sse(&self) -> bool {
        true
    }

    fn header_template(&self) -> Option<&'static HeaderTemplate> {
        ClaudeCode.header_template()
    }

    fn read(&self, source: &str) -> Result<Entries, String> {
        ClaudeCode.read(source)
    }

    fn update(&self, source: &str, key: &str, value: Option<Value>) -> Result<String, String> {
        if key == "bb-bridge" {
            return Err("bb reserves the MCP ID bb-bridge".into());
        }
        ClaudeCode.update(source, key, value)
    }

    fn decode(&self, value: &Value) -> Option<Connection> {
        ClaudeCode.decode(value)
    }

    fn encode(&self, connection: &Connection) -> Result<Value, String> {
        ClaudeCode.encode(connection)
    }
}
