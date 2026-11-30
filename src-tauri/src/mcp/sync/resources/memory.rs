use super::*;
use std::sync::Mutex;
use tauri::State;

#[derive(Serialize)]
pub struct MemoryEntry {
    id: String,
    display_path: PathBuf,
    editable: bool,
}

fn children(path: &Path, directories: bool) -> Result<Vec<PathBuf>, String> {
    let entries = match fs::read_dir(path) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(error) => return Err(error.to_string()),
    };
    let mut paths = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        let kind = entry.file_type().map_err(|error| error.to_string())?;
        if (directories && kind.is_dir()) || (!directories && kind.is_file()) {
            paths.push(entry.path());
        }
    }
    Ok(paths)
}

fn memory_paths(root: &Path, agent: &str) -> Result<Vec<PathBuf>, String> {
    let summaries =
        |folder: &Path| ["MEMORY.md", "memory_summary.md"].map(|name| folder.join(name));
    let mut paths = match agent {
        "codex" => summaries(&root.join("memories")).to_vec(),
        "hermes" => std::iter::once(root.to_path_buf())
            .chain(children(&root.join("profiles"), true)?)
            .flat_map(|profile| {
                ["MEMORY.md", "USER.md"].map(|name| profile.join("memories").join(name))
            })
            .collect(),
        "oh_my_pi" => children(&root.join("memories"), true)?
            .iter()
            .flat_map(|project| summaries(project))
            .collect(),
        "claude_code" => {
            let mut notes = Vec::new();
            for project in children(&root.join("projects"), true)? {
                let memory = project.join("memory");
                if memory.symlink_metadata().is_ok_and(|m| m.is_dir()) {
                    notes.extend(children(&memory, false)?);
                }
            }
            notes
        }
        _ => return Err("Unsupported configuration".into()),
    };
    paths.retain(|path| {
        path.extension().is_some_and(|extension| extension == "md")
            && path
                .symlink_metadata()
                .is_ok_and(|metadata| metadata.is_file())
            && path
                .canonicalize()
                .is_ok_and(|canonical| canonical == *path)
    });
    paths.sort();
    Ok(paths)
}

fn editable(agent: &str) -> bool {
    matches!(agent, "claude_code" | "hermes")
}

impl Workspace {
    fn memory_root(&self, agent: &str) -> Result<PathBuf, String> {
        if !self
            .local
            .agents
            .get(agent)
            .is_some_and(|state| state.enabled)
        {
            return Err("Unsupported configuration".into());
        }
        self.folder(self.definition(agent)?)
            .ok_or("Agent folder is unavailable")?
            .canonicalize()
            .map_err(|error| error.to_string())
    }

    fn memory_path(&self, agent: &str, id: &str) -> Result<PathBuf, String> {
        let root = self.memory_root(agent)?;
        memory_paths(&root, agent)?
            .into_iter()
            .find(|path| path.strip_prefix(&root).ok().and_then(Path::to_str) == Some(id))
            .ok_or_else(|| "Configuration entry no longer exists".into())
    }
}

#[tauri::command]
pub fn list_memory(
    workspace: State<'_, Mutex<Workspace>>,
    agent: String,
) -> Result<Vec<MemoryEntry>, String> {
    let workspace = workspace.lock().map_err(|error| error.to_string())?;
    let root = workspace.memory_root(&agent)?;
    Ok(memory_paths(&root, &agent)?
        .into_iter()
        .filter_map(|path| {
            let id = path.strip_prefix(&root).ok()?.to_str()?.to_owned();
            Some(MemoryEntry {
                id,
                display_path: home_relative(&path, &workspace.home),
                editable: editable(&agent),
            })
        })
        .collect())
}

#[tauri::command]
pub fn read_memory(
    workspace: State<'_, Mutex<Workspace>>,
    agent: String,
    id: String,
) -> Result<rules::RuleDocument, String> {
    let workspace = workspace.lock().map_err(|error| error.to_string())?;
    rules::document(&workspace.memory_path(&agent, &id)?, &workspace.home)
}

#[tauri::command]
pub fn save_memory(
    workspace: State<'_, Mutex<Workspace>>,
    agent: String,
    id: String,
    revision: String,
    text: String,
) -> Result<rules::RuleDocument, String> {
    if !editable(&agent) {
        return Err("Unsupported configuration".into());
    }
    let workspace = workspace.lock().map_err(|error| error.to_string())?;
    let path = workspace.memory_path(&agent, &id)?;
    save_existing(&path, &workspace.home, &revision, &text)
}

fn save_existing(
    path: &Path,
    home: &Path,
    revision: &str,
    text: &str,
) -> Result<rules::RuleDocument, String> {
    let original = rules::document(path, home)?;
    if original.text.is_none() || original.revision != revision {
        return Err("Configuration changed on disk. Reload and try again.".into());
    }
    replace(path, &original.text, text)?;
    rules::document(path, home)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stale_memory_is_preserved_and_deleted_memory_is_not_recreated() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("MEMORY.md");
        fs::write(&path, "original").unwrap();
        let document = rules::document(&path, dir.path()).unwrap();
        save_existing(&path, dir.path(), &document.revision, "new note").unwrap();
        fs::write(&path, "agent update").unwrap();
        assert!(save_existing(&path, dir.path(), &document.revision, "draft").is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "agent update");
        fs::remove_file(&path).unwrap();
        assert!(save_existing(&path, dir.path(), &document.revision, "draft").is_err());
        assert!(!path.exists());
    }

    #[cfg(unix)]
    #[test]
    fn claude_lists_only_regular_markdown_inside_project_memory() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let memory = root.join("projects/project/memory");
        fs::create_dir_all(&memory).unwrap();
        fs::write(memory.join("note.md"), "note").unwrap();
        fs::write(memory.join("history.jsonl"), "history").unwrap();
        std::os::unix::fs::symlink(memory.join("note.md"), memory.join("alias.md")).unwrap();
        assert_eq!(
            memory_paths(&root, "claude_code").unwrap(),
            vec![memory.join("note.md")]
        );
    }
}
