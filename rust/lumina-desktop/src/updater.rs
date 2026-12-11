//! Self-update with tauri-plugin-updater, like the Electron app did: check 3s after launch and
//! every 5 minutes, download in the background, install once nothing is running, then restart.
//! Only builds whose config has `plugins.updater` update. CI adds it (updater.conf.json) when the
//! signing secrets exist, so local builds and unsigned CI builds never replace themselves.
use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_updater::UpdaterExt;

const CHECK_EVERY: Duration = Duration::from_secs(5 * 60);

pub fn enabled(config: &tauri::Config) -> bool {
    if std::env::var_os("LUMINA_NO_UPDATES").is_some() || !config.plugins.0.contains_key("updater") {
        return false;
    }
    // On Linux only an AppImage can replace itself; .deb and .rpm installs update through the package manager.
    !cfg!(target_os = "linux") || std::env::var_os("APPIMAGE").is_some()
}

pub fn start(app: AppHandle, busy: impl Fn() -> bool + Send + Sync + 'static) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(3)).await;
        loop {
            if let Err(e) = check_and_install(&app, &busy).await {
                eprintln!("[lumina] update failed: {e}"); // offline or no release yet: try again later
            }
            tokio::time::sleep(CHECK_EVERY).await;
        }
    });
}

async fn check_and_install(app: &AppHandle, busy: &(impl Fn() -> bool + Send + Sync)) -> tauri_plugin_updater::Result<()> {
    let Some(update) = app.updater()?.check().await? else { return Ok(()) };
    let bytes = update.download(|_: usize, _: Option<u64>| {}, || {}).await?;
    while busy() {
        tokio::time::sleep(Duration::from_secs(5)).await;
    }
    // Windows: this starts the installer (passive: a progress bar, then it reopens Lumina) and quits.
    update.install(bytes)?;
    app.restart()
}
