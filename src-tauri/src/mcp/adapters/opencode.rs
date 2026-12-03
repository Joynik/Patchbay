use super::{Adapter, Connection, Entries, json_document, update_json_path};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

pub struct OpenCode;

const DIRECT: &[&str] = &["mcp"];
const NESTED: &[&str] = &["mcp", "servers"];

fn sections(source: &str) -> Result<(Entries, Option<Entries>), String> {
    let Some(mcp) = json_document(source)?.remove("mcp") else {
        return Ok((Entries::new(), Some(Entries::new())));
    };
    let Value::Object(mut direct) = mcp else {
        return Err("Expected an MCP configuration object".into());
    };
    let nested = if direct
        .get("servers")
        .is_some_and(|entry| entry.get("type").is_none())
    {
        let Some(Value::Object(nested)) = direct.remove("servers") else {
            return Err("Expected an object at servers".into());
        };
        if nested.keys().any(|key| direct.contains_key(key)) {
            return Err(
                "Configuration conflict: the MCP ID exists in both OpenCode sections".into(),
            );
        }
        Some(nested)
    } else {
        None
    };
    Ok((direct, nested))
}

impl Adapter for OpenCode {
    fn header_template(&self) -> Option<&'static super::HeaderTemplate> {
        super::header_template("opencode")
    }

    fn project_path(&self, root: &Path) -> Option<PathBuf> {
        let scoped = root.join(".opencode");
        let folder =
            if scoped.join("opencode.json").exists() || scoped.join("opencode.jsonc").exists() {
                scoped.as_path()
            } else {
                root
            };
        let json = self.path(folder, root);
        let jsonc = folder.join("opencode.jsonc");
        Some(if !json.exists() && jsonc.exists() {
            jsonc
        } else {
            json
        })
    }

    fn path(&self, folder: &Path, _home: &Path) -> PathBuf {
        folder.join("opencode.json")
    }

    fn additional_paths(&self, folder: &Path) -> Vec<PathBuf> {
        let jsonc = folder.join("opencode.jsonc");
        if jsonc.exists() {
            vec![jsonc]
        } else {
            Vec::new()
        }
    }

    fn read(&self, source: &str) -> Result<Entries, String> {
        let (mut direct, nested) = sections(source)?;
        direct.extend(nested.into_iter().flatten());
        Ok(direct)
    }

    fn update(&self, source: &str, key: &str, value: Option<Value>) -> Result<String, String> {
        let (direct, nested) = sections(source)?;
        let section = if direct.contains_key(key) || nested.is_none() {
            DIRECT
        } else {
            NESTED
        };
        update_json_path(source, section, key, value)
    }

    fn decode(&self, value: &Value) -> Option<Connection> {
        match value["type"].as_str()? {
            "local" => {
                let mut parts: Vec<String> =
                    serde_json::from_value(value["command"].clone()).ok()?;
                if parts.is_empty() {
                    return None;
                }
                let command = parts.remove(0);
                Some(Connection::Stdio {
                    command,
                    args: parts,
                })
            }
            "remote" => Some(Connection::Http {
                url: value["url"].as_str()?.into(),
                headers: self
                    .header_template()
                    .map(|template| template.decode(value))
                    .unwrap_or_default(),
            }),
            _ => None,
        }
    }

    fn encode(&self, connection: &Connection) -> Result<Value, String> {
        let mut result = match connection {
            Connection::Stdio { command, args } => {
                json!({"type":"local", "command":std::iter::once(command).chain(args).collect::<Vec<_>>()})
            }
            Connection::Sse { .. } => return Err("SSE is unavailable for this agent".into()),
            Connection::Http { url, .. } => json!({"type":"remote", "url":url}),
        };
        if let Some(template) = self.header_template() {
            template.encode(connection, &mut result);
        }
        Ok(result)
    }
}
