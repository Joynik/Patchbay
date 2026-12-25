mod adapters;
mod templates;

use super::*;

const MAX_FILE_BYTES: usize = 1024 * 1024;
const FILE: &str = "subagents.json";

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Definition {
    id: String,
    name: String,
    description: String,
    instructions: String,
    color: Option<String>,
    #[serde(default)]
    permissions: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "templates::Settings::is_empty")]
    settings: templates::Settings,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    profiles: BTreeMap<String, templates::Settings>,
}

impl Definition {
    fn validate(&self) -> Result<(), String> {
        if self.id.len() > 64
            || !self.id.starts_with(|ch: char| ch.is_ascii_lowercase())
            || !self
                .id
                .bytes()
                .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == b'-')
            || matches!(
                self.id.as_str(),
                "main"
                    | "sub"
                    | "default"
                    | "explorer"
                    | "worker"
                    | "general"
                    | "explore"
                    | "plan"
                    | "build"
                    | "scout"
            )
            || self.permissions.as_ref().is_some_and(|permissions| {
                permissions.is_empty()
                    || permissions
                        .iter()
                        .any(|permission| !adapters::valid_permission(permission))
            })
            || self.name.trim().is_empty()
            || self.name.chars().any(char::is_control)
            || self.description.trim().is_empty()
            || self.instructions.trim().is_empty()
            || self.color.as_deref().is_some_and(|color| {
                !matches!(
                    color,
                    "red" | "blue" | "green" | "yellow" | "purple" | "orange" | "pink" | "cyan"
                )
            })
        {
            return Err("Invalid subagent definition".into());
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
pub struct Target {
    agent: String,
    project: Option<String>,
}

#[derive(Clone, Default, Deserialize, Serialize)]
pub struct Options {
    supplement: String,
    permissions: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "templates::Settings::is_empty")]
    settings: templates::Settings,
}

#[derive(Clone, Deserialize, Serialize)]
struct Assignment {
    target: Target,
    options: Options,
    // absent when the assignment is paused
    applied: Option<AppliedFile>,
}

#[derive(Clone, Deserialize, Serialize)]
struct AppliedFile {
    path: PathBuf,
    hash: String,
}

#[derive(Clone, Deserialize, Serialize)]
struct Entry {
    definition: Definition,
    enabled: bool,
    assignments: Vec<Assignment>,
}

#[derive(Clone, Default, Deserialize, Serialize)]
pub(super) struct Store {
    entries: BTreeMap<String, Entry>,
}

impl Store {
    pub(super) fn switches(&self) -> BTreeMap<String, bool> {
        self.entries
            .iter()
            .map(|(id, entry)| (id.clone(), entry.enabled))
            .collect()
    }
    pub(super) fn load(config: &Path) -> Result<Self, String> {
        storage::load(&config.join(FILE))
    }

    pub(super) fn forget_project(&mut self, config: &Path, id: &str) -> Result<(), String> {
        if self.uses_project(id) {
            let mut next = self.clone();
            for entry in next.entries.values_mut() {
                entry
                    .assignments
                    .retain(|assignment| assignment.target.project.as_deref() != Some(id));
            }
            storage::save(&config.join(FILE), &next)?;
            *self = next;
        }
        Ok(())
    }

    pub(super) fn uses_project(&self, id: &str) -> bool {
        self.entries.values().any(|entry| {
            entry
                .assignments
                .iter()
                .any(|assignment| assignment.target.project.as_deref() == Some(id))
        })
    }
}

#[derive(Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Action {
    Save {
        previous: Option<String>,
        definition: Definition,
    },
    Remove {
        id: String,
    },
    Enable {
        id: String,
        enabled: bool,
    },
    Assign {
        id: String,
        target: Target,
        options: Option<Options>,
    },
    Release {
        id: String,
        target: Target,
    },
    DeleteDiscovered {
        target: Target,
        id: String,
        revision: String,
    },
    Adopt {
        target: Target,
        id: String,
        revision: String,
    },
}

#[derive(Serialize)]
pub(super) struct View {
    entries: Vec<EntryView>,
    discovered: Vec<Discovery>,
    adapters: BTreeMap<String, BTreeMap<&'static str, Vec<&'static str>>>,
}

#[derive(Serialize)]
struct EntryView {
    definition: Definition,
    enabled: bool,
    assignments: Vec<AssignmentView>,
}

#[derive(Serialize)]
struct AssignmentView {
    target: Target,
    options: Options,
    active: bool,
    conflict: bool,
}

#[derive(Serialize)]
struct Discovery {
    raw: String,
    import_description: Option<String>,
    import_instructions: String,
    import_settings: templates::Settings,
    target: Target,
    id: String,
    definition: Option<Definition>,
    permissions: Option<Vec<String>>,
    revision: String,
}

#[tauri::command]
pub async fn preview_subagent(
    app: tauri::AppHandle,
    id: String,
    agent: String,
) -> Result<String, String> {
    crate::commands::background(app, "Subagent preview failed", move |workspace| {
        workspace.preview_global_subagent(&id, agent)
    })
    .await
}

impl Workspace {
    fn preview_global_subagent(&self, id: &str, agent: String) -> Result<String, String> {
        let entry = self.subagents.entries.get(id).ok_or("Unknown subagent")?;
        let target = Target {
            agent,
            project: None,
        };
        let defaults = Options::default();
        let options = entry
            .assignments
            .iter()
            .find(|assignment| assignment.target == target)
            .map_or(&defaults, |assignment| &assignment.options);
        self.render_subagent(&target, entry, options)
    }

    fn render_subagent(
        &self,
        target: &Target,
        entry: &Entry,
        options: &Options,
    ) -> Result<String, String> {
        let definition = self.definition(&target.agent)?;
        let adapter = adapters::get(&definition.adapter)
            .ok_or("Subagent assignment is unsupported by this agent")?;
        let mut prompt = entry.definition.instructions.clone();
        if !options.supplement.trim().is_empty() {
            prompt.push_str("\n\n");
            prompt.push_str(options.supplement.trim());
        }
        let permissions =
            effective_permissions(target, options, entry).filter(|_| adapter.tool_agent.is_some());
        adapters::render(
            adapter,
            &entry.definition,
            &prompt,
            permissions,
            &effective_settings(target, options, entry),
        )
    }

    fn subagent_path(&self, target: &Target, id: &str) -> Result<PathBuf, String> {
        let definition = self.definition(&target.agent)?;
        let adapter = adapters::get(&definition.adapter)
            .ok_or("Subagent assignment is unsupported by this agent")?;
        let folder = if let Some(id) = &target.project {
            self.projects
                .iter()
                .find(|project| project.id == *id)
                .map(|project| project.folder.clone())
                .ok_or("Unknown project")?
        } else {
            self.folder(definition)
                .ok_or("Agent folder is unavailable")?
        };
        let root = folder
            .canonicalize()
            .map_err(|_| "Agent folder is unavailable")?;
        if !root.is_dir() || (target.project.is_some() && folder != root) {
            return Err("Agent folder is unavailable".into());
        }
        let path = adapter.path(&root, target.project.is_some(), id);
        if target.project.is_some() {
            for other in &self.definitions {
                if let Some(adapter) = adapters::get(&other.adapter)
                    && let Some(folder) = self.folder(other)
                {
                    self.check_local_path(&path, &adapter.path(&folder, false, id))?;
                }
            }
        }
        let mut part = root;
        for component in path
            .strip_prefix(&part)
            .map_err(|_| "Invalid subagent path")?
            .components()
        {
            part.push(component);
            match fs::symlink_metadata(&part) {
                Ok(metadata) if metadata.file_type().is_symlink() => {
                    return Err("Subagent path contains a symbolic link".into());
                }
                Ok(_) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.to_string()),
            }
        }
        Ok(path)
    }

    fn subagent_discoveries(&self) -> Vec<Discovery> {
        self.discover_in_scope(None)
    }

    // Snapshots list global discoveries. Explicit operations recheck just their target.
    fn discover_in_scope(&self, scope: Option<&Target>) -> Vec<Discovery> {
        let mut result = Vec::new();
        let managed: BTreeSet<_> = self
            .subagents
            .entries
            .values()
            .flat_map(|entry| &entry.assignments)
            .filter_map(|assignment| assignment.applied.as_ref().map(|record| &record.path))
            .collect();
        for definition in &self.definitions {
            if scope.is_some_and(|target| target.agent != definition.id) {
                continue;
            }
            let Some(adapter) = adapters::get(&definition.adapter) else {
                continue;
            };
            let target = Target {
                agent: definition.id.clone(),
                project: scope.and_then(|target| target.project.clone()),
            };
            let Ok(sample) = self.subagent_path(&target, "patchbay-discovery") else {
                continue;
            };
            let Some(folder) = sample.parent() else {
                continue;
            };
            let Ok(entries) = fs::read_dir(folder) else {
                continue;
            };
            for file in entries.flatten() {
                let path = file.path();
                if (definition.adapter == "pi"
                    && file.file_name().to_string_lossy().ends_with(".chain.md"))
                    || path.extension().and_then(|value| value.to_str()) != Some(adapter.format)
                    || !file.file_type().is_ok_and(|kind| kind.is_file())
                {
                    continue;
                }
                let Some(id) = path.file_stem().and_then(|value| value.to_str()) else {
                    continue;
                };
                if managed.contains(&path) {
                    continue;
                }
                let Ok(Some(raw)) = read_file(&path) else {
                    continue;
                };
                let parsed = adapters::parse(adapter, &target.agent, id, &raw);
                let Some((import_description, import_instructions, import_settings)) =
                    adapters::import_fields(adapter, &raw)
                else {
                    continue;
                };
                result.push(Discovery {
                    target: target.clone(),
                    id: id.into(),
                    definition: parsed.as_ref().map(|(definition, _)| definition.clone()),
                    permissions: parsed
                        .and_then(|(_, permissions)| permissions)
                        .or_else(|| adapters::import_permissions(adapter, &raw)),
                    revision: revision(&raw),
                    raw,
                    import_description,
                    import_instructions,
                    import_settings,
                });
            }
        }
        result.sort_by(|a, b| (&a.id, &a.target).cmp(&(&b.id, &b.target)));
        result
    }

    pub(super) fn subagent_view(&self) -> View {
        let entries = self
            .subagents
            .entries
            .values()
            .map(|entry| EntryView {
                definition: entry.definition.clone(),
                enabled: entry.enabled,
                assignments: entry
                    .assignments
                    .iter()
                    .map(|assignment| {
                        let applied = assignment.applied.as_ref();
                        let active = applied.is_some_and(|record| {
                            self.subagent_path(&assignment.target, &entry.definition.id)
                                .ok()
                                .as_ref()
                                == Some(&record.path)
                                && read_file(&record.path)
                                    .ok()
                                    .flatten()
                                    .is_some_and(|raw| revision(&raw) == record.hash)
                        });
                        AssignmentView {
                            target: assignment.target.clone(),
                            options: assignment.options.clone(),
                            active,
                            conflict: applied.is_some() && !active,
                        }
                    })
                    .collect(),
            })
            .collect();
        View {
            entries,
            discovered: self.subagent_discoveries(),
            adapters: self
                .definitions
                .iter()
                .filter_map(|definition| {
                    adapters::get(&definition.adapter)
                        .map(|adapter| (definition.id.clone(), adapter.available_tools()))
                })
                .collect(),
        }
    }

    pub(super) fn change_subagents(&mut self, action: Action) -> Result<(), String> {
        let mut next = self.subagents.clone();
        let mut renamed_from = None;
        let id = match action {
            Action::Release { id, target } => {
                let project = target
                    .project
                    .as_ref()
                    .ok_or("Expected a project assignment")?;
                if !self.projects.iter().any(|p| &p.id == project) {
                    return Err("Unknown project".into());
                }
                let entry = next.entries.get_mut(&id).ok_or("Unknown subagent")?;
                let index = entry
                    .assignments
                    .iter()
                    .position(|a| a.target == target)
                    .ok_or("Unknown assignment")?;
                entry.assignments.remove(index);
                storage::save(&self.config.join(FILE), &next)?;
                self.subagents = next;
                return Ok(());
            }
            Action::Save {
                previous,
                definition,
            } => {
                definition.validate()?;
                for (agent, profile) in &definition.profiles {
                    let definition = self.definition(agent)?;
                    let adapter = adapters::get(&definition.adapter)
                        .ok_or("Subagent assignment is unsupported by this agent")?;
                    templates::validate_profile(adapter.template, profile)?;
                }
                let id = definition.id.clone();
                let mut entry = if let Some(previous) = previous {
                    let mut entry = next.entries.remove(&previous).ok_or("Unknown subagent")?;
                    if previous != id {
                        renamed_from = Some(previous);
                        for assignment in &mut entry.assignments {
                            assignment.applied = None;
                        }
                    }
                    entry
                } else {
                    Entry {
                        definition: definition.clone(),
                        enabled: true,
                        assignments: Vec::new(),
                    }
                };
                if next.entries.contains_key(&id) {
                    return Err("Subagent ID already exists in the catalog".into());
                }
                entry.definition = definition;
                next.entries.insert(id.clone(), entry);
                id
            }
            Action::Remove { id } => {
                next.entries.remove(&id).ok_or("Unknown subagent")?;
                id
            }
            Action::Enable { id, enabled } => {
                next.entries.get_mut(&id).ok_or("Unknown subagent")?.enabled = enabled;
                id
            }
            Action::Assign {
                id,
                target,
                options,
            } => {
                let entry = next.entries.get_mut(&id).ok_or("Unknown subagent")?;
                if let Some(options) = options {
                    let definition = self.definition(&target.agent)?;
                    let adapter = adapters::get(&definition.adapter)
                        .ok_or("Subagent assignment is unsupported by this agent")?;
                    templates::validate_profile(adapter.template, &options.settings)?;
                    let permissions = effective_permissions(&target, &options, entry)
                        .filter(|_| adapter.tool_agent.is_some());
                    adapters::render(
                        adapter,
                        &entry.definition,
                        &entry.definition.instructions,
                        permissions,
                        &effective_settings(&target, &options, entry),
                    )?;
                    if let Some(existing) = entry
                        .assignments
                        .iter_mut()
                        .find(|assignment| assignment.target == target)
                    {
                        existing.options = options;
                    } else {
                        if !self
                            .local
                            .agents
                            .get(&target.agent)
                            .is_some_and(|agent| agent.enabled)
                        {
                            return Err("Enable this agent in Settings first".into());
                        }
                        self.subagent_path(&target, &id)?;
                        entry.assignments.push(Assignment {
                            target,
                            options,
                            applied: None,
                        });
                    }
                } else {
                    entry
                        .assignments
                        .retain(|assignment| assignment.target != target);
                }
                id
            }
            Action::DeleteDiscovered {
                target,
                id,
                revision: expected,
            } => {
                let found = self.checked_discovery(&target, &id, &expected)?;
                let change = FileChange {
                    path: self.subagent_path(&target, &id)?,
                    before: Some(found.raw),
                    after: None,
                };
                return change.apply(&change.before, &change.after);
            }
            Action::Adopt {
                target,
                id,
                revision: expected,
            } => {
                let found = self.checked_discovery(&target, &id, &expected)?;
                let options = Options {
                    supplement: String::new(),
                    permissions: found.permissions,
                    ..Options::default()
                };
                let mut definition = found
                    .definition
                    .ok_or("Subagent has unsupported native settings")?;
                if let Some(existing) = next.entries.get(&id) {
                    definition.name.clone_from(&existing.definition.name);
                    definition
                        .permissions
                        .clone_from(&existing.definition.permissions);
                    if (!existing.enabled && target.project.is_none())
                        || (options.permissions.is_none()
                            && effective_permissions(&target, &options, existing).is_some())
                        || existing.definition != definition
                        || existing
                            .assignments
                            .iter()
                            .any(|assignment| assignment.target == target)
                    {
                        return Err("Subagent ID has a different definition in the catalog".into());
                    }
                }
                let path = self.subagent_path(&target, &id)?;
                if !read_file(&path)?.is_some_and(|raw| revision(&raw) == expected) {
                    return Err("Subagent file changed outside Patchbay".into());
                }
                next.entries
                    .entry(id)
                    .or_insert_with(|| Entry {
                        definition,
                        enabled: true,
                        assignments: Vec::new(),
                    })
                    .assignments
                    .push(Assignment {
                        target,
                        options,
                        applied: Some(AppliedFile {
                            path,
                            hash: expected,
                        }),
                    });
                storage::save(&self.config.join(FILE), &next)?;
                self.subagents = next;
                return Ok(());
            }
        };
        let mut changes = self.plan_subagent_changes(&id, next.entries.get_mut(&id))?;
        if let Some(previous) = renamed_from {
            changes.extend(self.plan_subagent_changes(&previous, None)?);
        }
        let mut applied = Vec::new();
        let operation = (|| {
            for change in &changes {
                change.apply(&change.before, &change.after)?;
                applied.push(change);
            }
            storage::save(&self.config.join(FILE), &next)
        })();
        if let Err(error) = operation {
            let mut rollback_failed = false;
            for change in applied.into_iter().rev() {
                rollback_failed |= change.apply(&change.after, &change.before).is_err();
            }
            return if rollback_failed {
                Err("Subagent files could not be restored after a configuration conflict".into())
            } else {
                Err(error)
            };
        }
        self.subagents = next;
        Ok(())
    }

    fn checked_discovery(
        &self,
        target: &Target,
        id: &str,
        expected: &str,
    ) -> Result<Discovery, String> {
        self.discover_in_scope(Some(target))
            .into_iter()
            .find(|item| &item.target == target && item.id == id && item.revision == expected)
            .ok_or_else(|| "Subagent file changed outside Patchbay".into())
    }

    fn plan_subagent_changes(
        &self,
        id: &str,
        mut next: Option<&mut Entry>,
    ) -> Result<Vec<FileChange>, String> {
        let previous = self.subagents.entries.get(id);
        let targets: BTreeSet<_> = previous
            .into_iter()
            .flat_map(|entry| &entry.assignments)
            .chain(next.iter().flat_map(|entry| &entry.assignments))
            .map(|assignment| assignment.target.clone())
            .collect();
        let mut changes = Vec::new();
        let mut destinations = BTreeSet::new();
        for target in targets {
            let old = previous.and_then(|entry| {
                entry
                    .assignments
                    .iter()
                    .find(|assignment| assignment.target == target)
            });
            let entry = next.as_deref_mut();
            let new = entry.as_deref().and_then(|entry| {
                entry
                    .assignments
                    .iter()
                    .find(|assignment| assignment.target == target)
            });
            let old_file = old.and_then(|assignment| assignment.applied.as_ref());
            let desired = entry
                .as_deref()
                .filter(|entry| entry.enabled || target.project.is_some())
                .zip(new);
            if old_file.is_none() && desired.is_none() {
                continue;
            }
            // An independent scope must not block this change if its definition is unchanged.
            if let Some((old_entry, (new_entry, new_assignment))) = previous.zip(desired)
                && old_file.is_some()
                && old_entry.definition == new_entry.definition
                && old.is_some_and(|old_assignment| {
                    old_assignment.options.supplement == new_assignment.options.supplement
                        && effective_settings(&target, &old_assignment.options, old_entry)
                            == effective_settings(&target, &new_assignment.options, new_entry)
                        && effective_permissions(&target, &old_assignment.options, old_entry)
                            == effective_permissions(&target, &new_assignment.options, new_entry)
                })
            {
                continue;
            }
            let path = self.subagent_path(&target, id)?;
            if target.project.is_none()
                && self.projects.iter().any(|project| {
                    self.definitions.iter().any(|other| {
                        adapters::get(&other.adapter)
                            .is_some_and(|a| a.path(&project.folder, true, id) == path)
                    })
                })
            {
                return Err(
                    "Project configuration overlaps an agent's global configuration".into(),
                );
            }
            if !destinations.insert(path.clone()) {
                return Err("Subagent file is already assigned to another scope".into());
            }
            let before = read_file(&path)?;
            if let Some(old) = old_file {
                if old.path != path || before.as_ref().is_some_and(|raw| revision(raw) != old.hash)
                {
                    return Err("Subagent file changed outside Patchbay".into());
                }
            } else if before.is_some() {
                return Err("Subagent file already exists".into());
            }
            let after = desired
                .map(|(entry, assignment)| {
                    self.render_subagent(&target, entry, &assignment.options)
                })
                .transpose()?;
            if after.as_ref().is_some_and(|raw| raw.len() > MAX_FILE_BYTES) {
                return Err("Generated subagent file exceeds 1 MiB".into());
            }
            if let Some(assignment) = entry.and_then(|entry| {
                entry
                    .assignments
                    .iter_mut()
                    .find(|assignment| assignment.target == target)
            }) {
                assignment.applied = after.as_ref().map(|raw| AppliedFile {
                    path: path.clone(),
                    hash: revision(raw),
                });
            }
            if before != after {
                changes.push(FileChange {
                    path,
                    before,
                    after,
                });
            }
        }
        Ok(changes)
    }
}

fn effective_settings(target: &Target, options: &Options, entry: &Entry) -> templates::Settings {
    let mut settings = entry
        .definition
        .profiles
        .get(&target.agent)
        .cloned()
        .unwrap_or_default();
    if let Some(global) = target.project.as_ref().and_then(|_| {
        entry.assignments.iter().find(|assignment| {
            assignment.target.agent == target.agent && assignment.target.project.is_none()
        })
    }) {
        settings.extend(global.options.settings.clone());
    }
    settings.extend(options.settings.clone());
    settings
}

fn effective_permissions<'a>(
    target: &Target,
    options: &'a Options,
    entry: &'a Entry,
) -> Option<&'a [String]> {
    options
        .permissions
        .as_deref()
        .or_else(|| {
            target.project.as_ref()?;
            entry
                .assignments
                .iter()
                .find(|assignment| {
                    assignment.target.agent == target.agent && assignment.target.project.is_none()
                })?
                .options
                .permissions
                .as_deref()
        })
        .or(entry.definition.permissions.as_deref())
}

fn revision(raw: &str) -> String {
    storage::fingerprint(&Value::String(raw.into()))
}

fn read_file(path: &Path) -> Result<Option<String>, String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if !metadata.is_file() || metadata.len() > MAX_FILE_BYTES as u64 => {
            Err("Invalid subagent file".into())
        }
        _ => storage::read(path),
    }
}

fn check_real_parents(path: &Path) -> Result<(), String> {
    for parent in path.ancestors() {
        match fs::symlink_metadata(parent) {
            Ok(metadata) if !metadata.is_dir() => {
                return Err("Subagent path contains a symbolic link or is not a directory".into());
            }
            Ok(_) => {
                return if parent.canonicalize().ok().as_deref() == Some(parent) {
                    Ok(())
                } else {
                    Err("Subagent path contains a symbolic link".into())
                };
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.to_string()),
        }
    }
    Err("Invalid subagent path".into())
}

struct FileChange {
    path: PathBuf,
    before: Option<String>,
    after: Option<String>,
}

impl FileChange {
    fn apply(&self, before: &Option<String>, after: &Option<String>) -> Result<(), String> {
        let parent = self.path.parent().ok_or("Invalid subagent path")?;
        check_real_parents(parent)?;
        if &read_file(&self.path)? != before {
            return Err("Subagent file changed outside Patchbay".into());
        }
        if let Some(content) = after {
            storage::ensure_folder(parent)?;
            if before.is_none() {
                storage::create_new(&self.path, content)
            } else {
                storage::atomic_write(&self.path, content)
            }
        } else {
            storage::remove(&self.path)
        }
    }
}

#[cfg(test)]
mod tests;
