use super::*;
use crate::storage::plan::{self, Plan};
use std::time::{SystemTime, UNIX_EPOCH};

const PROFILES: &str = "profiles.json";
const MAX_BYTES: usize = 16 * 1024 * 1024;
#[derive(Clone, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProfileMode {
    Save,
    Apply,
    Delete,
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Resolution {
    External,
    Restore,
    Release,
}
#[derive(Serialize, Deserialize)]
struct Switches {
    enabled: bool,
    agents: BTreeSet<String>,
}
#[derive(Serialize, Deserialize)]
struct Profile {
    servers: BTreeMap<String, Switches>,
    subagents: BTreeMap<String, bool>,
}
type Profiles = BTreeMap<String, Profile>;

#[derive(Default)]
pub(super) struct Session {
    pending: Option<(String, Plan, Action)>,
    history: Vec<(Summary, Plan)>,
}
#[derive(Serialize, Clone)]
struct Summary {
    id: String,
    time: u64,
    files: Vec<PathBuf>,
}
#[derive(Serialize)]
pub(super) struct View {
    profiles: Vec<String>,
    history: Vec<Summary>,
    profile_error: bool,
}
#[derive(Serialize)]
pub struct Preview {
    pub id: String,
    targets: Vec<TargetChange>,
    files: Vec<Diff>,
    gateway: bool,
    undoable: bool,
}
#[derive(Serialize)]
struct Diff {
    path: PathBuf,
    removed: usize,
    added: usize,
}

#[derive(Serialize)]
struct TargetChange {
    key: String,
    agent: Option<String>,
    enabled: bool,
}

// Derive the assignment diff from the proposed library. Never send connection values.
fn targets(before: Option<&str>, after: Option<&str>) -> Result<Vec<TargetChange>, String> {
    let parse = |source: Option<&str>| -> Result<BTreeMap<String, Server>, String> {
        let Some(source) = source else {
            return Ok(BTreeMap::new());
        };
        let library: Library = serde_json::from_str(source).map_err(|e| e.to_string())?;
        Ok(library
            .servers
            .into_iter()
            .map(|s| (s.id.clone(), s))
            .collect())
    };
    let (old, new) = (parse(before)?, parse(after)?);
    let mut changes = Vec::new();
    for (id, item) in new
        .iter()
        .chain(old.iter().filter(|(id, _)| !new.contains_key(*id)))
    {
        let (prior, next) = (old.get(id), new.get(id));
        let enabled = next.is_some_and(|s| s.enabled);
        if prior.map(|s| s.enabled) != next.map(|s| s.enabled) {
            changes.push(TargetChange {
                key: item.key.clone(),
                agent: None,
                enabled,
            });
        }
        let agents: BTreeSet<_> = prior
            .into_iter()
            .chain(next)
            .flat_map(|s| &s.agents)
            .collect();
        for agent in agents {
            let assigned = |s: &Server| s.enabled && s.agents.contains(agent);
            if prior.is_some_and(assigned) != next.is_some_and(assigned) {
                changes.push(TargetChange {
                    key: item.key.clone(),
                    agent: Some(agent.clone()),
                    enabled: next.is_some_and(assigned),
                });
            }
        }
    }
    Ok(changes)
}

// Expose line counts only. Even a single changed line can contain credentials.
fn diff(path: PathBuf, before: Option<&str>, after: Option<&str>) -> Diff {
    let mut lines = BTreeMap::<_, isize>::new();
    for line in before.unwrap_or_default().split_inclusive('\n') {
        *lines.entry(line).or_default() -= 1;
    }
    for line in after.unwrap_or_default().split_inclusive('\n') {
        *lines.entry(line).or_default() += 1;
    }
    let mut result = Diff {
        path,
        removed: 0,
        added: 0,
    };
    for count in lines.values() {
        if *count < 0 {
            result.removed += count.unsigned_abs()
        } else {
            result.added += count.unsigned_abs()
        }
    }
    result
}

impl Workspace {
    pub(super) fn workflow_view(&self) -> View {
        let profiles = storage::load::<Profiles>(&self.config.join(PROFILES));
        View {
            profile_error: profiles.is_err(),
            profiles: profiles.unwrap_or_default().into_keys().collect(),
            history: self
                .workflows
                .history
                .iter()
                .rev()
                .map(|(s, _)| s.clone())
                .collect(),
        }
    }
    pub fn initial(&self) -> Snapshot {
        let mut view = self.snapshot();
        view.gateway_pending = self.library.servers.iter().any(|s| {
            s.agents.contains("bb")
                || self
                    .applied
                    .get(&s.id)
                    .is_some_and(|r| r.contains_key("bb"))
        });
        view
    }
    pub fn preview(&mut self, action: Action) -> Result<Preview, String> {
        self.workflows.pending = None;
        let plan = if let Action::Undo { id } = &action {
            let (_, plan) = self
                .workflows
                .history
                .iter()
                .find(|(s, _)| &s.id == id)
                .ok_or("Undo unavailable")?;
            plan.verify()?;
            plan.clone()
        } else {
            let issues = std::mem::take(&mut self.issues);
            let result = plan::capture(|| self.mutate(action.clone()));
            self.issues = issues;
            self.reload()?;
            result?
        };
        if plan.gateway && matches!(action, Action::Batch { .. } | Action::Profile { .. }) {
            return Err("Change bb MCP Gateway separately".into());
        }
        let id = uuid::Uuid::new_v4().to_string();
        let files = plan
            .changes()
            .map(|(path, a, b)| diff(home_relative(path, &self.home), a, b))
            .collect();
        let mut assignments = Vec::new();
        for (path, before, after) in plan.changes() {
            if path == self.config.join(MCP_FILE) {
                assignments = targets(before, after)?;
            }
        }
        let preview = Preview {
            id: id.clone(),
            targets: assignments,
            files,
            gateway: plan.gateway,
            undoable: !plan.gateway && plan.bytes() <= MAX_BYTES,
        };
        self.workflows.pending = Some((id, plan, action));
        Ok(preview)
    }
    pub fn cancel(&mut self, id: &str) {
        if self
            .workflows
            .pending
            .as_ref()
            .is_some_and(|(token, _, _)| token == id)
        {
            self.workflows.pending = None;
        }
    }
    pub fn confirm(&mut self, id: &str) -> Result<Snapshot, String> {
        let (token, plan, action) = self
            .workflows
            .pending
            .take()
            .filter(|(token, _, _)| token == id)
            .ok_or("Preview expired")?;
        if plan.gateway {
            plan.verify()?;
            return self.change(action);
        }
        let undo = plan.commit()?;
        let history = &mut self.workflows.history;
        if let Action::Undo { id } = action {
            history.retain(|(s, _)| s.id != id);
        } else if undo.changes().next().is_some() && undo.bytes() <= MAX_BYTES {
            let files = undo
                .changes()
                .map(|(path, _, _)| home_relative(path, &self.home))
                .collect();
            history.push((
                Summary {
                    id: token,
                    files,
                    time: SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_secs(),
                },
                undo,
            ));
            while history.len() > 20
                || history.iter().map(|(_, p)| p.bytes()).sum::<usize>() > MAX_BYTES
            {
                history.remove(0);
            }
        }
        self.refresh()
    }
    pub(super) fn batch(
        &mut self,
        servers: BTreeSet<String>,
        agent: String,
        enabled: bool,
        from: Option<String>,
    ) -> Result<(), String> {
        if !plan::staging()
            || servers.is_empty()
            || from.as_ref() == Some(&agent)
            || (!enabled && from.is_some())
        {
            return Err("Invalid batch".into());
        }
        for id in servers {
            let server = self.server_mut(&id)?;
            let mut agents = server.agents.clone();
            if let Some(source) = &from
                && !agents.remove(source)
            {
                return Err(format!("{}: missing source assignment", server.key));
            }
            if enabled {
                agents.insert(agent.clone());
            } else {
                agents.remove(&agent);
            }
            let switches = Switches {
                enabled: server.enabled || enabled,
                agents,
            };
            self.switch(&id, switches)?;
        }
        storage::save(&self.config.join(MCP_FILE), &self.library)
    }
    fn switch(&mut self, id: &str, next: Switches) -> Result<(), String> {
        let server = self.server_mut(id)?.clone();
        let changed: Vec<_> = next
            .agents
            .union(&server.agents)
            .filter(|agent| {
                server.enabled != next.enabled
                    || next.agents.contains(*agent) != server.agents.contains(*agent)
            })
            .cloned()
            .collect();
        for agent in &changed {
            let definition = self.definition(agent)?;
            if next.agents.contains(agent) && next.enabled {
                if !self.local.agents.get(agent).is_some_and(|a| a.enabled) {
                    return Err(format!("Enable {} in Settings first", definition.name));
                }
                if !adapters::get(&definition.adapter)?
                    .supports_global_connection(server.connection_for(agent))
                {
                    return Err(format!(
                        "{}: unsupported connection for {}",
                        server.key, definition.name
                    ));
                }
                self.check_project_assignments(id, Some(agent))?;
            }
        }
        let server = self.server_mut(id)?;
        server.enabled = next.enabled;
        server.agents = next.agents;
        for agent in changed {
            self.reconcile_scope(Some(id), Some(&agent), true);
        }
        Ok(())
    }
    pub(super) fn profile(&mut self, name: String, mode: ProfileMode) -> Result<(), String> {
        let path = self.config.join(PROFILES);
        let mut profiles: Profiles = storage::load(&path)?;
        let name = name.trim();
        if !plan::staging()
            || name.is_empty()
            || name.chars().count() > 64
            || name.chars().any(char::is_control)
        {
            return Err("Invalid profile name".into());
        }
        match mode {
            ProfileMode::Save => {
                if profiles.contains_key(name) {
                    return Err("Profile already exists".into());
                }
                let servers = self
                    .library
                    .servers
                    .iter()
                    .map(|s| {
                        (
                            s.id.clone(),
                            Switches {
                                enabled: s.enabled,
                                agents: s.agents.clone(),
                            },
                        )
                    })
                    .collect();
                profiles.insert(
                    name.into(),
                    Profile {
                        servers,
                        subagents: self.subagents.switches(),
                    },
                );
            }
            ProfileMode::Delete => {
                profiles.remove(name).ok_or("Unknown profile")?;
            }
            ProfileMode::Apply => {
                let profile = profiles.remove(name).ok_or("Unknown profile")?;
                for (id, switches) in profile.servers {
                    self.switch(&id, switches)?;
                }
                storage::save(&self.config.join(MCP_FILE), &self.library)?;
                let current = self.subagents.switches();
                for (id, enabled) in profile.subagents {
                    if current.get(&id).copied() != Some(enabled) {
                        self.change_subagents(subagents::Action::Enable { id, enabled })?;
                    }
                }
                return Ok(());
            }
        }
        storage::save(&path, &profiles)
    }
    pub(super) fn resolve(
        &mut self,
        server: String,
        agent: String,
        mode: Resolution,
    ) -> Result<(), String> {
        if !plan::staging() {
            return Err("Preview required".into());
        }
        let item = self.server_mut(&server)?.clone();
        if matches!(mode, Resolution::Release) {
            if let Some(records) = self.applied.get_mut(&server) {
                records.remove(&agent);
            }
            self.server_mut(&server)?.agents.remove(&agent);
        } else {
            let record = self
                .applied
                .get(&server)
                .and_then(|r| r.get(&agent))
                .filter(|r| r.previous.is_some() || r.expected.is_some())
                .ok_or("This entry is not managed")?;
            let (path, actual) = self.adoption_source(&agent, &item.key)?;
            if path != record.path {
                return Err("Managed entry points to a different file".into());
            }
            self.check_config_owner(&agent, &path)?;
            let hash = storage::fingerprint(&actual);
            let mut record = Applied {
                path,
                previous: Some(hash.clone()),
                expected: Some(hash),
                imported: record.imported.clone(),
            };
            if matches!(mode, Resolution::External) {
                let adapter = adapters::get(&self.definition(&agent)?.adapter)?;
                let connection = adapter
                    .decode(&actual)
                    .ok_or("Unsupported external connection")?;
                connection.validate()?;
                let enabled = native_enabled(&actual);
                if enabled {
                    self.check_project_assignments(&server, Some(&agent))?;
                    if !item.enabled
                        || !self
                            .local
                            .agents
                            .get(&agent)
                            .is_some_and(|state| state.enabled)
                    {
                        return Err("Enable the server and agent first".into());
                    }
                }
                let item = self.server_mut(&server)?;
                if enabled {
                    item.agents.insert(agent.clone());
                } else {
                    item.agents.remove(&agent);
                }
                item.agent_connections.insert(agent.clone(), connection);
                record.imported = Some(actual);
            }
            self.applied
                .entry(server.clone())
                .or_default()
                .insert(agent.clone(), record);
            if matches!(mode, Resolution::Restore) {
                self.reconcile_scope(Some(&server), Some(&agent), true);
            }
        }
        storage::save(&self.config.join(MCP_FILE), &self.library)?;
        self.save_applied()
    }
}
