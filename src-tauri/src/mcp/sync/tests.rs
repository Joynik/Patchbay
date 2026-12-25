use super::*;
use serde_json::json;

// Compare persisted state byte for byte, including files that must stay absent.
pub(super) fn saved_state(workspace: &Workspace) -> [Option<Vec<u8>>; 4] {
    [MCP_FILE, SETTINGS_FILE, PROJECT_FILE, APPLIED_FILE].map(|name| {
        let path = workspace.config.join(name);
        path.try_exists().unwrap().then(|| fs::read(path).unwrap())
    })
}

fn fixture() -> (tempfile::TempDir, PathBuf, Workspace) {
    let root = tempfile::tempdir().unwrap();
    let folder = root.path().join(".codex");
    fs::create_dir(&folder).unwrap();
    let mut workspace = Workspace::open(root.path().into(), root.path().join("patchbay")).unwrap();
    workspace
        .change(Action::Folder {
            agent: "codex".into(),
            folder: Some(folder.clone()),
        })
        .unwrap();
    (root, folder.join("config.toml"), workspace)
}

#[test]
fn moves_mcp_ownership_to_the_user_configuration_once() {
    let root = tempfile::tempdir().unwrap();
    let config = root.path().join(".config/patchbay");
    let legacy = root.path().join("legacy");
    fs::create_dir(&legacy).unwrap();
    let old = legacy.join(APPLIED_FILE);
    let state = json!({
        "example": {
            "codex": { "path": "/example/config.toml", "previous": "abc", "expected": "abc" }
        }
    });
    storage::save(&old, &state).unwrap();
    let workspace = Workspace::open(root.path().into(), legacy.clone()).unwrap();
    let new = config.join(APPLIED_FILE);
    assert!(!old.exists());
    assert!(config.join("logs").is_dir());
    assert_eq!(
        storage::load::<Value>(&new).unwrap()["example"]["codex"]["expected"],
        "abc"
    );
    assert_eq!(
        workspace.applied["example"]["codex"].expected.as_deref(),
        Some("abc")
    );

    storage::save(&old, &json!({})).unwrap();
    let reopened = Workspace::open(root.path().into(), legacy).unwrap();
    assert!(reopened.applied.contains_key("example"));
    assert!(old.is_file());

    let fresh = tempfile::tempdir().unwrap();
    let absent = fresh.path().join("legacy");
    Workspace::open(fresh.path().into(), absent.clone()).unwrap();
    assert!(!absent.exists());
}

#[test]
fn preserves_invalid_legacy_mcp_state_when_migration_fails() {
    let root = tempfile::tempdir().unwrap();
    let legacy = root.path().join("legacy");
    fs::create_dir(&legacy).unwrap();
    let old = legacy.join(APPLIED_FILE);
    fs::write(&old, "invalid data").unwrap();
    assert!(Workspace::open(root.path().into(), legacy).is_err());
    assert_eq!(fs::read_to_string(old).unwrap(), "invalid data");
    let config = root.path().join(".config/patchbay");
    assert!(!config.join(APPLIED_FILE).exists());
    let log = fs::read_to_string(config.join("logs/errors.log")).unwrap();
    assert!(log.ends_with(" ERROR Workspace startup failed\n"));
}

#[test]
fn hides_discoveries_per_agent_without_editing_configurations() {
    let (root, codex_file, mut workspace) = fixture();
    let folder = root.path().join(".pi/agent");
    fs::create_dir_all(&folder).unwrap();
    let pi_file = folder.join("mcp.json");
    let codex_source = "[mcp_servers.example]\ncommand = 'codex-tool'\n";
    let pi_source = r#"{"mcpServers":{"example":{"command":"pi-tool"}}}"#;
    fs::write(&codex_file, codex_source).unwrap();
    fs::write(&pi_file, pi_source).unwrap();
    let library = workspace.config.join(MCP_FILE);
    let library_before = fs::read(&library).unwrap();
    let set_hidden = |hidden| Action::DiscoveryVisibility {
        key: "example".into(),
        agents: vec!["codex".into()],
        hidden,
    };
    let hidden_agents = |snapshot: Snapshot| {
        snapshot
            .agents
            .into_iter()
            .filter(|agent| {
                agent
                    .discovered
                    .iter()
                    .any(|entry| entry.key == "example" && entry.hidden)
            })
            .map(|agent| agent.id)
            .collect::<Vec<_>>()
    };

    assert_eq!(
        hidden_agents(workspace.change(set_hidden(true)).unwrap()),
        ["codex"]
    );
    let mut reopened = Workspace::open(root.path().into(), root.path().join("patchbay")).unwrap();
    assert_eq!(hidden_agents(reopened.snapshot()), ["codex"]);
    assert!(hidden_agents(reopened.change(set_hidden(false)).unwrap()).is_empty());
    assert_eq!(fs::read_to_string(codex_file).unwrap(), codex_source);
    assert_eq!(fs::read_to_string(pi_file).unwrap(), pi_source);
    assert_eq!(fs::read(library).unwrap(), library_before);
}

#[test]
fn previews_only_native_mcp_entries_from_each_configuration_file() {
    let (root, _, workspace) = fixture();
    let folder = root.path().join(".config/opencode");
    fs::create_dir_all(&folder).unwrap();
    let json = folder.join("opencode.json");
    let jsonc = folder.join("opencode.jsonc");
    let primary =
        r#"{"theme":"keep","mcp":{"example":{"type":"local","command":["npx"],"enabled":false}}}"#;
    let additional = r#"{
        // Keep this comment.
        "mcp":{"example":{"type":"remote","url":"https://example.test/mcp"}}
    }"#;
    fs::write(&json, primary).unwrap();
    fs::write(&jsonc, additional).unwrap();

    let sections = workspace.agent_mcp_sections("opencode").unwrap();
    assert_eq!(sections.len(), 2);
    assert_eq!(sections[0].path, json.canonicalize().unwrap());
    assert_eq!(sections[1].path, jsonc.canonicalize().unwrap());
    assert_eq!(
        sections[0].entries,
        json!({"example":{"type":"local","command":["npx"],"enabled":false}})
            .as_object()
            .unwrap()
            .clone()
    );
    assert_eq!(
        sections[1].entries,
        json!({"example":{"type":"remote","url":"https://example.test/mcp"}})
            .as_object()
            .unwrap()
            .clone()
    );
    assert_eq!(fs::read_to_string(json).unwrap(), primary);
    assert_eq!(fs::read_to_string(jsonc).unwrap(), additional);
    assert!(workspace.agent_mcp_sections("codex").unwrap().is_empty());
}

#[test]
fn adopts_codex_toggles_and_restores_after_reopening() {
    let (root, file, mut workspace) = fixture();
    let original = "# keep this\nmodel = 'example'\n\n[mcp_servers.existing]\ncommand = '/usr/bin/true'\nargs = []\n\n[mcp_servers.other]\nurl = 'https://example.test/mcp'\n";
    fs::write(&file, original).unwrap();

    let before = workspace.snapshot();
    assert_eq!(before.agents[0].discovered.len(), 2);
    assert_eq!(before.agents[0].applied, 0);

    let snapshot = workspace
        .change(Action::Adopt {
            agents: vec!["codex".into()],
            key: "existing".into(),
            expected: None,
        })
        .unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(), original);
    assert_eq!(snapshot.agents[0].applied, 1);
    let id = snapshot.servers[0].id.clone();

    let snapshot = workspace
        .change(Action::Global {
            server: id.clone(),
            enabled: false,
        })
        .unwrap();
    assert!(snapshot.issues.is_empty());
    assert_eq!(snapshot.agents[0].applied, 0);
    let content = fs::read_to_string(&file).unwrap();
    assert!(content.contains("# keep this"));
    assert!(content.contains("[mcp_servers.other]"));
    assert!(!content.contains("[mcp_servers.existing]"));

    let mut reopened = Workspace::open(root.path().into(), root.path().join("patchbay")).unwrap();
    let snapshot = reopened
        .change(Action::Global {
            server: id.clone(),
            enabled: true,
        })
        .unwrap();
    assert!(snapshot.issues.is_empty());
    assert_eq!(snapshot.agents[0].applied, 1);
    let content = fs::read_to_string(&file).unwrap();
    assert!(content.contains("[mcp_servers.existing]"));

    let snapshot = reopened.change(Action::Remove { server: id }).unwrap();
    assert!(snapshot.servers.is_empty());
    assert_eq!(snapshot.agents[0].discovered[0].key, "other");
}

#[test]
fn preserves_a_manual_edit_and_reports_conflict() {
    let (_root, file, mut workspace) = fixture();
    fs::write(&file, "[mcp_servers.example]\ncommand = 'original'\n").unwrap();
    let snapshot = workspace
        .change(Action::Adopt {
            agents: vec!["codex".into()],
            key: "example".into(),
            expected: None,
        })
        .unwrap();
    let id = snapshot.servers[0].id.clone();
    let edited = "[mcp_servers.example]\ncommand = 'changed'\n";
    fs::write(&file, edited).unwrap();

    let result = workspace.change(Action::Remove { server: id }).unwrap();
    assert_eq!(result.issues.len(), 1);
    assert_eq!(result.servers.len(), 1);
    assert_eq!(fs::read_to_string(&file).unwrap(), edited);
}

#[test]
fn accepts_a_manually_removed_entry_and_preserves_neighboring_settings() {
    let (_root, file, mut workspace) = fixture();
    fs::write(&file, "[mcp_servers.example]\ncommand = 'original'\n").unwrap();
    let snapshot = workspace
        .change(Action::Adopt {
            agents: vec!["codex".into()],
            key: "example".into(),
            expected: None,
        })
        .unwrap();
    let id = snapshot.servers[0].id.clone();
    let remaining = "# keep this\n[mcp_servers.neighbor]\ncommand = 'other'\n";
    fs::write(&file, remaining).unwrap();
    let snapshot = workspace
        .change(Action::Assign {
            server: id.clone(),
            agent: "codex".into(),
            enabled: false,
        })
        .unwrap();
    assert!(snapshot.issues.is_empty());
    assert_eq!(fs::read_to_string(&file).unwrap(), remaining);
    let snapshot = workspace
        .change(Action::Assign {
            server: id,
            agent: "codex".into(),
            enabled: true,
        })
        .unwrap();
    assert!(snapshot.issues.is_empty());
    let content = fs::read_to_string(&file).unwrap();
    assert!(content.contains(remaining));
    assert!(content.contains("[mcp_servers.example]"));
}

#[test]
fn converts_environment_headers_without_resolving_secrets() {
    let connection: Connection = serde_json::from_value(json!({
        "type":"http",
        "url":"https://example.test/mcp",
        "headers":{"X-API-Key":{"env":"MCP_API_KEY"}}
    }))
    .unwrap();
    assert!(connection.validate().is_ok());
    for (agent, field, reference) in [
        ("codex", "env_http_headers", "MCP_API_KEY"),
        ("opencode", "headers", "{env:MCP_API_KEY}"),
        ("claude_code", "headers", "${MCP_API_KEY}"),
        ("pi", "headers", "${MCP_API_KEY}"),
        ("hermes", "headers", "${MCP_API_KEY}"),
    ] {
        let adapter = adapters::get(agent).unwrap();
        assert!(adapter.supports(&connection));
        let encoded = adapter.encode(&connection).unwrap();
        assert_eq!(encoded[field]["X-API-Key"], reference);
        let file = adapter.update("", "example", Some(encoded)).unwrap();
        let entries = adapter.read(&file).unwrap();
        assert_eq!(
            adapter.decode(&entries["example"]),
            Some(connection.clone())
        );
    }
    assert!(!adapters::get("gemini").unwrap().supports(&connection));
    let invalid: Connection = serde_json::from_value(json!({
        "type":"http","url":"https://example.test/mcp",
        "headers":{"X-API-Key":{"env":"invalid-name"}}
    }))
    .unwrap();
    assert!(invalid.validate().is_err());
}

fn native_servers(agent: &str, source: &str) -> serde_json::Value {
    use serde_json::Value;
    match agent {
        "codex" => toml_edit::de::from_str::<Value>(source).unwrap()["mcp_servers"].clone(),
        "hermes" | "deepseek_harness" => {
            let file = source.parse::<yaml_edit::YamlFile>().unwrap();
            let doc = file.documents().next().unwrap();
            if agent == "hermes" {
                let root = doc.as_mapping().unwrap();
                return json!(adapters::yaml::entries(&root).unwrap())["mcp_servers"].clone();
            }
            let mut servers = serde_json::Map::new();
            for row in doc.as_sequence().unwrap().values() {
                let row = adapters::yaml::entries(row.as_mapping().unwrap()).unwrap();
                assert_eq!(row["name"], "@deepseek-ai/dsh-mcp-client");
                let mut config = row["config"].clone();
                let key = config
                    .as_object_mut()
                    .unwrap()
                    .remove("serverName")
                    .unwrap();
                let key = key.as_str().unwrap();
                assert_eq!(row["id"], format!("patchbay-mcp-{key}"));
                assert!(servers.insert(key.into(), config).is_none());
            }
            Value::Object(servers)
        }
        "opencode" => serde_json::from_str::<Value>(source).unwrap()["mcp"]["servers"].clone(),
        _ => serde_json::from_str::<Value>(source).unwrap()["mcpServers"].clone(),
    }
}

#[test]
fn all_adapters_round_trip_supported_connections_and_keep_other_entries() {
    let url = "https://example.test/mcp";
    let command = "/usr/bin/true";
    let args = ["two words"];
    let agents = agents::definitions().unwrap();
    assert!(!agents.is_empty());
    for definition in agents {
        let agent = definition.adapter.as_str();
        let adapter = adapters::get(agent).unwrap();
        let (neighbor, stdio, http) = match agent {
            "codex" | "pi" => (
                json!({"command":"other","args":[],"enabled":true}),
                json!({"command":command,"args":args,"enabled":true}),
                json!({"url":url,"enabled":true}),
            ),
            "claude_code" | "bb" | "oh_my_pi" => (
                json!({"type":"stdio","command":"other","args":[]}),
                json!({"type":"stdio","command":command,"args":args}),
                json!({"type":"http","url":url}),
            ),
            "opencode" => (
                json!({"type":"local","command":["other"]}),
                json!({"type":"local","command":[command,"two words"]}),
                json!({"type":"remote","url":url}),
            ),
            "deepseek_harness" => (
                json!({"transport":"stdio","command":"other","args":[]}),
                json!({"transport":"stdio","command":command,"args":args}),
                json!({"transport":"streamable-http","url":url}),
            ),
            _ => (
                json!({"command":"other","args":[]}),
                json!({"command":command,"args":args}),
                match agent {
                    "antigravity" => json!({"serverUrl":url}),
                    "gemini" => json!({"httpUrl":url}),
                    "hermes" => json!({"url":url}),
                    "claude_desktop" => json!(null),
                    _ => panic!("Missing native fixture for {agent}"),
                },
            ),
        };
        let initial = adapter
            .update("", "unmanaged", Some(neighbor.clone()))
            .unwrap();
        let local = Connection::Stdio {
            command: command.into(),
            args: vec![args[0].into()],
        };
        let remote = Connection::http(url.into());
        assert_eq!(adapter.supports_http(), !http.is_null(), "{agent}");
        let mut source = initial.clone();
        for (connection, expected) in [(local, stdio), (remote, http)] {
            if expected.is_null() {
                assert!(adapter.encode(&connection).is_err());
                continue;
            }
            source = adapter
                .update(
                    &source,
                    "managed",
                    Some(adapter.encode(&connection).unwrap()),
                )
                .unwrap();
            assert_eq!(
                native_servers(agent, &source),
                json!({"unmanaged":neighbor,"managed":expected}),
                "{agent}"
            );
            let entries = adapter.read(&source).unwrap();
            assert_eq!(
                adapter.decode(&entries["managed"]),
                Some(connection),
                "{agent}"
            );
            let removed = adapter.update(&source, "managed", None).unwrap();
            assert_eq!(
                native_servers(agent, &removed),
                json!({"unmanaged":neighbor}),
                "{agent}"
            );
            assert_eq!(
                adapter.read(&removed).unwrap(),
                json!({"unmanaged":neighbor}).as_object().unwrap().clone(),
                "{agent}"
            );
        }
    }
}

#[test]
fn preserves_opencode_jsonc_comments() {
    let adapter = adapters::get("opencode").unwrap();
    let source = "{\n  // keep provider comment\n  \"model\": \"example\",\n  \"mcp\": {\n    // keep this entry\n    \"other\": {\"type\": \"local\", \"command\": [\"true\"]},\n  },\n}\n";
    let value = json!({"type": "remote", "url": "https://example.test/mcp"});
    let updated = adapter
        .update(source, "managed", Some(value.clone()))
        .unwrap();
    assert_eq!(adapter.read(&updated).unwrap()["managed"], value);
    let updated = adapter.update(&updated, "managed", None).unwrap();
    assert_eq!(
        adapters::json_document(&updated).unwrap(),
        json!({"model":"example","mcp":{"other":{"type":"local","command":["true"]}}})
            .as_object()
            .unwrap()
            .clone()
    );
    assert_eq!(
        adapter.read(&updated).unwrap(),
        json!({"other":{"type":"local","command":["true"]}})
            .as_object()
            .unwrap()
            .clone()
    );
    assert!(updated.contains("// keep provider comment"));
    assert!(updated.contains("// keep this entry"));
}

#[test]
fn rejected_library_changes_leave_saved_state_and_agent_files_intact() {
    let (root, codex_file, mut workspace) = fixture();
    let library_file = workspace.config.join(MCP_FILE);
    let connection = Connection::http("https://example.test/mcp".into());
    let add = |name: &str, connection: Connection| Action::Add {
        key: None,
        disabled: false,
        name: name.into(),
        homepage: None,
        documentation: None,
        connection,
    };
    let added = workspace.change(add("remote", connection.clone())).unwrap();
    let server = added.servers[0].id.clone();
    workspace.change(add("other", connection.clone())).unwrap();
    let library_before = fs::read(&library_file).unwrap();

    let checks = [
        (add("remote", connection.clone()), "already in the library"),
        (
            add(
                "embedded-credentials",
                Connection::http("https://user@example.test/mcp".into()),
            ),
            "without embedded credentials",
        ),
        (add("bad key", connection), "Latin letters"),
        (
            Action::Assign {
                server,
                agent: "claude_desktop".into(),
                enabled: true,
            },
            "does not support this transport",
        ),
    ];
    for (action, expected) in checks {
        let error = workspace.change(action).err().expect("action must fail");
        assert!(error.contains(expected), "{error}");
        assert_eq!(fs::read(&library_file).unwrap(), library_before);
    }
    let reopened = Workspace::open(root.path().into(), root.path().join("patchbay")).unwrap();
    assert_eq!(reopened.snapshot().servers.len(), 2);
    assert!(
        reopened
            .snapshot()
            .servers
            .iter()
            .all(|server| server.agents.is_empty())
    );
    assert!(!codex_file.exists());
}

#[test]
fn persists_desired_state_and_retries_after_invalid_toml_is_repaired() {
    let (root, file, mut workspace) = fixture();
    workspace
        .change(Action::Add {
            key: None,
            disabled: false,
            name: "managed".into(),
            homepage: None,
            documentation: None,
            connection: Connection::Stdio {
                command: "/usr/bin/true".into(),
                args: Vec::new(),
            },
        })
        .unwrap();
    let id = workspace.snapshot().servers[0].id.clone();
    workspace
        .change(Action::Assign {
            server: id,
            agent: "codex".into(),
            enabled: true,
        })
        .unwrap();
    assert!(!file.exists());
    fs::write(&file, "not valid toml").unwrap();
    let state = workspace
        .change(Action::Manage {
            agent: "codex".into(),
            enabled: true,
        })
        .unwrap();
    assert_eq!(state.issues.len(), 1);
    assert_eq!(fs::read_to_string(&file).unwrap(), "not valid toml");

    fs::write(&file, "# fixed by user\n").unwrap();
    let mut reopened = Workspace::open(root.path().into(), root.path().join("patchbay")).unwrap();
    assert_eq!(reopened.snapshot().issues.len(), 1);
    assert_eq!(fs::read_to_string(&file).unwrap(), "# fixed by user\n");
    let other = reopened
        .change(Action::Add {
            key: None,
            disabled: false,
            name: "other".into(),
            homepage: None,
            documentation: None,
            connection: Connection::Stdio {
                command: "/usr/bin/true".into(),
                args: Vec::new(),
            },
        })
        .unwrap()
        .servers
        .into_iter()
        .find(|server| server.key == "other")
        .unwrap();
    let state = reopened
        .change(Action::Global {
            server: other.id,
            enabled: false,
        })
        .unwrap();
    assert_eq!(state.issues.len(), 1);
    assert_eq!(fs::read_to_string(&file).unwrap(), "# fixed by user\n");

    let state = reopened.change(Action::Retry).unwrap();
    assert!(state.issues.is_empty());
    assert_eq!(state.agents[0].applied, 1);
}

#[test]
fn claude_code_paths_distinguish_the_default_and_custom_folders() {
    let root = tempfile::tempdir().unwrap();
    let default = root.path().join(".claude");
    fs::create_dir(&default).unwrap();
    let default = default.canonicalize().unwrap();
    let home = root.path().canonicalize().unwrap();
    let adapter = adapters::get("claude_code").unwrap();
    assert_eq!(adapter.path(&default, &home), home.join(".claude.json"));
    let custom = home.join("custom");
    assert_eq!(adapter.path(&custom, &home), custom.join(".claude.json"));
}

#[test]
fn opencode_current_and_legacy_formats_round_trip() {
    let adapter = adapters::get("opencode").unwrap();
    let server = json!({"type": "remote", "url": "https://example.test/mcp"});
    let current = adapter.update("", "example", Some(server.clone())).unwrap();
    let from_current: Value = serde_json::from_str(&current).unwrap();
    assert_eq!(from_current["mcp"]["servers"]["example"], server);

    let legacy = r#"{"mcp":{"example":{"type":"remote","url":"https://example.test/mcp"}}}"#;
    let removed = adapter.update(legacy, "example", None).unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&removed).unwrap(),
        json!({"mcp":{}})
    );
    let restored = adapter
        .update(&removed, "example", Some(server.clone()))
        .unwrap();
    let from_legacy: Value = serde_json::from_str(&restored).unwrap();
    assert_eq!(from_legacy["mcp"]["example"], server);
}

#[test]
fn discovers_and_adopts_opencode_entries_beside_nested_servers() {
    let (root, _, mut workspace) = fixture();
    let folder = root.path().join("opencode");
    fs::create_dir(&folder).unwrap();
    let path = folder.join("opencode.json");
    let source = r#"{
        "mcp": {
            "servers": {"nested": {"type":"remote","url":"https://example.test/mcp"}},
            "solidcraft": {"type":"local","command":["solidcraft-cli"],"enabled":true}
        }
    }"#;
    fs::write(&path, source).unwrap();
    let snapshot = workspace
        .change(Action::Folder {
            agent: "opencode".into(),
            folder: Some(folder),
        })
        .unwrap();
    let opencode = snapshot
        .agents
        .iter()
        .find(|agent| agent.id == "opencode")
        .unwrap();
    assert!(
        opencode
            .discovered
            .iter()
            .any(|entry| entry.key == "solidcraft" && entry.supported)
    );
    let adopted = workspace
        .change(Action::Adopt {
            key: "solidcraft".into(),
            agents: vec!["opencode".into()],
            expected: None,
        })
        .unwrap();
    let server = adopted
        .servers
        .iter()
        .find(|server| server.key == "solidcraft")
        .unwrap();
    assert!(server.enabled);
    assert_eq!(fs::read_to_string(&path).unwrap(), source);
    workspace
        .change(Action::Global {
            server: server.id.clone(),
            enabled: false,
        })
        .unwrap();
    let updated = fs::read_to_string(&path).unwrap();
    let adapter = adapters::get("opencode").unwrap();
    let nested = json!({"nested":{"type":"remote","url":"https://example.test/mcp"}});
    assert_eq!(Value::Object(adapter.read(&updated).unwrap()), nested);
    assert_eq!(
        serde_json::from_str::<Value>(&updated).unwrap(),
        json!({"mcp":{"servers":nested}})
    );
}

#[test]
fn discovers_opencode_servers_in_both_files_and_updates_the_original_file() {
    let (root, _, mut workspace) = fixture();
    let folder = root.path().join("opencode");
    fs::create_dir(&folder).unwrap();
    let json = folder.join("opencode.json");
    let jsonc = folder.join("opencode.jsonc");
    let primary =
        r#"{"mcp":{"servers":{"first":{"type":"remote","url":"https://example.test/first"}}}}"#;
    let secondary = r#"{
        // Keep this comment.
        "mcp": {"second":{"type":"local","command":["/usr/bin/true"]}}
    }"#;
    fs::write(&json, primary).unwrap();
    fs::write(&jsonc, secondary).unwrap();
    workspace
        .change(Action::Folder {
            agent: "opencode".into(),
            folder: Some(folder),
        })
        .unwrap();
    let snapshot = workspace
        .change(Action::Manage {
            agent: "opencode".into(),
            enabled: true,
        })
        .unwrap();
    let agent = snapshot
        .agents
        .iter()
        .find(|agent| agent.id == "opencode")
        .unwrap();
    assert_eq!(
        agent
            .discovered
            .iter()
            .map(|entry| entry.key.as_str())
            .collect::<Vec<_>>(),
        ["first", "second"]
    );

    let conflicting = secondary
        .replace("/usr/bin/true", "/usr/bin/false")
        .replace("second", "first");
    fs::write(&jsonc, &conflicting).unwrap();
    let snapshot = workspace.snapshot();
    let agent = snapshot
        .agents
        .iter()
        .find(|agent| agent.id == "opencode")
        .unwrap();
    assert!(
        agent
            .error
            .as_deref()
            .unwrap()
            .contains("different settings")
    );
    assert!(
        workspace
            .change(Action::Adopt {
                agents: vec!["opencode".into()],
                key: "first".into(),
                expected: None
            })
            .is_err()
    );
    assert_eq!(fs::read_to_string(&json).unwrap(), primary);
    assert_eq!(fs::read_to_string(&jsonc).unwrap(), conflicting);

    let duplicate = r#"{"mcp":{"first":{"type":"remote","url":"https://example.test/first"}}}"#;
    fs::write(&jsonc, duplicate).unwrap();
    let adopted = workspace
        .change(Action::Adopt {
            agents: vec!["opencode".into()],
            key: "first".into(),
            expected: None,
        })
        .unwrap();
    assert!(adopted.issues.is_empty());
    let adapter = adapters::get("opencode").unwrap();
    assert!(
        adapter
            .read(&fs::read_to_string(&jsonc).unwrap())
            .unwrap()
            .is_empty()
    );
    assert_eq!(fs::read_to_string(&json).unwrap(), primary);

    fs::write(&jsonc, secondary).unwrap();
    let adopted = workspace
        .change(Action::Adopt {
            agents: vec!["opencode".into()],
            key: "second".into(),
            expected: None,
        })
        .unwrap();
    let id = adopted
        .servers
        .iter()
        .find(|server| server.key == "second")
        .unwrap()
        .id
        .clone();
    assert!(adopted.issues.is_empty());
    let after_adoption = fs::read_to_string(&jsonc).unwrap();
    assert!(after_adoption.contains("// Keep this comment."));
    assert!(adapter.read(&after_adoption).unwrap().is_empty());
    let primary_entries = json!({"first":{"type":"remote","url":"https://example.test/first"}});
    for enabled in [false, true] {
        let result = workspace
            .change(Action::Global {
                server: id.clone(),
                enabled,
            })
            .unwrap();
        assert!(result.issues.is_empty());
        let mut entries = adapter.read(&fs::read_to_string(&json).unwrap()).unwrap();
        assert_eq!(entries.remove("second").is_some(), enabled);
        assert_eq!(Value::Object(entries), primary_entries);
        assert_eq!(fs::read_to_string(&jsonc).unwrap(), after_adoption);
    }
}

#[test]
fn restores_text_size_and_agent_order_from_local_settings() {
    let (root, config_file, mut workspace) = fixture();
    let data = root.path().join("patchbay");
    fs::write(
        workspace.config.join(SETTINGS_FILE),
        r#"{"theme":"light","locale":"en","agents":{}}"#,
    )
    .unwrap();
    workspace.reload().unwrap();

    let snapshot = workspace.snapshot();
    assert_eq!(snapshot.text_size, super::super::TextSize::Small);
    assert_eq!(
        serde_json::from_str::<super::super::TextSize>(r#""extra_large""#).unwrap(),
        super::super::TextSize::Large
    );
    let codex = snapshot
        .agents
        .iter()
        .find(|agent| agent.id == "codex")
        .unwrap();
    let resolved = config_file
        .parent()
        .unwrap()
        .canonicalize()
        .unwrap()
        .join("config.toml");
    assert_eq!(codex.config_file.as_ref(), Some(&resolved));

    let ids: Vec<_> = snapshot
        .agents
        .iter()
        .rev()
        .map(|agent| agent.id.clone())
        .collect();
    let before = saved_state(&workspace);
    assert!(
        workspace
            .change(Action::AgentOrder {
                ids: vec![ids[0].clone(); ids.len()]
            })
            .is_err()
    );
    assert_eq!(saved_state(&workspace), before);
    assert_eq!(
        workspace
            .snapshot()
            .agents
            .iter()
            .map(|a| &a.id)
            .collect::<Vec<_>>(),
        ids.iter().rev().collect::<Vec<_>>()
    );
    workspace
        .change(Action::AgentOrder { ids: ids.clone() })
        .unwrap();
    workspace
        .change(Action::TextSize {
            size: super::super::TextSize::Large,
        })
        .unwrap();

    let snapshot = Workspace::open(root.path().into(), data)
        .unwrap()
        .snapshot();
    assert_eq!(snapshot.text_size, super::super::TextSize::Large);
    assert_eq!(snapshot.theme, "light");
    assert_eq!(
        snapshot
            .agents
            .into_iter()
            .map(|agent| agent.id)
            .collect::<Vec<_>>(),
        ids
    );
    assert!(!config_file.exists());
}

#[test]
fn new_adapters_change_only_the_managed_entry() {
    let cases = [
        (
            "antigravity",
            "mcp_config.json",
            r#"{"unrelated": true, "mcpServers":{"foreign":{"command":"other"}}}"#,
            r#""unrelated": true"#,
        ),
        (
            "gemini",
            "settings.json",
            "{\n  \"theme\": \"dark\",\n  \"mcpServers\": { \"foreign\": { \"command\": \"other\" } }\n}\n",
            "\"theme\": \"dark\"",
        ),
        (
            "oh_my_pi",
            "mcp.json",
            "{\n  \"unrelated\": true,\n  \"mcpServers\": { \"foreign\": { \"command\": \"other\" } }\n}\n",
            "\"unrelated\": true",
        ),
        (
            "hermes",
            "config.yaml",
            "# leave this alone\nmodel: example\nmcp_servers:\n  foreign:\n    command: other\n",
            "# leave this alone\nmodel: example",
        ),
        (
            "deepseek_harness",
            "cordis.patch.yml",
            "# leave this alone\n- id: mcp\n  config:\n    servers:\n      foreign:\n        transport: stdio\n        command: other\n",
            "# leave this alone\n- id: mcp",
        ),
    ];

    for (agent, config_file, original, marker) in cases {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("agent");
        fs::create_dir(&folder).unwrap();
        let path = folder.join(config_file);
        fs::write(&path, original).unwrap();
        let mut workspace = Workspace::open(root.path().into(), root.path().join("data")).unwrap();
        workspace
            .change(Action::Folder {
                agent: agent.into(),
                folder: Some(folder),
            })
            .unwrap();
        workspace
            .change(Action::Manage {
                agent: agent.into(),
                enabled: true,
            })
            .unwrap();
        let snapshot = workspace
            .change(Action::Add {
                key: None,
                disabled: false,
                name: "patchbay-test".into(),
                homepage: None,
                documentation: None,
                connection: Connection::http("https://example.test/mcp".into()),
            })
            .unwrap();
        let id = snapshot.servers[0].id.clone();
        let snapshot = workspace
            .change(Action::Assign {
                server: id.clone(),
                agent: agent.into(),
                enabled: true,
            })
            .unwrap();
        assert!(
            snapshot.issues.is_empty(),
            "{agent}: {:?}",
            snapshot
                .issues
                .iter()
                .map(|issue| &issue.message)
                .collect::<Vec<_>>()
        );
        let added = fs::read_to_string(&path).unwrap();
        assert!(added.contains(marker), "{agent}: {added}");

        let adapter = adapters::get(agent).unwrap();
        let foreign = if agent == "deepseek_harness" {
            // The built-in manager owns this server. The adapter exposes only its key.
            Value::Null
        } else {
            json!({"command":"other"})
        };
        let before = json!({"foreign":foreign}).as_object().unwrap().clone();
        assert_eq!(adapter.read(original).unwrap(), before, "{agent}");
        let entries = adapter.read(&added).unwrap();
        assert_eq!(entries.len(), before.len() + 1, "{agent}");
        assert_eq!(
            adapter.decode(&entries["patchbay-test"]),
            Some(Connection::http("https://example.test/mcp".into())),
            "{agent}"
        );
        assert_eq!(entries.get("foreign"), before.get("foreign"));

        let snapshot = workspace.change(Action::Remove { server: id }).unwrap();
        assert!(snapshot.issues.is_empty(), "{agent}");
        let removed = fs::read_to_string(&path).unwrap();
        assert!(removed.contains(marker), "{agent}: {removed}");
        assert_eq!(adapter.read(&removed).unwrap(), before, "{agent}");
        if agent == "deepseek_harness" {
            assert_eq!(removed, original);
        }

        let conflicting = workspace
            .change(Action::Add {
                key: None,
                disabled: false,
                name: "foreign".into(),
                homepage: None,
                documentation: None,
                connection: Connection::Stdio {
                    command: "new".into(),
                    args: vec![],
                },
            })
            .unwrap();
        let snapshot = workspace
            .change(Action::Assign {
                server: conflicting.servers[0].id.clone(),
                agent: agent.into(),
                enabled: true,
            })
            .unwrap();
        assert_eq!(snapshot.issues.len(), 1, "{agent}");
        assert_eq!(fs::read_to_string(&path).unwrap(), removed, "{agent}");
    }
}

#[test]
fn new_adapters_refuse_ambiguous_configuration() {
    for (agent, source) in [
        (
            "gemini",
            r#"{"mcpServers":{"foreign":{"command":"one"},"foreign":{"command":"two"}}}"#,
        ),
        (
            "hermes",
            "mcp_servers:\n  foreign: {command: one}\n  foreign: {command: two}\n",
        ),
        ("hermes", "mcp_servers: ["),
        ("deepseek_harness", "config: {servers: {}}"),
    ] {
        let adapter = adapters::get(agent).unwrap();
        assert!(adapter.read(source).is_err(), "{agent}");
        assert!(adapter.update(source, "foreign", None).is_err(), "{agent}");
    }
}

#[test]
fn refuses_to_manage_a_shared_pi_file_twice() {
    let root = tempfile::tempdir().unwrap();
    let folder = root.path().join(".pi/agent");
    fs::create_dir_all(&folder).unwrap();
    let path = folder.join("mcp.json");
    let original = r#"{"mcpServers":{"foreign":{"command":"keep"}}}"#;
    fs::write(&path, original).unwrap();

    let mut workspace = Workspace::open(root.path().into(), root.path().join("data")).unwrap();
    workspace
        .change(Action::Folder {
            agent: "pi".into(),
            folder: Some(folder.clone()),
        })
        .unwrap();
    workspace
        .change(Action::Folder {
            agent: "oh_my_pi".into(),
            folder: Some(folder),
        })
        .unwrap();
    workspace
        .change(Action::Manage {
            agent: "pi".into(),
            enabled: true,
        })
        .unwrap();
    assert!(
        workspace
            .change(Action::Manage {
                agent: "oh_my_pi".into(),
                enabled: true
            })
            .err()
            .unwrap()
            .contains("shared with Pi")
    );
    assert!(
        workspace
            .change(Action::Adopt {
                agents: vec!["oh_my_pi".into()],
                key: "foreign".into(),
                expected: None,
            })
            .is_err()
    );
    assert_eq!(fs::read_to_string(path).unwrap(), original);
}

#[test]
fn ignores_retired_agent_assignments_without_changing_pi_configuration() {
    let (root, file, mut workspace) = fixture();
    fs::write(file, "[mcp_servers.example]\ncommand = 'keep'\n").unwrap();
    workspace
        .change(Action::Adopt {
            agents: vec!["codex".into()],
            key: "example".into(),
            expected: None,
        })
        .unwrap();

    let pi_folder = root.path().join(".pi/agent");
    fs::create_dir_all(&pi_folder).unwrap();
    let pi_config = pi_folder.join("mcp.json");
    let original = r#"{"mcpServers":{"example":{"command":"keep"}}}"#;
    fs::write(&pi_config, original).unwrap();

    let server = &mut workspace.library.servers[0];
    server.agents.insert("thinkrail".into());
    let id = server.id.clone();
    storage::save(&workspace.config.join(MCP_FILE), &workspace.library).unwrap();

    let snapshot = workspace.change(Action::Remove { server: id }).unwrap();
    assert!(snapshot.servers.is_empty());
    assert!(snapshot.issues.is_empty());
    assert!(snapshot.agents.iter().all(|agent| agent.id != "thinkrail"));
    assert_eq!(fs::read_to_string(pi_config).unwrap(), original);
}

#[test]
fn adopts_all_matching_sources_without_rewriting_agent_files() {
    let (root, codex_file, mut workspace) = fixture();
    let gemini_folder = root.path().join(".gemini");
    fs::create_dir(&gemini_folder).unwrap();
    let gemini_file = gemini_folder.join("settings.json");
    let original_codex = "[mcp_servers.example]\ncommand = 'keep'\n";
    let original_gemini = r#"{"mcpServers":{"example":{"command":"keep"}}}"#;
    let different_gemini = r#"{"mcpServers":{"example":{"command":"other"}}}"#;
    fs::write(&codex_file, original_codex).unwrap();
    fs::write(&gemini_file, different_gemini).unwrap();
    workspace
        .change(Action::Folder {
            agent: "gemini".into(),
            folder: Some(gemini_folder),
        })
        .unwrap();

    let adopt = || Action::Adopt {
        agents: vec!["codex".into(), "gemini".into()],
        key: "example".into(),
        expected: None,
    };
    assert!(workspace.change(adopt()).is_err());
    assert!(workspace.snapshot().servers.is_empty());
    assert!(workspace.applied.is_empty());
    assert_eq!(fs::read_to_string(&codex_file).unwrap(), original_codex);
    assert_eq!(fs::read_to_string(&gemini_file).unwrap(), different_gemini);

    fs::write(&gemini_file, original_gemini).unwrap();
    let stale = workspace.change(Action::Adopt {
        agents: vec!["codex".into(), "gemini".into()],
        key: "example".into(),
        expected: Some(Connection::Stdio {
            command: "outdated".into(),
            args: vec![],
        }),
    });
    assert!(matches!(stale, Err(error) if error.contains("changed after comparison")));
    assert!(workspace.snapshot().servers.is_empty());

    let snapshot = workspace.change(adopt()).unwrap();
    assert_eq!(snapshot.servers.len(), 1);
    let server = &snapshot.servers[0];
    assert_eq!(
        server.agents,
        BTreeSet::from(["codex".into(), "gemini".into()])
    );
    assert_eq!(fs::read_to_string(&codex_file).unwrap(), original_codex);
    assert_eq!(fs::read_to_string(&gemini_file).unwrap(), original_gemini);

    workspace
        .change(Action::Global {
            server: server.id.clone(),
            enabled: false,
        })
        .unwrap();
    assert!(!fs::read_to_string(&codex_file).unwrap().contains("example"));
    assert!(
        !fs::read_to_string(&gemini_file)
            .unwrap()
            .contains("example")
    );
}

#[test]
fn adopts_active_source_into_disabled_server_without_enabling_other_agents() {
    let (root, codex_file, mut workspace) = fixture();
    let gemini_folder = root.path().join(".gemini");
    fs::create_dir(&gemini_folder).unwrap();
    let gemini_file = gemini_folder.join("settings.json");
    let disabled_codex = "[mcp_servers.example]\ncommand = 'keep'\nenabled = false\n";
    let enabled_gemini = r#"{"mcpServers":{"example":{"command":"keep"}}}"#;
    fs::write(&codex_file, disabled_codex).unwrap();
    fs::write(&gemini_file, enabled_gemini).unwrap();

    let snapshot = workspace
        .change(Action::Adopt {
            agents: vec!["codex".into()],
            key: "example".into(),
            expected: None,
        })
        .unwrap();
    assert!(!snapshot.servers[0].enabled);
    assert!(workspace.refresh().unwrap().issues.is_empty());

    let snapshot = workspace
        .change(Action::Adopt {
            agents: vec!["gemini".into()],
            key: "example".into(),
            expected: None,
        })
        .unwrap();
    assert!(snapshot.servers[0].enabled);
    assert_eq!(
        snapshot.servers[0].agents,
        BTreeSet::from(["gemini".into()])
    );
    assert!(workspace.refresh().unwrap().issues.is_empty());
    assert_eq!(fs::read_to_string(&codex_file).unwrap(), disabled_codex);
    assert_eq!(fs::read_to_string(&gemini_file).unwrap(), enabled_gemini);
}

#[test]
fn edits_adopted_pi_connection_to_use_environment_headers() {
    let (root, _, mut workspace) = fixture();
    let folder = root.path().join(".pi/agent");
    fs::create_dir_all(&folder).unwrap();
    let config = folder.join("mcp.json");
    let original = r#"{"mcpServers":{"context7":{"url":"https://mcp.context7.com/mcp","exposure":"direct"},"neighbor":{"command":"keep"}}}"#;
    fs::write(&config, original).unwrap();
    let adopted = workspace
        .change(Action::Adopt {
            agents: vec!["pi".into()],
            key: "context7".into(),
            expected: None,
        })
        .unwrap();
    let connection: Connection = serde_json::from_value(json!({
        "type": "http",
        "url": "https://mcp.context7.com/mcp",
        "headers": {"CONTEXT7_API_KEY": {"env": "CONTEXT7_API_KEY"}}
    }))
    .unwrap();
    let snapshot = workspace
        .change(Action::Edit {
            server: adopted.servers[0].id.clone(),
            name: "Context7".into(),
            homepage: None,
            documentation: None,
            connection: connection.clone(),
        })
        .unwrap();
    assert!(snapshot.issues.is_empty());
    let adapter = adapters::get("pi").unwrap();
    let entries = adapter.read(&fs::read_to_string(config).unwrap()).unwrap();
    assert_eq!(
        entries["context7"]["headers"]["CONTEXT7_API_KEY"],
        "${CONTEXT7_API_KEY}"
    );
    assert_eq!(entries["context7"]["exposure"], "direct");
    assert_eq!(
        entries
            .get("neighbor")
            .expect("Edit lost the neighboring Pi server"),
        &json!({"command": "keep"})
    );
    assert_eq!(adapter.decode(&entries["context7"]), Some(connection));
}

#[test]
fn rejects_port_changes_when_adopted_codex_http_server_has_custom_headers() {
    let adapter = adapters::get("codex").unwrap();
    let original = json!({
        "type": "http",
        "url": "http://127.0.0.1:9876",
        "http_headers": {"X-Custom": "fixture"}
    });
    let connection = Connection::http("http://127.0.0.1:9877".into());
    assert!(
        edit_imported_connection(adapter, &original, &connection)
            .unwrap_err()
            .contains("additional settings")
    );
}

#[test]
fn edits_port_of_disabled_adopted_codex_http_server() {
    let (_root, file, mut workspace) = fixture();
    let original = "[mcp_servers.blender]\ntype = 'http'\nurl = 'http://127.0.0.1:9876'\nenabled = false\n\n[mcp_servers.other]\ncommand = 'keep'\n";
    fs::write(&file, original).unwrap();
    let adopted = workspace
        .change(Action::Adopt {
            agents: vec!["codex".into()],
            key: "blender".into(),
            expected: None,
        })
        .unwrap();
    let connection = Connection::http("http://127.0.0.1:9877".into());
    let updated = workspace
        .change(Action::Edit {
            server: adopted.servers[0].id.clone(),
            name: "Blender".into(),
            homepage: None,
            documentation: None,
            connection: connection.clone(),
        })
        .unwrap();
    assert!(!updated.servers[0].enabled);
    assert_eq!(updated.servers[0].connection, connection);
    assert_eq!(
        load_library(&workspace.config).unwrap().servers[0].connection,
        connection
    );
    let entries = adapters::get("codex")
        .unwrap()
        .read(&fs::read_to_string(file).unwrap())
        .unwrap();
    assert_eq!(Value::Object(entries), json!({"other":{"command":"keep"}}));
}

#[test]
fn edits_an_adopted_connection_and_preserves_other_entries_and_native_options() {
    let (_root, file, mut workspace) = fixture();
    fs::write(
        &file,
        "# keep this\nmodel = 'example'\n\n[mcp_servers.example]\ncommand = 'old'\nenv = { MODE = 'keep' }\n\n[mcp_servers.other]\ncommand = 'untouched'\n",
    )
    .unwrap();
    let snapshot = workspace
        .change(Action::Adopt {
            agents: vec!["codex".into()],
            key: "example".into(),
            expected: None,
        })
        .unwrap();
    let id = snapshot.servers[0].id.clone();
    let snapshot = workspace
        .change(Action::Edit {
            server: id.clone(),
            name: "new-display-name".into(),
            homepage: None,
            documentation: None,
            connection: Connection::Stdio {
                command: "new".into(),
                args: vec!["--flag".into()],
            },
        })
        .unwrap();
    assert!(snapshot.issues.is_empty());
    assert_eq!(snapshot.servers[0].name, "new-display-name");
    assert_eq!(snapshot.servers[0].key, "example");
    let source = fs::read_to_string(&file).unwrap();
    assert!(source.contains("# keep this"));
    assert!(source.contains("command = 'untouched'"));
    let adapter = adapters::get("codex").unwrap();
    let entries = adapter.read(&source).unwrap();
    assert_eq!(entries["example"]["command"], "new");
    assert_eq!(entries["example"]["args"], json!(["--flag"]));
    assert_eq!(entries["example"]["env"]["MODE"], "keep");

    assert!(
        workspace
            .change(Action::Edit {
                server: id,
                name: "new-display-name".into(),
                homepage: None,
                documentation: None,
                connection: Connection::http("https://example.test/mcp".into()),
            })
            .is_err()
    );
    assert_eq!(fs::read_to_string(file).unwrap(), source);
    assert!(workspace.refresh().unwrap().issues.is_empty());
}

#[test]
fn removes_confirmed_discoveries_without_changing_managed_or_neighbor_entries() {
    let (root, codex_file, mut workspace) = fixture();
    let gemini_folder = root.path().join(".gemini");
    let pi_folder = root.path().join(".pi/agent");
    fs::create_dir(&gemini_folder).unwrap();
    fs::create_dir_all(&pi_folder).unwrap();
    let gemini_file = gemini_folder.join("settings.json");
    let pi_file = pi_folder.join("mcp.json");
    let codex_source = "# keep\nmodel = 'keep'\n\n[mcp_servers.example]\ncommand = 'codex-copy'\n\n[mcp_servers.other]\ncommand = 'keep'\n";
    let gemini_source = r#"{"theme":"keep","mcpServers":{"example":{"command":"gemini-copy"},"other":{"command":"keep"}}}"#;
    let pi_source = r#"{"mcpServers":{"example":{"command":"managed-copy"}}}"#;
    fs::write(&codex_file, codex_source).unwrap();
    fs::write(&gemini_file, gemini_source).unwrap();
    fs::write(&pi_file, pi_source).unwrap();
    workspace
        .change(Action::Adopt {
            agents: vec!["pi".into()],
            key: "example".into(),
            expected: None,
        })
        .unwrap();

    let remove = |snapshot: &Snapshot| Action::RemoveDiscovered {
        key: "example".into(),
        targets: ["codex", "gemini"]
            .into_iter()
            .map(|id| {
                let agent = snapshot.agents.iter().find(|agent| agent.id == id).unwrap();
                let entry = agent
                    .discovered
                    .iter()
                    .find(|entry| entry.key == "example")
                    .unwrap();
                DiscoveredTarget {
                    agent: id.into(),
                    revision: entry.revision.clone(),
                }
            })
            .collect(),
    };
    let confirmed = workspace.snapshot();
    let changed = gemini_source.replace("gemini-copy", "changed-copy");
    fs::write(&gemini_file, &changed).unwrap();
    assert!(workspace.change(remove(&confirmed)).is_err());
    assert_eq!(fs::read_to_string(&codex_file).unwrap(), codex_source);
    assert_eq!(fs::read_to_string(&gemini_file).unwrap(), changed);

    let refreshed = workspace.refresh().unwrap();
    let snapshot = workspace.change(remove(&refreshed)).unwrap();
    assert_eq!(snapshot.servers.len(), 1);
    assert_eq!(fs::read_to_string(&pi_file).unwrap(), pi_source);
    let codex_result = fs::read_to_string(codex_file).unwrap();
    let gemini_result = fs::read_to_string(gemini_file).unwrap();
    assert_eq!(
        toml_edit::de::from_str::<serde_json::Value>(&codex_result).unwrap(),
        json!({"model":"keep","mcp_servers":{"other":{"command":"keep"}}})
    );
    assert!(codex_result.lines().any(|line| line == "# keep"));
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&gemini_result).unwrap(),
        json!({"theme":"keep","mcpServers":{"other":{"command":"keep"}}})
    );
}

#[test]
fn disabled_server_assignments_do_not_block_discovered_removal() {
    let (_root, file, mut workspace) = fixture();
    let original = "[mcp_servers.example]\ncommand = 'external'\n";
    fs::write(&file, original).unwrap();
    let added = workspace
        .change(Action::Add {
            key: Some("example".into()),
            disabled: true,
            name: "Example".into(),
            homepage: None,
            documentation: None,
            connection: Connection::Stdio {
                command: "managed".into(),
                args: Vec::new(),
            },
        })
        .unwrap();
    let assigned = workspace
        .change(Action::Assign {
            server: added.servers[0].id.clone(),
            agent: "codex".into(),
            enabled: true,
        })
        .unwrap();
    let discovery = &assigned
        .agents
        .iter()
        .find(|agent| agent.id == "codex")
        .unwrap()
        .discovered[0];
    assert!(discovery.removable);
    let remove = || Action::RemoveDiscovered {
        key: discovery.key.clone(),
        targets: vec![DiscoveredTarget {
            agent: "codex".into(),
            revision: discovery.revision.clone(),
        }],
    };
    let server = added.servers[0].id.clone();
    let set_global = |enabled| Action::Global {
        server: server.clone(),
        enabled,
    };
    workspace.change(set_global(true)).unwrap();
    let error = workspace
        .change(remove())
        .err()
        .expect("enabled assignment must be protected");
    assert!(error.contains("already managed"));
    assert_eq!(fs::read_to_string(&file).unwrap(), original);

    workspace.change(set_global(false)).unwrap();
    let removed = workspace.change(remove()).unwrap();
    assert!(!removed.servers[0].enabled);
    assert!(removed.servers[0].agents.contains("codex"));
    assert!(
        adapters::get("codex")
            .unwrap()
            .read(&fs::read_to_string(file).unwrap())
            .unwrap()
            .is_empty()
    );
}

#[cfg(target_os = "macos")]
#[test]
fn rescans_and_retries_after_second_discovery_file_cannot_be_written() {
    use std::os::unix::fs::PermissionsExt;

    let (root, codex_file, mut workspace) = fixture();
    let gemini_folder = root.path().join(".gemini");
    fs::create_dir(&gemini_folder).unwrap();
    let gemini_file = gemini_folder.join("settings.json");
    let codex_source =
        "[mcp_servers.example]\ncommand = 'codex-copy'\n[mcp_servers.other]\ncommand = 'keep'\n";
    let gemini_source = r#"{"theme":"keep","mcpServers":{"example":{"command":"gemini-copy"},"other":{"command":"keep"}}}"#;
    fs::write(&codex_file, codex_source).unwrap();
    fs::write(&gemini_file, gemini_source).unwrap();

    let removal = |snapshot: Snapshot| Action::RemoveDiscovered {
        key: "example".into(),
        targets: snapshot
            .agents
            .into_iter()
            .flat_map(|agent| {
                agent.discovered.into_iter().filter_map(move |entry| {
                    (entry.key == "example").then(|| DiscoveredTarget {
                        agent: agent.id.clone(),
                        revision: entry.revision,
                    })
                })
            })
            .collect(),
    };
    let action = removal(workspace.refresh().unwrap());
    let permissions = fs::metadata(&gemini_folder).unwrap().permissions();
    fs::set_permissions(&gemini_folder, fs::Permissions::from_mode(0o500)).unwrap();
    let result = workspace.change(action);
    fs::set_permissions(&gemini_folder, permissions).unwrap();
    let error = result.err().expect("Gemini's directory must deny writes");
    assert!(
        error.contains("Gemini CLI: removal stopped after updating 1 configuration files"),
        "{error}"
    );
    assert_eq!(fs::read_to_string(&gemini_file).unwrap(), gemini_source);
    let codex_after = fs::read_to_string(&codex_file).unwrap();
    assert_eq!(
        adapters::get("codex").unwrap().read(&codex_after).unwrap(),
        *json!({"other":{"command":"keep"}}).as_object().unwrap()
    );

    let mut reopened = Workspace::open(root.path().into(), root.path().join("patchbay")).unwrap();
    let retry = removal(reopened.snapshot());
    let Action::RemoveDiscovered { ref targets, .. } = retry else {
        unreachable!();
    };
    assert_eq!(targets.len(), 1);
    assert_eq!(targets[0].agent, "gemini");
    reopened.change(retry).unwrap();
    assert_eq!(fs::read_to_string(codex_file).unwrap(), codex_after);
    let gemini_after: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(gemini_file).unwrap()).unwrap();
    assert_eq!(
        gemini_after,
        json!({"theme":"keep","mcpServers":{"other":{"command":"keep"}}})
    );
}

#[test]
fn releases_a_managed_server_for_rediscovery_without_writing_agent_files() {
    let (root, file, mut workspace) = fixture();
    let original = "# keep\nmodel = 'example'\n\n[mcp_servers.example]\ncommand = 'keep'\n";
    fs::write(&file, original).unwrap();
    let adopt = || Action::Adopt {
        agents: vec!["codex".into()],
        key: "example".into(),
        expected: None,
    };
    let managed = workspace.change(adopt()).unwrap();
    assert!(managed.agents[0].discovered.is_empty());

    let server = managed.servers[0].id.clone();
    let released = workspace
        .change(Action::Release {
            server: server.clone(),
        })
        .unwrap();
    assert!(released.servers.is_empty());
    assert!(!workspace.applied.contains_key(&server));
    assert_eq!(released.agents[0].discovered[0].key, "example");
    assert!(released.agents[0].enabled);
    assert_eq!(fs::read_to_string(&file).unwrap(), original);

    let mut reopened = Workspace::open(root.path().into(), root.path().join("patchbay")).unwrap();
    assert!(reopened.snapshot().servers.is_empty());
    assert_eq!(reopened.change(adopt()).unwrap().servers.len(), 1);
    assert_eq!(fs::read_to_string(file).unwrap(), original);
}

#[test]
fn persists_section_preferences_and_imports_without_applying() {
    let (root, file, mut workspace) = fixture();
    let original = "# user configuration\n";
    fs::write(&file, original).unwrap();
    let before = workspace.snapshot();
    assert!(!before.sections.projects);
    assert!(before.sections.hooks);
    let legacy: super::super::Sections = serde_json::from_value(json!({"projects": true})).unwrap();
    assert!(legacy.hooks && legacy.projects);
    assert!(before.sections.catalog && before.sections.github && before.sections.official);
    workspace
        .change(Action::Sections {
            sections: super::super::Sections {
                hooks: false,
                projects: true,
                github: false,
                ..before.sections
            },
        })
        .unwrap();
    let snapshot = workspace
        .change(
            serde_json::from_value(json!({
                "type": "add",
                "disabled": true,
                "name": "notes",
                "description": "Search notes",
                "connection": { "type": "http", "url": "https://example.test/mcp" }
            }))
            .unwrap(),
        )
        .unwrap();

    assert!(!snapshot.servers[0].enabled);
    assert!(snapshot.servers[0].agents.is_empty());
    assert_eq!(fs::read_to_string(file).unwrap(), original);
    let reopened = Workspace::open(root.path().into(), root.path().join("patchbay"))
        .unwrap()
        .snapshot();
    assert!(!reopened.servers[0].enabled);
    assert!(!reopened.sections.hooks);
    assert!(reopened.sections.projects && !reopened.sections.github);
}

#[test]
fn applies_sse_by_server_key_without_writing_library_metadata_to_agents() {
    let (root, codex, mut workspace) = fixture();
    let gemini = root.path().join(".gemini");
    let claude = root.path().join(".claude");
    fs::create_dir(&gemini).unwrap();
    fs::create_dir(&claude).unwrap();
    for agent in ["codex", "claude_code", "gemini"] {
        workspace
            .change(Action::Manage {
                agent: agent.into(),
                enabled: true,
            })
            .unwrap();
    }
    let snapshot = workspace
        .change(
            serde_json::from_value(json!({
                "type": "add",
                "key": "news-feed",
                "name": "Лента новостей",
                "description": "",
                "homepage": "https://example.test/",
                "documentation": "https://example.test/docs",
                "connection": {"type":"sse", "url":"https://example.test/sse"}
            }))
            .unwrap(),
        )
        .unwrap();
    let server = snapshot.servers[0].id.clone();
    let assign = |agent: &str| Action::Assign {
        server: server.clone(),
        agent: agent.into(),
        enabled: true,
    };
    let before = saved_state(&workspace);
    assert!(workspace.change(assign("codex")).is_err());
    assert_eq!(saved_state(&workspace), before);
    assert!(workspace.snapshot().servers[0].agents.is_empty());
    assert!(!codex.exists());

    for (agent, path, expected) in [
        (
            "claude_code",
            root.path().join(".claude.json"),
            json!({"type":"sse", "url":"https://example.test/sse"}),
        ),
        (
            "gemini",
            gemini.join("settings.json"),
            json!({"url":"https://example.test/sse"}),
        ),
    ] {
        let original = r#"{"mcpServers":{"other":{"command":"keep"}},"setting":true}"#;
        fs::write(&path, original).unwrap();
        let updated = workspace.change(assign(agent)).unwrap();
        assert!(updated.issues.is_empty());
        let mut actual: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap();
        let value = actual["mcpServers"]
            .as_object_mut()
            .unwrap()
            .remove("news-feed")
            .unwrap();
        assert_eq!(value, expected);
        assert_eq!(
            actual,
            serde_json::from_str::<serde_json::Value>(original).unwrap()
        );
        assert_eq!(
            adapters::get(agent).unwrap().decode(&value),
            Some(updated.servers[0].connection.clone())
        );
    }
    let reopened = Workspace::open(root.path().into(), root.path().join("patchbay"))
        .unwrap()
        .snapshot();
    assert_eq!(reopened.servers[0].key, "news-feed");
    assert_eq!(reopened.servers[0].name, "Лента новостей");
    assert_eq!(reopened.servers[0].homepage, "https://example.test/");
    assert_eq!(
        reopened.servers[0].documentation,
        "https://example.test/docs"
    );
}

#[test]
fn shows_agent_folders_relative_to_home() {
    let home = Path::new("/Users/example");
    for (path, expected) in [
        ("/Users/example", "~"),
        ("/Users/example/.codex", "~/.codex"),
        ("/Users/another/agents", "~/../another/agents"),
        ("/Volumes/Data/agents", "~/../../Volumes/Data/agents"),
    ] {
        assert_eq!(home_relative(Path::new(path), home), Path::new(expected));
    }
}

#[test]
fn dashboard_counts_managed_hooks_for_current_scopes() {
    let (root, _, mut workspace) = fixture();
    let folder = root.path().join("work");
    fs::create_dir(&folder).unwrap();
    workspace
        .change(Action::SaveProject {
            id: None,
            name: "Work".into(),
            folder: folder.clone(),
        })
        .unwrap();
    let global_file = root
        .path()
        .canonicalize()
        .unwrap()
        .join(".codex/hooks.json");
    let local_file = folder.canonicalize().unwrap().join(".codex/hooks.json");
    fs::create_dir_all(local_file.parent().unwrap()).unwrap();
    fs::write(&global_file, r#"{"hooks":{"SessionStart":[{}]}}"#).unwrap();
    fs::write(&local_file, r#"{"hooks":{"SessionStart":[{}]}}"#).unwrap();
    let enabled = json!({"event": "SessionStart", "group": {}, "enabled": true});
    let disabled = json!({"event": "SessionStart", "group": {}, "enabled": false});
    storage::save(
        &workspace.config.join("hooks.json"),
        &json!({
            (global_file.to_string_lossy()): {"global": enabled, "missing": {"event": "SessionStart", "group": {"matcher":"missing"}, "enabled": true}},
            (local_file.to_string_lossy()): {
                "local": enabled, "disabled": disabled
            },
            "/removed/.codex/hooks.json": {"orphan": enabled}
        }),
    )
    .unwrap();
    let snapshot = serde_json::to_value(workspace.snapshot()).unwrap();
    let counts = &snapshot["hook_counts"];
    assert_eq!(counts["total"], 4);
    assert_eq!(counts["enabled"], 3);
    assert_eq!(
        counts["applied"],
        json!({"codex": {"global": 1, "local": 1}})
    );
    let project_id = snapshot["projects"][0]["id"].as_str().unwrap();
    assert_eq!(
        counts["projects"],
        json!({(project_id): [
            {"agent": "codex", "id": "disabled", "event": "SessionStart", "matcher": null, "enabled": false, "applied": false},
            {"agent": "codex", "id": "local", "event": "SessionStart", "matcher": null, "enabled": true, "applied": true}
        ]})
    );
}

#[test]
fn protects_managed_hooks_when_moving_or_removing_a_project() {
    let (root, _, mut workspace) = fixture();
    let folder = root.path().join("work");
    let destination = root.path().join("other");
    fs::create_dir(&folder).unwrap();
    fs::create_dir(&destination).unwrap();
    workspace
        .change(Action::SaveProject {
            id: None,
            name: "Work".into(),
            folder: folder.clone(),
        })
        .unwrap();
    let id = workspace.projects[0].id.clone();
    let hooks = workspace.config.join("hooks.json");
    let local_file = folder.canonicalize().unwrap().join(".codex/hooks.json");
    storage::save(
        &hooks,
        &json!({(local_file.to_string_lossy()): {
            "kept": {"event": "SessionStart", "group": {}, "enabled": false}
        }}),
    )
    .unwrap();
    let change_folder = || Action::SaveProject {
        id: Some(id.clone()),
        name: "Work".into(),
        folder: destination.clone(),
    };
    let remove = || Action::RemoveProject { id: id.clone() };
    assert!(
        workspace
            .change(change_folder())
            .err()
            .unwrap()
            .contains("managed hooks")
    );
    assert!(
        workspace
            .change(remove())
            .err()
            .unwrap()
            .contains("managed hooks")
    );
    assert_eq!(workspace.projects[0].folder, folder.canonicalize().unwrap());

    storage::save(&hooks, &json!({})).unwrap();
    workspace.change(change_folder()).unwrap();
    workspace.change(remove()).unwrap();
    assert!(workspace.projects.is_empty());
}

#[test]
fn imported_codex_stdio_drops_redundant_type_without_changing_native_fields() {
    let adapter = adapters::get("codex").unwrap();
    let entry = serde_json::json!({
        "type": "stdio",
        "command": "node",
        "args": ["server.js"],
        "cwd": "/workspace",
        "env": { "MODE": "test" },
    });
    let connection = adapter.decode(&entry).unwrap();
    let actual = edit_imported_connection(adapter, &entry, &connection).unwrap();
    let mut expected = entry;
    expected.as_object_mut().unwrap().remove("type");
    assert_eq!(actual, expected);
}

#[test]
fn applies_agent_override_and_removes_only_the_selected_assignment() {
    let (root, file, mut workspace) = fixture();
    let desktop = root.path().join("desktop");
    fs::create_dir(&desktop).unwrap();
    for (agent, folder) in [("claude_desktop", Some(desktop.clone())), ("codex", None)] {
        if let Some(folder) = folder {
            workspace
                .change(Action::Folder {
                    agent: agent.into(),
                    folder: Some(folder),
                })
                .unwrap();
        }
        workspace
            .change(Action::Manage {
                agent: agent.into(),
                enabled: true,
            })
            .unwrap();
    }
    let base = Connection::http("https://example.test/mcp".into());
    let server = workspace
        .change(Action::Add {
            key: Some("sample".into()),
            name: "Sample".into(),
            disabled: false,
            homepage: None,
            documentation: None,
            connection: base.clone(),
        })
        .unwrap()
        .servers
        .into_iter()
        .find(|item| item.key == "sample")
        .unwrap()
        .id;
    let assign = |agent: &str| Action::Assign {
        agent: agent.into(),
        server: server.clone(),
        enabled: true,
    };
    workspace.change(assign("codex")).unwrap();
    let codex = fs::read_to_string(&file).unwrap();
    let before = saved_state(&workspace);
    assert!(workspace.change(assign("claude_desktop")).is_err());
    assert_eq!(saved_state(&workspace), before);
    assert_eq!(fs::read_to_string(&file).unwrap(), codex);
    assert!(!desktop.join("claude_desktop_config.json").exists());
    let stdio = Connection::Stdio {
        command: "/usr/bin/true".into(),
        args: vec![],
    };
    workspace
        .change(Action::AgentConnection {
            server: server.clone(),
            agent: "claude_desktop".into(),
            connection: Some(stdio.clone()),
        })
        .unwrap();
    let desktop_config = desktop.join("claude_desktop_config.json");
    workspace.change(assign("claude_desktop")).unwrap();
    let adapter = adapters::get("claude_desktop").unwrap();
    let source = fs::read_to_string(&desktop_config).unwrap();
    let entries = adapter.read(&source).unwrap();
    assert_eq!(adapter.decode(&entries["sample"]), Some(stdio));
    assert_eq!(fs::read_to_string(&file).unwrap(), codex);

    let state = workspace
        .change(Action::Assign {
            server: server.clone(),
            agent: "claude_desktop".into(),
            enabled: false,
        })
        .unwrap();
    assert!(
        adapter
            .read(&fs::read_to_string(&desktop_config).unwrap())
            .unwrap()
            .is_empty()
    );
    assert_eq!(fs::read_to_string(&file).unwrap(), codex);
    let item = state.servers.iter().find(|item| item.id == server).unwrap();
    assert_eq!(item.connection, base);
    assert!(item.agents.contains("codex"));
    assert!(!item.agents.contains("claude_desktop"));
}

#[test]
fn bb_uses_only_the_project_file_for_stdio() {
    let (root, _, mut workspace) = fixture();
    let bb = root.path().join(".bb");
    fs::create_dir(&bb).unwrap();
    workspace
        .change(Action::Folder {
            agent: "bb".into(),
            folder: Some(bb.clone()),
        })
        .unwrap();
    workspace
        .change(Action::Manage {
            agent: "bb".into(),
            enabled: true,
        })
        .unwrap();
    let project = root.path().join("work");
    fs::create_dir(&project).unwrap();
    let project_file = project.join(".mcp.json");
    let existing = r#"{"mcpServers":{"neighbor":{"command":"neighbor"}},"setting":true}"#;
    fs::write(&project_file, existing).unwrap();
    workspace
        .change(Action::SaveProject {
            id: None,
            name: "Work".into(),
            folder: project,
        })
        .unwrap();
    let project = workspace.projects[0].id.clone();
    let server = workspace
        .change(Action::Add {
            key: Some("sample".into()),
            name: "Sample".into(),
            disabled: false,
            homepage: None,
            documentation: None,
            connection: Connection::Stdio {
                command: "/usr/bin/true".into(),
                args: vec![],
            },
        })
        .unwrap()
        .servers
        .into_iter()
        .find(|item| item.key == "sample")
        .unwrap()
        .id;
    let before = saved_state(&workspace);
    assert!(
        workspace
            .change(Action::Assign {
                server: server.clone(),
                agent: "bb".into(),
                enabled: true
            })
            .is_err()
    );
    assert_eq!(saved_state(&workspace), before);
    assert_eq!(fs::read_to_string(&project_file).unwrap(), existing);
    assert!(!bb.join(".mcp.json").exists());
    let assign = |enabled| Action::ProjectAssign {
        project: project.clone(),
        server: server.clone(),
        agent: "bb".into(),
        enabled,
    };
    workspace.change(assign(true)).unwrap();
    let actual: Value = storage::load(&project_file).unwrap();
    assert_eq!(actual["mcpServers"]["sample"]["command"], "/usr/bin/true");
    assert_eq!(actual["mcpServers"]["neighbor"]["command"], "neighbor");
    assert_eq!(actual["setting"], true);
    assert!(!bb.join(".mcp.json").exists());
    workspace.change(assign(false)).unwrap();
    assert_eq!(
        storage::load::<Value>(&project_file).unwrap(),
        serde_json::from_str::<Value>(existing).unwrap()
    );
}

#[test]
fn new_mcp_files_never_replace_a_concurrent_creation() {
    let (_root, file, _) = fixture();
    let expected = storage::read(&file).unwrap();
    assert!(expected.is_none());
    fs::write(&file, "model = 'external'").unwrap();
    assert!(resources::replace(&file, &expected, "other").is_err());
    assert!(storage::create_new(&file, "other").is_err());
    assert_eq!(fs::read_to_string(file).unwrap(), "model = 'external'");
}

#[cfg(unix)]
#[test]
fn retry_and_settings_preserve_unchanged_files() {
    use std::os::unix::fs::MetadataExt;
    let (_root, file, mut workspace) = fixture();
    let keys: Vec<_> = (0..100).map(|i| format!("server_{i}")).collect();
    let source: String = keys
        .iter()
        .map(|key| format!("[mcp_servers.{key}]\ncommand = '/usr/bin/true'\nargs = []\n"))
        .collect();
    fs::write(&file, &source).unwrap();
    let original_id = fs::metadata(&file).unwrap().ino();
    for key in keys {
        workspace.adopt(&["codex".into()], &key, None).unwrap();
    }
    storage::save(&workspace.config.join(MCP_FILE), &workspace.library).unwrap();
    storage::save(&workspace.config.join(SETTINGS_FILE), &workspace.local).unwrap();
    workspace.save_applied().unwrap();
    assert!(workspace.change(Action::Retry).unwrap().issues.is_empty());
    let paths = [MCP_FILE, SETTINGS_FILE, APPLIED_FILE].map(|name| workspace.config.join(name));
    let ids = || {
        paths
            .each_ref()
            .map(|path| fs::metadata(path).unwrap().ino())
    };
    let before = ids();
    assert!(workspace.change(Action::Retry).unwrap().issues.is_empty());
    assert_eq!(ids(), before);
    assert_eq!(workspace.snapshot().agents[0].applied, 100);
    workspace
        .change(Action::Settings {
            theme: "light".into(),
            locale: "uk".into(),
        })
        .unwrap();
    assert_eq!(ids()[0], before[0]);
    assert_eq!(ids()[2], before[2]);
    assert_ne!(ids()[1], before[1]);
    assert_eq!(fs::metadata(&file).unwrap().ino(), original_id);
    assert_eq!(fs::read_to_string(&file).unwrap(), source);
    let settings: Value = serde_json::from_slice(&fs::read(&paths[1]).unwrap()).unwrap();
    assert_eq!(settings["theme"], "light");
    assert_eq!(settings["locale"], "uk");
}

#[test]
fn retry_completes_an_interrupted_journal_entry_before_or_after_file_creation() {
    let (root, file, mut workspace) = fixture();
    let original = "[mcp_servers.tool]\ncommand = '/usr/bin/true'\nargs = []\n";
    fs::write(&file, original).unwrap();
    let snapshot = workspace
        .change(Action::Adopt {
            agents: vec!["codex".into()],
            key: "tool".into(),
            expected: None,
        })
        .unwrap();
    let id = &snapshot.servers[0].id;
    for created in [false, true] {
        // Simulate an interruption after writing the intent but before committing the final hash.
        let record = workspace
            .applied
            .get_mut(id)
            .unwrap()
            .get_mut("codex")
            .unwrap();
        record.previous = None;
        workspace.save_applied().unwrap();
        if !created {
            fs::remove_file(&file).unwrap();
        }
        workspace = Workspace::open(root.path().into(), root.path().join("patchbay")).unwrap();
        let result = workspace.change(Action::Retry).unwrap();
        assert!(result.issues.is_empty());
        assert_eq!(result.agents[0].applied, 1);
        let journal: AppliedMap = storage::load(&workspace.config.join(APPLIED_FILE)).unwrap();
        let saved = &journal[id]["codex"];
        assert!(saved.expected.is_some());
        assert_eq!(saved.previous, saved.expected);
    }
}

#[cfg(unix)]
#[test]
fn bb_gateway_manages_only_its_own_remote_http_connection() {
    use std::os::unix::fs::PermissionsExt;
    let (root, _, mut workspace) = fixture();
    let folder = root.path().join(".bb");
    fs::create_dir_all(folder.join("bin")).unwrap();
    let cli = folder.join("bin/bb");
    fs::write(
        &cli,
        r#"#!/bin/sh
set -eu
cd "$BB_DATA_DIR"
test "$1" = mcp-gateway
case "$2" in
list)
  printf '{"connections":['
  if test -f entry; then cat entry; fi
  printf ']}'
  ;;
add|update)
  if test "$2" = add; then
    test "$4" = --slug && test "$5" = test_bb && test "$8" = --json || exit 1
    url=$3
  else
    test "$3" = uid && test "$4" = --url || exit 1
    url=$5
  fi
  printf '{"id":"uid","slug":"test_bb","url":"%s","enabled":true}' "$url" > entry
  printf '{"connection":'
  cat entry
  printf '}'
  ;;
remove)
  test "$3" = uid
  mv entry removed
  printf '{"removed":"uid"}'
  ;;
*) exit 1;;
esac
"#,
    )
    .unwrap();
    fs::set_permissions(&cli, fs::Permissions::from_mode(0o700)).unwrap();
    workspace
        .change(Action::Manage {
            agent: "bb".into(),
            enabled: true,
        })
        .unwrap();
    let snapshot = workspace
        .change(Action::Add {
            key: Some("test-bb".into()),
            name: "Test bb".into(),
            homepage: None,
            documentation: None,
            disabled: false,
            connection: Connection::http("https://example.test/mcp".into()),
        })
        .unwrap();
    let server = snapshot.servers[0].id.clone();
    let assign = |enabled| Action::Assign {
        server: server.clone(),
        agent: "bb".into(),
        enabled,
    };
    assert!(workspace.change(assign(true)).unwrap().issues.is_empty());
    assert!(workspace.refresh().unwrap().issues.is_empty());
    let edit = |url: &str| Action::AgentConnection {
        server: server.clone(),
        agent: "bb".into(),
        connection: Some(Connection::http(url.into())),
    };
    let gateway_before = fs::read(folder.join("entry")).unwrap();
    let before = saved_state(&workspace);
    assert!(workspace.change(edit("http://127.0.0.1/mcp")).is_err());
    assert_eq!(saved_state(&workspace), before);
    assert_eq!(fs::read(folder.join("entry")).unwrap(), gateway_before);
    assert!(
        workspace
            .change(edit("https://other.test/mcp"))
            .unwrap()
            .issues
            .is_empty()
    );
    assert_eq!(
        workspace.agent_mcp_sections("bb").unwrap()[0].entries["test_bb"]["url"],
        "https://other.test/mcp"
    );
    let entry = folder.join("entry");
    let original = fs::read_to_string(&entry).unwrap();
    let external = original.replace("uid", "someone_else");
    fs::write(&entry, &external).unwrap();
    assert_eq!(workspace.change(assign(false)).unwrap().issues.len(), 1);
    assert_eq!(fs::read_to_string(&entry).unwrap(), external);
    fs::write(&entry, original).unwrap();
    assert!(workspace.change(Action::Retry).unwrap().issues.is_empty());
    assert!(!entry.exists());
    assert!(!folder.join(".mcp.json").exists());
}

#[test]
fn review_opencode_project_cannot_target_global_jsonc() {
    let (root, _, mut w) = fixture();
    let folder = root.path().join("global");
    fs::create_dir(&folder).unwrap();
    let file = folder.join("opencode.jsonc");
    fs::write(&file, "{/* keep */}").unwrap();
    w.change(Action::Folder {
        agent: "opencode".into(),
        folder: Some(folder.clone()),
    })
    .unwrap();
    w.change(Action::Manage {
        agent: "opencode".into(),
        enabled: true,
    })
    .unwrap();
    w.save_project(None, "Work".into(), folder).unwrap();
    let id = w.projects[0].id.clone();
    let server = w
        .change(Action::Add {
            key: None,
            name: "sample".into(),
            homepage: None,
            documentation: None,
            disabled: false,
            connection: Connection::http("https://example.test".into()),
        })
        .unwrap()
        .servers[0]
        .id
        .clone();
    let before = saved_state(&w);
    let result = w.assign_project(&id, &server, "opencode", true);
    assert_eq!(fs::read_to_string(file).unwrap(), "{/* keep */}");
    assert!(result.unwrap_err().contains("overlaps"));
    assert_eq!(before, saved_state(&w));
}

#[cfg(unix)]
#[test]
fn review_bb_startup_lists_once_and_refresh_retries_after_failure() {
    use std::os::unix::fs::PermissionsExt;
    let (root, _, mut w) = fixture();
    let folder = root.path().join(".bb");
    fs::create_dir_all(folder.join("bin")).unwrap();
    let cli = folder.join("bin/bb");
    fs::write(
        &cli,
        r#"#!/bin/sh
test "$2" = list || exit 2
echo call >> "$BB_DATA_DIR/calls"
test -f "$BB_DATA_DIR/ready" || exit 1
echo '{"connections":[]}'
"#,
    )
    .unwrap();
    fs::set_permissions(cli, fs::Permissions::from_mode(0o700)).unwrap();
    w.change(Action::Manage {
        agent: "bb".into(),
        enabled: true,
    })
    .unwrap();
    for key in ["first", "second"] {
        w.change(Action::Add {
            key: None,
            name: key.into(),
            homepage: None,
            documentation: None,
            disabled: false,
            connection: Connection::http(format!("https://{key}.test")),
        })
        .unwrap();
    }
    for server in &mut w.library.servers {
        server.agents.insert("bb".into());
    }
    storage::save(&w.config.join(MCP_FILE), &w.library).unwrap();
    let mut reopened = Workspace::open(root.path().into(), root.path().join("data")).unwrap();
    let first = reopened.refresh().unwrap();
    assert_eq!(first.issues.len(), 2);
    let calls = || {
        fs::read_to_string(folder.join("calls"))
            .unwrap()
            .lines()
            .count()
    };
    assert_eq!(calls(), 1);
    fs::write(folder.join("ready"), "").unwrap();
    let next = reopened.refresh().unwrap();
    assert_eq!(next.issues.len(), 2);
    assert!(next.issues.iter().all(|i| i.message.contains("pending")));
    assert_eq!(calls(), 2);
}

#[test]
fn review_release_pi_hook_without_extension_preserves_agent_files() {
    let (root, _, mut w) = fixture();
    let project = root.path().canonicalize().unwrap().join("work");
    fs::create_dir_all(project.join(".pi")).unwrap();
    w.save_project(None, "Work".into(), project.clone())
        .unwrap();
    let id = w.projects[0].id.clone();
    let path = project.join(".pi/hooks.json");
    fs::write(&path, "{ \"keep\": true }").unwrap();
    let store = w.config.join("hooks.json");
    let other = json!({"event":"Stop","group":{},"enabled":false});
    storage::save(
        &store,
        &json!({(path.to_str().unwrap()):{"one":other,"two":other}}),
    )
    .unwrap();
    assert!(w.remove_project(&id).unwrap_err().contains("hooks"));
    for hook in ["one", "two"] {
        let view = serde_json::to_value(w.refresh().unwrap()).unwrap();
        assert_eq!(view["hook_counts"]["projects"][&id][0]["id"], hook);
        w.change(
            serde_json::from_value(
                json!({"type":"release_project_hook","project":id,"agent":"pi","id":hook}),
            )
            .unwrap(),
        )
        .unwrap();
    }
    w.remove_project(&id).unwrap();
    assert_eq!(fs::read_to_string(path).unwrap(), "{ \"keep\": true }");
}

#[test]
fn audit_comment_edit() {
    let adapter = adapters::get("codex").unwrap();
    let source =
        "# user note\n[mcp_servers.tool]\ncommand='old' # local launcher\nargs=[]\nenabled=true\n";
    let updated = adapter
        .update(
            source,
            "tool",
            Some(json!({"command":"new","args":[],"enabled":true})),
        )
        .unwrap();
    assert!(updated.contains("# user note") && updated.contains("# local launcher"));
}

#[test]
fn review_batch_preview_is_private_rechecks_files_and_undoes_exactly() {
    let (_root, file, mut w) = fixture();
    let original = "# preserve\nmodel = 'user'\n";
    fs::write(&file, original).unwrap();
    w.change(Action::Manage {
        agent: "codex".into(),
        enabled: true,
    })
    .unwrap();
    for key in ["one", "two"] {
        w.change(serde_json::from_value(json!({"type":"add","key":key,"name":key,"connection":{"type":"stdio","command":"private-token","args":[]}})).unwrap()).unwrap();
    }
    let batch = || {
        serde_json::from_value(json!({"type":"batch","servers":w.library.servers.iter().map(|s|s.id.clone()).collect::<Vec<_>>(),"agent":"codex","enabled":true})).unwrap()
    };
    let actions = [batch(), batch()];
    let before = saved_state(&w);
    for (i, action) in actions.into_iter().enumerate() {
        let preview = w.preview(action).unwrap();
        assert!(
            !serde_json::to_string(&preview)
                .unwrap()
                .contains("private-token")
        );
        assert_eq!(saved_state(&w), before);
        assert_eq!(fs::read_to_string(&file).unwrap(), original);
        if i == 0 {
            fs::write(&file, "# external").unwrap();
            assert!(w.confirm(&preview.id).is_err());
            assert_eq!(saved_state(&w), before);
            assert_eq!(fs::read_to_string(&file).unwrap(), "# external");
            fs::write(&file, original).unwrap();
        } else {
            let state = w.confirm(&preview.id).unwrap();
            assert!(state.issues.is_empty());
            let contents = fs::read_to_string(&file).unwrap();
            assert!(contents.contains("one") && contents.contains("two"));
            let undo = w.preview(Action::Undo { id: preview.id }).unwrap();
            w.confirm(&undo.id).unwrap();
            assert_eq!(saved_state(&w), before);
            assert_eq!(fs::read_to_string(file.clone()).unwrap(), original);
        }
    }
}

#[test]
fn global_transport_contract() {
    let cases: Vec<(String, Connection, bool)> =
        serde_json::from_str(include_str!("../../../../tests/transport.json")).unwrap();
    for (id, connection, expected) in cases {
        assert_eq!(
            adapters::get(&id)
                .unwrap()
                .supports_global_connection(&connection),
            expected,
            "{id}: {connection:?}"
        );
    }
}

#[test]
fn profile_restores_assignments_and_conflicts_need_an_owned_entry() {
    use workflows::{ProfileMode, Resolution};
    let (_root, file, mut w) = fixture();
    let original = "[mcp_servers.review]\ncommand = 'original'\nargs = []\n";
    fs::write(&file, original).unwrap();
    let state = w
        .change(Action::Adopt {
            agents: vec!["codex".into()],
            key: "review".into(),
            expected: None,
        })
        .unwrap();
    let id = state.servers[0].id.clone();
    let profile = |mode| Action::Profile {
        name: "Work".into(),
        mode,
    };
    let resolve = |mode| Action::Resolve {
        server: id.clone(),
        agent: "codex".into(),
        mode,
    };
    let apply = |w: &mut Workspace, action| {
        let preview = w.preview(action).unwrap();
        w.confirm(&preview.id).unwrap()
    };
    apply(&mut w, profile(ProfileMode::Save));
    assert!(
        !storage::read(&w.config.join("profiles.json"))
            .unwrap()
            .unwrap()
            .contains("original")
    );
    apply(
        &mut w,
        Action::Global {
            server: id.clone(),
            enabled: false,
        },
    );
    assert!(!fs::read_to_string(&file).unwrap().contains("original"));
    assert!(apply(&mut w, profile(ProfileMode::Apply)).issues.is_empty());
    assert!(fs::read_to_string(&file).unwrap().contains("original"));
    let external = original.replace("original", "external");
    fs::write(&file, &external).unwrap();
    assert_eq!(w.refresh().unwrap().issues.len(), 1);
    assert!(
        apply(&mut w, resolve(Resolution::Restore))
            .issues
            .is_empty()
    );
    assert!(fs::read_to_string(&file).unwrap().contains("original"));
    fs::write(&file, &external).unwrap();
    assert!(
        apply(&mut w, resolve(Resolution::External))
            .issues
            .is_empty()
    );
    assert_eq!(fs::read_to_string(&file).unwrap(), external);
    assert_eq!(
        w.probe_connection(&id, Some("codex")).unwrap(),
        Connection::Stdio {
            command: "external".into(),
            args: vec![]
        }
    );
    assert!(w.probe_connection(&id, Some("unknown")).is_err());
    apply(&mut w, resolve(Resolution::Release));
    assert!(w.preview(resolve(Resolution::Restore)).is_err());
    assert_eq!(fs::read_to_string(&file).unwrap(), external);
}

#[test]
fn failed_batch_leaves_first_target_and_library_untouched() {
    let (_root, file, mut w) = fixture();
    w.change(Action::Manage {
        agent: "codex".into(),
        enabled: true,
    })
    .unwrap();
    let original = "[mcp_servers.foreign]\ncommand='other'\n";
    fs::write(&file, original).unwrap();
    let servers = ["first", "foreign"]
        .into_iter()
        .enumerate()
        .map(|(index, key)| Server {
            id: index.to_string(),
            name: key.into(),
            key: key.into(),
            homepage: String::new(),
            documentation: String::new(),
            connection: Connection::Stdio {
                command: "test".into(),
                args: vec![],
            },
            enabled: true,
            agents: BTreeSet::new(),
            agent_connections: BTreeMap::new(),
        })
        .collect();
    w.library.servers = servers;
    storage::save(&w.config.join(MCP_FILE), &w.library).unwrap();
    let before = saved_state(&w);
    let error = w
        .preview(Action::Batch {
            servers: BTreeSet::from(["0".into(), "1".into()]),
            agent: "codex".into(),
            enabled: true,
            from: None,
        })
        .err()
        .unwrap();
    assert!(error.contains("conflict"));
    assert_eq!(before, saved_state(&w));
    assert_eq!(fs::read_to_string(file).unwrap(), original);
}

#[test]
fn refresh_fifty_entries_detects_external_edits_on_the_next_scan() {
    let (_root, file, mut w) = fixture();
    let keys: Vec<_> = (0..50).map(|i| format!("server_{i}")).collect();
    let source: String = keys
        .iter()
        .map(|key| format!("[mcp_servers.{key}]\ncommand='original'\nargs=[]\n"))
        .collect();
    fs::write(&file, &source).unwrap();
    for key in keys {
        w.adopt(&["codex".into()], &key, None).unwrap();
    }
    storage::save(&w.config.join(MCP_FILE), &w.library).unwrap();
    storage::save(&w.config.join(SETTINGS_FILE), &w.local).unwrap();
    w.save_applied().unwrap();
    let view = w.refresh().unwrap();
    assert_eq!(
        view.agents
            .iter()
            .find(|a| a.id == "codex")
            .unwrap()
            .applied,
        50
    );
    fs::write(&file, source.replacen("original", "external", 1)).unwrap();
    assert_eq!(w.refresh().unwrap().issues.len(), 1);
}

#[test]
fn confirmation_does_not_recreate_a_removed_agent_folder() {
    let (_root, file, mut w) = fixture();
    w.change(Action::Manage {
        agent: "codex".into(),
        enabled: true,
    })
    .unwrap();
    let state=w.change(serde_json::from_value(json!({"type":"add","name":"review","connection":{"type":"stdio","command":"test","args":[]}})).unwrap()).unwrap();
    let plan = w
        .preview(Action::Assign {
            agent: "codex".into(),
            server: state.servers[0].id.clone(),
            enabled: true,
        })
        .unwrap();
    let before = saved_state(&w);
    fs::remove_dir(file.parent().unwrap()).unwrap();
    assert!(w.confirm(&plan.id).is_err());
    assert!(!file.parent().unwrap().exists());
    assert_eq!(before, saved_state(&w));
}
