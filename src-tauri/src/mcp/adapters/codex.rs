use super::{Adapter, Connection, Entries};
use serde_json::Value;
use std::path::{Path, PathBuf};
use toml_edit::{DocumentMut, Item, Table, de, ser};

pub struct Codex;

impl Adapter for Codex {
    fn has_redundant_type(&self, value: &Value, connection: &Connection) -> bool {
        match connection {
            Connection::Stdio { .. } => value["type"] == "stdio",
            Connection::Http { .. } => value["type"] == "http",
            Connection::Sse { .. } => false,
        }
    }

    fn header_template(&self) -> Option<&'static super::HeaderTemplate> {
        super::header_template("codex")
    }

    fn project_path(&self, root: &Path) -> Option<PathBuf> {
        Some(root.join(".codex/config.toml"))
    }
    fn path(&self, folder: &Path, _home: &Path) -> PathBuf {
        folder.join("config.toml")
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
        value["enabled"] = Value::Bool(true);
        if let Some(template) = self.header_template() {
            template.encode(connection, &mut value);
        }
        Ok(value)
    }
    fn read(&self, source: &str) -> Result<Entries, String> {
        let document: Value = de::from_str(source)
            .map_err(|error| format!("Invalid TOML configuration at bytes {:?}", error.span()))?;
        match document.get("mcp_servers") {
            None => Ok(Entries::new()),
            Some(Value::Object(entries)) => Ok(entries.clone()),
            _ => Err("Expected a table at mcp_servers".into()),
        }
    }

    fn update(&self, source: &str, key: &str, value: Option<Value>) -> Result<String, String> {
        let mut document = source
            .parse::<DocumentMut>()
            .map_err(|error| error.to_string())?;
        let section = document
            .entry("mcp_servers")
            .or_insert(Item::Table(Table::new()));
        let table = section
            .as_table_like_mut()
            .ok_or("Expected a table at mcp_servers")?;
        match value {
            Some(value) => {
                let entry = ser::to_document(&value).map_err(|error| error.to_string())?;
                table.insert(key, Item::Table(entry.into_table()));
            }
            None => {
                // toml_edit attaches preceding comments to the removed table.
                if let Some(Item::Table(removed)) = table.remove(key)
                    && let Some(prefix) = removed.decor().prefix().and_then(|raw| raw.as_str())
                    && prefix.contains('#')
                {
                    let trailing = document.trailing().as_str().unwrap_or_default();
                    document.set_trailing(format!("\n{prefix}{trailing}"));
                }
            }
        }
        Ok(document.to_string())
    }
}
