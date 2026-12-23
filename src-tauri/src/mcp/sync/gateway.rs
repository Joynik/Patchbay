// bb owns its SQLite store. Use its CLI and never open the database directly.
use super::*;
use std::{process::Stdio, time::Duration};

const FAILED: &str =
    "Check that bb is running and MCP Gateway is enabled (bb settings experiment mcpGateway true).";
const CONFLICT: &str = "bb MCP connection already exists or changed outside Patchbay.";
const INVALID: &str = "Unexpected response from bb MCP Gateway.";

fn run(folder: &Path, args: &[&str]) -> Result<Value, String> {
    let mut command = tokio::process::Command::new(folder.join("bin/bb"));
    command
        .env("BB_DATA_DIR", folder)
        .arg("mcp-gateway")
        .args(args)
        .arg("--json")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let output = std::thread::spawn(move || {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .ok()?
            .block_on(async {
                tokio::time::timeout(Duration::from_secs(30), command.output())
                    .await
                    .ok()?
                    .ok()
            })
    })
    .join()
    .ok()
    .flatten()
    .filter(|o| o.status.success())
    .ok_or(FAILED)?;
    serde_json::from_slice(&output.stdout).map_err(|_| INVALID.into())
}

pub(super) type Listing = std::cell::OnceCell<Result<Vec<Value>, String>>;

fn list(folder: &Path) -> Result<Vec<Value>, String> {
    let response = run(folder, &["list"])?;
    let items = response["connections"].as_array().ok_or(INVALID)?;
    let mut seen = BTreeSet::new();
    for item in items {
        let slug = item["slug"].as_str().ok_or(INVALID)?;
        if !seen.insert(slug) || item["id"].as_str().is_none() || !item["enabled"].is_boolean() {
            return Err(INVALID.into());
        }
    }
    Ok(items.clone())
}

pub(super) fn preview(folder: &Path) -> Result<Vec<AgentMcpSection>, String> {
    let mut entries = adapters::Entries::new();
    for item in list(folder)? {
        entries.insert(
            item["slug"].as_str().ok_or(INVALID)?.into(),
            serde_json::json!({"url":item["url"],"enabled":item["enabled"]}),
        );
    }
    Ok(if entries.is_empty() {
        vec![]
    } else {
        vec![AgentMcpSection {
            path: "MCP Gateway".into(),
            entries,
        }]
    })
}

fn slug(key: &str) -> String {
    let mut value = key
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("_")
        .to_ascii_lowercase();
    if !value.starts_with(|c: char| c.is_ascii_lowercase()) || value.len() > 32 {
        value = format!(
            "mcp_{}",
            &storage::fingerprint(&Value::String(key.into()))[..16]
        );
    }
    value
}

impl Workspace {
    pub(super) fn gateway_folder(&self, folder: &Path) -> Result<(), String> {
        if self.home.join(".bb").canonicalize().as_deref().ok() != Some(folder) {
            return Err("bb MCP Gateway requires the default ~/.bb folder".into());
        }
        Ok(())
    }

    pub(super) fn apply_gateway(
        &mut self,
        server: &Server,
        folder: &Path,
        wanted: bool,
        write: bool,
        listing: &Listing,
    ) -> Result<(), String> {
        self.gateway_folder(folder)?;
        let key = slug(&server.key);
        let previous = self.applied.get(&server.id).and_then(|a| a.get("bb"));
        // Only a read-only pass may reuse the list. Writes need the current remote state.
        let fresh;
        let items = if write {
            fresh = list(folder)?;
            &fresh
        } else {
            listing
                .get_or_init(|| list(folder))
                .as_ref()
                .map_err(Clone::clone)?
        };
        let current = items.iter().find(|v| v["slug"] == key);
        if previous.is_some_and(|p| p.path != folder)
            || previous.and_then(|p| p.expected.clone()) != current.map(storage::fingerprint)
        {
            return Err(CONFLICT.into());
        }
        let id = current.and_then(|v| v["id"].as_str());
        let pending = "bb MCP changes are pending. Retry to apply them.";
        if !wanted {
            if let Some(id) = id {
                if !write {
                    return Err(pending.into());
                }
                if run(folder, &["remove", id])?["removed"] != id {
                    return Err(INVALID.into());
                }
                self.applied
                    .get_mut(&server.id)
                    .ok_or(CONFLICT)?
                    .remove("bb");
                self.save_applied()?;
            }
            return Ok(());
        }
        self.check_project_assignments(&server.id, Some("bb"))?;
        let connection = server.connection_for("bb");
        let Connection::Http { url, .. } = connection else {
            return Err("bb requires remote HTTP".into());
        };
        if !adapters::get("bb")?.supports_global_connection(connection) {
            return Err("bb requires remote HTTP".into());
        }
        if items.iter().any(|v| v["slug"] != key && v["url"] == *url) {
            return Err(CONFLICT.into());
        }
        if current.is_some_and(|v| v["url"] == *url && v["enabled"] == true) {
            return Ok(());
        }
        if !write {
            return Err(pending.into());
        }
        let response = match id {
            Some(id) => run(folder, &["update", id, "--url", url])?,
            None => run(
                folder,
                &["add", url, "--slug", &key, "--name", &server.name],
            )?,
        };
        let entry = &response["connection"];
        if entry["slug"] != key
            || entry["url"] != *url
            || entry["enabled"] != true
            || entry["id"].as_str().is_none()
            || id.is_some_and(|id| entry["id"] != id)
        {
            return Err(INVALID.into());
        }
        self.applied.entry(server.id.clone()).or_default().insert(
            "bb".into(),
            Applied {
                path: folder.into(),
                previous: None,
                expected: Some(storage::fingerprint(entry)),
                imported: None,
            },
        );
        self.save_applied()
    }
}
