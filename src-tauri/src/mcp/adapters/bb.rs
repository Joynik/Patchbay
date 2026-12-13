use super::{Adapter, Connection, Entries, HeaderTemplate, claude_code::ClaudeCode};
use serde_json::Value;
use std::path::{Path, PathBuf};

pub struct Bb;

impl Adapter for Bb {
    fn supports_global_connection(&self, connection: &Connection) -> bool {
        let Connection::Http { url, headers } = connection else {
            return false;
        };
        headers.is_empty()
            && connection.validate().is_ok()
            && url::Url::parse(url).is_ok_and(|url| match url.host() {
                Some(url::Host::Domain(host)) => {
                    let host = host.trim_end_matches('.');
                    host != "localhost" && !host.ends_with(".localhost")
                }
                Some(url::Host::Ipv4(ip)) => !ip.is_loopback() && !ip.is_unspecified(),
                Some(url::Host::Ipv6(ip)) => {
                    !ip.is_loopback()
                        && !ip.is_unspecified()
                        && !ip
                            .to_ipv4_mapped()
                            .is_some_and(|v| v.is_loopback() || v.is_unspecified())
                }
                None => false,
            })
    }

    fn has_global_file(&self) -> bool {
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
