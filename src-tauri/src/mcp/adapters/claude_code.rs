use super::Connection;
use super::{Adapter, Entries, json_document, read_json, update_json, update_json_path};
use crate::storage;
use serde_json::Value;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

pub struct ClaudeCode;

impl Adapter for ClaudeCode {
    fn header_template(&self) -> Option<&'static super::HeaderTemplate> {
        super::header_template("claude_code")
    }

    fn supports_sse(&self) -> bool {
        true
    }
    fn decode(&self, value: &Value) -> Option<Connection> {
        if value["type"] == "sse" {
            if value.get("command").is_some() {
                return None;
            }
            return Some(Connection::Sse {
                url: value["url"].as_str()?.into(),
            });
        }
        let mut connection = super::decode_standard(value)?;
        if let Connection::Http { headers, .. } = &mut connection
            && let Some(template) = self.header_template()
        {
            *headers = template.decode(value);
        }
        Some(connection)
    }
    fn project_path(&self, root: &Path) -> Option<PathBuf> {
        Some(root.join(".mcp.json"))
    }
    fn path(&self, folder: &Path, home: &Path) -> PathBuf {
        let custom = folder.join(".claude.json");
        let is_default = home.join(".claude").canonicalize().ok().as_deref() == Some(folder);
        if is_default && !custom.exists() {
            home.join(".claude.json")
        } else {
            custom
        }
    }
    fn read(&self, source: &str) -> Result<Entries, String> {
        read_json(source, "mcpServers")
    }
    fn update(&self, source: &str, key: &str, value: Option<Value>) -> Result<String, String> {
        update_json(source, "mcpServers", key, value)
    }
    fn encode(&self, connection: &Connection) -> Result<Value, String> {
        let mut value = super::encode_standard(connection);
        value["type"] = match connection {
            Connection::Http { .. } => "http".into(),
            Connection::Sse { .. } => "sse".into(),
            Connection::Stdio { .. } => "stdio".into(),
        };
        if let Some(template) = self.header_template() {
            template.encode(connection, &mut value);
        }
        Ok(value)
    }
}

pub(crate) struct ProjectMcpSettings {
    all_approved: bool,
    approved: BTreeSet<String>,
    rejected: BTreeSet<String>,
    disabled_user_servers: BTreeSet<String>,
}

impl ProjectMcpSettings {
    pub(crate) fn read(root: &Path, home: &Path, user_config: Option<&Path>) -> Self {
        let read = |path: &Path| -> Value {
            storage::read(path)
                .ok()
                .flatten()
                .and_then(|source| serde_json::from_str(&source).ok())
                .unwrap_or_default()
        };
        let settings = [
            read(&home.join(".claude/settings.json")),
            read(&root.join(".claude/settings.json")),
            read(&root.join(".claude/settings.local.json")),
        ];
        let names = |value: &Value| -> BTreeSet<String> {
            value
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        };
        let list = |field: &str| {
            settings
                .iter()
                .flat_map(|value| names(&value[field]))
                .collect()
        };
        let user = user_config.map(read).unwrap_or_default();
        let disabled_user_servers = root
            .to_str()
            .map(|root| names(&user["projects"][root]["disabledMcpServers"]))
            .unwrap_or_default();
        Self {
            all_approved: settings
                .iter()
                .any(|value| value["enableAllProjectMcpServers"] == true),
            approved: list("enabledMcpjsonServers"),
            rejected: list("disabledMcpjsonServers"),
            disabled_user_servers,
        }
    }

    pub(crate) fn approved(&self, key: &str) -> bool {
        !self.rejected.contains(key) && (self.all_approved || self.approved.contains(key))
    }

    pub(crate) fn user_server_disabled(&self, key: &str) -> bool {
        self.disabled_user_servers.contains(key)
    }
}

pub(crate) fn enable_user_server_for_project(
    source: &str,
    root: &Path,
    key: &str,
) -> Result<Option<String>, String> {
    let root = root.to_str().ok_or("Invalid Claude Code project path")?;
    let mut expected = Value::Object(json_document(source)?);
    let Some(disabled) = expected.pointer_mut(&format!(
        "/projects/{}/disabledMcpServers",
        root.replace('~', "~0").replace('/', "~1")
    )) else {
        return Ok(None);
    };
    let names = disabled
        .as_array_mut()
        .ok_or("Invalid Claude Code disabledMcpServers list")?;
    if names.iter().any(|name| !name.is_string()) {
        return Err("Invalid Claude Code disabledMcpServers list".into());
    }
    let before = names.len();
    names.retain(|name| name.as_str() != Some(key));
    if names.len() == before {
        return Ok(None);
    }
    let edited = update_json_path(
        source,
        &["projects", root],
        "disabledMcpServers",
        Some(disabled.clone()),
    )?;
    if Value::Object(json_document(&edited)?) != expected {
        return Err("Enabling this MCP would modify other Claude Code settings".into());
    }
    Ok(Some(edited))
}
