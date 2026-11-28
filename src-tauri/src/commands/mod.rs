use crate::mcp::sync::{Action, AgentMcpSection, Snapshot, Workspace};
use std::{path::PathBuf, sync::Mutex};
use tauri::{State, WebviewWindow, window::Color};
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub fn show_main_window(window: WebviewWindow, background: String) -> Result<(), String> {
    if let Ok(color) = background.parse::<Color>()
        && let Err(error) = window.set_background_color(Some(color))
    {
        eprintln!("Could not set the startup background: {error}");
    }
    window.show().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn snapshot(workspace: State<'_, Mutex<Workspace>>) -> Result<Snapshot, String> {
    workspace
        .lock()
        .map_err(|error| error.to_string())?
        .refresh()
}

#[tauri::command]
pub fn agent_mcp_sections(
    workspace: State<'_, Mutex<Workspace>>,
    agent: String,
) -> Result<Vec<AgentMcpSection>, String> {
    workspace
        .lock()
        .map_err(|error| error.to_string())?
        .agent_mcp_sections(&agent)
}

#[tauri::command]
pub fn change(workspace: State<'_, Mutex<Workspace>>, action: Action) -> Result<Snapshot, String> {
    workspace
        .lock()
        .map_err(|error| error.to_string())?
        .change(action)
}

#[tauri::command]
pub async fn pick_project_folder(window: WebviewWindow) -> Result<Option<PathBuf>, String> {
    window
        .dialog()
        .file()
        .set_parent(&window)
        .blocking_pick_folder()
        .map(|folder| folder.into_path().map_err(|error| error.to_string()))
        .transpose()
}

#[tauri::command]
pub fn open_catalog_repository(url: String) -> Result<(), String> {
    let repository = url::Url::parse(&url).map_err(|error| error.to_string())?;
    if repository.scheme() != "https"
        || repository.host_str() != Some("github.com")
        || !repository.username().is_empty()
        || repository.password().is_some()
    {
        return Err("Expected a GitHub repository URL".into());
    }
    std::process::Command::new("/usr/bin/open")
        .arg(repository.as_str())
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn probe_server(
    workspace: State<'_, Mutex<Workspace>>,
    server: String,
    expected: crate::mcp::Connection,
) -> Result<(), crate::mcp::probe::ProbeError> {
    use crate::mcp::probe::{ProbeError, check};

    let connection = workspace
        .lock()
        .map_err(|_| ProbeError::Unavailable)?
        .probe_connection(&server)
        .map_err(|_| ProbeError::Unavailable)?;
    if connection != expected {
        return Err(ProbeError::Unavailable);
    }
    check(&connection).await
}
