fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "planner_snapshot",
            "planner_action",
            "planner_pick_path",
            "update_status",
            "update_check",
            "update_install",
            "open_releases",
        ]),
    ))
    .expect("could not generate the Backup Planner desktop manifest");
}
