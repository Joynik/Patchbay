use crate::mcp::sync::{Action, AgentMcpSection, Snapshot, Workspace};
use std::{path::PathBuf, sync::Mutex};
use tauri::{State, Theme, WebviewWindow, window::Color};
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub fn set_window_appearance(window: WebviewWindow, theme: Theme, background: &str) {
    apply_appearance(&window, theme, background);
}

fn apply_appearance(window: &WebviewWindow, theme: Theme, background: &str) {
    if let Err(error) = window.set_theme(Some(theme)) {
        eprintln!("Could not set the window theme: {error}");
    }
    if let Ok(color) = background.parse::<Color>()
        && let Err(error) = window.set_background_color(Some(color))
    {
        eprintln!("Could not set the window background: {error}");
    }
}

#[tauri::command]
pub fn show_main_window(
    window: WebviewWindow,
    theme: Theme,
    background: &str,
) -> Result<(), String> {
    apply_appearance(&window, theme, background);
    window.show().map_err(|error| error.to_string())
}

pub(crate) async fn background<T: Send + 'static>(
    app: tauri::AppHandle,
    operation: &'static str,
    task: impl FnOnce(&mut Workspace) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Mutex<Workspace>>();
        let mut workspace = state.lock().map_err(|e| e.to_string())?;
        let result = task(&mut workspace);
        workspace.report_error(operation, result)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn snapshot(app: tauri::AppHandle, initial: Option<bool>) -> Result<Snapshot, String> {
    background(app, "MCP state could not be loaded", move |w| {
        if initial == Some(true) {
            Ok(w.initial())
        } else {
            w.refresh()
        }
    })
    .await
}

#[tauri::command]
pub async fn agent_mcp_sections(
    app: tauri::AppHandle,
    agent: String,
) -> Result<Vec<AgentMcpSection>, String> {
    background(app, "Agent MCP configuration could not be read", move |w| {
        w.agent_mcp_sections(&agent)
    })
    .await
}

#[tauri::command]
pub async fn preview_change(
    app: tauri::AppHandle,
    action: Action,
) -> Result<crate::mcp::sync::workflows::Preview, String> {
    background(app, "Configuration preview failed", move |w| {
        w.preview(action)
    })
    .await
}
#[tauri::command]
pub async fn confirm_change(
    app: tauri::AppHandle,
    id: String,
    cancel: bool,
) -> Result<Option<Snapshot>, String> {
    background(app, "Configuration change failed", move |w| {
        if cancel {
            w.cancel(&id);
            Ok(None)
        } else {
            w.confirm(&id).map(Some)
        }
    })
    .await
}

#[tauri::command]
pub async fn change(
    app: tauri::AppHandle,
    action: Action,
) -> Result<crate::mcp::sync::Update, String> {
    background(app, "Configuration change failed", move |w| {
        w.update(action)
    })
    .await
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
pub async fn open_catalog_repository(url: String) -> Result<(), String> {
    let repository = url::Url::parse(&url).map_err(|error| error.to_string())?;
    if repository.scheme() != "https"
        || repository.host_str() != Some("github.com")
        || !repository.username().is_empty()
        || repository.password().is_some()
    {
        return Err("Expected a GitHub repository URL".into());
    }
    let status = tokio::process::Command::new("/usr/bin/open")
        .arg(repository.as_str())
        .status()
        .await
        .map_err(|error| error.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(status.to_string())
    }
}

#[tauri::command]
pub async fn probe_server(
    workspace: State<'_, Mutex<Workspace>>,
    server: String,
    agent: Option<String>,
    expected: crate::mcp::Connection,
) -> Result<(), crate::mcp::probe::ProbeError> {
    use crate::mcp::probe::{ProbeError, check};

    let connection = workspace
        .lock()
        .map_err(|_| ProbeError::Unavailable)?
        .probe_connection(&server, agent.as_deref())
        .map_err(|_| ProbeError::Unavailable)?;
    if connection != expected {
        return Err(ProbeError::Unavailable);
    }
    let result = check(&connection).await;
    if let Ok(workspace) = workspace.lock() {
        workspace.report_error("MCP connection check failed", result)
    } else {
        result
    }
}
