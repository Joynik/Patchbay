use super::{Adapter, Connection, Entries, read_json, update_json};
use serde_json::Value;
use std::path::{Path, PathBuf};

pub struct Pi;

impl Adapter for Pi {
    fn project_path(&self, root: &Path) -> Option<PathBuf> {
        Some(root.join(".pi/mcp.json"))
    }
    fn path(&self, folder: &Path, _home: &Path) -> PathBuf {
        folder.join("mcp.json")
    }
    fn header_template(&self) -> Option<&'static super::HeaderTemplate> {
        super::header_template("pi")
    }
    fn decode(&self, value: &Value) -> Option<Connection> {
        let mut connection = super::decode_standard(value)?;
        if let Connection::Http { headers, .. } = &mut connection
            && let Some(template) = self.header_template()
        {
            *headers = template.decode(value);
        }
        Some(connection)
    }
    fn encode(&self, connection: &Connection) -> Result<Value, String> {
        let mut value = super::encode_standard(connection);
        if let Some(template) = self.header_template() {
            template.encode(connection, &mut value);
        }
        value["enabled"] = Value::Bool(true);
        Ok(value)
    }
    fn read(&self, source: &str) -> Result<Entries, String> {
        read_json(source, "mcpServers")
    }
    fn update(&self, source: &str, key: &str, value: Option<Value>) -> Result<String, String> {
        update_json(source, "mcpServers", key, value)
    }
}
