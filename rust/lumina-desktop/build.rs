fn main() {
    // Registers allow-<command> permissions so capabilities/default.json can grant them to the loopback origin.
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "info", "pick_folder", "set_cwd", "describe", "run", "cancel", "secret_set", "github_check", "google_connect", "google_disconnect", "open_path",
            "auth_redirect_url", "auth_google", "auth_cancel", "computer_begin", "computer_end", "ui_busy",
        ])),
    )
    .expect("tauri build");
}
