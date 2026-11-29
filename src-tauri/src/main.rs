#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod core;
mod ipc;
mod updates;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{Emitter, Manager, WindowEvent};
use tauri_plugin_window_state::StateFlags;

use core::model::Failure;
use core::planner::Planner;
use ipc::PlannerState;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(
                    StateFlags::POSITION
                        | StateFlags::SIZE
                        | StateFlags::MAXIMIZED
                        | StateFlags::VISIBLE,
                )
                .build(),
        )
        .setup(|app| {
            let handle = app.handle().clone();
            let planner = app
                .path()
                .app_local_data_dir()
                .map_err(|_| Failure::storage())
                .and_then(|directory| {
                    Planner::open(
                        directory,
                        Box::new(move || {
                            let _ = handle.emit_to("main", "planner-changed", ());
                        }),
                    )
                    .map(Arc::new)
                });
            if let Ok(planner) = &planner {
                let planner = Arc::clone(planner);
                tauri::async_runtime::spawn(async move {
                    tokio::join!(planner.scan_tools(), planner.refresh_files());
                });
            }
            app.manage(PlannerState {
                planner,
                closing: AtomicBool::new(false),
                operations: tokio::sync::RwLock::new(()),
                import: tokio::sync::Mutex::new(None),
            });
            app.manage(updates::Updates::default());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let Some(state) = window.try_state::<PlannerState>() else {
                    return;
                };
                let Ok(planner) = &state.planner else {
                    return;
                };
                let Ok(_operation) = state.operations.try_read() else {
                    api.prevent_close();
                    return;
                };
                if !planner.busy() {
                    return;
                }
                api.prevent_close();
                if state.closing.swap(true, Ordering::AcqRel) {
                    return;
                }
                let app = window.app_handle().clone();
                let planner = Arc::clone(planner);
                tauri::async_runtime::spawn(async move {
                    planner.close().await;
                    app.exit(0);
                });
            }
        })
        .invoke_handler(tauri::generate_handler![
            ipc::planner_snapshot,
            ipc::planner_action,
            ipc::planner_pick_path,
            updates::update_status,
            updates::update_check,
            updates::update_install,
            updates::open_releases
        ])
        .run(tauri::generate_context!())
        .expect("could not start Backup Planner");
}
