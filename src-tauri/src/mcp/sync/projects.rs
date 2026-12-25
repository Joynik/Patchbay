use super::*;

#[derive(Deserialize, Serialize)]
pub(super) struct Project {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) folder: PathBuf,
    #[serde(default)]
    assignments: BTreeMap<String, BTreeMap<String, ProjectEntry>>,
}

#[derive(Clone, Deserialize, Serialize)]
struct ProjectEntry {
    path: PathBuf,
    hash: String,
}

#[derive(Serialize)]
pub(super) struct ProjectView {
    id: String,
    name: String,
    folder: PathBuf,
    agents: BTreeMap<String, ProjectAgent>,
}

#[derive(Serialize)]
struct ProjectAgent {
    path: Option<PathBuf>,
    error: Option<String>,
    servers: BTreeMap<String, ProjectStatus>,
}

#[derive(Serialize)]
struct ProjectStatus {
    state: &'static str,
    owned: bool,
    shared_with: Option<String>,
    message: Option<String>,
}

fn matches_project_entry(
    record: Option<&ProjectEntry>,
    path: &Path,
    adapter: &dyn Adapter,
    connection: &Connection,
    value: &Value,
) -> bool {
    match record {
        Some(record) => record.path == path && record.hash == storage::fingerprint(value),
        None => adapter.supports(connection) && adapter.encode(connection).as_ref() == Ok(value),
    }
}

impl Workspace {
    fn save_projects(&self) -> Result<(), String> {
        storage::save(&self.config.join(PROJECT_FILE), &self.projects)
    }

    pub(super) fn save_project(
        &mut self,
        id: Option<String>,
        name: String,
        folder: PathBuf,
    ) -> Result<(), String> {
        let name = name.trim();
        if name.is_empty() || name.chars().any(char::is_control) {
            return Err("Enter a project name".into());
        }
        if !folder.is_absolute() {
            return Err("Choose an existing project folder using an absolute path".into());
        }
        let folder = folder.canonicalize().map_err(|error| error.to_string())?;
        if !folder.is_dir() {
            return Err("Choose an existing project folder".into());
        }
        if self
            .projects
            .iter()
            .any(|project| project.folder == folder && Some(&project.id) != id.as_ref())
        {
            return Err("This folder is already in Projects".into());
        }
        if let Some(id) = id {
            let index = self
                .projects
                .iter()
                .position(|project| project.id == id)
                .ok_or("Unknown project")?;
            let project = &self.projects[index];
            if project.folder != folder {
                self.check_project_resources(project)?;
            }
            let project = &mut self.projects[index];
            project.name = name.into();
            project.folder = folder;
        } else {
            self.projects.push(Project {
                id: uuid::Uuid::new_v4().to_string(),
                name: name.into(),
                folder,
                assignments: BTreeMap::new(),
            });
        }
        self.save_projects()
    }

    pub(super) fn remove_project(&mut self, id: &str) -> Result<(), String> {
        let index = self
            .projects
            .iter()
            .position(|project| project.id == id)
            .ok_or("Unknown project")?;
        let project = &self.projects[index];
        if fs::symlink_metadata(&project.folder)
            .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
        {
            self.forget_project_hooks(&project.folder)?;
            self.subagents.forget_project(&self.config, id)?;
        } else {
            self.check_project_resources(project)?;
        }
        self.projects.remove(index);
        self.save_projects()
    }

    fn check_project_resources(&self, project: &Project) -> Result<(), String> {
        if !project.assignments.is_empty() || self.subagents.uses_project(&project.id) {
            return Err("Remove the project's MCP and subagent assignments first".into());
        }
        self.check_project_hooks(&project.folder)
    }

    pub(super) fn check_project_assignments(
        &self,
        server: &str,
        agent: Option<&str>,
    ) -> Result<(), String> {
        let projects =
            self.projects
                .iter()
                .filter(|project| {
                    project.assignments.get(server).is_some_and(|entries| {
                        agent.is_none_or(|agent| entries.contains_key(agent))
                    })
                })
                .map(|project| project.name.as_str())
                .collect::<Vec<_>>();
        if projects.is_empty() {
            Ok(())
        } else {
            Err(format!(
                "Remove the project assignment first: {}",
                projects.join(", ")
            ))
        }
    }

    pub(super) fn check_project_path_owner(&self, path: &Path) -> Result<(), String> {
        for project in &self.projects {
            if project
                .assignments
                .values()
                .flat_map(|agents| agents.values())
                .any(|record| record.path == path)
            {
                return Err(format!("Configuration belongs to project {}", project.name));
            }
        }
        Ok(())
    }

    fn project_configuration(&self, root: &Path, adapter: &dyn Adapter) -> Result<PathBuf, String> {
        if root.canonicalize().ok().as_deref() != Some(root) || !root.is_dir() {
            return Err("Project folder is missing or has moved".into());
        }
        let path = adapter.resolve_project_path(root)?;
        // A link may point to another project's or an agent's global configuration.
        let parent = path.parent().ok_or("Invalid project configuration path")?;
        for part in [parent, path.as_path()] {
            match fs::symlink_metadata(part) {
                Ok(metadata) if metadata.file_type().is_symlink() => {
                    return Err("Project configuration uses a symbolic link".into());
                }
                Ok(_) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.to_string()),
            }
        }
        if !path.starts_with(root)
            || self.definitions.iter().any(|definition| {
                self.folder(definition)
                    .and_then(|folder| {
                        let adapter = adapters::get(&definition.adapter).ok()?;
                        Some((folder, adapter))
                    })
                    .is_some_and(|(folder, adapter)| {
                        let Ok(primary) = config_path(adapter, &folder, &self.home) else {
                            return false;
                        };
                        primary == path
                            || additional_config_paths(adapter, &folder, &primary)
                                .is_ok_and(|paths| paths.contains(&path))
                    })
            })
            || self
                .applied
                .values()
                .flat_map(|agents| agents.values())
                .any(|entry| entry.path == path)
        {
            return Err("Project configuration overlaps an agent's global configuration".into());
        }
        Ok(path)
    }

    pub(super) fn assign_project(
        &mut self,
        project_id: &str,
        server: &str,
        agent: &str,
        enabled: bool,
    ) -> Result<(), String> {
        let index = self
            .projects
            .iter()
            .position(|item| item.id == project_id)
            .ok_or("Unknown project")?;
        let project = &self.projects[index];
        let definition = self.definition(agent)?;
        let adapter = adapters::get(&definition.adapter)?;
        let item = self
            .library
            .servers
            .iter()
            .find(|item| item.id == server)
            .ok_or("Unknown server")?;
        let path = self.project_configuration(&project.folder, adapter)?;
        if project.assignments.get(server).is_some_and(|entries| {
            entries
                .iter()
                .any(|(other, entry)| other != agent && entry.path == path)
        }) {
            return Err(
                "Configuration conflict: shared project assignment belongs to another agent".into(),
            );
        }
        let recorded = project
            .assignments
            .get(server)
            .and_then(|agents| agents.get(agent));
        if recorded.is_some_and(|entry| entry.path != path) {
            return Err(
                "Project configuration path changed. Restore the original file first".into(),
            );
        }
        if enabled {
            if !self
                .local
                .agents
                .get(agent)
                .is_some_and(|state| state.enabled)
                || self.folder(definition).is_none()
            {
                return Err("Enable the agent in Settings first".into());
            }
            if !adapter.supports(item.connection_for(agent)) {
                return Err(
                    "This agent does not support this transport in its local configuration".into(),
                );
            }
            if agent == "bb" && item.enabled && item.agents.contains(agent) {
                return Err("The server is also enabled globally".into());
            }
            if adapter.has_global_file()
                && let Some(folder) = self.folder(definition)
            {
                for (global, source) in config_sources(adapter, &folder, &self.home)? {
                    let entries = adapter.read(&source)?;
                    if let Some(value) =
                        entries.get(&item.key).filter(|value| native_enabled(value))
                    {
                        if agent == "claude_code"
                            && recorded.is_none()
                            && adapter.decode(value).as_ref() == Some(item.connection_for(agent))
                            && !adapter
                                .read(&storage::read(&path)?.unwrap_or_default())?
                                .contains_key(&item.key)
                            && let Some(edited) =
                                adapters::claude_code::enable_user_server_for_project(
                                    &source,
                                    &project.folder,
                                    &item.key,
                                )?
                        {
                            self.check_config_owner(agent, &global)?;
                            if storage::read(&global)?.as_deref() != Some(source.as_str()) {
                                return Err(
                                    "Claude Code settings changed. Refresh and try again".into()
                                );
                            }
                            return storage::atomic_write(&global, &edited);
                        }
                        return Err(
                            "This MCP already exists in the agent's global configuration".into(),
                        );
                    }
                }
            }
            if item.enabled && item.agents.contains(agent) {
                return Err("This MCP is assigned globally. Remove that assignment first".into());
            }
        }
        let source = storage::read(&path)?;
        let content = source.as_deref().unwrap_or_default();
        let entries = adapter.read(content)?;
        let existing = entries.get(&item.key);
        let current = existing.map(storage::fingerprint);
        let managed = recorded.is_some();
        if !enabled && !managed {
            return Err(
                "Configuration conflict: manage the project entry before removing it".into(),
            );
        }
        if let Some(value) = existing
            && !matches_project_entry(recorded, &path, adapter, item.connection_for(agent), value)
        {
            return Err(format!(
                "{}: MCP entry {} already exists or was edited outside Patchbay",
                path.display(),
                item.key
            ));
        }
        let value = if enabled {
            Some(adapter.encode(item.connection_for(agent))?)
        } else {
            None
        };
        let hash = value.as_ref().map(storage::fingerprint);
        let updated = if hash != current {
            let updated = adapter.update(content, &item.key, value.clone())?;
            verify_update(adapter, &entries, &item.key, value, &updated)?;
            Some(updated)
        } else {
            None
        };
        if let Some(hash) = hash {
            // Record ownership before writing so a retry can finish an interrupted assignment.
            self.projects[index]
                .assignments
                .entry(server.into())
                .or_default()
                .insert(
                    agent.into(),
                    ProjectEntry {
                        path: path.clone(),
                        hash,
                    },
                );
            self.save_projects()?;
        }
        if let Some(updated) = updated {
            let parent = path.parent().ok_or("Invalid project configuration path")?;
            storage::ensure_folder(parent)?;
            if self.project_configuration(&self.projects[index].folder, adapter)? != path {
                return Err(
                    "Project configuration changed during the update. Refresh and try again".into(),
                );
            }
            resources::replace(&path, &source, &updated)?;
        }
        if !enabled && managed {
            self.release_project_assignment(project_id, server, agent)?;
        }
        Ok(())
    }

    pub(super) fn release_project_assignment(
        &mut self,
        project: &str,
        server: &str,
        agent: &str,
    ) -> Result<(), String> {
        let item = self
            .projects
            .iter_mut()
            .find(|item| item.id == project)
            .ok_or("Unknown project")?;
        let agents = item
            .assignments
            .get_mut(server)
            .ok_or("Unknown project assignment")?;
        agents.remove(agent).ok_or("Unknown project assignment")?;
        if agents.is_empty() {
            item.assignments.remove(server);
        }
        self.save_projects()
    }

    pub(super) fn project_views(&self, agents: &[AgentView]) -> Vec<ProjectView> {
        self.projects
            .iter()
            .map(|project| ProjectView {
                id: project.id.clone(),
                name: project.name.clone(),
                folder: project.folder.clone(),
                agents: agents
                    .iter()
                    .filter_map(|agent| {
                        let definition = self.definition(&agent.id).ok()?;
                        let adapter = adapters::get(&definition.adapter).ok()?;
                        adapter.project_path(&project.folder)?;
                        let root = &project.folder;
                        let path = self.project_configuration(root, adapter);
                        let mut view = ProjectAgent {
                            path: path.as_ref().ok().cloned(),
                            error: None,
                            servers: BTreeMap::new(),
                        };
                        let local = path.and_then(|path| {
                            let source = storage::read(&path)?.unwrap_or_default();
                            Ok((path, adapter.read(&source)?))
                        });
                        let (path, local) = match local {
                            Ok(value) => value,
                            Err(error) => {
                                for (server, assignments) in &project.assignments {
                                    if assignments.contains_key(&agent.id) {
                                        view.servers.insert(
                                            server.clone(),
                                            ProjectStatus {
                                                state: "conflict",
                                                owned: true,
                                                shared_with: None,
                                                message: Some(error.clone()),
                                            },
                                        );
                                    }
                                }
                                view.error = Some(error);
                                return Some((agent.id.clone(), view));
                            }
                        };
                        let claude = (agent.id == "claude_code").then(|| {
                            adapters::claude_code::ProjectMcpSettings::read(
                                root,
                                &self.home,
                                agent.config_file.as_deref(),
                            )
                        });
                        for server in &self.library.servers {
                            let owned = project
                                .assignments
                                .get(&server.id)
                                .and_then(|agents| agents.get(&agent.id));
                            let current = local.get(&server.key);
                            let global = agent.active_connections.get(&server.key);
                            let opted_out = claude
                                .as_ref()
                                .is_some_and(|settings| settings.user_server_disabled(&server.key));
                            let issue = self
                                .issues
                                .iter()
                                .find(|issue| issue.agent == agent.id && issue.server == server.id);
                            let (state, message) = match (owned, current) {
                                (record, Some(value))
                                    if matches_project_entry(
                                        record,
                                        &path,
                                        adapter,
                                        server.connection_for(&agent.id),
                                        value,
                                    ) =>
                                {
                                    if global.is_some() && !opted_out {
                                        (
                                            "duplicate",
                                            Some("The server is also enabled globally".into()),
                                        )
                                    } else if claude
                                        .as_ref()
                                        .is_some_and(|settings| !settings.approved(&server.key))
                                    {
                                        ("approval", None)
                                    } else {
                                        ("local", None)
                                    }
                                }
                                (Some(record), None) if record.path == path => ("missing", None),
                                (_, Some(_)) | (Some(_), None) => (
                                    "conflict",
                                    Some(format!("{}: {}", path.display(), server.key)),
                                ),
                                (None, None) if issue.is_some() => {
                                    ("conflict", issue.map(|issue| issue.message.clone()))
                                }
                                (None, None)
                                    if global.is_some_and(|value| {
                                        value.as_ref() != Some(server.connection_for(&agent.id))
                                    }) =>
                                {
                                    (
                                        "conflict",
                                        Some(
                                            "A different global connection uses this MCP name"
                                                .into(),
                                        ),
                                    )
                                }
                                (None, None) if global.is_some() && opted_out => ("disabled", None),
                                (None, None) if global.is_some() => ("global", None),
                                (None, None) => continue,
                            };
                            view.servers.insert(
                                server.id.clone(),
                                ProjectStatus {
                                    state,
                                    owned: owned.is_some(),
                                    shared_with: project.assignments.get(&server.id).and_then(
                                        |records| {
                                            records
                                                .iter()
                                                .find(|(other, record)| {
                                                    **other != agent.id && record.path == path
                                                })
                                                .map(|(id, _)| id.clone())
                                        },
                                    ),
                                    message,
                                },
                            );
                        }
                        Some((agent.id.clone(), view))
                    })
                    .collect(),
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project_fixture() -> (tempfile::TempDir, Workspace, PathBuf, String, String) {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().join("home");
        let data = temp.path().join("data");
        let root = temp.path().join("work");
        fs::create_dir(&root).unwrap();
        fs::create_dir(&home).unwrap();
        let mut workspace = Workspace::open(home.clone(), data.clone()).unwrap();
        let project = workspace
            .change(Action::SaveProject {
                id: None,
                name: "Work".into(),
                folder: root.clone(),
            })
            .unwrap()
            .projects
            .remove(0)
            .id;
        let server = workspace
            .change(Action::Add {
                key: None,
                disabled: false,
                name: "tool".into(),
                homepage: None,
                documentation: None,
                connection: Connection::Stdio {
                    command: "test-mcp".into(),
                    args: vec![],
                },
            })
            .unwrap()
            .servers
            .remove(0)
            .id;
        let folder = home.join("codex");
        fs::create_dir(&folder).unwrap();
        workspace
            .change(Action::Folder {
                agent: "codex".into(),
                folder: Some(folder),
            })
            .unwrap();
        workspace
            .change(Action::Manage {
                agent: "codex".into(),
                enabled: true,
            })
            .unwrap();
        (temp, workspace, root, project, server)
    }

    #[test]
    fn project_regression_deleted_folder() {
        let (_temp, mut workspace, root, project, server) = project_fixture();
        workspace
            .change(Action::ProjectAssign {
                project: project.clone(),
                server,
                agent: "codex".into(),
                enabled: true,
            })
            .unwrap();
        let remove = || Action::RemoveProject {
            id: project.clone(),
        };
        assert!(workspace.change(remove()).is_err());
        let hooks = workspace.config.join("hooks.json");
        let local = root.canonicalize().unwrap().join(".claude/settings.json");
        let hook = serde_json::json!({"kept":{"event":"SessionStart","group":{},"enabled":false}});
        storage::save(
            &hooks,
            &serde_json::json!({(local.to_string_lossy()):hook, "other":hook}),
        )
        .unwrap();
        fs::remove_dir_all(&root).unwrap();
        workspace.change(remove()).unwrap();
        assert!(workspace.refresh().unwrap().projects.is_empty());
        assert!(!root.exists());
        assert_eq!(
            storage::load::<Value>(&hooks).unwrap(),
            serde_json::json!({"other":hook})
        );
    }

    #[test]
    fn project_regression_existing_entry() {
        let (_temp, mut workspace, root, project, server) = project_fixture();
        let file = root.join(".codex/config.toml");
        fs::create_dir(file.parent().unwrap()).unwrap();
        let source =
            "# keep\n[mcp_servers.tool]\ncommand = 'test-mcp'\nargs = []\nenabled = true\n";
        fs::write(&file, source).unwrap();
        let state = |workspace: &mut Workspace| {
            workspace.refresh().unwrap().projects[0].agents["codex"].servers[&server].state
        };
        assert_eq!(state(&mut workspace), "local");
        assert_eq!(fs::read_to_string(&file).unwrap(), source);
        let disable = || Action::ProjectAssign {
            project: project.clone(),
            server: server.clone(),
            agent: "codex".into(),
            enabled: false,
        };
        let changed = format!("{source}env = {{ EXTRA = 'yes' }}\n");
        fs::write(&file, &changed).unwrap();
        assert_eq!(state(&mut workspace), "conflict");
        assert!(workspace.change(disable()).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), changed);
        fs::write(&file, source).unwrap();
        assert!(workspace.change(disable()).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), source);
        workspace
            .change(Action::ProjectAssign {
                project: project.clone(),
                server: server.clone(),
                agent: "codex".into(),
                enabled: true,
            })
            .unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), source);
        workspace.change(disable()).unwrap();
        let result = fs::read_to_string(file).unwrap();
        assert!(result.contains("# keep"));
        assert!(!result.contains("test-mcp"));
    }

    #[test]
    fn project_assignments_are_scoped_persisted_and_refreshed_for_each_adapter() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().join("home");
        let data = temp.path().join("data");
        let root = temp.path().join("work");
        fs::create_dir(&root).unwrap();
        fs::create_dir(&home).unwrap();
        let mut workspace = Workspace::open(home.clone(), data.clone()).unwrap();
        let project = workspace
            .change(Action::SaveProject {
                id: None,
                name: "Work".into(),
                folder: root.clone(),
            })
            .unwrap()
            .projects
            .remove(0)
            .id;
        let server = workspace
            .change(Action::Add {
                key: None,
                disabled: false,
                name: "tool".into(),
                homepage: None,
                documentation: None,
                connection: Connection::Stdio {
                    command: "test-mcp".into(),
                    args: vec![],
                },
            })
            .unwrap()
            .servers
            .remove(0)
            .id;
        let paths = [
            ("codex", ".codex/config.toml"),
            ("claude_code", ".mcp.json"),
            ("pi", ".pi/mcp.json"),
            ("opencode", "opencode.json"),
            ("antigravity", ".agents/mcp_config.json"),
            ("gemini", ".gemini/settings.json"),
        ];
        for (agent, relative) in paths {
            let global = home.join(agent);
            fs::create_dir(&global).unwrap();
            workspace
                .change(Action::Folder {
                    agent: agent.into(),
                    folder: Some(global.clone()),
                })
                .unwrap();
            workspace
                .change(Action::Manage {
                    agent: agent.into(),
                    enabled: true,
                })
                .unwrap();
            let adapter = adapters::get(agent).unwrap();
            let file = root.join(relative);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            let neighbor = match agent {
                "codex" | "pi" => {
                    serde_json::json!({"command":"neighbor-mcp","args":[],"enabled":true})
                }
                "claude_code" => {
                    serde_json::json!({"type":"stdio","command":"neighbor-mcp","args":[]})
                }
                "opencode" => serde_json::json!({"type":"local","command":["neighbor-mcp"]}),
                "gemini" | "antigravity" => serde_json::json!({"command":"neighbor-mcp","args":[]}),
                _ => panic!("Missing project fixture for {agent}"),
            };
            let original = adapter
                .update("", "neighbor", Some(neighbor.clone()))
                .unwrap();
            fs::write(&file, &original).unwrap();
            let assign = |enabled| Action::ProjectAssign {
                project: project.clone(),
                server: server.clone(),
                agent: agent.into(),
                enabled,
            };
            if agent == "opencode" {
                let jsonc = global.join("opencode.jsonc");
                fs::write(&jsonc, original.replace("neighbor", "tool")).unwrap();
                assert!(
                    workspace
                        .change(assign(true))
                        .err()
                        .unwrap()
                        .contains("global configuration")
                );
                assert_eq!(fs::read_to_string(&file).unwrap(), original);
                fs::remove_file(jsonc).unwrap();
            }
            let snapshot = workspace.change(assign(true)).unwrap();
            let status = &snapshot.projects[0].agents[agent].servers[&server];
            assert_eq!(
                status.state,
                if agent == "claude_code" {
                    "approval"
                } else {
                    "local"
                }
            );
            if agent == "claude_code" {
                let settings = root.join(".claude/settings.local.json");
                fs::create_dir(settings.parent().unwrap()).unwrap();
                fs::write(&settings, r#"{"enabledMcpjsonServers":["tool"]}"#).unwrap();
                assert_eq!(
                    workspace.refresh().unwrap().projects[0].agents[agent].servers[&server].state,
                    "local"
                );
            }
            let source = fs::read_to_string(&file).unwrap();
            let entries = adapter.read(&source).unwrap();
            assert_eq!(
                entries
                    .get("neighbor")
                    .expect("Project lost the neighboring MCP server"),
                &neighbor
            );
            assert!(native_enabled(&entries["tool"]));
            if ["codex", "pi"].contains(&agent) {
                assert_eq!(entries["tool"]["enabled"], true);
            }
            assert!(!adapter.path(&global, &home).exists());
            assert!(
                workspace
                    .change(Action::Assign {
                        server: server.clone(),
                        agent: agent.into(),
                        enabled: true
                    })
                    .err()
                    .unwrap()
                    .contains("Work")
            );
            workspace = Workspace::open(home.clone(), data.clone()).unwrap();
            assert!(workspace.snapshot().projects[0].agents[agent].servers[&server].owned);
            let changed = source.replace("test-mcp", "changed-mcp");
            fs::write(&file, &changed).unwrap();
            assert_eq!(
                workspace.refresh().unwrap().projects[0].agents[agent].servers[&server].state,
                "conflict"
            );
            assert!(workspace.change(assign(false)).is_err());
            assert_eq!(fs::read_to_string(&file).unwrap(), changed);
            if agent == "opencode" {
                let scoped = root.join(".opencode/opencode.jsonc");
                fs::create_dir_all(scoped.parent().unwrap()).unwrap();
                fs::write(&scoped, "{}").unwrap();
                let view = workspace.refresh().unwrap();
                let scope = &view.projects[0].agents[agent];
                let message = scope.error.as_deref().unwrap();
                assert!(
                    message.contains("opencode.json,")
                        && message.contains(".opencode/opencode.jsonc")
                );
                assert!(scope.servers[&server].owned);
                assert!(workspace.change(assign(false)).is_err());
                let released = workspace
                    .change(Action::ProjectRelease {
                        project: project.clone(),
                        server: server.clone(),
                        agent: agent.into(),
                    })
                    .unwrap();
                assert!(
                    !released.projects[0].agents[agent]
                        .servers
                        .contains_key(&server)
                );
                assert_eq!(fs::read_to_string(&file).unwrap(), changed);
                assert_eq!(fs::read_to_string(&scoped).unwrap(), "{}");
                fs::remove_file(scoped).unwrap();
                fs::write(&file, &original).unwrap();
                workspace.change(assign(true)).unwrap();
            }
            fs::write(&file, source).unwrap();
            workspace.change(assign(false)).unwrap();
            assert_eq!(
                Value::Object(adapter.read(&fs::read_to_string(&file).unwrap()).unwrap()),
                serde_json::json!({"neighbor":neighbor})
            );
            workspace
                .change(Action::Assign {
                    server: server.clone(),
                    agent: agent.into(),
                    enabled: true,
                })
                .unwrap();
            assert_eq!(
                workspace.refresh().unwrap().projects[0].agents[agent].servers[&server].state,
                "global"
            );
            let before = super::super::tests::saved_state(&workspace);
            let local_before = fs::read(&file).unwrap();
            assert!(workspace.change(assign(true)).is_err());
            assert_eq!(super::super::tests::saved_state(&workspace), before);
            assert_eq!(fs::read(&file).unwrap(), local_before);
            if agent == "claude_code" {
                let user_path = adapter.path(&global, &home);
                let mut config: Value =
                    serde_json::from_str(&fs::read_to_string(&user_path).unwrap()).unwrap();
                let canonical = root.canonicalize().unwrap();
                config["projects"] = serde_json::json!({
                    canonical.to_str().unwrap(): {"disabledMcpServers":["tool","keep"],"enabledMcpjsonServers":["other"]},
                    "/elsewhere": {"disabledMcpServers":["tool"]},
                });
                fs::write(&user_path, config.to_string()).unwrap();
                assert_eq!(
                    workspace.refresh().unwrap().projects[0].agents[agent].servers[&server].state,
                    "disabled"
                );
                let enabled = workspace.change(assign(true)).unwrap();
                assert_eq!(
                    enabled.projects[0].agents[agent].servers[&server].state,
                    "global"
                );
                config["projects"][canonical.to_str().unwrap()]["disabledMcpServers"] =
                    serde_json::json!(["keep"]);
                let updated: Value =
                    serde_json::from_str(&fs::read_to_string(user_path).unwrap()).unwrap();
                assert_eq!(updated, config);
            }
            assert!(
                !adapter
                    .read(&fs::read_to_string(&file).unwrap())
                    .unwrap()
                    .contains_key("tool")
            );
        }
        workspace
            .change(Action::RemoveProject { id: project })
            .unwrap();
        assert!(root.join(".mcp.json").exists());
    }

    #[cfg(unix)]
    #[test]
    fn project_never_writes_through_a_configuration_symlink() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("work");
        let outside = temp.path().join("outside");
        fs::create_dir(&root).unwrap();
        fs::create_dir(&outside).unwrap();
        let file = outside.join("config.toml");
        fs::write(&file, "model = 'keep'\n").unwrap();
        std::os::unix::fs::symlink(&outside, root.join(".codex")).unwrap();
        let workspace = Workspace::open(temp.path().into(), temp.path().join("data")).unwrap();
        assert!(
            workspace
                .project_configuration(
                    &root.canonicalize().unwrap(),
                    adapters::get("codex").unwrap()
                )
                .unwrap_err()
                .contains("symbolic link")
        );
        assert_eq!(fs::read_to_string(file).unwrap(), "model = 'keep'\n");
    }

    #[test]
    fn audit_shared_owner() {
        let (_temp, mut w, root, project, server) = project_fixture();
        for agent in ["claude_code", "bb"] {
            let dir = w.home.join(agent);
            fs::create_dir(&dir).unwrap();
            w.change(Action::Folder {
                agent: agent.into(),
                folder: Some(dir),
            })
            .unwrap();
            w.change(Action::Manage {
                agent: agent.into(),
                enabled: true,
            })
            .unwrap();
        }
        let set = |agent: &str, enabled| Action::ProjectAssign {
            project: project.clone(),
            server: server.clone(),
            agent: agent.into(),
            enabled,
        };
        let first = w.change(set("claude_code", true)).unwrap();
        let file = root.join(".mcp.json");
        let before = fs::read_to_string(&file).unwrap();
        assert!(first.projects[0].agents["claude_code"].servers[&server].owned);
        assert!(!first.projects[0].agents["bb"].servers[&server].owned);
        let _ = w.change(set("bb", false));
        assert_eq!(fs::read_to_string(file).unwrap(), before);
    }
}
