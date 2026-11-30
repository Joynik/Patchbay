mod agents;
mod commands;
mod mcp;
mod storage;

use mcp::sync::{
    Workspace,
    resources::{hooks, memory, rules},
};
use std::sync::Mutex;
use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            let workspace = Workspace::open(app.path().home_dir()?, app.path().app_data_dir()?)
                .map_err(std::io::Error::other)?;
            app.manage(Mutex::new(workspace));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::snapshot,
            memory::list_memory,
            memory::read_memory,
            memory::save_memory,
            rules::read_rules,
            rules::save_rules,
            hooks::read_hooks,
            hooks::edit_hooks,
            commands::agent_mcp_sections,
            commands::change,
            commands::show_main_window,
            commands::pick_project_folder,
            commands::probe_server,
            commands::open_catalog_repository
        ])
        .run(tauri::generate_context!())
        .expect("could not run Patchbay");
}
