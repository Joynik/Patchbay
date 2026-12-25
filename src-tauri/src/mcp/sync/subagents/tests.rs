use super::*;

fn definition() -> Definition {
    Definition {
        id: "test-reviewer".into(),
        name: "Review tests".into(),
        description: "Review a project test suite".into(),
        instructions: "Read existing tests.".into(),
        permissions: None,
        settings: Default::default(),
        profiles: Default::default(),
        color: Some("green".into()),
    }
}

fn fixture() -> (
    tempfile::TempDir,
    Workspace,
    PathBuf,
    PathBuf,
    Target,
    Target,
) {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().canonicalize().unwrap();
    let claude = home.join(".claude");
    let project = home.join("work");
    fs::create_dir(&claude).unwrap();
    fs::create_dir(&project).unwrap();
    let mut workspace = Workspace::open(home.clone(), home.join("data")).unwrap();
    workspace
        .local
        .agents
        .entry("claude_code".into())
        .or_default()
        .enabled = true;
    workspace
        .save_project(None, "Example".into(), project.clone())
        .unwrap();
    let global = Target {
        agent: "claude_code".into(),
        project: None,
    };
    let local = Target {
        project: Some(workspace.projects[0].id.clone()),
        ..global.clone()
    };
    (
        temp,
        workspace,
        claude.join("agents/test-reviewer.md"),
        project.join(".claude/agents/test-reviewer.md"),
        global,
        local,
    )
}

fn assign(workspace: &mut Workspace, target: Target, options: Option<Options>) {
    workspace
        .change_subagents(Action::Assign {
            id: definition().id,
            target,
            options,
        })
        .unwrap();
}

#[test]
fn updates_project_supplement_and_permissions_independently_of_global_switch() {
    let (_temp, mut workspace, global_file, local_file, global, local) = fixture();
    let mut definition = definition();
    workspace
        .change_subagents(Action::Save {
            previous: None,
            definition: definition.clone(),
        })
        .unwrap();
    assign(
        &mut workspace,
        global.clone(),
        Some(Options {
            supplement: String::new(),
            permissions: Some(vec!["read".into()]),
            ..Options::default()
        }),
    );
    assign(
        &mut workspace,
        local.clone(),
        Some(Options {
            supplement: "Use the project test runner.".into(),
            permissions: None,
            ..Options::default()
        }),
    );
    let first = fs::read_to_string(&local_file).unwrap();
    assert!(first.contains("Read existing tests.\n\nUse the project test runner."));
    assert!(first.contains("tools: [\"Read\"]"));
    assert!(
        fs::read_to_string(&global_file)
            .unwrap()
            .contains("color: \"green\"")
    );

    workspace
        .change_subagents(Action::Enable {
            id: definition.id.clone(),
            enabled: false,
        })
        .unwrap();
    assert!(!global_file.exists());
    assert_eq!(fs::read_to_string(&local_file).unwrap(), first);

    definition.instructions = "Review regression coverage.".into();
    workspace
        .change_subagents(Action::Save {
            previous: Some(definition.id.clone()),
            definition: definition.clone(),
        })
        .unwrap();
    assert!(
        fs::read_to_string(&local_file)
            .unwrap()
            .contains("Review regression coverage.\n\nUse the project test runner.")
    );
    workspace
        .change_subagents(Action::Enable {
            id: definition.id.clone(),
            enabled: true,
        })
        .unwrap();
    assign(&mut workspace, local, None);
    assert!(global_file.exists());
    assert!(!local_file.exists());

    let old_id = definition.id.clone();
    definition.id = "test-inspector".into();
    workspace
        .change_subagents(Action::Save {
            previous: Some(old_id),
            definition: definition.clone(),
        })
        .unwrap();
    assert!(!global_file.exists());
    let renamed = global_file.with_file_name("test-inspector.md");
    assert!(
        fs::read_to_string(&renamed)
            .unwrap()
            .contains("name: \"test-inspector\"")
    );
    workspace.reload().unwrap();
    assert!(workspace.subagents.entries.contains_key(&definition.id));
}

#[test]
fn adopts_supported_definition_without_rewriting_and_protects_external_changes() {
    let (_temp, mut workspace, global_file, local_file, global, local) = fixture();
    fs::create_dir_all(global_file.parent().unwrap()).unwrap();
    let raw = "---\nname: test-reviewer\ndescription: Review tests\ntools: [Read]\n---\nInspect the tests.\n";
    fs::write(&global_file, raw).unwrap();
    let discovered = workspace.subagent_discoveries();
    assert_eq!(discovered.len(), 1);
    assert_eq!(
        discovered[0].permissions.as_deref(),
        Some(["read".to_owned()].as_slice())
    );
    workspace
        .change_subagents(Action::Adopt {
            target: global,
            id: definition().id,
            revision: discovered[0].revision.clone(),
        })
        .unwrap();
    assert_eq!(fs::read_to_string(&global_file).unwrap(), raw);
    assert!(workspace.subagent_discoveries().is_empty());
    assign(&mut workspace, local, Some(Options::default()));
    let local_raw = fs::read_to_string(&local_file).unwrap();
    assert!(local_raw.contains("tools: [\"Read\"]"));
    fs::write(&global_file, format!("{raw}An external change.\n")).unwrap();
    assert!(
        workspace
            .change_subagents(Action::Remove {
                id: definition().id
            })
            .is_err()
    );
    assert!(
        fs::read_to_string(&global_file)
            .unwrap()
            .ends_with("An external change.\n")
    );
    assert_eq!(fs::read_to_string(&local_file).unwrap(), local_raw);
}

#[test]
fn every_adapter_can_export_and_read_a_basic_definition() {
    for name in [
        "codex",
        "claude_code",
        "opencode",
        "gemini",
        "antigravity",
        "oh_my_pi",
        "pi",
    ] {
        let adapter = adapters::get(name).unwrap();
        let definition = definition();
        let raw = (adapter.render)(&definition, &definition.instructions, None).unwrap();
        let (parsed, permissions) =
            adapters::parse(adapter, name, &definition.id, &raw).expect(name);
        assert_eq!(parsed.description, definition.description);
        assert_eq!(parsed.instructions, definition.instructions);
        assert!(permissions.is_none());
        if adapter.tool_agent.is_some() {
            let requested = vec!["read".into(), "search".into()];
            let raw =
                (adapter.render)(&definition, &definition.instructions, Some(&requested)).unwrap();
            let (_, permissions) =
                adapters::parse(adapter, name, &definition.id, &raw).expect(name);
            assert_eq!(permissions, Some(requested));
        }
    }
}

#[test]
fn refuses_existing_subagent_and_never_writes_through_a_project_symlink() {
    use std::os::unix::fs::symlink;

    let (_temp, mut workspace, global_file, local_file, global, local) = fixture();
    let definition = definition();
    workspace
        .change_subagents(Action::Save {
            previous: None,
            definition: definition.clone(),
        })
        .unwrap();
    let existing = "Manual file.";
    fs::create_dir_all(global_file.parent().unwrap()).unwrap();
    fs::write(&global_file, existing).unwrap();
    let make_assignment = |target| Action::Assign {
        id: definition.id.clone(),
        target,
        options: Some(Options::default()),
    };
    assert_eq!(
        workspace
            .change_subagents(make_assignment(global))
            .unwrap_err(),
        "Subagent file already exists"
    );
    assert_eq!(fs::read_to_string(&global_file).unwrap(), existing);

    let external = workspace.home.join("outside");
    fs::create_dir(&external).unwrap();
    symlink(&external, local_file.parent().unwrap().parent().unwrap()).unwrap();
    assert!(
        workspace
            .change_subagents(make_assignment(local))
            .unwrap_err()
            .contains("symbolic link")
    );
    assert!(fs::read_dir(external).unwrap().next().is_none());
    assert!(
        workspace.subagents.entries[&definition.id]
            .assignments
            .is_empty()
    );
}

#[test]
fn previews_unsupported_files_and_deletes_only_the_selected_revision() {
    let (_temp, mut workspace, global_file, local_file, global, _) = fixture();
    let raw = "---\nname: test-reviewer\ndescription: Review tests\ncustom_field: custom\n---\nInspect the tests.\n";
    for path in [&global_file, &local_file] {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, raw).unwrap();
    }
    let found = workspace
        .subagent_discoveries()
        .into_iter()
        .find(|item| item.target == global)
        .unwrap();
    assert!(found.definition.is_none());
    assert_eq!(found.raw, raw);
    assert_eq!(found.import_description.as_deref(), Some("Review tests"));
    assert_eq!(found.import_instructions, "Inspect the tests.");
    let delete = || Action::DeleteDiscovered {
        target: global.clone(),
        id: found.id.clone(),
        revision: found.revision.clone(),
    };
    fs::write(&global_file, "External edit").unwrap();
    assert!(workspace.change_subagents(delete()).is_err());
    assert_eq!(fs::read_to_string(&global_file).unwrap(), "External edit");
    fs::write(&global_file, raw).unwrap();
    workspace.change_subagents(delete()).unwrap();
    assert!(!global_file.exists());
    assert_eq!(fs::read_to_string(local_file).unwrap(), raw);
}

#[test]
fn uses_definition_permissions_for_new_assignments() {
    let (_temp, mut workspace, global_file, _, global, _) = fixture();
    let mut definition = definition();
    definition.permissions = Some(vec!["read".into()]);
    workspace
        .change_subagents(Action::Save {
            previous: None,
            definition,
        })
        .unwrap();
    assign(&mut workspace, global, Some(Options::default()));
    assert!(
        fs::read_to_string(global_file)
            .unwrap()
            .contains("tools: [\"Read\"]")
    );
}

#[test]
fn codex_assignment_keeps_features_without_a_tool_allowlist() {
    let (temp, mut workspace, _, _, _, _) = fixture();
    let codex = temp.path().canonicalize().unwrap().join(".codex");
    fs::create_dir(&codex).unwrap();
    workspace
        .local
        .agents
        .entry("codex".into())
        .or_default()
        .enabled = true;
    let mut definition = definition();
    definition.permissions = Some(vec!["tool:read".into(), "tool:grep".into()]);
    definition.profiles.insert(
        "codex".into(),
        serde_json::from_value(serde_json::json!({"features": {"shell_tool": false}})).unwrap(),
    );
    workspace
        .change_subagents(Action::Save {
            previous: None,
            definition,
        })
        .unwrap();
    let file = codex.join("agents/test-reviewer.toml");
    let preview = workspace
        .preview_global_subagent("test-reviewer", "codex".into())
        .unwrap();
    assert!(!file.exists());
    assign(
        &mut workspace,
        Target {
            agent: "codex".into(),
            project: None,
        },
        Some(Options::default()),
    );
    let raw = fs::read_to_string(file).unwrap();
    assert_eq!(preview, raw);
    let document = raw.parse::<toml_edit::DocumentMut>().unwrap();
    assert_eq!(document["features"]["shell_tool"].as_bool(), Some(false));
    assert!(!document.contains_key("tools"));
}

#[test]
fn orders_subagent_headers_and_puts_instructions_last() {
    let definition = definition();
    for (agent, settings, effort, extra, instructions) in [
        (
            "codex",
            serde_json::json!({"model": "codex-model", "effort": "high", "features": {"shell_tool": false}}),
            "model_reasoning_effort",
            "features",
            "developer_instructions",
        ),
        (
            "pi",
            serde_json::json!({"model": "pi-model", "effort": "high", "tools": ["read"]}),
            "thinking",
            "tools",
            "Read existing tests.",
        ),
    ] {
        let adapter = adapters::get(agent).unwrap();
        let settings = serde_json::from_value(settings).unwrap();
        let raw = adapters::render(
            adapter,
            &definition,
            &definition.instructions,
            None,
            &settings,
        )
        .unwrap();
        let actual: Vec<_> = ["name", "description", "model", effort, extra, instructions]
            .map(|field| raw.find(field).unwrap())
            .into();
        assert!(actual.windows(2).all(|pair| pair[0] < pair[1]), "{raw}");
        assert!(
            adapters::parse(adapter, agent, &definition.id, &raw).is_some(),
            "{raw}"
        );
    }
}

#[test]
fn excludes_primary_agents_from_discovery() {
    let adapter = adapters::get("opencode").unwrap();
    let primary = "---\nmode: primary\ndescription: Main agent\n---\nRespond to users.\n";
    assert!(adapters::import_fields(adapter, primary).is_none());
}

#[test]
fn templates_map_common_fields_and_preserve_native_tool_restrictions() {
    let mut definition = definition();
    definition
        .settings
        .insert("effort".into(), serde_json::json!("high"));
    definition
        .settings
        .insert("maxTurns".into(), serde_json::json!(7));
    definition
        .settings
        .insert("background".into(), serde_json::json!(false));
    let claude = adapters::get("claude_code").unwrap();
    let exact = serde_json::from_value(serde_json::json!({
        "model": "sonnet",
        "effort": "low",
        "permissionMode": "plan",
        "tools": ["Grep", "Skill"],
        "disallowedTools": ["Bash"]
    }))
    .unwrap();
    let generated = adapters::render(
        claude,
        &definition,
        &definition.instructions,
        Some(&["search".into()]),
        &exact,
    )
    .unwrap();
    assert!(generated.contains("background: false"));
    assert!(generated.contains("maxTurns: 7"));
    let (reloaded, permissions) =
        adapters::parse(claude, "claude_code", &definition.id, &generated).unwrap();
    assert_eq!(permissions.unwrap(), ["tool:grep", "tool:skill"]);
    assert!(!reloaded.profiles["claude_code"].contains_key("tools"));
    assert_eq!(reloaded.profiles["claude_code"]["effort"], "low");
    assert_eq!(
        reloaded.profiles["claude_code"]["disallowedTools"],
        serde_json::json!(["Bash"])
    );

    let codex = adapters::get("codex").unwrap();
    let generated = adapters::render(
        codex,
        &definition,
        &definition.instructions,
        None,
        &Default::default(),
    )
    .unwrap();
    assert!(generated.contains("model_reasoning_effort = \"high\""));
    assert!(!generated.contains("maxTurns"));
    assert!(!generated.contains("background"));
    assert!(adapters::parse(codex, "codex", &definition.id, &generated).is_some());
}

#[test]
fn universal_tools_use_native_names_and_preserve_custom_names() {
    let definition = definition();
    let permissions = ["tool:read", "tool:grep", "tool:mcp:docs/search"].map(str::to_owned);
    for (agent, read, grep, write) in [
        ("claude_code", "Read", "Grep", "Write"),
        ("pi", "read", "grep", "write"),
        ("oh_my_pi", "read", "grep", "write"),
        ("gemini", "read_file", "grep_search", "write_file"),
        ("antigravity", "read_file", "grep_search", "write_file"),
    ] {
        let adapter = adapters::get(agent).unwrap();
        let raw =
            (adapter.render)(&definition, &definition.instructions, Some(&permissions)).unwrap();
        for native in [read, grep, "mcp:docs/search"] {
            assert!(raw.contains(native), "{agent}: {native}");
        }
        let imported = adapters::import_permissions(adapter, &raw).unwrap();
        assert_eq!(imported, permissions, "{agent}");
        let raw = (adapter.render)(
            &definition,
            &definition.instructions,
            Some(&["tool:write".into()]),
        )
        .unwrap();
        assert!(raw.contains(write), "{agent}");
        let imported = adapters::import_permissions(adapter, &raw).unwrap();
        assert_eq!(
            (adapter.render)(&definition, &definition.instructions, Some(&imported)).unwrap(),
            raw,
            "{agent}"
        );
    }
    let opencode = adapters::get("opencode").unwrap();
    let raw = (opencode.render)(
        &definition,
        &definition.instructions,
        Some(&["tool:write".into(), "tool:edit".into()]),
    )
    .unwrap();
    let (_, _, settings) = adapters::import_fields(opencode, &raw).unwrap();
    assert_eq!(
        settings["permissions"],
        serde_json::json!([
            {"action":"*","resource":"*","effect":"deny"},
            {"action":"edit","resource":"*","effect":"ask"}
        ])
    );
    let antigravity = adapters::get("antigravity").unwrap();
    assert!(
        (antigravity.render)(
            &definition,
            &definition.instructions,
            Some(&["tool:git".into()])
        )
        .is_err()
    );
    let raw = (antigravity.render)(
        &definition,
        &definition.instructions,
        Some(&["search".into(), "edit".into()]),
    )
    .unwrap();
    assert!(!raw.contains("find_by_name") && !raw.contains("write_file"));
    for agent in crate::agents::definitions().unwrap() {
        crate::mcp::adapters::get(&agent.adapter).unwrap();
        let supports_tools = adapters::get(&agent.adapter)
            .is_some_and(|adapter| !adapter.available_tools().is_empty());
        assert_eq!(
            supports_tools,
            !matches!(
                agent.id.as_str(),
                "codex" | "claude_desktop" | "hermes" | "deepseek_harness" | "bb"
            ),
            "{}",
            agent.id
        );
    }
    assert!(!adapters::valid_permission("tool:git status"));
}

#[test]
fn per_agent_color_overrides_legacy_color_and_uses_the_native_format() {
    let definition = definition();
    for (agent, expected) in [("claude_code", "blue"), ("opencode", "#3b82f6")] {
        let adapter = adapters::get(agent).unwrap();
        let profile = serde_json::from_value(serde_json::json!({"color":"blue"})).unwrap();
        let rendered = adapters::render(
            adapter,
            &definition,
            &definition.instructions,
            None,
            &profile,
        )
        .unwrap();
        assert!(rendered.contains(&format!("color: \"{expected}\"")));
        let cleared = serde_json::from_value(serde_json::json!({"color":null})).unwrap();
        let rendered = adapters::render(
            adapter,
            &definition,
            &definition.instructions,
            None,
            &cleared,
        )
        .unwrap();
        assert!(!rendered.contains("color:"));
    }
}

#[test]
fn scoped_models_override_the_subagent_profile() {
    let (_temp, mut workspace, global_file, local_file, global, local) = fixture();
    let mut definition = definition();
    definition.profiles.insert(
        "claude_code".into(),
        serde_json::from_value(serde_json::json!({"model":"sonnet"})).unwrap(),
    );
    workspace
        .change_subagents(Action::Save {
            previous: None,
            definition,
        })
        .unwrap();
    assign(&mut workspace, global.clone(), Some(Options::default()));
    assign(&mut workspace, local.clone(), Some(Options::default()));
    assert!(
        fs::read_to_string(&global_file)
            .unwrap()
            .contains("model: \"sonnet\"")
    );
    assert!(
        fs::read_to_string(&local_file)
            .unwrap()
            .contains("model: \"sonnet\"")
    );
    assign(
        &mut workspace,
        local,
        Some(Options {
            settings: serde_json::from_value(serde_json::json!({"model":"opus"})).unwrap(),
            ..Options::default()
        }),
    );
    assert!(
        fs::read_to_string(&local_file)
            .unwrap()
            .contains("model: \"opus\"")
    );
    assert!(
        fs::read_to_string(&global_file)
            .unwrap()
            .contains("model: \"sonnet\"")
    );
}

#[test]
fn other_templates_round_trip_runtime_settings() {
    let definition = definition();
    let cases = [
        (
            "antigravity",
            serde_json::json!({"model":"flash","commandExecutionPolicy":"sandbox"}),
        ),
        (
            "gemini",
            serde_json::json!({"model":"inherit","maxTurns":12,"timeout":2}),
        ),
        (
            "oh_my_pi",
            serde_json::json!({"model":["openai/example","@smol"],"effort":"low","tools":[],"skills":["review*"],"memory":false,"mcp":["docs"]}),
        ),
        (
            "opencode",
            serde_json::json!({"model":"anthropic/example","modelVariant":"high","maxSteps":8,"permissions":[{"action":"shell","resource":"*","effect":"deny"}]}),
        ),
    ];
    for (agent, input) in cases {
        let adapter = adapters::get(agent).unwrap();
        let profile = serde_json::from_value(input.clone()).unwrap();
        let raw = adapters::render(
            adapter,
            &definition,
            &definition.instructions,
            None,
            &profile,
        )
        .unwrap();
        let (reloaded, _) = adapters::parse(adapter, agent, &definition.id, &raw).expect(agent);
        assert_eq!(
            serde_json::to_value(&reloaded.profiles[agent]).unwrap(),
            input
        );
    }
}

#[test]
fn pi_subagents_use_standard_paths_and_preserve_exact_tools() {
    let (temp, mut workspace, _, _, _, local) = fixture();
    let home = temp.path().canonicalize().unwrap();
    let pi_folder = home.join(".pi/agent");
    let agents = pi_folder.join("agents");
    fs::create_dir_all(&agents).unwrap();
    let chain = agents.join("review.chain.md");
    fs::write(&chain, "Unmanaged chain").unwrap();
    workspace.local.agents.insert(
        "pi".into(),
        super::super::super::AgentSettings {
            enabled: true,
            folder: Some(pi_folder),
        },
    );
    let global = Target {
        agent: "pi".into(),
        project: None,
    };
    let local = Target {
        project: local.project,
        ..global.clone()
    };
    let global_file = agents.join("test-reviewer.md");
    let local_file = home.join("work/.pi/agents/test-reviewer.md");
    let raw = "---\nname: test-reviewer\ndescription: Review\nmodel: anthropic/example\nthinking: high\nasync: false\ntools:\n  - grep\n  - mcp:docs/search\nexcludeTools: bash\nmaxSubagentDepth: 0\n---\nReview the tests.\n";
    fs::write(&global_file, raw).unwrap();
    let found = workspace.subagent_discoveries();
    assert_eq!(found.len(), 1);
    assert!(found[0].definition.is_some());
    workspace
        .change_subagents(Action::Adopt {
            target: global,
            id: definition().id,
            revision: found[0].revision.clone(),
        })
        .unwrap();
    assert_eq!(fs::read_to_string(&global_file).unwrap(), raw);
    assign(&mut workspace, local.clone(), Some(Options::default()));
    let rendered = fs::read_to_string(&local_file).unwrap();
    assert!(rendered.contains("tools: |-\n  grep, mcp:docs/search"));
    assert!(rendered.contains("excludeTools: |-\n  bash"));
    assert!(rendered.contains("model: |-\n  anthropic/example"));
    assert!(rendered.contains("async: false"));
    assert!(rendered.contains("maxSubagentDepth: 0"));
    assign(&mut workspace, local, None);
    assert!(!local_file.exists());
    assert_eq!(fs::read_to_string(&global_file).unwrap(), raw);
    assert_eq!(fs::read_to_string(chain).unwrap(), "Unmanaged chain");
}

#[test]
fn opencode_model_variant_round_trips_separately_from_model() {
    let adapter = adapters::get("opencode").unwrap();
    let raw = "---\nmode: subagent\nmodel: openai/gpt-6.1-sol#high\n---\n\nReview changes.\n";
    let (_, _, settings) = adapters::import_fields(adapter, raw).unwrap();
    assert_eq!(settings["model"], serde_json::json!("openai/gpt-6.1-sol"));
    assert_eq!(settings["modelVariant"], serde_json::json!("high"));
    let rendered =
        adapters::render(adapter, &definition(), "Review changes.", None, &settings).unwrap();
    assert!(rendered.contains("model: \"openai/gpt-6.1-sol#high\""));
    assert!(!rendered.contains("modelVariant:"));
}

#[test]
fn imports_claude_yaml_tools_and_preserves_custom_tool_names() {
    let adapter = adapters::get("claude_code").unwrap();
    let raw = "---\nname: reviewer\ndescription: Review\ntools:\n  - Read\n  - Grep\n  - Glob\n  - Bash\n  - Skill\n---\nReview changes.\n";
    let (_, permissions) = adapters::parse(adapter, "claude_code", "reviewer", raw).unwrap();
    let permissions = permissions.unwrap();
    for tool in ["read", "grep", "glob", "bash", "skill"] {
        assert!(permissions.contains(&format!("tool:{tool}")));
    }

    let raw = raw.replace("  - Skill\n", "  - Skill\n  - mcp__docs__search\n");
    let permissions = adapters::import_permissions(adapter, &raw).unwrap();
    assert_eq!(permissions.len(), 6);
    let (_, _, profile) = adapters::import_fields(adapter, &raw).unwrap();
    assert!(!profile.contains_key("tools"));
    assert!(permissions.contains(&"tool:mcp__docs__search".to_string()));
    assert!(permissions.contains(&"tool:skill".to_string()));
}

#[test]
fn rejects_malformed_native_settings_before_assignment() {
    use serde_json::json;
    for (agent, bad) in [
        ("gemini", json!({"temperature":-0.1})),
        ("gemini", json!({"temperature":2.1})),
        ("gemini", json!({"mcpServers":["docs"]})),
        ("antigravity", json!({"mcpServers":{"docs":{}}})),
        ("claude_code", json!({"mcpServers":{"docs":{}}})),
        ("claude_code", json!({"experimental":{"cacheTtl":"2h"}})),
        ("claude_code", json!({"autoCompactWindow":99999})),
        (
            "claude_code",
            json!({"hooks":{"Stop":[{"hooks":[{"type":"command"}]}]}}),
        ),
        ("codex", json!({"features":{"apps":true}})),
        ("codex", json!({"skills":"oops"})),
        ("opencode", json!({"request":[]})),
    ] {
        let adapter = adapters::get(agent).unwrap();
        assert!(
            templates::validate_profile(adapter.template, bad.as_object().unwrap()).is_err(),
            "{agent} {bad}"
        );
    }
}

#[test]
fn nested_subagent_settings_survive_native_files_and_clearing_tool_overrides() {
    use serde_json::json;
    let definition = definition();
    for (agent, settings) in [
        (
            "codex",
            json!({"features":{"shell_tool":false},"skills":{"config":[{"name":"review","enabled":false}]}}),
        ),
        (
            "gemini",
            json!({"temperature":0.25,"mcpServers":{"docs":{"httpUrl":"https://example.test"}}}),
        ),
        (
            "antigravity",
            json!({"mcpServers":[{"name":"docs","serverUrl":"https://example.test"}]}),
        ),
        (
            "claude_code",
            json!({"hooks":{"Stop":[{"hooks":[{"type":"command","command":"echo done"}]}]},"mcpServers":["docs"],"experimental":{"cacheTtl":"5m"},"autoCompactWindow":100000}),
        ),
    ] {
        let adapter = adapters::get(agent).unwrap();
        let mut profile = settings.as_object().unwrap().clone();
        let permissions = ["read".to_owned()];
        let inherited = adapter.tool_agent.map(|_| permissions.as_slice());
        if inherited.is_some() {
            profile.insert("tools".into(), json!(null));
        }
        let raw = adapters::render(
            adapter,
            &definition,
            &definition.instructions,
            inherited,
            &profile,
        )
        .unwrap();
        let (reloaded, tools) = adapters::parse(adapter, agent, &definition.id, &raw)
            .unwrap_or_else(|| panic!("{agent}: {raw}"));
        assert_eq!(tools.as_deref(), inherited);
        assert_eq!(&reloaded.profiles[agent], settings.as_object().unwrap());
    }
}

#[test]
fn pi_permissions_do_not_erase_the_tool_allowlist() {
    let adapter = adapters::get("pi").unwrap();
    let settings = serde_json::json!({"permissions":{"mode":"ask"}});
    let raw = adapters::render(
        adapter,
        &definition(),
        "Review",
        Some(&["read".to_owned()]),
        settings.as_object().unwrap(),
    )
    .unwrap();
    let (_, tools) = adapters::parse(adapter, "pi", "test-reviewer", &raw).unwrap();
    assert_eq!(tools.unwrap(), ["read"]);
}

#[test]
fn review_snapshot_only_exposes_global_discoveries() {
    let (_temp, w, global, local, _, _) = fixture();
    for path in [&global, &local] {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(
            path,
            "---\nname: test-reviewer\ndescription: Review tests\n---\nInspect the tests.\n",
        )
        .unwrap();
    }
    let found = w.subagent_view().discovered;
    assert_eq!(found.len(), 1);
    assert!(found[0].target.project.is_none());
    assert_eq!(found[0].raw, fs::read_to_string(global).unwrap());
}

#[test]
fn review_release_changed_project_subagent_keeps_global_assignment() {
    let (_temp, mut w, global_file, local_file, global, local) = fixture();
    w.change_subagents(Action::Save {
        previous: None,
        definition: definition(),
    })
    .unwrap();
    assign(&mut w, global, Some(Options::default()));
    assign(&mut w, local.clone(), Some(Options::default()));
    let before = fs::read(&global_file).unwrap();
    fs::write(&local_file, "edited externally").unwrap();
    let project = local.project.clone().unwrap();
    assert!(
        w.change_subagents(Action::Assign {
            id: definition().id,
            target: local.clone(),
            options: None
        })
        .is_err()
    );
    assert!(w.remove_project(&project).is_err());
    w.change_subagents(
        serde_json::from_value(
            serde_json::json!({"type":"release","target":local,"id":definition().id}),
        )
        .unwrap(),
    )
    .unwrap();
    w.reload().unwrap();
    w.remove_project(&project).unwrap();
    assert_eq!(fs::read_to_string(local_file).unwrap(), "edited externally");
    assert_eq!(fs::read(global_file).unwrap(), before);
    assert_eq!(w.subagents.entries[&definition().id].assignments.len(), 1);
}

#[test]
fn audit_large_subagent() {
    let (_temp, mut w, file, _, target, _) = fixture();
    let mut d = definition();
    d.instructions = "a".repeat(1048576);
    if w.change_subagents(Action::Save {
        previous: None,
        definition: d,
    })
    .is_err()
    {
        return;
    }
    if w.change_subagents(Action::Assign {
        id: definition().id,
        target,
        options: Some(Options::default()),
    })
    .is_err()
    {
        return;
    }
    w.change_subagents(Action::Remove {
        id: definition().id,
    })
    .unwrap();
    assert!(!file.exists());
}

#[test]
fn audit_scope_alias() {
    let (_temp, mut w, _, local_file, global, local) = fixture();
    let dir = local_file.parent().unwrap().parent().unwrap();
    fs::create_dir_all(dir).unwrap();
    w.local.agents.get_mut("claude_code").unwrap().folder = Some(dir.into());
    let real_global = w.subagent_path(&global, &definition().id).unwrap();
    assert_eq!(real_global, local_file);
    w.change_subagents(Action::Save {
        previous: None,
        definition: definition(),
    })
    .unwrap();
    let _ = w.change_subagents(Action::Assign {
        id: definition().id,
        target: local,
        options: Some(Options::default()),
    });
    assert!(
        !real_global.exists(),
        "Project-only assignment wrote a global subagent"
    );
}

#[test]
fn profile_preserves_local_assignments_and_preview_creates_no_directories() {
    use crate::mcp::sync::{Action as Change, workflows::ProfileMode};
    let (_temp, mut w, global_file, local_file, global, local) = fixture();
    storage::save(&w.config.join(SETTINGS_FILE), &w.local).unwrap();
    w.change_subagents(Action::Save {
        previous: None,
        definition: definition(),
    })
    .unwrap();
    let preview = w
        .preview(Change::Subagents {
            action: Action::Assign {
                id: definition().id,
                target: global,
                options: Some(Options::default()),
            },
        })
        .unwrap();
    assert!(!global_file.parent().unwrap().exists());
    w.confirm(&preview.id).unwrap();
    assign(&mut w, local, Some(Options::default()));
    let before = fs::read(&local_file).unwrap();
    let profile = |mode| Change::Profile {
        name: "Active".into(),
        mode,
    };
    let save = w.preview(profile(ProfileMode::Save)).unwrap();
    w.confirm(&save.id).unwrap();
    w.change_subagents(Action::Enable {
        id: definition().id,
        enabled: false,
    })
    .unwrap();
    assert!(!global_file.exists());
    let preview = w.preview(profile(ProfileMode::Apply)).unwrap();
    assert!(!global_file.exists());
    w.confirm(&preview.id).unwrap();
    assert!(global_file.is_file());
    assert_eq!(fs::read(local_file).unwrap(), before);
}
