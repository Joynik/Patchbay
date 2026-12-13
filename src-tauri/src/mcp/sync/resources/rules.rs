use super::*;
use std::io::{Seek, Write};
use std::process::Stdio;
use std::sync::Mutex;
use tauri::State;

#[derive(Serialize)]
pub struct RuleDocument {
    display_path: PathBuf,
    pub(super) text: Option<String>,
    pub(super) revision: String,
}

impl Workspace {
    fn rules_path(&self, agent: Option<&str>, project: Option<&str>) -> Result<PathBuf, String> {
        if let Some(id) = project {
            let root = &self
                .projects
                .iter()
                .find(|project| project.id == id)
                .ok_or("Unknown project")?
                .folder;
            if !root.is_dir() || root.canonicalize().ok().as_deref() != Some(root) {
                return Err("Project folder is missing or has moved".into());
            }
            return Ok(root.join("AGENTS.md"));
        }
        let agent = agent.ok_or("Missing agent")?;
        let definition = self.definition(agent)?;
        let name = definition
            .rules
            .as_ref()
            .ok_or("Rules are unsupported by this agent")?;
        let folder = self
            .folder(definition)
            .ok_or("Agent configuration folder was not found")?;
        let path = if agent == "antigravity" && folder == self.home.join(".gemini/antigravity") {
            self.home.join(".gemini").join(name)
        } else {
            folder.join(name)
        };
        Ok(path)
    }
}

fn document(path: &Path, home: &Path) -> Result<RuleDocument, String> {
    let text = file(path)?;
    let revision = storage::fingerprint(&serde_json::json!([path, text]));
    Ok(RuleDocument {
        display_path: home_relative(path, home),
        text,
        revision,
    })
}

#[tauri::command]
pub fn read_rules(
    workspace: State<'_, Mutex<Workspace>>,
    agent: Option<String>,
    project: Option<String>,
) -> Result<RuleDocument, String> {
    let workspace = workspace.lock().map_err(|error| error.to_string())?;
    let result = workspace
        .rules_path(agent.as_deref(), project.as_deref())
        .and_then(|path| document(&path, &workspace.home));
    workspace.report_error("Rules could not be read", result)
}

#[tauri::command]
pub async fn save_rules(
    workspace: State<'_, Mutex<Workspace>>,
    agent: Option<String>,
    project: Option<String>,
    revision: String,
    text: String,
    skip_format: Option<bool>,
) -> Result<RuleDocument, String> {
    let result = async {
        let (path, original, executable) = {
            let workspace = workspace.lock().map_err(|error| error.to_string())?;
            let path = workspace.rules_path(agent.as_deref(), project.as_deref())?;
            let original = document(&path, &workspace.home)?;
            let executable = if workspace.local.format_markdown && !skip_format.unwrap_or(false) {
                Some(rumdl_path().ok_or("rumdl is not installed")?)
            } else {
                None
            };
            (path, original, executable)
        };
        if original.revision != revision {
            return Err("Configuration changed on disk. Reload and try again.".into());
        }
        let content = if let Some(executable) = executable {
            format_markdown(&executable, &path, text).await?
        } else {
            text
        };
        let workspace = workspace.lock().map_err(|error| error.to_string())?;
        if workspace.rules_path(agent.as_deref(), project.as_deref())? != path {
            return Err("Configuration changed on disk. Reload and try again.".into());
        }
        replace(&path, &original.text, &content)?;
        document(&path, &workspace.home)
    }
    .await;
    if let Ok(workspace) = workspace.lock() {
        workspace.report_error("Rules could not be saved", result)
    } else {
        result
    }
}

pub(in crate::mcp::sync) fn rumdl_path() -> Option<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::iter::once(PathBuf::from("/opt/homebrew/bin"))
        .chain(std::env::split_paths(&path))
        .filter(|directory| directory.is_absolute())
        .map(|directory| directory.join("rumdl"))
        .find(|candidate| is_executable(candidate))
}

fn is_executable(path: &Path) -> bool {
    let Ok(metadata) = path.metadata() else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.is_file() && metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    metadata.is_file()
}

async fn format_markdown(executable: &Path, path: &Path, text: String) -> Result<String, String> {
    let mut input = tempfile::tempfile().map_err(|error| error.to_string())?;
    input
        .write_all(text.as_bytes())
        .and_then(|()| input.rewind())
        .map_err(|error| error.to_string())?;
    let mut command = tokio::process::Command::new(executable);
    command
        .args(["--no-config", "fmt", "--stdin", "--stdin-filename"])
        .arg(path.file_name().ok_or("Invalid file path")?)
        .stdin(Stdio::from(input))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let child = match command.spawn() {
        Ok(child) => child,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err("rumdl is not installed. Turn off Markdown formatting to save.".into());
        }
        Err(error) => return Err(error.to_string()),
    };
    let output = tokio::time::timeout(std::time::Duration::from_secs(5), child.wait_with_output())
        .await
        .map_err(|_| "Markdown formatting timed out")?
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err("rumdl could not format this Markdown".into());
    }
    String::from_utf8(output.stdout).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_rules_use_only_agents_md() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let mut workspace = Workspace::open(root.clone(), root.join("patchbay")).unwrap();
        let folder = root.join("work");
        fs::create_dir(&folder).unwrap();
        workspace
            .save_project(None, "Work".into(), folder.clone())
            .unwrap();
        let id = &workspace.projects[0].id;
        for name in ["agent.md", "CLAUDE.md"] {
            fs::write(folder.join(name), name).unwrap();
        }
        let path = workspace.rules_path(None, Some(id)).unwrap();
        assert_eq!(path, folder.join("AGENTS.md"));
        let original = document(&path, &root).unwrap();
        assert!(original.text.is_none());
        replace(&path, &original.text, "# Shared").unwrap();
        assert_eq!(
            document(&path, &root).unwrap().text.as_deref(),
            Some("# Shared")
        );
        for name in ["agent.md", "CLAUDE.md"] {
            assert_eq!(fs::read_to_string(folder.join(name)).unwrap(), name);
        }
    }

    #[test]
    fn creates_missing_rules_and_refuses_to_replace_external_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("AGENTS.md");
        let missing = document(&path, dir.path()).unwrap();
        assert_eq!(missing.display_path, PathBuf::from("~/AGENTS.md"));
        assert!(missing.text.is_none());
        replace(&path, &missing.text, "# Rules\n").unwrap();
        let original = document(&path, dir.path()).unwrap();
        fs::write(&path, "# Updated outside Patchbay\n").unwrap();
        assert!(replace(&path, &original.text, "# Local edit\n").is_err());
        let changed = document(&path, dir.path()).unwrap();
        assert_ne!(changed.revision, original.revision);
        assert_eq!(
            changed.text.as_deref(),
            Some("# Updated outside Patchbay\n")
        );
    }
}
