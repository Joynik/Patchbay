use super::*;
use crate::mcp::adapters::{cst_value, json_document, parse_options};
use jsonc_parser::cst::CstRootNode;
use serde_json::json;
use std::{collections::BTreeSet, sync::Mutex};
use tauri::State;

#[derive(Deserialize, Serialize)]
struct Managed {
    event: String,
    group: Value,
    enabled: bool,
}

type ManagedHooks = BTreeMap<String, BTreeMap<String, Managed>>;

#[derive(Serialize)]
pub struct HookView {
    path: PathBuf,
    hidden: BTreeMap<String, Vec<bool>>,
    revision: String,
    managed: BTreeMap<String, Managed>,
    found: BTreeMap<String, Vec<Value>>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Edit {
    RemoveFound {
        event: String,
        group: Value,
    },
    Visibility {
        event: String,
        group: Value,
        hidden: bool,
    },
    Adopt {
        event: String,
        group: Value,
    },
    Save {
        id: Option<String>,
        #[serde(default)]
        disabled: bool,
        event: String,
        group: Value,
    },
    Enable {
        id: String,
        enabled: bool,
    },
    Remove {
        id: String,
    },
    Release {
        id: String,
    },
}

#[derive(Serialize)]
pub(in crate::mcp::sync) struct HookCounts {
    total: usize,
    enabled: usize,
    applied: BTreeMap<String, AppliedHookCounts>,
    projects: BTreeMap<String, Vec<ProjectHook>>,
}

#[derive(Serialize)]
struct ProjectHook {
    id: String,
    agent: String,
    event: String,
    matcher: Option<String>,
    enabled: bool,
    applied: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    unavailable: bool,
}

#[derive(Default, Serialize)]
struct AppliedHookCounts {
    global: usize,
    local: usize,
}

impl Workspace {
    fn project_hook_record(&self, folder: &Path, agent: &Definition) -> Option<PathBuf> {
        let paths = agent.hooks.as_ref()?;
        let path = folder.join(&paths.project);
        if self
            .folder(agent)
            .is_some_and(|global| global.join(&paths.global) == path)
        {
            return None;
        }
        Some(path)
    }

    pub(in crate::mcp::sync) fn release_project_hook(
        &self,
        project: &str,
        agent: &str,
        id: &str,
    ) -> Result<(), String> {
        let project = self
            .projects
            .iter()
            .find(|p| p.id == project)
            .ok_or("Unknown project")?;
        let path = self
            .project_hook_record(&project.folder, self.definition(agent)?)
            .ok_or("Unknown project hooks")?;
        let file = self.config.join("hooks.json");
        let mut store: ManagedHooks = storage::load(&file)?;
        let key = path.to_string_lossy();
        let groups = store.get_mut(key.as_ref()).ok_or("Unknown project hooks")?;
        groups.remove(id).ok_or("Unknown hook")?;
        if groups.is_empty() {
            store.remove(key.as_ref());
        }
        storage::save(&file, &store)
    }

    pub(in crate::mcp::sync) fn forget_project_hooks(&self, folder: &Path) -> Result<(), String> {
        let file = self.config.join("hooks.json");
        let mut store: ManagedHooks = storage::load(&file)?;
        let before = store.len();
        for path in self
            .definitions
            .iter()
            .filter_map(|agent| self.project_hook_record(folder, agent))
        {
            store.remove(path.to_string_lossy().as_ref());
        }
        if store.len() != before {
            storage::save(&file, &store)?;
        }
        Ok(())
    }

    pub(in crate::mcp::sync) fn check_project_hooks(&self, folder: &Path) -> Result<(), String> {
        let store: ManagedHooks = storage::load(&self.config.join("hooks.json"))?;
        let has_hooks = self
            .definitions
            .iter()
            .filter_map(|agent| self.project_hook_record(folder, agent))
            .any(|path| {
                store
                    .get(path.to_string_lossy().as_ref())
                    .is_some_and(|hooks| !hooks.is_empty())
            });
        if has_hooks {
            return Err("Remove or release the project's managed hooks first".into());
        }
        Ok(())
    }

    pub(in crate::mcp::sync) fn supports_hooks(&self, definition: &Definition) -> bool {
        definition.hooks.is_some()
            && (definition.id != "pi"
                || self
                    .folder(definition)
                    .is_some_and(|folder| pi_hooks_installed(&folder)))
    }

    pub(in crate::mcp::sync) fn hook_counts(&self) -> Option<HookCounts> {
        let store: ManagedHooks = storage::load(&self.config.join("hooks.json")).ok()?;
        let mut counts = HookCounts {
            total: 0,
            enabled: 0,
            applied: BTreeMap::new(),
            projects: BTreeMap::new(),
        };
        if store.is_empty() {
            return Some(counts);
        }
        let mut counted_paths = std::collections::BTreeSet::new();
        for definition in self
            .definitions
            .iter()
            .filter(|definition| definition.hooks.is_some())
        {
            for project in std::iter::once(None).chain(self.projects.iter().map(Some)) {
                if let Some(project) = project {
                    let Some(path) = self.project_hook_record(&project.folder, definition) else {
                        continue;
                    };
                    if !store.contains_key(path.to_string_lossy().as_ref()) {
                        continue;
                    }
                }
                let scope = project.map(|p| p.id.as_str());
                let (path, unavailable) = match self.hooks_path(&definition.id, scope) {
                    Ok(path) => (path, false),
                    Err(_) => {
                        // A missing extension or folder must not strand ownership records.
                        let Some(path) =
                            project.and_then(|p| self.project_hook_record(&p.folder, definition))
                        else {
                            continue;
                        };
                        (path, true)
                    }
                };
                let Some(hooks) = store.get(path.to_string_lossy().as_ref()) else {
                    continue;
                };
                if counted_paths.insert(path.clone()) {
                    counts.total += hooks.len();
                    counts.enabled += hooks.values().filter(|hook| hook.enabled).count();
                }
                let current = (!unavailable)
                    .then(|| file(&path).ok().flatten())
                    .flatten()
                    .and_then(|source| {
                        if definition.id == "pi" {
                            let config = serde_json::from_str::<Value>(&source).ok()?;
                            if config["disableAllHooks"] == true {
                                return None;
                            }
                        }
                        groups(&source).ok()
                    });
                for (id, hook) in hooks {
                    let applied = hook.enabled
                        && current.as_ref().is_some_and(|current| {
                            matches!(index(current, &hook.event, &hook.group), Ok(Some(_)))
                        });
                    if let Some(project) = scope {
                        counts
                            .projects
                            .entry(project.into())
                            .or_default()
                            .push(ProjectHook {
                                id: id.clone(),
                                agent: definition.id.clone(),
                                event: hook.event.clone(),
                                matcher: hook
                                    .group
                                    .get("matcher")
                                    .and_then(Value::as_str)
                                    .map(str::to_owned),
                                enabled: hook.enabled,
                                applied,
                                unavailable,
                            });
                    }
                    if applied {
                        let agent = counts.applied.entry(definition.id.clone()).or_default();
                        if scope.is_some() {
                            agent.local += 1;
                        } else {
                            agent.global += 1;
                        }
                    }
                }
            }
        }
        Some(counts)
    }

    fn hooks_path(&self, agent: &str, project: Option<&str>) -> Result<PathBuf, String> {
        let definition = self.definition(agent)?;
        if !self.supports_hooks(definition) {
            return Err("Unsupported configuration: hooks extension is unavailable".into());
        }
        let paths = definition
            .hooks
            .as_ref()
            .ok_or("Hooks are unsupported by this agent")?;
        if let Some(id) = project {
            let project = self
                .projects
                .iter()
                .find(|project| project.id == id)
                .ok_or("Unknown project")?;
            let root = project
                .folder
                .canonicalize()
                .map_err(|error| error.to_string())?;
            if root != project.folder || !root.is_dir() {
                return Err("Project folder is missing or has moved".into());
            }
            let path = root.join(&paths.project);
            let parent = path.parent().ok_or("Invalid file path")?;
            match fs::symlink_metadata(parent) {
                Ok(metadata) if !metadata.is_dir() => {
                    return Err("Expected a regular agent settings folder".into());
                }
                Ok(_) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.to_string()),
            }
            if self.hooks_path(agent, None).is_ok_and(|global| {
                global == path
                    || global
                        .canonicalize()
                        .is_ok_and(|global| path.canonicalize().is_ok_and(|local| local == global))
            }) {
                return Err("Project hooks share the global configuration path".into());
            }
            Ok(path)
        } else {
            let folder = self
                .folder(definition)
                .ok_or("Agent configuration folder was not found")?;
            Ok(folder.join(&paths.global))
        }
    }
}

fn pi_hooks_installed(folder: &Path) -> bool {
    const PACKAGE: &str = "pi-command-hooks";
    let read_json = |path: &Path| {
        storage::read(path)
            .ok()
            .flatten()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
    };
    let Some(settings) = read_json(&folder.join("settings.json")) else {
        return false;
    };
    let configured = settings["packages"].as_array().is_some_and(|packages| {
        packages.iter().any(|entry| {
            let source = entry.as_str().or_else(|| {
                // Filtered entries need Pi's own resource resolution.
                entry
                    .get("extensions")
                    .is_none()
                    .then(|| entry["source"].as_str())
                    .flatten()
            });
            source
                .and_then(|source| source.strip_prefix("npm:"))
                .is_some_and(|source| source.split('@').next() == Some(PACKAGE))
        })
    });
    let package = folder.join("npm/node_modules").join(PACKAGE);
    configured
        && read_json(&package.join("package.json"))
            .is_some_and(|manifest| manifest["name"] == PACKAGE)
}

const PI_EVENTS: &[&str] = &[
    "SessionStart",
    "SessionEnd",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "Stop",
    "PreCompact",
    "PostCompact",
];

// Match pi-command-hooks' toolCondition without trimming or interpreting the glob.
fn valid_pi_condition(rule: &str) -> bool {
    let name = match rule.split_once('(') {
        None => rule,
        Some((name, rest)) => {
            let Some(pattern) = rest.strip_suffix(')') else {
                return false;
            };
            if pattern.is_empty()
                || pattern.contains(['(', ')', '\r', '\n', '\u{2028}', '\u{2029}'])
            {
                return false;
            }
            name
        }
    };
    !name.is_empty()
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

fn validate_pi_group(event: &str, group: &Value) -> Result<(), String> {
    validate(event, group)?;
    let invalid = || format!("Invalid hook group for Pi: {event}");
    let fields = group.as_object().ok_or_else(invalid)?;
    let codex = group["compatibility"] == "codex";
    if !PI_EVENTS.contains(&event)
        || fields
            .keys()
            .any(|key| !matches!(key.as_str(), "hooks" | "matcher" | "compatibility"))
        || fields
            .get("compatibility")
            .is_some_and(|mode| !matches!(mode.as_str(), Some("claude" | "codex")))
        || (codex && event == "PostToolUseFailure")
    {
        return Err(invalid());
    }
    for handler in group["hooks"].as_array().ok_or_else(invalid)? {
        let fields = handler.as_object().ok_or_else(invalid)?;
        if handler["type"] != "command"
            || !handler["command"]
                .as_str()
                .is_some_and(|text| !text.trim().is_empty() && !text.contains('\0'))
            || fields.iter().any(|(key, value)| match key.as_str() {
                "type" | "command" => false,
                "args" => !value.as_array().is_some_and(|args| {
                    args.iter()
                        .all(|arg| arg.as_str().is_some_and(|s| !s.contains('\0')))
                }),
                "timeout" => !value
                    .as_f64()
                    .is_some_and(|seconds| (0.001..=600.0).contains(&seconds)),
                "onFailure" => {
                    value != "continue"
                        && (value != "block"
                            || !matches!(event, "PreToolUse" | "UserPromptSubmit" | "PreCompact"))
                }
                "if" => {
                    codex
                        || !matches!(event, "PreToolUse" | "PostToolUse" | "PostToolUseFailure")
                        || !value.as_str().is_some_and(valid_pi_condition)
                }
                "shell" => value != "bash",
                "statusMessage" | "commandWindows" => !value.is_string(),
                "additionalContextLimit" => !value.as_u64().is_some_and(|limit| limit > 0),
                "async" | "asyncRewake" | "once" => value.as_bool() != Some(false),
                _ => true,
            })
        {
            return Err(invalid());
        }
    }
    Ok(())
}

fn validate_pi_config(source: &str, project: bool) -> Result<(), String> {
    let root: Value =
        serde_json::from_str(source).map_err(|_| "Invalid JSON configuration for Pi hooks")?;
    let invalid = || "Invalid Pi hooks configuration".to_owned();
    let root = root.as_object().ok_or_else(invalid)?;
    if root.iter().any(|(key, value)| match key.as_str() {
        "$schema" | "description" => !value.is_string(),
        "version" => value.as_u64() != Some(1),
        "disableAllHooks" => !value.is_boolean(),
        "projectEnv" => {
            project
                || !value.as_array().is_some_and(|names| {
                    names.iter().all(|name| {
                        name.as_str().is_some_and(|name| {
                            let mut bytes = name.bytes();
                            bytes
                                .next()
                                .is_some_and(|first| first.is_ascii_alphabetic() || first == b'_')
                                && bytes.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
                        })
                    })
                })
        }
        "hooks" => !value.is_object(),
        _ => true,
    }) || (!root.contains_key("hooks")
        && root.get("disableAllHooks").and_then(Value::as_bool) != Some(true))
    {
        return Err(invalid());
    }
    for (event, groups) in groups(source)? {
        if !PI_EVENTS.contains(&event.as_str()) {
            return Err(invalid());
        }
        for group in groups {
            validate_pi_group(&event, &group)?;
        }
    }
    Ok(())
}

fn groups(source: &str) -> Result<BTreeMap<String, Vec<Value>>, String> {
    match json_document(source)?.remove("hooks") {
        None => Ok(BTreeMap::new()),
        Some(hooks) => {
            serde_json::from_value(hooks).map_err(|_| "Invalid hooks configuration".into())
        }
    }
}

fn index(
    groups: &BTreeMap<String, Vec<Value>>,
    event: &str,
    group: &Value,
) -> Result<Option<usize>, String> {
    let mut matches = groups
        .get(event)
        .into_iter()
        .flatten()
        .enumerate()
        .filter(|(_, value)| *value == group);
    let first = matches.next().map(|(index, _)| index);
    if matches.next().is_some() {
        return Err("Duplicate hook groups cannot be edited safely".into());
    }
    Ok(first)
}

fn patch(
    source: &str,
    event: &str,
    position: Option<usize>,
    group: Option<Value>,
) -> Result<String, String> {
    let root = CstRootNode::parse(
        if source.is_empty() { "{}\n" } else { source },
        &parse_options(),
    )
    .map_err(|error| error.to_string())?;
    let array = root
        .object_value()
        .and_then(|object| object.object_value_or_create("hooks"))
        .and_then(|hooks| hooks.array_value_or_create(event))
        .ok_or("Invalid hooks configuration")?;
    match (position, group) {
        (Some(position), group) => {
            let node = array
                .elements()
                .into_iter()
                .nth(position)
                .and_then(|node| node.as_object())
                .ok_or("Hook was changed on disk")?;
            if let Some(group) = group {
                node.replace_with(cst_value(group))
                    .ok_or("Could not update hook group")?;
            } else {
                node.remove();
            }
        }
        (None, Some(group)) => {
            array.append(cst_value(group));
        }
        (None, None) => {}
    }
    Ok(root.to_string())
}

pub(in crate::mcp::sync) fn validate(event: &str, group: &Value) -> Result<(), String> {
    if event.is_empty()
        || !event.chars().all(|part| part.is_ascii_alphanumeric())
        || !group
            .get("hooks")
            .and_then(Value::as_array)
            .is_some_and(|handlers| {
                !handlers.is_empty()
                    && handlers.iter().all(|handler| {
                        let present = |field: &str| {
                            handler
                                .get(field)
                                .and_then(Value::as_str)
                                .is_some_and(|text| !text.trim().is_empty())
                        };
                        match handler.get("type").and_then(Value::as_str) {
                            Some("command") => present("command"),
                            Some("prompt" | "agent") => present("prompt"),
                            Some("http") => present("url"),
                            Some("mcp_tool") => {
                                present("server")
                                    && present("tool")
                                    && handler.get("input").is_none_or(Value::is_object)
                            }
                            _ => present("type"),
                        }
                    })
            })
        || group
            .get("matcher")
            .is_some_and(|matcher| !matcher.is_string())
    {
        return Err("Invalid hook group: provide an event and at least one typed handler".into());
    }
    Ok(())
}

fn validate_handlers(agent: &str, event: &str, group: &Value) -> Result<(), String> {
    validate(event, group)?;
    for handler in group["hooks"].as_array().ok_or("Invalid hook group")? {
        let kind = handler["type"].as_str().ok_or("Invalid hook handler")?;
        if (agent == "gemini" && kind != "command")
            || (agent == "codex" && !matches!(kind, "command" | "mcp_tool"))
        {
            return Err(format!(
                "Invalid hook group: {agent} does not support {kind}"
            ));
        }
        if agent == "claude_code"
            && kind == "mcp_tool"
            && handler
                .get("onFailure")
                .is_some_and(|policy| !matches!(policy.as_str(), Some("continue" | "block")))
        {
            return Err("Invalid hook group: mcp_tool onFailure must be continue or block".into());
        }
    }
    Ok(())
}

fn revision(path: &Path, source: &Option<String>, managed: &BTreeMap<String, Managed>) -> String {
    storage::fingerprint(&json!([path, source, managed]))
}

type HiddenHooks = BTreeMap<PathBuf, BTreeSet<String>>;

fn hidden_key(event: &str, group: &Value) -> String {
    storage::fingerprint(&json!([event, group]))
}

fn display_view(
    mut view: HookView,
    workspace: &Workspace,
    project: Option<&str>,
) -> Result<HookView, String> {
    view.path = if let Some(project) = project {
        let root = workspace
            .projects
            .iter()
            .find(|item| item.id == project)
            .ok_or("Unknown project")?
            .folder
            .canonicalize()
            .map_err(|error| error.to_string())?;
        view.path
            .strip_prefix(root)
            .map_err(|error| error.to_string())?
            .to_owned()
    } else {
        home_relative(&view.path, &workspace.home)
    };
    Ok(view)
}

fn view(path: PathBuf, store_path: &Path) -> Result<HookView, String> {
    let source = file(&path)?;
    let mut found = groups(source.as_deref().unwrap_or_default())?;
    let mut store: ManagedHooks = storage::load(store_path)?;
    let managed = store
        .remove(&path.to_string_lossy().to_string())
        .unwrap_or_default();
    for hook in managed.values().filter(|hook| hook.enabled) {
        if let Some(values) = found.get_mut(&hook.event) {
            values.retain(|group| group != &hook.group);
        }
    }
    let hidden: HiddenHooks = storage::load(&store_path.with_file_name("hidden-hooks.json"))?;
    Ok(HookView {
        hidden: found
            .iter()
            .map(|(event, groups)| {
                let flags = groups
                    .iter()
                    .map(|group| {
                        hidden
                            .get(&path)
                            .is_some_and(|keys| keys.contains(&hidden_key(event, group)))
                    })
                    .collect();
                (event.clone(), flags)
            })
            .collect(),
        revision: revision(&path, &source, &managed),
        path,
        managed,
        found,
    })
}

fn edit_config(
    path: PathBuf,
    store_path: &Path,
    expected: &str,
    action: Edit,
    pi: Option<bool>,
) -> Result<HookView, String> {
    let source = file(&path)?;
    let raw = source.as_deref().unwrap_or_default();
    let entries = groups(raw)?;
    if let Some(project) = pi {
        if source.is_some() {
            validate_pi_config(raw, project)?;
        }
        if let Edit::Save { event, group, .. } | Edit::Adopt { event, group } = &action {
            validate_pi_group(event, group)?;
        }
    }
    let mut store: ManagedHooks = storage::load(store_path)?;
    let managed = store.entry(path.to_string_lossy().to_string()).or_default();
    if revision(&path, &source, managed) != expected {
        return Err("Configuration changed on disk. Reload and try again.".into());
    }

    let hidden_path = store_path.with_file_name("hidden-hooks.json");
    let mut preferences: HiddenHooks = storage::load(&hidden_path)?;
    let mut changed = None;
    match action {
        Edit::RemoveFound { event, group } => {
            if managed
                .values()
                .any(|hook| hook.event == event && hook.group == group)
            {
                return Err("Hook was changed on disk or is already managed".into());
            }
            let position = index(&entries, &event, &group)?.ok_or("Hook was changed on disk")?;
            changed = Some(patch(raw, &event, Some(position), None)?);
        }
        Edit::Visibility {
            event,
            group,
            hidden,
        } => {
            if !entries
                .get(&event)
                .is_some_and(|groups| groups.contains(&group))
            {
                return Err("Hook was changed on disk".into());
            }
            let key = hidden_key(&event, &group);
            if hidden {
                preferences.entry(path.clone()).or_default().insert(key);
            } else if let Some(keys) = preferences.get_mut(&path) {
                keys.remove(&key);
                if keys.is_empty() {
                    preferences.remove(&path);
                }
            }
            storage::save(&hidden_path, &preferences)?;
            return view(path, store_path);
        }
        Edit::Adopt { event, group } => {
            validate(&event, &group)?;
            if index(&entries, &event, &group)?.is_none()
                || managed
                    .values()
                    .any(|hook| hook.event == event && hook.group == group)
            {
                return Err("Hook was changed on disk or is already managed".into());
            }
            managed.insert(
                uuid::Uuid::new_v4().to_string(),
                Managed {
                    event,
                    group,
                    enabled: true,
                },
            );
        }
        Edit::Save {
            id,
            disabled,
            event,
            group,
        } => {
            validate(&event, &group)?;
            let mut enabled = !disabled;
            let id = if let Some(id) = id {
                let old = managed.get(&id).ok_or("Unknown hook")?;
                enabled = old.enabled;
                if old.event == event && old.group == group {
                    return view(path, store_path);
                }
                if enabled {
                    let position = index(&entries, &old.event, &old.group)?
                        .ok_or("Hook was changed on disk")?;
                    if event == old.event {
                        changed = Some(patch(raw, &event, Some(position), Some(group.clone()))?);
                    } else {
                        changed = Some(patch(raw, &old.event, Some(position), None)?);
                    }
                }
                id
            } else {
                uuid::Uuid::new_v4().to_string()
            };
            if index(&entries, &event, &group)?.is_some()
                || managed
                    .iter()
                    .any(|(other, hook)| *other != id && hook.event == event && hook.group == group)
            {
                return Err("A matching hook group already exists".into());
            }
            if enabled && managed.get(&id).is_none_or(|old| old.event != event) {
                changed = Some(patch(
                    changed.as_deref().unwrap_or(raw),
                    &event,
                    None,
                    Some(group.clone()),
                )?);
            }
            managed.insert(
                id,
                Managed {
                    event,
                    group,
                    enabled,
                },
            );
        }
        Edit::Enable { id, enabled } => {
            let hook = managed.get_mut(&id).ok_or("Unknown hook")?;
            if hook.enabled == enabled {
                return view(path, store_path);
            }
            let position = index(&entries, &hook.event, &hook.group)?;
            if position.is_some() == enabled {
                return Err("Hook was changed on disk".into());
            }
            changed = Some(patch(
                raw,
                &hook.event,
                position,
                enabled.then(|| hook.group.clone()),
            )?);
            hook.enabled = enabled;
        }
        Edit::Remove { id } => {
            let hook = managed.remove(&id).ok_or("Unknown hook")?;
            if hook.enabled {
                let position =
                    index(&entries, &hook.event, &hook.group)?.ok_or("Hook was changed on disk")?;
                changed = Some(patch(raw, &hook.event, Some(position), None)?);
            }
        }
        Edit::Release { id } => {
            managed.remove(&id).ok_or("Unknown hook")?;
        }
    }

    if let Some(ref content) = changed {
        groups(content)?;
        if let Some(project) = pi {
            validate_pi_config(content, project)?;
        }
        let parent = path.parent().ok_or("Invalid file path")?;
        if !parent.exists() {
            fs::create_dir(parent).map_err(|error| error.to_string())?;
        }
        replace(&path, &source, content)?;
    }
    if let Err(error) = storage::save(store_path, &store) {
        if let Some(content) = changed {
            let expected = Some(content);
            let rollback = match source {
                Some(source) => replace(&path, &expected, &source),
                None if file(&path)? == expected => {
                    fs::remove_file(&path).map_err(|error| error.to_string())
                }
                None => Err("Hook configuration changed during rollback".into()),
            };
            rollback
                .map_err(|reason| format!("Could not save hook ownership: {error}; {reason}"))?;
        }
        return Err(error);
    }
    view(path, store_path)
}

#[tauri::command]
pub fn read_hooks(
    workspace: State<'_, Mutex<Workspace>>,
    agent: String,
    project: Option<String>,
) -> Result<HookView, String> {
    let workspace = workspace.lock().map_err(|error| error.to_string())?;
    let result = (|| {
        let view = view(
            workspace.hooks_path(&agent, project.as_deref())?,
            &workspace.config.join("hooks.json"),
        )?;
        display_view(view, &workspace, project.as_deref())
    })();
    workspace.report_error("Hook configuration could not be read", result)
}

#[tauri::command]
pub fn edit_hooks(
    workspace: State<'_, Mutex<Workspace>>,
    agent: String,
    project: Option<String>,
    revision: String,
    action: Edit,
) -> Result<HookView, String> {
    let workspace = workspace.lock().map_err(|error| error.to_string())?;
    let result = (|| {
        if let Edit::Save { event, group, .. } = &action {
            validate_handlers(&agent, event, group)?;
        }
        let view = edit_config(
            workspace.hooks_path(&agent, project.as_deref())?,
            &workspace.config.join("hooks.json"),
            &revision,
            action,
            (agent == "pi").then_some(project.is_some()),
        )?;
        display_view(view, &workspace, project.as_deref())
    })();
    workspace.report_error("Hook configuration change failed", result)
}

#[cfg(test)]
fn edit(path: PathBuf, store: &Path, expected: &str, action: Edit) -> Result<HookView, String> {
    edit_config(path, store, expected, action, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_mcp_tool_preserves_input_templates_and_other_settings() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let store = dir.path().join("managed.json");
        fs::write(&path, r#"{"permissions":{"allow":["Read"]}}"#).unwrap();
        let group = json!({"matcher":"Write|Edit","hooks":[{
            "type":"mcp_tool","server":"plugin:review:tools","tool":"scan",
            "input":{"path":"${tool_input.file_path}"},"onFailure":"block"
        }]});
        let event = "PostToolUse";
        validate_handlers("claude_code", event, &group).unwrap();
        let revision = view(path.clone(), &store).unwrap().revision;
        edit(
            path.clone(),
            &store,
            &revision,
            Edit::Save {
                id: None,
                disabled: false,
                event: event.into(),
                group: group.clone(),
            },
        )
        .unwrap();
        let saved: Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
        assert_eq!(saved["hooks"]["PostToolUse"], json!([group]));
        assert_eq!(saved["permissions"], json!({"allow":["Read"]}));
    }

    #[test]
    fn claude_mcp_tool_accepts_optional_input_and_checks_failure_policy() {
        let mut group = json!({"hooks":[{"type":"mcp_tool","server":"docs","tool":"lookup"}]});
        let check = |group: &Value| validate_handlers("claude_code", "PreToolUse", group);
        check(&group).unwrap();
        group["hooks"][0]["onFailure"] = json!("continue");
        check(&group).unwrap();
        group["hooks"][0]["onFailure"] = json!("ignore");
        assert!(check(&group).is_err());
    }

    #[test]
    fn checks_agent_specific_handlers() {
        let group =
            json!({"hooks":[{"type":"mcp_tool","server":"docs","tool":"check","input":{}}]});
        assert!(validate_handlers("codex", "PreToolUse", &group).is_ok());
        assert!(validate_handlers("gemini", "BeforeTool", &group).is_err());
        assert!(
            validate_handlers(
                "codex",
                "Stop",
                &json!({"hooks":[{"type":"prompt","prompt":"check"}]})
            )
            .is_err()
        );
    }

    fn check_pi_save(handler: Value, accepted: bool, project: bool) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("hooks.json");
        let store = dir.path().join("managed.json");
        let original = r#"{"version":1,"hooks":{}}"#;
        fs::write(&path, original).unwrap();
        fs::write(&store, "{}\n").unwrap();
        let group = json!({"hooks":[handler]});
        let revision = view(path.clone(), &store).unwrap().revision;
        let action = Edit::Save {
            id: None,
            disabled: false,
            event: "PreToolUse".into(),
            group: group.clone(),
        };
        let result = edit_config(path.clone(), &store, &revision, action, Some(project));
        if accepted {
            let saved = result.unwrap();
            assert_eq!(saved.managed.len(), 1);
            let config: Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
            assert_eq!(config["hooks"]["PreToolUse"], json!([group]));
        } else {
            assert!(
                matches!(&result, Err(message) if message.contains("Invalid hook group for Pi")),
                "Expected Pi to reject {group}"
            );
            assert_eq!(fs::read_to_string(path).unwrap(), original);
            assert_eq!(fs::read_to_string(store).unwrap(), "{}\n");
        }
    }

    #[test]
    fn pi_save_checks_tool_conditions_without_normalizing_file_patterns() {
        for rule in [
            "Read()",
            "Read(x",
            "Read(x)y",
            "Read((a))",
            "Read(a\nb)",
            "Read(a\rb)",
            "Read(a\u{2028}b)",
            "Read(a\u{2029}b)",
            "Read file",
            "Чтение",
            "(x)",
        ] {
            check_pi_save(
                json!({"type":"command","command":"echo","if":rule}),
                false,
                true,
            );
        }
        for rule in [
            "Read",
            "Bash(git *)",
            "tool_2-x(@src/**)",
            "Edit(a\u{2003}b)",
        ] {
            check_pi_save(
                json!({"type":"command","command":"echo","if":rule}),
                true,
                true,
            );
        }
    }

    #[test]
    fn pi_save_rejects_nul_in_commands_and_arguments() {
        for handler in [
            json!({"type":"command","command":"echo","args":["ok","a\0b"]}),
            json!({"type":"command","command":"ec\0ho"}),
        ] {
            check_pi_save(handler, false, false);
        }
        check_pi_save(
            json!({"type":"command","command":"printf","args":["",r"\0","текст"]}),
            true,
            false,
        );
    }

    #[test]
    fn rejects_handlers_without_required_payloads() {
        for handler in [
            json!({"type":"command","command":"  "}),
            json!({"type":"http"}),
            json!({"type":"prompt"}),
            json!({"type":"agent"}),
            json!({"type":"mcp_tool","server":"docs"}),
            json!({"type":"mcp_tool","server":"docs","tool":"check","input":[]}),
        ] {
            assert!(validate("Stop", &json!({"hooks":[handler]})).is_err());
        }
    }

    #[test]
    fn native_hooks_use_agent_paths_and_preserve_existing_mcp() {
        let temp = tempfile::tempdir().unwrap();
        let work = temp.path().join("project");
        fs::create_dir(&work).unwrap();
        let mut workspace = Workspace::open(temp.path().into(), temp.path().join("data")).unwrap();
        workspace
            .change(Action::SaveProject {
                id: None,
                name: "Test".into(),
                folder: work.clone(),
            })
            .unwrap();
        let project = workspace.projects[0].id.clone();
        for (agent, file, local, event) in [
            ("codex", "hooks.json", ".codex/hooks.json", "PreToolUse"),
            (
                "claude_code",
                "settings.json",
                ".claude/settings.json",
                "PreToolUse",
            ),
            (
                "gemini",
                "settings.json",
                ".gemini/settings.json",
                "BeforeTool",
            ),
        ] {
            let folder = temp.path().join(agent);
            fs::create_dir(&folder).unwrap();
            workspace
                .change(Action::Folder {
                    agent: agent.into(),
                    folder: Some(folder.clone()),
                })
                .unwrap();
            for (scope, expected) in [
                (None, folder.canonicalize().unwrap().join(file)),
                (
                    Some(project.as_str()),
                    work.canonicalize().unwrap().join(local),
                ),
            ] {
                let path = workspace.hooks_path(agent, scope).unwrap();
                assert_eq!(path, expected);
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                let original = r#"{"mcpServers":{"other":{"command":"foreign"}}}"#;
                fs::write(&path, original).unwrap();
                let store = temp.path().join("managed.json");
                let initial = view(path.clone(), &store).unwrap();
                let group = json!({"hooks":[{"type":"command","command":"check"}]});
                edit(
                    path.clone(),
                    &store,
                    &initial.revision,
                    Edit::Save {
                        id: None,
                        disabled: false,
                        event: event.into(),
                        group: group.clone(),
                    },
                )
                .unwrap();
                let actual: Value = storage::load(&path).unwrap();
                assert_eq!(actual["mcpServers"]["other"]["command"], "foreign");
                assert_eq!(actual["hooks"][event][0], group);
            }
        }
        for agent in [
            "bb",
            "antigravity",
            "oh_my_pi",
            "hermes",
            "deepseek_harness",
            "claude_desktop",
            "opencode",
        ] {
            assert!(workspace.hooks_path(agent, None).is_err());
        }
    }

    #[cfg(unix)]
    #[test]
    fn rejects_redirected_project_root() {
        let temp = tempfile::tempdir().unwrap();
        let folder = temp.path().join("work");
        let moved = temp.path().join("moved");
        fs::create_dir(&folder).unwrap();
        let mut workspace =
            Workspace::open(temp.path().into(), temp.path().join("legacy")).unwrap();
        workspace
            .change(Action::SaveProject {
                id: None,
                name: "Work".into(),
                folder: folder.clone(),
            })
            .unwrap();
        let id = &workspace.projects[0].id;
        assert!(workspace.hooks_path("codex", Some(id)).is_ok());
        fs::rename(&folder, &moved).unwrap();
        std::os::unix::fs::symlink(&moved, &folder).unwrap();
        assert!(workspace.hooks_path("codex", Some(id)).is_err());
    }

    #[test]
    fn pi_hooks_require_the_package_and_preserve_global_and_project_settings() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("pi");
        let package = folder.join("npm/node_modules/pi-command-hooks");
        fs::create_dir_all(&package).unwrap();
        let mut workspace =
            Workspace::open(root.path().into(), root.path().join("patchbay")).unwrap();
        workspace
            .change(Action::Folder {
                agent: "pi".into(),
                folder: Some(folder.clone()),
            })
            .unwrap();
        let definition = workspace.definition("pi").unwrap();
        assert!(!workspace.supports_hooks(definition));
        fs::write(
            folder.join("settings.json"),
            r#"{"packages":["npm:pi-command-hooks"]}"#,
        )
        .unwrap();
        assert!(!workspace.supports_hooks(definition));
        fs::write(
            package.join("package.json"),
            r#"{"name":"pi-command-hooks","version":"0.1.0"}"#,
        )
        .unwrap();
        assert!(workspace.supports_hooks(definition));

        let project = root.path().join("work");
        fs::create_dir(&project).unwrap();
        workspace
            .change(Action::SaveProject {
                id: None,
                name: "Work".into(),
                folder: project.clone(),
            })
            .unwrap();
        let store = workspace.config.join("hooks.json");
        let global = workspace.hooks_path("pi", None).unwrap();
        let local = workspace
            .hooks_path("pi", Some(&workspace.projects[0].id))
            .unwrap();
        assert_eq!(
            local,
            project.canonicalize().unwrap().join(".pi/hooks.json")
        );
        let global_source = r#"{"version":1,"projectEnv":["TEST_PATH"],"hooks":{"SessionEnd":[{"hooks":[{"type":"command","command":"true"}]}]}}"#;
        fs::write(&global, global_source).unwrap();
        let group = json!({"compatibility":"codex","hooks":[{"type":"command","command":"true","args":[],"onFailure":"block"}]});
        let add = |event: &str| Edit::Save {
            id: None,
            disabled: false,
            event: event.into(),
            group: group.clone(),
        };

        let local_revision = view(local.clone(), &store).unwrap().revision;
        edit_config(
            local.clone(),
            &store,
            &local_revision,
            add("PreToolUse"),
            Some(true),
        )
        .unwrap();
        assert_eq!(
            groups(&fs::read_to_string(&local).unwrap()).unwrap()["PreToolUse"],
            vec![group.clone()]
        );
        assert_eq!(fs::read_to_string(&global).unwrap(), global_source);

        let global_revision = view(global.clone(), &store).unwrap().revision;
        assert!(
            edit_config(
                global.clone(),
                &store,
                &global_revision,
                add("PostToolUseFailure"),
                Some(false)
            )
            .is_err()
        );
        assert_eq!(fs::read_to_string(&global).unwrap(), global_source);
        edit_config(
            global.clone(),
            &store,
            &global_revision,
            add("PreToolUse"),
            Some(false),
        )
        .unwrap();
        let saved: Value = serde_json::from_str(&fs::read_to_string(&global).unwrap()).unwrap();
        assert_eq!(saved["projectEnv"], json!(["TEST_PATH"]));
        assert_eq!(
            saved["hooks"]["SessionEnd"][0]["hooks"][0]["command"],
            "true"
        );

        let changed = r#"{"version":1,"hooks":{}}"#;
        fs::write(&global, changed).unwrap();
        assert!(
            edit_config(
                global.clone(),
                &store,
                &global_revision,
                add("PreToolUse"),
                Some(false)
            )
            .is_err()
        );
        assert_eq!(fs::read_to_string(&global).unwrap(), changed);
    }

    #[test]
    fn adopts_toggles_edits_and_releases_only_the_chosen_group() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let store = dir.path().join("managed.json");
        let original = r#"{
            // keep settings and the sibling hook
            "permissions": {"allow": ["Read"]},
            "hooks": {
                "PreToolUse": [
                    {"matcher": "Read", "hooks": [{"type": "command", "command": "check-read"}]},
                    {"matcher": "Write", "hooks": [{"type": "command", "command": "check-write"}]}
                ]
            }
        }"#;
        fs::write(&path, original).unwrap();
        let first = view(path.clone(), &store).unwrap();
        let group = first.found["PreToolUse"][0].clone();
        let adopted = edit(
            path.clone(),
            &store,
            &first.revision,
            Edit::Adopt {
                event: "PreToolUse".into(),
                group: group.clone(),
            },
        )
        .unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
        let id = adopted.managed.keys().next().unwrap().clone();
        assert_eq!(adopted.found["PreToolUse"].len(), 1);

        let disabled = edit(
            path.clone(),
            &store,
            &adopted.revision,
            Edit::Enable {
                id: id.clone(),
                enabled: false,
            },
        )
        .unwrap();
        assert!(!disabled.managed[&id].enabled);
        let new_group = json!({"hooks":[{"type":"command","command":"check-start"}]});
        let edited = edit(
            path.clone(),
            &store,
            &disabled.revision,
            Edit::Save {
                disabled: false,
                id: Some(id.clone()),
                event: "SessionStart".into(),
                group: new_group.clone(),
            },
        )
        .unwrap();
        assert!(!edited.found.contains_key("SessionStart"));
        let enabled = edit(
            path.clone(),
            &store,
            &edited.revision,
            Edit::Enable {
                id: id.clone(),
                enabled: true,
            },
        )
        .unwrap();
        let released = edit(
            path.clone(),
            &store,
            &enabled.revision,
            Edit::Release { id },
        )
        .unwrap();
        assert_eq!(released.found["SessionStart"], vec![new_group]);
        let result = fs::read_to_string(&path).unwrap();
        assert!(result.contains("// keep settings and the sibling hook"));
        assert_eq!(
            json_document(&result).unwrap()["permissions"],
            json!({"allow":["Read"]})
        );
        assert_eq!(
            released
                .found
                .get("PreToolUse")
                .expect("Release lost the PreToolUse hook"),
            &vec![json!({"matcher":"Write","hooks":[{"type":"command","command":"check-write"}]})]
        );
    }

    #[test]
    fn hides_and_removes_only_the_selected_found_hook() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("hooks.json");
        let store = dir.path().join("managed.json");
        let original = r#"{"other":42,"hooks":{"Stop":[{"matcher":"one"},{"matcher":"two"}]}}"#;
        fs::write(&path, original).unwrap();
        let initial = view(path.clone(), &store).unwrap();
        let group = initial.found["Stop"][0].clone();
        let hidden = edit(
            path.clone(),
            &store,
            &initial.revision,
            Edit::Visibility {
                event: "Stop".into(),
                group: group.clone(),
                hidden: true,
            },
        )
        .unwrap();
        assert_eq!(hidden.hidden["Stop"], [true, false]);
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
        let removed = edit(
            path.clone(),
            &store,
            &hidden.revision,
            Edit::RemoveFound {
                event: "Stop".into(),
                group,
            },
        )
        .unwrap();
        assert_eq!(
            removed
                .found
                .get("Stop")
                .expect("Removal lost the sibling Stop hook"),
            &vec![json!({"matcher":"two"})]
        );
        assert_eq!(
            json_document(&fs::read_to_string(path).unwrap()).unwrap()["other"],
            42
        );
    }

    #[test]
    fn stores_inactive_library_hook_and_applies_an_independent_project_copy() {
        let dir = tempfile::tempdir().unwrap();
        let store = dir.path().join("managed.json");
        let global = dir.path().join("global.json");
        let local = dir.path().join("local.json");
        let group = json!({"hooks":[{"type":"command","command":"check"}]});
        let initial = view(global.clone(), &store).unwrap();
        let saved = edit(
            global.clone(),
            &store,
            &initial.revision,
            Edit::Save {
                id: None,
                disabled: true,
                event: "Stop".into(),
                group: group.clone(),
            },
        )
        .unwrap();
        assert!(!global.exists());
        assert!(!saved.managed.values().next().unwrap().enabled);
        let initial = view(local.clone(), &store).unwrap();
        let copied = edit(
            local.clone(),
            &store,
            &initial.revision,
            Edit::Save {
                id: None,
                disabled: false,
                event: "Stop".into(),
                group: group.clone(),
            },
        )
        .unwrap();
        assert!(copied.managed.values().next().unwrap().enabled);
        assert_eq!(
            groups(&fs::read_to_string(local).unwrap()).unwrap()["Stop"],
            [group]
        );
        assert!(!global.exists());
    }

    #[test]
    fn refuses_duplicates_and_external_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let store = dir.path().join("managed.json");
        let group = json!({"hooks":[{"type":"command","command":"check-start"}]});
        let event = "SessionStart".to_string();
        let first = view(path.clone(), &store).unwrap();
        let managed = edit(
            path.clone(),
            &store,
            &first.revision,
            Edit::Save {
                disabled: false,
                id: None,
                event: event.clone(),
                group: group.clone(),
            },
        )
        .unwrap();
        let changed = json!({"hooks": {&event: [group.clone(), group.clone()]}});
        fs::write(&path, changed.to_string()).unwrap();
        let id = managed.managed.keys().next().unwrap().clone();
        assert!(
            edit(
                path.clone(),
                &store,
                &managed.revision,
                Edit::Remove { id: id.clone() }
            )
            .is_err()
        );
        let latest = view(path.clone(), &store).unwrap();
        assert!(edit(path.clone(), &store, &latest.revision, Edit::Remove { id }).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), changed.to_string());
    }
}
