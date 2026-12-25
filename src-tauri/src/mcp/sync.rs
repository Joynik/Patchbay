mod gateway;
mod projects;
pub mod resources;
pub(crate) mod subagents;
pub mod workflows;

use super::{
    Connection, Library, Local, Server,
    adapters::{self, Adapter},
};
use crate::{
    agents::{self, Definition},
    error_log, storage,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::rc::Rc;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct Applied {
    path: PathBuf,
    previous: Option<String>,
    expected: Option<String>,
    #[serde(default)]
    imported: Option<Value>,
}

type AppliedMap = BTreeMap<String, BTreeMap<String, Applied>>;

#[derive(Serialize)]
pub struct Discovered {
    key: String,
    supported: bool,
    connection: Option<Connection>,
    revision: String,
    removable: bool,
    hidden: bool,
}

#[derive(Serialize)]
pub struct AgentMcpSection {
    path: PathBuf,
    entries: adapters::Entries,
}

#[derive(Clone, Deserialize)]
pub struct DiscoveredTarget {
    agent: String,
    revision: String,
}

fn home_relative(path: &Path, home: &Path) -> PathBuf {
    for (levels, ancestor) in home.ancestors().enumerate() {
        if let Ok(relative) = path.strip_prefix(ancestor) {
            let mut display = PathBuf::from("~");
            display.extend(std::iter::repeat_n("..", levels));
            if !relative.as_os_str().is_empty() {
                display.push(relative);
            }
            return display;
        }
    }
    path.to_path_buf()
}

#[derive(Serialize)]
pub struct AgentView {
    id: String,
    name: String,
    folder: Option<PathBuf>,
    display_folder: Option<PathBuf>,
    rules_file: Option<String>,
    supports_hooks: bool,
    mcp_gateway: bool,
    override_folder: Option<PathBuf>,
    config_file: Option<PathBuf>,
    enabled: bool,
    supports_http: bool,
    supports_sse: bool,
    supports_env_headers: bool,
    discovered: Vec<Discovered>,
    applied: usize,
    #[serde(skip)]
    active_connections: BTreeMap<String, Option<Connection>>,
    error: Option<String>,
}

#[derive(Serialize)]
pub struct Snapshot {
    workflow: workflows::View,
    gateway_pending: bool,
    subagents: subagents::View,
    hook_counts: Option<resources::hooks::HookCounts>,
    servers: Vec<Server>,
    projects: Vec<projects::ProjectView>,
    agents: Vec<AgentView>,
    theme: String,
    locale: String,
    text_size: super::TextSize,
    sections: super::Sections,
    format_markdown: bool,
    formatter_available: bool,
    issues: Vec<Issue>,
}

#[derive(Serialize)]
struct Issue {
    agent: String,
    server: String,
    message: String,
    path: Option<PathBuf>,
}

impl Action {
    fn preferences(&self) -> bool {
        matches!(
            self,
            Self::Settings { .. }
                | Self::TextSize { .. }
                | Self::Sections { .. }
                | Self::FormatMarkdown { .. }
        )
    }
}

#[derive(Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Action {
    Batch {
        servers: BTreeSet<String>,
        agent: String,
        enabled: bool,
        from: Option<String>,
    },
    Profile {
        name: String,
        mode: workflows::ProfileMode,
    },
    Resolve {
        agent: String,
        server: String,
        mode: workflows::Resolution,
    },
    Undo {
        id: String,
    },
    Subagents {
        action: subagents::Action,
    },
    Add {
        key: Option<String>,
        #[serde(default)]
        disabled: bool,
        name: String,
        homepage: Option<String>,
        documentation: Option<String>,
        connection: Connection,
    },
    Edit {
        server: String,
        name: String,
        homepage: Option<String>,
        documentation: Option<String>,
        connection: Connection,
    },
    AgentConnection {
        server: String,
        agent: String,
        connection: Option<Connection>,
    },
    Remove {
        server: String,
    },
    Release {
        server: String,
    },
    Global {
        server: String,
        enabled: bool,
    },
    Assign {
        server: String,
        agent: String,
        enabled: bool,
    },
    Manage {
        agent: String,
        enabled: bool,
    },
    Folder {
        agent: String,
        folder: Option<PathBuf>,
    },
    Adopt {
        agents: Vec<String>,
        key: String,
        expected: Option<Connection>,
    },
    RemoveDiscovered {
        key: String,
        targets: Vec<DiscoveredTarget>,
    },
    DiscoveryVisibility {
        key: String,
        agents: Vec<String>,
        hidden: bool,
    },
    Settings {
        theme: String,
        locale: String,
    },
    Sections {
        sections: super::Sections,
    },
    FormatMarkdown {
        enabled: bool,
    },
    TextSize {
        size: super::TextSize,
    },
    AgentOrder {
        ids: Vec<String>,
    },
    SaveProject {
        id: Option<String>,
        name: String,
        folder: PathBuf,
    },
    ReleaseProjectHook {
        project: String,
        agent: String,
        id: String,
    },
    RemoveProject {
        id: String,
    },
    ProjectRelease {
        project: String,
        server: String,
        agent: String,
    },
    ProjectAssign {
        project: String,
        server: String,
        agent: String,
        enabled: bool,
    },
    Retry,
    RetryAssignment {
        server: String,
        agent: String,
    },
}

const MCP_FILE: &str = "mcp.json";
const SETTINGS_FILE: &str = "settings.json";
const PROJECT_FILE: &str = "project.json";
const APPLIED_FILE: &str = "applied.json";

struct ParsedConfig {
    source: Option<String>,
    entries: adapters::Entries,
}
type ConfigResult = Result<Rc<ParsedConfig>, String>;

#[derive(Default)]
struct Scan {
    configs: BTreeMap<(String, PathBuf), ConfigResult>,
    owners: BTreeMap<(String, PathBuf), Result<(), String>>,
    gateway: gateway::Listing,
}
impl Scan {
    fn read(&mut self, agent: &str, adapter: &dyn Adapter, path: &Path) -> ConfigResult {
        self.configs
            .entry((agent.into(), path.into()))
            .or_insert_with(|| {
                let source = storage::read(path)?;
                let entries = adapter.read(source.as_deref().unwrap_or_default())?;
                Ok(Rc::new(ParsedConfig { source, entries }))
            })
            .clone()
    }
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum Update {
    Full(Box<Snapshot>),
    Preferences {
        theme: String,
        locale: String,
        text_size: super::TextSize,
        sections: super::Sections,
        format_markdown: bool,
    },
}

pub struct Workspace {
    workflows: workflows::Session,
    home: PathBuf,
    config: PathBuf,
    definitions: Vec<Definition>,
    library: Library,
    local: Local,
    applied: AppliedMap,
    issues: Vec<Issue>,
    projects: Vec<projects::Project>,
    subagents: subagents::Store,
}

impl Workspace {
    pub fn open(home: PathBuf, legacy_data: PathBuf) -> Result<Self, String> {
        let config = home.join(".config/patchbay");
        if let Err(error) = error_log::prepare(&config) {
            eprintln!("Could not create the Patchbay logs directory: {error}");
        }
        let result = Self::open_config(home, &config, &legacy_data);
        error_log::report(&config, "Workspace startup failed", result)
    }

    fn open_config(home: PathBuf, config: &Path, legacy_data: &Path) -> Result<Self, String> {
        fs::create_dir_all(config).map_err(|error| error.to_string())?;
        let applied = load_applied(config, legacy_data)?;
        let library = load_library(config)?;
        let local = storage::load(&config.join(SETTINGS_FILE))?;
        let projects = storage::load(&config.join(PROJECT_FILE))?;
        let subagents = subagents::Store::load(config)?;
        storage::create_json_if_missing(&config.join(MCP_FILE), &library)?;
        storage::create_json_if_missing(&config.join(SETTINGS_FILE), &local)?;
        storage::create_json_if_missing(&config.join(PROJECT_FILE), &projects)?;
        let mut workspace = Self {
            workflows: Default::default(),
            home,
            local,
            applied,
            projects,
            subagents,
            config: config.into(),
            definitions: agents::definitions()?,
            library,
            issues: Vec::new(),
        };
        // The initial refresh checks bb. Do not launch external processes during setup.
        let mut scan = Scan::default();
        for index in 0..workspace.library.servers.len() {
            let server = workspace.library.servers[index].clone();
            workspace.reconcile_server(&server, None, false, &mut scan, false);
        }
        Ok(workspace)
    }

    fn definition(&self, id: &str) -> Result<&Definition, String> {
        self.definitions
            .iter()
            .find(|definition| definition.id == id)
            .ok_or_else(|| "Unknown agent".into())
    }

    fn folder(&self, definition: &Definition) -> Option<PathBuf> {
        definition.folder(
            &self.home,
            self.local
                .agents
                .get(&definition.id)
                .and_then(|state| state.folder.as_deref()),
        )
    }

    fn check_config_owner(&self, agent: &str, path: &Path) -> Result<(), String> {
        self.check_project_path_owner(path)?;
        for other in self
            .definitions
            .iter()
            .filter(|definition| definition.id != agent)
        {
            let active = self
                .local
                .agents
                .get(&other.id)
                .is_some_and(|state| state.enabled);
            let recorded = self
                .applied
                .values()
                .filter_map(|agents| agents.get(&other.id))
                .any(|record| {
                    record.path == path && (record.previous.is_some() || record.expected.is_some())
                });
            let shared = active
                && self
                    .folder(other)
                    .and_then(|folder| {
                        let adapter = adapters::get(&other.adapter).ok()?;
                        config_path(adapter, &folder, &self.home).ok()
                    })
                    .as_deref()
                    == Some(path);
            if recorded || shared {
                return Err(format!(
                    "Configuration file is shared with {}. Disable its management or choose a separate folder.",
                    other.name
                ));
            }
        }
        Ok(())
    }

    fn check_local_path(&self, path: &Path, global: &Path) -> Result<(), String> {
        if path == global
            || (path.exists()
                && path.canonicalize().is_ok_and(|local| {
                    global
                        .canonicalize()
                        .is_ok_and(|resolved| local == resolved)
                }))
        {
            return Err("Project configuration overlaps an agent's global configuration".into());
        }
        Ok(())
    }

    fn save_applied(&self) -> Result<(), String> {
        storage::save(&self.config.join(APPLIED_FILE), &self.applied)
    }

    pub(crate) fn report_error<T, E>(
        &self,
        operation: &'static str,
        result: Result<T, E>,
    ) -> Result<T, E> {
        error_log::report(&self.config, operation, result)
    }

    pub fn probe_connection(&self, id: &str, agent: Option<&str>) -> Result<Connection, String> {
        load_library(&self.config)?
            .servers
            .into_iter()
            .find(|server| server.id == id)
            .and_then(|server| match agent {
                None => Some(server.connection),
                Some(id)
                    if server.agents.contains(id) || server.agent_connections.contains_key(id) =>
                {
                    Some(server.connection_for(id).clone())
                }
                _ => None,
            })
            .ok_or_else(|| "Unknown server or agent".into())
    }

    fn server_mut(&mut self, id: &str) -> Result<&mut Server, String> {
        self.library
            .servers
            .iter_mut()
            .find(|server| server.id == id)
            .ok_or_else(|| "Unknown server".into())
    }

    fn reload(&mut self) -> Result<(), String> {
        let library = load_library(&self.config)?;
        let local = storage::load(&self.config.join(SETTINGS_FILE))?;
        let applied = storage::load(&self.config.join(APPLIED_FILE))?;
        self.projects = storage::load(&self.config.join(PROJECT_FILE))?;
        self.subagents = subagents::Store::load(&self.config)?;
        self.library = library;
        self.local = local;
        self.applied = applied;
        Ok(())
    }

    pub fn refresh(&mut self) -> Result<Snapshot, String> {
        self.reload()?;
        let mut scan = Scan::default();
        self.reconcile_with(None, None, false, &mut scan);
        Ok(self.snapshot_with(&mut scan))
    }

    pub fn agent_mcp_sections(&self, agent: &str) -> Result<Vec<AgentMcpSection>, String> {
        let definition = self.definition(agent)?;
        let folder = self
            .folder(definition)
            .ok_or("Agent settings folder not found")?;
        let adapter = adapters::get(&definition.adapter)?;
        if agent == "bb" {
            self.gateway_folder(&folder)?;
            return gateway::preview(&folder);
        }
        let mut sections = Vec::new();
        for (path, source) in config_sources(adapter, &folder, &self.home)? {
            let entries = adapter.read(&source)?;
            if !entries.is_empty() {
                sections.push(AgentMcpSection { path, entries });
            }
        }
        Ok(sections)
    }

    pub fn snapshot(&self) -> Snapshot {
        self.snapshot_with(&mut Scan::default())
    }
    fn snapshot_with(&self, scan: &mut Scan) -> Snapshot {
        let indexed: BTreeMap<_, _> = self
            .library
            .servers
            .iter()
            .map(|server| (server.key.as_str(), server))
            .collect();
        let mut agents: Vec<_> = self
            .definitions
            .iter()
            .map(|definition| {
                let state = self.local.agents.get(&definition.id);
                let folder = self.folder(definition);
                let mut view = AgentView {
                    id: definition.id.clone(),
                    name: definition.name.clone(),
                    folder: folder.clone(),
                    display_folder: folder.as_deref().map(|path| home_relative(path, &self.home)),
                    rules_file: definition.rules.clone(),
                    supports_hooks: self.supports_hooks(definition),
                    mcp_gateway: definition.id == "bb",
                    override_folder: state.and_then(|state| state.folder.clone()),
                    config_file: None,
                    enabled: state.is_some_and(|state| state.enabled),
                    supports_http: false,
                    supports_sse: false,
                    supports_env_headers: false,
                    discovered: Vec::new(),
                    applied: 0,
                    active_connections: BTreeMap::new(),
                    error: None,
                };
                let result = (|| -> Result<(), String> {
                    let adapter = adapters::get(&definition.adapter)?;
                    if view.mcp_gateway {
                        for server in &self.library.servers {
                            let managed = self.applied.get(&server.id)
                                .and_then(|records| records.get("bb"))
                                .is_some_and(|record| record.expected.is_some());
                            let failed = self.issues.iter()
                                .any(|issue| issue.agent == "bb" && issue.server == server.id);
                            if managed && !failed {
                                view.applied += 1;
                                view.active_connections.insert(
                                    server.key.clone(),
                                    Some(server.connection_for("bb").clone()),
                                );
                            }
                        }
                    }
                    view.supports_http = adapter.supports_http();
                    view.supports_sse = adapter.supports_sse();
                    view.supports_env_headers = adapter.supports_env_headers();
                    let Some(folder) = folder.filter(|_| adapter.has_global_file()) else {
                        return Ok(());
                    };
                    let path = config_path(adapter, &folder, &self.home)?;
                    view.config_file = Some(path.clone());
                    let mut seen = BTreeMap::new();
                    let extra = additional_config_paths(adapter, &folder, &path)?;
                    let multiple = !extra.is_empty();
                    for path in std::iter::once(path).chain(extra) {
                        let parsed = scan.read(&definition.id, adapter, &path)?;
                        for (key, value) in &parsed.entries {
                            if let Some(previous) = seen.get(key) {
                                if previous != value {
                                    view.error = Some(format!(
                                        "MCP ID {key}: opencode.json and opencode.jsonc contain different settings."
                                    ));
                                }
                                continue;
                            }
                            if multiple { seen.insert(key.clone(), value.clone()); }
                            if native_enabled(value) {
                                view.active_connections
                                    .insert(key.clone(), adapter.decode(value));
                            }
                            let hash = storage::fingerprint(value);
                            let managed = indexed.get(key.as_str()).is_some_and(|server| {
                                self
                                        .applied
                                        .get(&server.id)
                                        .and_then(|agents| agents.get(&definition.id))
                                        .is_some_and(|record| {
                                            record.path == path
                                                && (record.expected.as_ref() == Some(&hash)
                                                    || record.previous.as_ref() == Some(&hash))
                                        })
                            });
                            if managed {
                                view.applied += usize::from(native_enabled(value));
                            } else {
                                let connection = adapter
                                    .decode(value)
                                    .filter(|connection| connection.validate().is_ok());
                                view.discovered.push(Discovered {
                                    key: key.clone(),
                                    supported: connection.is_some(),
                                    connection,
                                    revision: discovery_revision(&path, &hash),
                                    hidden: self
                                        .local
                                        .hidden_discoveries
                                        .get(&definition.id)
                                        .is_some_and(|keys| keys.contains(key)),
                                    removable: !self.protects_discovered_entry(
                                        &definition.id, &path, key,
                                    ),
                                });
                            }
                        }
                    }
                    Ok(())
                })();
                view.error = result.err().or(view.error);
                view
            })
            .collect();
        agents.sort_by_key(|agent| {
            self.local
                .agent_order
                .iter()
                .position(|id| id == &agent.id)
                .unwrap_or(usize::MAX)
        });
        Snapshot {
            workflow: self.workflow_view(),
            gateway_pending: false,
            subagents: self.subagent_view(),
            hook_counts: self.hook_counts(),
            projects: self.project_views(&agents),
            servers: self.library.servers.clone(),
            agents,
            theme: self.local.theme.clone(),
            locale: self.local.locale.clone(),
            text_size: self.local.text_size,
            sections: self.local.sections,
            format_markdown: self.local.format_markdown,
            formatter_available: resources::rules::rumdl_path().is_some(),
            issues: self
                .issues
                .iter()
                .map(|issue| Issue {
                    agent: issue.agent.clone(),
                    server: issue.server.clone(),
                    message: issue.message.clone(),
                    path: issue.path.clone(),
                })
                .collect(),
        }
    }

    pub fn update(&mut self, action: Action) -> Result<Update, String> {
        if action.preferences() {
            self.mutate(action)?;
            return Ok(Update::Preferences {
                theme: self.local.theme.clone(),
                locale: self.local.locale.clone(),
                text_size: self.local.text_size,
                sections: self.local.sections,
                format_markdown: self.local.format_markdown,
            });
        }
        self.change(action).map(|v| Update::Full(Box::new(v)))
    }
    pub fn change(&mut self, action: Action) -> Result<Snapshot, String> {
        self.mutate(action)?;
        Ok(self.snapshot())
    }

    fn mutate(&mut self, action: Action) -> Result<(), String> {
        // Preferences never need the MCP library, project files or subagent store.
        if action.preferences() {
            self.local = storage::load(&self.config.join(SETTINGS_FILE))?;
        } else {
            self.reload()?;
        }
        let save_library = matches!(
            action,
            Action::Add { .. }
                | Action::Adopt { .. }
                | Action::Global { .. }
                | Action::Assign { .. }
        );
        let save_settings = matches!(
            action,
            Action::Manage { .. }
                | Action::Folder { .. }
                | Action::Adopt { .. }
                | Action::Settings { .. }
                | Action::Sections { .. }
                | Action::FormatMarkdown { .. }
                | Action::TextSize { .. }
                | Action::AgentOrder { .. }
        );
        let scope = match &action {
            Action::Global { server, .. } => Some((Some(server.clone()), None)),
            Action::Assign { server, agent, .. } | Action::RetryAssignment { server, agent } => {
                Some((Some(server.clone()), Some(agent.clone())))
            }
            Action::Manage { agent, .. } | Action::Folder { agent, .. } => {
                Some((None, Some(agent.clone())))
            }
            Action::Retry => Some((None, None)),
            _ => None,
        };
        match action {
            Action::Batch {
                servers,
                agent,
                enabled,
                from,
            } => return self.batch(servers, agent, enabled, from),
            Action::Profile { name, mode } => return self.profile(name, mode),
            Action::Resolve {
                server,
                agent,
                mode,
            } => return self.resolve(server, agent, mode),
            Action::Undo { .. } => return Err("Preview required".into()),
            Action::ReleaseProjectHook { project, agent, id } => {
                self.release_project_hook(&project, &agent, &id)?;
                return Ok(());
            }
            Action::Subagents { action } => {
                self.change_subagents(action)?;
                return Ok(());
            }
            Action::Add {
                key,
                disabled,
                name,
                homepage,
                documentation,
                connection,
            } => {
                let key = key.unwrap_or_else(|| name.clone());
                let name = name.trim().to_owned();
                super::validate_server_name(&key)?;
                connection.validate_input(None)?;
                if self.library.servers.iter().any(|server| server.key == key) {
                    return Err("This server name is already in the library".into());
                }
                self.library.servers.push(Server {
                    id: uuid::Uuid::new_v4().to_string(),
                    name: if name.is_empty() { key.clone() } else { name },
                    key,
                    homepage: validate_link(homepage)?.unwrap_or_default(),
                    documentation: validate_link(documentation)?.unwrap_or_default(),
                    connection,
                    agent_connections: BTreeMap::new(),
                    enabled: !disabled,
                    agents: BTreeSet::new(),
                });
            }
            Action::Edit {
                server,
                name,
                homepage,
                documentation,
                connection,
            } => {
                let item = self
                    .library
                    .servers
                    .iter()
                    .find(|item| item.id == server)
                    .ok_or("Unknown server")?;
                connection.validate_input(Some(&item.connection))?;
                let changed = item.connection != connection;
                let mut targets = Vec::new();
                if changed {
                    for definition in &self.definitions {
                        if item.agent_connections.contains_key(&definition.id) {
                            continue;
                        }
                        self.check_project_assignments(&server, Some(&definition.id))?;
                        if item.agents.contains(&definition.id)
                            || self
                                .applied
                                .get(&server)
                                .is_some_and(|r| r.contains_key(&definition.id))
                        {
                            targets.push(definition.id.clone());
                        }
                        let imported = self
                            .applied
                            .get(&server)
                            .and_then(|records| records.get(&definition.id))
                            .and_then(|record| record.imported.as_ref());
                        if item.agents.contains(&definition.id) || imported.is_some() {
                            let adapter = adapters::get(&definition.adapter)?;
                            if connection.has_env_headers()
                                && adapter.supports_http()
                                && !adapter.supports_env_headers()
                            {
                                return Err(format!(
                                    "{} does not support HTTP headers from environment variables",
                                    definition.name
                                ));
                            }
                            if !adapter.supports_global_connection(&connection) {
                                return Err(format!(
                                    "{} does not support this transport in its local configuration",
                                    definition.name
                                ));
                            }
                            if let Some(value) = imported {
                                edit_imported_connection(adapter, value, &connection)?;
                            }
                        }
                    }
                }
                let homepage = validate_link(homepage)?;
                let documentation = validate_link(documentation)?;
                let item = self.server_mut(&server)?;
                item.name = if name.trim().is_empty() {
                    item.key.clone()
                } else {
                    name.trim().into()
                };
                if let Some(homepage) = homepage {
                    item.homepage = homepage;
                }
                if let Some(documentation) = documentation {
                    item.documentation = documentation;
                }
                item.connection = connection;
                storage::save(&self.config.join(MCP_FILE), &self.library)?;
                for agent in targets {
                    self.reconcile_scope(Some(&server), Some(&agent), true);
                }
                return Ok(());
            }
            Action::AgentConnection {
                server,
                agent,
                connection,
            } => {
                self.set_agent_connection(&server, &agent, connection)?;
                return Ok(());
            }
            Action::Remove { server } => {
                self.check_project_assignments(&server, None)?;
                self.server_mut(&server)?.enabled = false;
                storage::save(&self.config.join(MCP_FILE), &self.library)?;
                self.reconcile_scope(Some(&server), None, true);
                if self.issues.iter().any(|issue| issue.server == server) {
                    return Ok(());
                }
                self.library.servers.retain(|item| item.id != server);
                storage::save(&self.config.join(MCP_FILE), &self.library)?;
                self.applied.remove(&server);
                self.save_applied()?;
                return Ok(());
            }
            Action::Release { server } => {
                self.check_project_assignments(&server, None)?;
                self.server_mut(&server)?;
                self.library.servers.retain(|item| item.id != server);
                storage::save(&self.config.join(MCP_FILE), &self.library)?;
                self.applied.remove(&server);
                self.save_applied()?;
                self.reconcile(false);
                return Ok(());
            }
            Action::Global { server, enabled } => {
                if enabled {
                    let item = self
                        .library
                        .servers
                        .iter()
                        .find(|item| item.id == server)
                        .ok_or("Unknown server")?;
                    for agent in &item.agents {
                        self.check_project_assignments(&server, Some(agent))?;
                    }
                }
                self.server_mut(&server)?.enabled = enabled;
            }
            Action::Assign {
                server,
                agent,
                enabled,
            } => {
                let adapter = adapters::get(&self.definition(&agent)?.adapter)?;
                if enabled
                    && self
                        .library
                        .servers
                        .iter()
                        .any(|item| item.id == server && item.enabled)
                {
                    self.check_project_assignments(&server, Some(&agent))?;
                }
                let item = self.server_mut(&server)?;
                if enabled {
                    if !adapter.supports_global_connection(item.connection_for(&agent)) {
                        return Err(
                            "This agent does not support this transport in its local configuration"
                                .into(),
                        );
                    }
                    item.agents.insert(agent);
                } else {
                    item.agents.remove(&agent);
                }
            }
            Action::Manage { agent, enabled } => {
                let definition = self.definition(&agent)?;
                if enabled {
                    let folder = self
                        .folder(definition)
                        .ok_or("Agent settings folder not found")?;
                    let adapter = adapters::get(&definition.adapter)?;
                    if adapter.has_global_file() {
                        let path = config_path(adapter, &folder, &self.home)?;
                        self.check_config_owner(&agent, &path)?;
                    }
                }
                self.local.agents.entry(agent).or_default().enabled = enabled;
            }
            Action::Folder { agent, folder } => {
                let definition = self.definition(&agent)?;
                if folder
                    .as_ref()
                    .is_some_and(|path| !path.is_absolute() || !path.is_dir())
                {
                    return Err("Choose an existing folder using an absolute path".into());
                }
                if self
                    .local
                    .agents
                    .get(&agent)
                    .is_some_and(|state| state.enabled)
                    && let Some(resolved) = definition.folder(&self.home, folder.as_deref())
                {
                    let adapter = adapters::get(&definition.adapter)?;
                    if adapter.has_global_file() {
                        let path = config_path(adapter, &resolved, &self.home)?;
                        self.check_config_owner(&agent, &path)?;
                    }
                }
                self.local.agents.entry(agent).or_default().folder = folder;
            }
            Action::Adopt {
                agents,
                key,
                expected,
            } => {
                if let Err(error) = self.adopt(&agents, &key, expected.as_ref()) {
                    self.reload()?;
                    return Err(error);
                }
                self.save_applied()?;
            }
            Action::RemoveDiscovered { key, targets } => {
                self.remove_discovered(&key, &targets)?;
                self.reconcile(false);
                return Ok(());
            }
            Action::DiscoveryVisibility {
                key,
                agents,
                hidden,
            } => {
                for agent in &agents {
                    self.definition(agent)?;
                }
                for agent in agents {
                    if hidden {
                        self.local
                            .hidden_discoveries
                            .entry(agent)
                            .or_default()
                            .insert(key.clone());
                    } else if let Some(keys) = self.local.hidden_discoveries.get_mut(&agent) {
                        keys.remove(&key);
                        if keys.is_empty() {
                            self.local.hidden_discoveries.remove(&agent);
                        }
                    }
                }
                storage::save(&self.config.join(SETTINGS_FILE), &self.local)?;
                return Ok(());
            }
            Action::Settings { theme, locale } => {
                if !["light", "dark"].contains(&theme.as_str())
                    || !["en", "ru", "uk", "zh-CN", "es", "de", "ja"].contains(&locale.as_str())
                {
                    return Err("Unknown theme or language".into());
                }
                self.local.theme = theme;
                self.local.locale = locale;
            }
            Action::Sections { sections } => {
                self.local.sections = sections;
            }
            Action::FormatMarkdown { enabled } => {
                if enabled && resources::rules::rumdl_path().is_none() {
                    return Err("rumdl is not installed".into());
                }
                self.local.format_markdown = enabled;
            }
            Action::TextSize { size } => {
                self.local.text_size = size;
            }
            Action::AgentOrder { ids } => {
                let expected: BTreeSet<_> =
                    self.definitions.iter().map(|agent| &agent.id).collect();
                if ids.len() != expected.len() || ids.iter().collect::<BTreeSet<_>>() != expected {
                    return Err("Agent order must contain every agent exactly once".into());
                }
                self.local.agent_order = ids;
            }
            Action::Retry => {}
            Action::RetryAssignment { server, agent } => {
                self.definition(&agent)?;
                self.server_mut(&server)?;
                self.reconcile_scope(Some(&server), Some(&agent), true);
                return Ok(());
            }
            Action::SaveProject { id, name, folder } => {
                self.save_project(id, name, folder)?;
                self.reconcile(false);
                return Ok(());
            }
            Action::RemoveProject { id } => {
                self.remove_project(&id)?;
                self.reconcile(false);
                return Ok(());
            }
            Action::ProjectRelease {
                project,
                server,
                agent,
            } => {
                self.release_project_assignment(&project, &server, &agent)?;
                self.reconcile(false);
                return Ok(());
            }
            Action::ProjectAssign {
                project,
                server,
                agent,
                enabled,
            } => {
                self.assign_project(&project, &server, &agent, enabled)?;
                self.reconcile(false);
                return Ok(());
            }
        }
        if save_library {
            storage::save(&self.config.join(MCP_FILE), &self.library)?;
        }
        if save_settings {
            storage::save(&self.config.join(SETTINGS_FILE), &self.local)?;
        }
        if let Some((server, agent)) = scope {
            self.reconcile_scope(server.as_deref(), agent.as_deref(), true);
        }
        Ok(())
    }

    fn adopt(
        &mut self,
        agents: &[String],
        key: &str,
        expected: Option<&Connection>,
    ) -> Result<(), String> {
        if agents.is_empty() {
            return Err("No agent configurations to adopt".into());
        }
        let mut sources = agents
            .iter()
            .map(|agent| {
                let (path, value) = self.adoption_source(agent, key)?;
                Ok((agent, path, value))
            })
            .collect::<Result<Vec<_>, String>>()?;
        // The first active entry determines the global state of a new library server.
        sources.sort_by_key(|(_, _, value)| !native_enabled(value));
        for (agent, path, value) in &sources {
            self.adopt_entry(agent, key, path.clone(), value.clone(), expected)?;
        }
        for (agent, path, value) in sources {
            if self.definition(agent)?.adapter == "opencode" {
                let destination = self.consolidate_opencode(agent, key, &value)?;
                if destination != path {
                    let id = &self
                        .library
                        .servers
                        .iter()
                        .find(|server| server.key == key)
                        .ok_or("Server was not added to the library")?
                        .id;
                    if let Some(record) = self
                        .applied
                        .get_mut(id)
                        .and_then(|entries| entries.get_mut(agent))
                    {
                        record.path = destination;
                    }
                }
            }
        }
        Ok(())
    }

    fn protects_discovered_entry(&self, agent: &str, path: &Path, key: &str) -> bool {
        self.library
            .servers
            .iter()
            .filter(|server| server.key == key)
            .any(|server| {
                (server.enabled && server.agents.contains(agent))
                    || self.applied.get(&server.id).is_some_and(|records| {
                        records.values().any(|record| {
                            record.path == path
                                && (record.previous.is_some() || record.expected.is_some())
                        })
                    })
            })
    }

    fn remove_discovered(&self, key: &str, targets: &[DiscoveredTarget]) -> Result<(), String> {
        if targets.is_empty() {
            return Err("No discovered entries to remove".into());
        }
        let mut files = BTreeMap::new();
        for target in targets {
            let definition = self.definition(&target.agent)?;
            let adapter = adapters::get(&definition.adapter)?;
            let folder = self
                .folder(definition)
                .ok_or("Agent settings folder not found")?;
            let (path, source, _) = find_config_entry(adapter, &folder, &self.home, key)?;
            if self.protects_discovered_entry(&target.agent, &path, key) {
                return Err(format!(
                    "{}: this entry is already managed in the library",
                    definition.name
                ));
            }

            let mut entries = adapter.read(&source)?;
            let entry = entries
                .remove(key)
                .ok_or("Server entry no longer exists. Rescan to update the list.")?;
            if discovery_revision(&path, &storage::fingerprint(&entry)) != target.revision {
                return Err(format!(
                    "{}: the discovered entry changed. Rescan before removing it.",
                    definition.name
                ));
            }
            let updated = adapter.update(&source, key, None)?;
            if adapter.read(&updated)? != entries {
                return Err(format!(
                    "{}: removing this entry would change other MCP entries",
                    definition.name
                ));
            }
            if let Some((_, previous_source, previous_update)) = files.get(&path) {
                if previous_source != &source || previous_update != &updated {
                    return Err("Agents share a configuration file but disagree on the edit".into());
                }
            } else {
                files.insert(path, (definition.name.as_str(), source, updated));
            }
        }

        for (path, (name, source, _)) in &files {
            verify_discovery_source(path, name, source)?;
        }
        for (removed, (path, (name, source, updated))) in files.into_iter().enumerate() {
            let result = verify_discovery_source(&path, name, &source)
                .and_then(|()| storage::atomic_write(&path, &updated));
            if let Err(error) = result {
                return Err(format!(
                    "{name}: removal stopped after updating {removed} configuration files. {error}"
                ));
            }
        }
        Ok(())
    }

    fn adoption_source(&self, agent: &str, key: &str) -> Result<(PathBuf, Value), String> {
        let definition = self.definition(agent)?;
        let adapter = adapters::get(&definition.adapter)?;
        let folder = self
            .folder(definition)
            .ok_or("Agent settings folder not found")?;
        if definition.adapter == "opencode" {
            let mut found = None;
            for (path, source) in config_sources(adapter, &folder, &self.home)? {
                if let Some(value) = adapter.read(&source)?.remove(key) {
                    if let Some((_, previous)) = &found {
                        if previous != &value {
                            return Err(format!(
                                "OpenCode: MCP ID {key} differs between opencode.json and opencode.jsonc."
                            ));
                        }
                    } else {
                        found = Some((path, value));
                    }
                }
            }
            return found
                .ok_or_else(|| "Server entry no longer exists. Rescan to update the list.".into());
        }
        let (path, _, value) = find_config_entry(adapter, &folder, &self.home, key)?;
        Ok((path, value))
    }

    fn consolidate_opencode(
        &self,
        agent: &str,
        key: &str,
        value: &Value,
    ) -> Result<PathBuf, String> {
        let definition = self.definition(agent)?;
        let adapter = adapters::get(&definition.adapter)?;
        let folder = self
            .folder(definition)
            .ok_or("Agent settings folder not found")?;
        let destination = config_path(adapter, &folder, &self.home)?;
        self.check_config_owner(agent, &destination)?;
        let mut sources = config_sources(adapter, &folder, &self.home)?.into_iter();
        sources.next();
        let Some((other, source)) = sources.next() else {
            return Ok(destination);
        };
        let mut entries = adapter.read(&source)?;
        let Some(existing) = entries.remove(key) else {
            return Ok(destination);
        };
        if &existing != value {
            return Err("OpenCode configuration changed. Rescan before importing.".into());
        }
        self.check_config_owner(agent, &other)?;
        let updated_source = adapter.update(&source, key, None)?;
        if adapter.read(&updated_source)? != entries {
            return Err("OpenCode edit would change other MCP entries".into());
        }

        let original = storage::read(&destination)?;
        let content = original.as_deref().unwrap_or_default();
        let mut destination_entries = adapter.read(content)?;
        let updated_destination = match destination_entries.get(key) {
            Some(existing) if existing == value => None,
            Some(_) => return Err("OpenCode has different settings for this MCP ID".into()),
            None => {
                let updated = adapter.update(content, key, Some(value.clone()))?;
                destination_entries.insert(key.into(), value.clone());
                if adapter.read(&updated)? != destination_entries {
                    return Err("OpenCode edit would change other MCP entries".into());
                }
                Some(updated)
            }
        };

        verify_discovery_source(&other, "OpenCode", &source)?;
        if storage::read(&destination)? != original {
            return Err("OpenCode configuration changed. Rescan before importing.".into());
        }
        if let Some(updated) = &updated_destination {
            resources::replace(&destination, &original, updated)?;
        }
        if let Err(error) = verify_discovery_source(&other, "OpenCode", &source)
            .and_then(|()| storage::atomic_write(&other, &updated_source))
        {
            if let Some(updated) = &updated_destination
                && storage::read(&destination)?.as_ref() == Some(updated)
            {
                if let Some(original) = original {
                    storage::atomic_write(&destination, &original)?;
                } else {
                    storage::remove(&destination)?;
                }
            }
            return Err(error);
        }
        Ok(destination)
    }

    fn adopt_entry(
        &mut self,
        agent: &str,
        key: &str,
        path: PathBuf,
        value: Value,
        expected: Option<&Connection>,
    ) -> Result<(), String> {
        self.check_config_owner(agent, &path)?;
        let adapter = adapters::get(&self.definition(agent)?.adapter)?;
        let connection = adapter
            .decode(&value)
            .ok_or("This server uses an unsupported configuration")?;
        connection.validate()?;
        if expected.is_some_and(|expected| expected != &connection) {
            return Err("The connection changed after comparison. Rescan before importing.".into());
        }
        let enabled = native_enabled(&value);
        if enabled
            && let Some(existing) = self.library.servers.iter().find(|server| server.key == key)
        {
            self.check_project_assignments(&existing.id, Some(agent))?;
        }
        let id = if let Some(existing) = self
            .library
            .servers
            .iter_mut()
            .find(|server| server.key == key)
        {
            if existing.connection_for(agent) != &connection {
                return Err("This key belongs to a different library server".into());
            }
            if self
                .applied
                .get(&existing.id)
                .and_then(|agents| agents.get(agent))
                .is_some()
            {
                return Err("This key is already recorded for this agent".into());
            }
            if enabled && !existing.enabled {
                existing.enabled = true;
                // Adopting an active entry must not reactivate other previously disabled agents.
                existing.agents.clear();
            }
            if enabled || !existing.enabled {
                existing.agents.insert(agent.into());
            }
            existing.id.clone()
        } else {
            let id = uuid::Uuid::new_v4().to_string();
            self.library.servers.push(Server {
                id: id.clone(),
                key: key.into(),
                name: key.into(),
                homepage: String::new(),
                documentation: String::new(),
                enabled,
                connection,
                agent_connections: BTreeMap::new(),
                agents: BTreeSet::from([agent.into()]),
            });
            id
        };
        let hash = storage::fingerprint(&value);
        self.applied.entry(id).or_default().insert(
            agent.into(),
            Applied {
                path,
                previous: Some(hash.clone()),
                expected: Some(hash),
                imported: Some(value),
            },
        );
        self.local.agents.entry(agent.into()).or_default().enabled = true;
        Ok(())
    }

    fn set_agent_connection(
        &mut self,
        server: &str,
        agent: &str,
        connection: Option<Connection>,
    ) -> Result<(), String> {
        let definition = self.definition(agent)?;
        let adapter = adapters::get(&definition.adapter)?;
        let item = self
            .library
            .servers
            .iter()
            .find(|item| item.id == server)
            .ok_or("Unknown server")?;
        let desired = connection.as_ref().unwrap_or(&item.connection);
        let previous = item.connection_for(agent);
        let changed = desired != previous;
        if let Some(connection) = &connection {
            connection.validate_input(Some(previous))?;
            if !adapter.supports(connection) {
                return Err(
                    "This agent does not support this transport in its local configuration".into(),
                );
            }
        }
        if changed {
            self.check_project_assignments(server, Some(agent))?;
            if item.agents.contains(agent) && !adapter.supports_global_connection(desired) {
                return Err(
                    "This agent does not support this transport in its local configuration".into(),
                );
            }
            if let Some(imported) = self
                .applied
                .get(server)
                .and_then(|records| records.get(agent))
                .and_then(|record| record.imported.as_ref())
            {
                edit_imported_connection(adapter, imported, desired)?;
            }
        }
        let item = self.server_mut(server)?;
        if let Some(connection) = connection {
            item.agent_connections.insert(agent.into(), connection);
        } else {
            item.agent_connections.remove(agent);
        }
        storage::save(&self.config.join(MCP_FILE), &self.library)?;
        if changed {
            self.reconcile_scope(Some(server), Some(agent), true);
        }
        Ok(())
    }

    fn reconcile(&mut self, write: bool) {
        self.reconcile_scope(None, None, write);
    }

    fn reconcile_scope(&mut self, server: Option<&str>, agent: Option<&str>, write: bool) {
        self.reconcile_with(server, agent, write, &mut Scan::default());
    }
    fn reconcile_with(
        &mut self,
        server: Option<&str>,
        agent: Option<&str>,
        write: bool,
        scan: &mut Scan,
    ) {
        self.issues.retain(|issue| {
            !server.is_none_or(|id| issue.server == id) || !agent.is_none_or(|id| issue.agent == id)
        });
        for index in 0..self.library.servers.len() {
            let item = &self.library.servers[index];
            if server.is_none_or(|id| item.id == id) {
                self.reconcile_server(&item.clone(), agent, write, scan, true);
                if server.is_some() {
                    break;
                }
            }
        }
    }

    fn reconcile_server(
        &mut self,
        server: &Server,
        agent: Option<&str>,
        write: bool,
        scan: &mut Scan,
        check_gateway: bool,
    ) {
        let mut targets = server.agents.clone();
        if let Some(records) = self.applied.get(&server.id) {
            targets.extend(records.keys().cloned());
        }
        for target in targets {
            if agent.is_some_and(|id| target != id) || self.definition(&target).is_err() {
                continue;
            }
            if let Err(message) = self.apply(server, &target, write, scan, check_gateway) {
                if write && storage::plan::staging() {
                    storage::plan::fail(&message);
                } else if write {
                    error_log::record(&self.config, "MCP assignment could not be applied");
                }
                let path = self
                    .applied
                    .get(&server.id)
                    .and_then(|agents| agents.get(&target))
                    .map(|record| record.path.clone());
                self.issues.push(Issue {
                    path,
                    server: server.id.clone(),
                    agent: target,
                    message,
                });
            }
        }
    }

    fn apply(
        &mut self,
        server: &Server,
        agent: &str,
        write: bool,
        scan: &mut Scan,
        check_gateway: bool,
    ) -> Result<(), String> {
        let definition = self.definition(agent)?;
        let adapter = adapters::get(&definition.adapter)?;
        let wanted = server.enabled
            && server.agents.contains(agent)
            && self
                .local
                .agents
                .get(agent)
                .is_some_and(|state| state.enabled);
        let previous = self
            .applied
            .get(&server.id)
            .and_then(|agents| agents.get(agent));
        if !wanted
            && previous.is_none_or(|record| record.previous.is_none() && record.expected.is_none())
        {
            return Ok(());
        }
        let folder = self
            .folder(definition)
            .ok_or("Agent settings folder not found")?;
        if agent == "bb" {
            if !check_gateway {
                return Ok(());
            }
            if storage::plan::staging() {
                if write {
                    storage::plan::mark_gateway();
                }
                return Ok(());
            }
            return self.apply_gateway(server, &folder, wanted, write, &scan.gateway);
        }
        let mut path = config_path(adapter, &folder, &self.home)?;
        let additional = additional_config_paths(adapter, &folder, &path)?;
        if let Some(record) = previous
            && additional.contains(&record.path)
        {
            path = record.path.clone();
        }
        if wanted && !additional.is_empty() {
            for other in
                std::iter::once(config_path(adapter, &folder, &self.home)?).chain(additional)
            {
                if other != path
                    && scan
                        .read(agent, adapter, &other)?
                        .entries
                        .contains_key(&server.key)
                {
                    return Err("Configuration conflict: this MCP ID exists in another agent configuration file".into());
                }
            }
        }
        if previous.is_some_and(|record| {
            record.path != path && (record.previous.is_some() || record.expected.is_some())
        }) {
            return Err("Managed entry points to a different file. Restore the old folder before moving it.".into());
        }
        if wanted {
            self.check_project_assignments(&server.id, Some(agent))?;
            if write {
                self.check_config_owner(agent, &path)?;
            } else {
                scan.owners
                    .entry((agent.into(), path.clone()))
                    .or_insert_with(|| self.check_config_owner(agent, &path))
                    .clone()?;
            }
        }
        let parsed = scan.read(agent, adapter, &path)?;
        let source = &parsed.source;
        let content = source.as_deref().unwrap_or_default();
        let entries = &parsed.entries;
        let current = entries.get(&server.key).map(storage::fingerprint);
        if current.is_some()
            && previous.is_none_or(|record| {
                record.path != path || (record.previous != current && record.expected != current)
            })
        {
            return Err(
                "Configuration conflict: the entry exists or was changed outside Patchbay".into(),
            );
        }
        let imported = previous.and_then(|record| record.imported.as_ref());
        let connection = server.connection_for(agent);
        let value = if wanted {
            if !adapter.supports(connection) {
                return Err("This transport is unavailable for this agent".into());
            }
            Some(match imported {
                Some(value) => {
                    activate_native(edit_imported_connection(adapter, value, connection)?)
                }
                None => adapter.encode(connection)?,
            })
        } else {
            None
        };
        let value = value.map(|mut value| {
            if value.get("enabled") == Some(&Value::Bool(true))
                && let Some(current) = entries.get(&server.key)
                && current.get("enabled").is_none()
            {
                value.as_object_mut().unwrap().remove("enabled");
                if &value != current {
                    value["enabled"] = Value::Bool(true);
                }
            }
            value
        });
        let expected = value.as_ref().map(storage::fingerprint);
        if !write {
            let already_disabled = !wanted
                && entries
                    .get(&server.key)
                    .is_some_and(|value| !native_enabled(value));
            return if current == expected || already_disabled {
                Ok(())
            } else {
                Err("Configuration changes are pending. Retry to apply them.".into())
            };
        }
        let updated = if current != expected {
            let updated = adapter.update(content, &server.key, value.clone())?;
            verify_update(adapter, entries, &server.key, value, &updated)?;
            Some(updated)
        } else {
            None
        };
        let record = Applied {
            path: path.clone(),
            previous: current.clone(),
            expected: expected.clone(),
            imported: imported.cloned(),
        };
        if previous != Some(&record) {
            self.applied
                .entry(server.id.clone())
                .or_default()
                .insert(agent.into(), record);
            self.save_applied()?;
        }
        if let Some(updated) = updated {
            resources::replace(&path, source, &updated)?;
            scan.configs.remove(&(agent.into(), path.clone()));
            self.applied
                .get_mut(&server.id)
                .unwrap()
                .get_mut(agent)
                .unwrap()
                .previous = expected;
            self.save_applied()?;
        }
        Ok(())
    }
}

fn verify_update(
    adapter: &dyn Adapter,
    entries: &adapters::Entries,
    key: &str,
    value: Option<Value>,
    updated: &str,
) -> Result<(), String> {
    let mut result = adapter.read(updated)?;
    if result.remove(key) != value
        || result.len() != entries.len() - usize::from(entries.contains_key(key))
        || result.iter().any(|(k, v)| entries.get(k) != Some(v))
    {
        return Err("Configuration edit did not preserve the intended MCP entries".into());
    }
    Ok(())
}

fn load_applied(config: &Path, legacy_data: &Path) -> Result<AppliedMap, String> {
    use std::io::ErrorKind;

    let destination = config.join(APPLIED_FILE);
    if let Some(source) = storage::read(&destination)? {
        return serde_json::from_str(&source).map_err(|error| error.to_string());
    }
    let legacy = legacy_data.join(APPLIED_FILE);
    let Some(source) = storage::read(&legacy)? else {
        return Ok(AppliedMap::default());
    };
    let applied = serde_json::from_str(&source).map_err(|error| error.to_string())?;
    match storage::create_new(&destination, &source) {
        Ok(()) => {
            // Keep the old copy if another process changed it during the migration.
            if storage::read(&legacy).ok().flatten().as_deref() == Some(source.as_str())
                && let Err(error) = fs::remove_file(&legacy)
                && error.kind() != ErrorKind::NotFound
            {
                error_log::record(config, "Legacy MCP state could not be removed");
            }
            Ok(applied)
        }
        Err(error) => match storage::read(&destination)? {
            Some(source) => serde_json::from_str(&source).map_err(|error| error.to_string()),
            None => Err(error),
        },
    }
}

fn load_library(config: &Path) -> Result<Library, String> {
    let stored = storage::read(&config.join(MCP_FILE))?;
    let source = stored
        .as_deref()
        .unwrap_or(include_str!("../../resources/library.json"));
    let library: Library = serde_json::from_str(source).map_err(|error| error.to_string())?;
    if library.version != 1 {
        return Err("Unsupported library format".into());
    }
    Ok(library)
}

fn edit_imported_connection(
    adapter: &dyn Adapter,
    original: &Value,
    connection: &Connection,
) -> Result<Value, String> {
    let previous = adapter
        .decode(original)
        .ok_or("Imported connection is unsupported")?;
    let mut value = original
        .as_object()
        .cloned()
        .ok_or("Expected an imported server object")?;
    if adapter.has_redundant_type(original, &previous) {
        value.remove("type");
    }
    if &previous == connection {
        return Ok(Value::Object(value));
    }
    let old = adapter.encode(&previous)?;
    let new = adapter.encode(connection)?;
    for key in old.as_object().ok_or("Expected a server object")?.keys() {
        value.remove(key);
    }
    let changes_destination = match (&previous, connection) {
        (Connection::Stdio { .. }, Connection::Stdio { .. }) => false,
        (Connection::Http { url: previous, .. }, Connection::Http { url: next, .. })
        | (Connection::Sse { url: previous }, Connection::Sse { url: next }) => {
            let origin = |url: &str| url::Url::parse(url).ok().map(|url| url.origin());
            origin(previous) != origin(next)
        }
        _ => true,
    };
    if changes_destination
        && value
            .keys()
            .any(|key| !matches!(key.as_str(), "enabled" | "disabled"))
    {
        return Err("The imported server has additional settings. Changing its transport or HTTP origin could make those settings unsafe or invalid.".into());
    }
    if connection.has_env_headers()
        && let Some(template) = adapter.header_template()
        && value.contains_key(&template.header_field)
        && new.get(&template.header_field).is_some()
    {
        return Err("The imported server already has custom HTTP headers. Edit them in the agent configuration first.".into());
    }
    value.extend(new.as_object().cloned().ok_or("Expected a server object")?);
    let updated = Value::Object(value);
    if adapter.decode(&updated).as_ref() != Some(connection) {
        return Err("The adapter cannot safely apply this connection edit".into());
    }
    Ok(updated)
}

fn validate_link(value: Option<String>) -> Result<Option<String>, String> {
    value
        .map(|link| {
            let link = link.trim().to_owned();
            if !link.is_empty() {
                Connection::http(link.clone()).validate()?;
            }
            Ok(link)
        })
        .transpose()
}

fn discovery_revision(path: &Path, hash: &str) -> String {
    storage::fingerprint(&serde_json::json!([path, hash]))
}

fn verify_discovery_source(path: &Path, name: &str, source: &str) -> Result<(), String> {
    if path.canonicalize().ok().as_deref() != Some(path)
        || storage::read(path)?.as_deref() != Some(source)
    {
        return Err(format!(
            "{name}: the configuration changed. Rescan before removing the entry."
        ));
    }
    Ok(())
}

fn native_enabled(value: &Value) -> bool {
    value.get("enabled") != Some(&Value::Bool(false))
        && value.get("disabled") != Some(&Value::Bool(true))
}

fn activate_native(mut value: Value) -> Value {
    if let Some(entry) = value.as_object_mut() {
        if entry.get("enabled") == Some(&Value::Bool(false)) {
            entry.insert("enabled".into(), Value::Bool(true));
        }
        if entry.get("disabled") == Some(&Value::Bool(true)) {
            entry.remove("disabled");
        }
    }
    value
}

fn config_path(adapter: &dyn Adapter, folder: &Path, home: &Path) -> Result<PathBuf, String> {
    if !adapter.has_global_file() {
        return Err("This agent uses MCP Gateway instead of a global file".into());
    }
    let path = adapter.path(folder, home);
    resolve_config_path(path)
}

fn additional_config_paths(
    adapter: &dyn Adapter,
    folder: &Path,
    primary: &Path,
) -> Result<Vec<PathBuf>, String> {
    let mut paths = Vec::new();
    for path in adapter.additional_paths(folder) {
        let path = resolve_config_path(path)?;
        if path != primary && !paths.contains(&path) {
            paths.push(path);
        }
    }
    Ok(paths)
}

fn config_sources(
    adapter: &dyn Adapter,
    folder: &Path,
    home: &Path,
) -> Result<Vec<(PathBuf, String)>, String> {
    let primary = config_path(adapter, folder, home)?;
    let additional = additional_config_paths(adapter, folder, &primary)?;
    std::iter::once(primary)
        .chain(additional)
        .map(|path| {
            let source = storage::read(&path)?.unwrap_or_default();
            Ok((path, source))
        })
        .collect()
}

fn find_config_entry(
    adapter: &dyn Adapter,
    folder: &Path,
    home: &Path,
    key: &str,
) -> Result<(PathBuf, String, Value), String> {
    let mut found = None;
    for (path, source) in config_sources(adapter, folder, home)? {
        if let Some(value) = adapter.read(&source)?.remove(key) {
            if found.is_some() {
                return Err("Configuration conflict: this MCP ID exists in multiple agent configuration files".into());
            }
            found = Some((path, source, value));
        }
    }
    found.ok_or_else(|| "Server entry no longer exists. Rescan to update the list.".into())
}

fn resolve_config_path(path: PathBuf) -> Result<PathBuf, String> {
    match path.canonicalize() {
        Ok(path) if path.is_file() => Ok(path),
        Ok(_) => Err("Agent configuration path is not a file".into()),
        Err(error)
            if error.kind() == std::io::ErrorKind::NotFound
                && fs::symlink_metadata(&path).is_err() =>
        {
            let parent = path
                .parent()
                .ok_or("Invalid configuration path")?
                .canonicalize()
                .map_err(|error| error.to_string())?;
            Ok(parent.join(path.file_name().ok_or("Invalid configuration name")?))
        }
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(test)]
mod tests;
