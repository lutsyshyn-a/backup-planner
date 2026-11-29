fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "planner_snapshot",
            "planner_action",
            "planner_pick_path",
        ]),
    ))
    .expect("could not generate the Backup Planner desktop manifest");
}
