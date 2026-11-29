use super::*;
use crate::mcp::adapters::{cst_value, json_document, parse_options};
use jsonc_parser::cst::CstRootNode;
use serde_json::json;
use std::sync::Mutex;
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
    revision: String,
    managed: BTreeMap<String, Managed>,
    found: BTreeMap<String, Vec<Value>>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Edit {
    Adopt {
        event: String,
        group: Value,
    },
    Save {
        id: Option<String>,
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
}

impl Workspace {
    pub(in crate::mcp::sync) fn hook_counts(&self) -> Option<HookCounts> {
        let mut store: ManagedHooks = storage::load(&self.config.join("hooks.json")).ok()?;
        let mut counts = HookCounts {
            total: 0,
            enabled: 0,
        };
        for definition in self
            .definitions
            .iter()
            .filter(|definition| definition.hooks.is_some())
        {
            let scopes = std::iter::once(None).chain(
                self.projects
                    .iter()
                    .map(|project| Some(project.id.as_str())),
            );
            for scope in scopes {
                if store.is_empty() {
                    return Some(counts);
                }
                if let Ok(path) = self.hooks_path(&definition.id, scope)
                    && let Some(hooks) = store.remove(path.to_string_lossy().as_ref())
                {
                    counts.total += hooks.len();
                    counts.enabled += hooks.values().filter(|hook| hook.enabled).count();
                }
            }
        }
        Some(counts)
    }

    fn hooks_path(&self, agent: &str, project: Option<&str>) -> Result<PathBuf, String> {
        let definition = self.definition(agent)?;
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
            Ok(path)
        } else {
            let folder = self
                .folder(definition)
                .ok_or("Agent configuration folder was not found")?;
            Ok(folder.join(&paths.global))
        }
    }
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

fn validate(event: &str, group: &Value) -> Result<(), String> {
    if event.is_empty()
        || !event.chars().all(|part| part.is_ascii_alphanumeric())
        || !group
            .get("hooks")
            .and_then(Value::as_array)
            .is_some_and(|handlers| {
                !handlers.is_empty()
                    && handlers.iter().all(|handler| {
                        handler
                            .get("type")
                            .and_then(Value::as_str)
                            .is_some_and(|kind| !kind.is_empty())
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

fn revision(path: &Path, source: &Option<String>, managed: &BTreeMap<String, Managed>) -> String {
    storage::fingerprint(&json!([path, source, managed]))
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
    Ok(HookView {
        revision: revision(&path, &source, &managed),
        path,
        managed,
        found,
    })
}

fn edit(
    path: PathBuf,
    store_path: &Path,
    expected: &str,
    action: Edit,
) -> Result<HookView, String> {
    let source = file(&path)?;
    let raw = source.as_deref().unwrap_or_default();
    let entries = groups(raw)?;
    let mut store: ManagedHooks = storage::load(store_path)?;
    let managed = store.entry(path.to_string_lossy().to_string()).or_default();
    if revision(&path, &source, managed) != expected {
        return Err("Configuration changed on disk. Reload and try again.".into());
    }

    let mut changed = None;
    match action {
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
        Edit::Save { id, event, group } => {
            validate(&event, &group)?;
            let mut enabled = true;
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
    view(
        workspace.hooks_path(&agent, project.as_deref())?,
        &workspace.config.join("hooks.json"),
    )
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
    edit(
        workspace.hooks_path(&agent, project.as_deref())?,
        &workspace.config.join("hooks.json"),
        &revision,
        action,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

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
        assert_eq!(released.found["PreToolUse"], first.found["PreToolUse"][1..]);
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
