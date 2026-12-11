//! Lumina desktop (Tauri 2). The window shows the bundled web UI from a loopback listener
//! (see server.rs); Lumina Code's tools run in this process via the GUI-free `lumina-tools` crate.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod oauth;
mod server;
mod updater;

use lumina_tools::{Google, KeyringStore, Secrets, ToolCall, Tools};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

struct App {
    tools: Tools,
    cwd: Mutex<Option<PathBuf>>,
    oauth: oauth::OAuth,
    /// Lumina minimized itself for computer use and should come back when it ends.
    minimized_for_computer: AtomicBool,
    /// A chat, bot or Lumina Code reply is streaming (reported by shim.js); updates wait for it.
    ui_busy: AtomicBool,
}

/// `lumina app` in a terminal (bin/lumina.cmd) starts the app with `--cwd=<folder>`.
fn arg_cwd() -> Option<PathBuf> {
    let d = std::env::args().find_map(|a| a.strip_prefix("--cwd=").map(|d| d.replace('"', "")))?;
    let p = std::path::absolute(PathBuf::from(d)).ok()?;
    p.is_dir().then_some(p)
}

fn focus_main(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn cwd_of(a: &App) -> Option<PathBuf> {
    a.cwd.lock().unwrap().clone()
}

#[tauri::command]
async fn info(app: tauri::AppHandle, a: State<'_, Arc<App>>) -> Result<Value, String> {
    Ok(json!({
        "platform": match std::env::consts::OS { "windows" => "win32", "macos" => "darwin", o => o },
        "version": app.package_info().version.to_string(),
        "cwd": cwd_of(&a),
        "shell": a.tools.shell_name(),
        "home": dirs_home(),
        "github": !a.tools.secrets.get("github_token").is_empty(),
        "google": a.tools.google.status(),
    }))
}

fn dirs_home() -> Option<String> {
    std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).ok()
}

#[tauri::command]
async fn pick_folder(app: tauri::AppHandle, a: State<'_, Arc<App>>) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().set_title("Choose a folder for Lumina Code").pick_folder(move |p| {
        let _ = tx.send(p);
    });
    match rx.await.map_err(|e| e.to_string())? {
        Some(p) => {
            let path = p.into_path().map_err(|e| e.to_string())?;
            *a.cwd.lock().unwrap() = Some(path.clone());
            Ok(Some(path.to_string_lossy().into_owned()))
        }
        None => Ok(None),
    }
}

#[tauri::command]
async fn set_cwd(dir: String, a: State<'_, Arc<App>>) -> Result<String, String> {
    let base = cwd_of(&a).or_else(|| dirs_home().map(PathBuf::from)).unwrap_or_default();
    let d = base.join(&dir);
    let d = std::fs::canonicalize(&d).map_err(|_| format!("Not a folder: {}", d.display()))?;
    if !d.is_dir() {
        return Err(format!("Not a folder: {}", d.display()));
    }
    *a.cwd.lock().unwrap() = Some(d.clone());
    Ok(d.to_string_lossy().into_owned())
}

#[tauri::command]
async fn describe(call: ToolCall, a: State<'_, Arc<App>>) -> Result<Value, String> {
    let c = cwd_of(&a);
    serde_json::to_value(a.tools.describe(&call, c.as_deref())).map_err(|e| e.to_string())
}

#[tauri::command]
async fn run(id: String, call: ToolCall, a: State<'_, Arc<App>>) -> Result<Value, String> {
    let c = cwd_of(&a);
    serde_json::to_value(a.tools.run(&id, &call, c.as_deref()).await).map_err(|e| e.to_string())
}

#[tauri::command]
async fn cancel(id: String, a: State<'_, Arc<App>>) -> Result<bool, String> {
    a.tools.cancel(&id);
    Ok(true)
}

#[tauri::command]
async fn secret_set(key: String, value: String, a: State<'_, Arc<App>>) -> Result<bool, String> {
    a.tools.secrets.set_from_ui(&key, value.trim())?;
    Ok(true)
}

#[tauri::command]
async fn github_check(a: State<'_, Arc<App>>) -> Result<Value, String> {
    Ok(a.tools.github_who_am_i().await)
}

#[tauri::command]
async fn google_connect(a: State<'_, Arc<App>>) -> Result<Value, String> {
    Ok(a.tools.google.connect().await)
}

#[tauri::command]
async fn google_disconnect(a: State<'_, Arc<App>>) -> Result<bool, String> {
    a.tools.google.disconnect();
    Ok(true)
}

#[tauri::command]
async fn open_path(path: String, app: tauri::AppHandle, a: State<'_, Arc<App>>) -> Result<(), String> {
    let base = cwd_of(&a).or_else(|| dirs_home().map(PathBuf::from)).unwrap_or_default();
    let full = base.join(path);
    app.opener().open_path(full.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// "Continue with Google" for the Lumina account (oauth.rs).
#[tauri::command]
async fn auth_redirect_url() -> Result<String, String> {
    Ok(oauth::redirect_url())
}

#[tauri::command]
async fn auth_google(auth_url: String, app: tauri::AppHandle, a: State<'_, Arc<App>>) -> Result<Value, String> {
    let opener = app.clone();
    let focus = app.clone();
    Ok(a.oauth
        .sign_in(&auth_url, move |u| opener.opener().open_url(u, None::<&str>).map_err(|e| e.to_string()), move || focus_main(&focus))
        .await)
}

#[tauri::command]
async fn auth_cancel(a: State<'_, Arc<App>>) -> Result<bool, String> {
    a.oauth.cancel();
    Ok(true)
}

/// Computer use: Lumina steps out of the way so screenshots show the real desktop,
/// and comes back when the task ends or a question needs answering.
#[tauri::command]
async fn computer_begin(app: tauri::AppHandle, a: State<'_, Arc<App>>) -> Result<bool, String> {
    if let Some(w) = app.get_webview_window("main") {
        if !w.is_minimized().unwrap_or(false) {
            w.minimize().map_err(|e| e.to_string())?;
            a.minimized_for_computer.store(true, Ordering::SeqCst);
            tokio::time::sleep(Duration::from_millis(600)).await; // let the minimize animation finish
        }
    }
    Ok(true)
}

#[tauri::command]
async fn computer_end(app: tauri::AppHandle, a: State<'_, Arc<App>>) -> Result<bool, String> {
    if a.minimized_for_computer.swap(false, Ordering::SeqCst) {
        focus_main(&app);
    }
    Ok(true)
}

#[tauri::command]
async fn ui_busy(busy: bool, a: State<'_, Arc<App>>) -> Result<bool, String> {
    a.ui_busy.store(busy, Ordering::SeqCst);
    Ok(true)
}

fn web_dir(app: &tauri::App) -> PathBuf {
    if let Ok(p) = std::env::var("LUMINA_WEB") {
        return PathBuf::from(p);
    }
    app.path().resource_dir().map(|d| d.join("web")).unwrap_or_else(|_| PathBuf::from("web"))
}

fn main() {
    tauri::Builder::default()
        // a second launch focuses the open window
        .plugin(tauri_plugin_single_instance::init(|app, _, _| focus_main(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data = app.path().app_data_dir()?;
            let secrets = Arc::new(Secrets::new(KeyringStore::new(data)));
            let handle = app.handle().clone();
            let google = Arc::new(Google::new(secrets.clone(), move |u| {
                let _ = handle.opener().open_url(u, None::<&str>);
            }));
            let cwd = arg_cwd();
            let start_page = if cwd.is_some() { "index.html?view=code" } else { "index.html" }; // started by `lumina app`: open Lumina Code
            app.manage(Arc::new(App {
                tools: Tools::new(secrets, google),
                cwd: Mutex::new(cwd),
                oauth: oauth::OAuth::default(),
                minimized_for_computer: AtomicBool::new(false),
                ui_busy: AtomicBool::new(false),
            }));
            if updater::enabled(app.config()) {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
                let state = app.state::<Arc<App>>().inner().clone();
                // never cut off work: no command running and no reply streaming
                updater::start(app.handle().clone(), move || state.tools.busy() || state.ui_busy.load(Ordering::SeqCst));
            }

            let backend = std::env::var("LUMINA_BACKEND").unwrap_or_else(|_| "https://lumina-ai-sooty-nine.vercel.app".into());
            let proxy = server::Proxy { backend: backend.trim_end_matches('/').to_string(), web: web_dir(app), http: reqwest::Client::new() };
            let port = tauri::async_runtime::block_on(server::start(proxy))?;
            let home = format!("http://127.0.0.1:{port}");

            let nav_home = home.clone();
            let opener = app.handle().clone();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(format!("{home}/{start_page}").parse().unwrap()))
                .title("Lumina")
                .inner_size(1320.0, 860.0)
                .min_inner_size(760.0, 520.0)
                .background_color(tauri::window::Color(0x13, 0x13, 0x16, 0xff))
                .initialization_script(include_str!("shim.js"))
                // the window only ever shows the bundled app; links open in the browser
                .on_navigation(move |url| {
                    if url.as_str().starts_with(&nav_home) {
                        return true;
                    }
                    if matches!(url.scheme(), "http" | "https") {
                        let _ = opener.opener().open_url(url.as_str(), None::<&str>);
                    }
                    false
                })
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![info, pick_folder, set_cwd, describe, run, cancel, secret_set, github_check, google_connect, google_disconnect, open_path, auth_redirect_url, auth_google, auth_cancel, computer_begin, computer_end, ui_busy])
        .on_window_event(|w, e| {
            if let tauri::WindowEvent::Destroyed = e {
                if let Some(a) = w.app_handle().try_state::<Arc<App>>() {
                    a.oauth.cancel();
                    a.tools.cancel_all();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Lumina");
}
