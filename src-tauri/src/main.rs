#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::{Component, Path, Prefix};

use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

fn is_local_disk(path: &Path) -> bool {
    path.is_absolute()
        && matches!(
            path.components().next(),
            Some(Component::Prefix(prefix))
                if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
        )
}

#[tauri::command]
fn open_backup_directory(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let path = Path::new(&path);
    if !is_local_disk(path) {
        return Err("Виберіть папку на локальному диску.".into());
    }

    let folder =
        dunce::canonicalize(path).map_err(|_| "Папку не знайдено або немає доступу до неї.")?;
    if !is_local_disk(&folder) || !folder.is_dir() {
        return Err("Виберіть наявну папку на локальному диску.".into());
    }

    let folder = folder
        .to_str()
        .ok_or("Не вдалося прочитати шлях до папки.")?;
    app.opener()
        .open_path(folder, None::<&str>)
        .map_err(|_| "Не вдалося відкрити папку в Провіднику.".into())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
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
        .invoke_handler(tauri::generate_handler![open_backup_directory])
        .run(tauri::generate_context!())
        .expect("could not start Backup Planner");
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn only_accepts_absolute_drive_paths() {
        assert!(is_local_disk(Path::new(r"D:\Backups")));
        assert!(is_local_disk(Path::new(r"\\?\D:\Backups")));
        assert!(!is_local_disk(Path::new(r"\\server\share\Backups")));
        assert!(!is_local_disk(Path::new(r"\\?\UNC\server\share\Backups")));
        assert!(!is_local_disk(Path::new(r"\\.\PhysicalDrive0")));
        assert!(!is_local_disk(Path::new(r"D:Backups")));
    }
}
