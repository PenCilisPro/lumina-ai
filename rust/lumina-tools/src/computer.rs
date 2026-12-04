//! Computer use for Lumina Code: screenshots, mouse and keyboard.
//! Screenshots come from `xcap` (feature `screenshot`). Input goes through the
//! OS: PowerShell + user32 on Windows, xdotool on Linux, osascript + cliclick
//! on macOS. Text and keys reach the scripts as environment variables, never
//! pasted into the script source. Coordinates the model gives are in
//! screenshot pixels; they are scaled back to real screen pixels here.

use crate::tools::ToolResult;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

const ACTIONS: [&str; 9] = ["screenshot", "move", "click", "double_click", "right_click", "scroll", "type", "key", "cursor_position"];

#[derive(Clone, Copy, Default)]
struct Shot {
    w: f64,
    h: f64,
    phys_w: f64,
    phys_h: f64,
    ox: f64,
    oy: f64,
}
static LAST_SHOT: Mutex<Option<Shot>> = Mutex::new(None);

fn s(a: &Value, k: &str) -> String {
    match a.get(k) {
        Some(Value::String(v)) => v.clone(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}
fn f(a: &Value, k: &str) -> Option<f64> {
    match a.get(k) {
        Some(Value::Number(n)) => n.as_f64(),
        Some(Value::String(v)) => v.trim().parse().ok(),
        _ => None,
    }
}

pub fn describe(a: &Value) -> String {
    let act = s(a, "action");
    match act.as_str() {
        "click" | "double_click" | "right_click" | "move" => format!("{} at ({}, {})", act.replace('_', " "), s(a, "x"), s(a, "y")),
        "type" => format!("type: {}", s(a, "text").chars().take(200).collect::<String>()),
        "key" => format!("press: {}", s(a, "keys")),
        "scroll" => format!("scroll {} at ({}, {})", { let d = s(a, "direction"); if d.is_empty() { "down".into() } else { d } }, s(a, "x"), s(a, "y")),
        _ => act,
    }
}

#[cfg(feature = "screenshot")]
fn screenshot() -> Result<(String, u32, u32), String> {
    use base64::Engine;
    let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
    let m = monitors.iter().find(|m| m.is_primary().unwrap_or(false)).or_else(|| monitors.first()).ok_or("No screen available to capture.")?;
    let img = m.capture_image().map_err(|e| e.to_string())?;
    let (pw, ph) = (img.width() as f64, img.height() as f64);
    let scale = (1280.0 / pw).min(1.0);
    let (w, h) = ((pw * scale).round() as u32, (ph * scale).round() as u32);
    let rgb = image::DynamicImage::ImageRgba8(img).to_rgb8();
    let small = if scale < 1.0 { image::imageops::resize(&rgb, w, h, image::imageops::FilterType::Triangle) } else { rgb };
    let mut jpg = vec![];
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpg, 70).encode_image(&small).map_err(|e| e.to_string())?;
    let sf = m.scale_factor().unwrap_or(1.0) as f64;
    *LAST_SHOT.lock().unwrap() = Some(Shot { w: w as f64, h: h as f64, phys_w: pw, phys_h: ph, ox: m.x().unwrap_or(0) as f64 * sf, oy: m.y().unwrap_or(0) as f64 * sf });
    Ok((format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(jpg)), w, h))
}

#[cfg(not(feature = "screenshot"))]
fn screenshot() -> Result<(String, u32, u32), String> {
    Err("This build has no screen capture.".into())
}

fn to_screen(x: f64, y: f64) -> (i64, i64) {
    let s = LAST_SHOT.lock().unwrap().unwrap_or_default();
    if s.w == 0.0 {
        return (x.round() as i64, y.round() as i64);
    }
    ((s.ox + x * s.phys_w / s.w).round() as i64, (s.oy + y * s.phys_h / s.h).round() as i64)
}

async fn exec(file: &str, args: &[String], env: HashMap<String, String>) -> Result<String, String> {
    let mut cmd = tokio::process::Command::new(file);
    cmd.args(args).envs(env).kill_on_drop(true).stdin(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let out = tokio::time::timeout(Duration::from_secs(20), cmd.output()).await.map_err(|_| "timed out".to_string())?.map_err(|e| e.to_string())?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let err = if err.trim().is_empty() { format!("exit {}", out.status) } else { err.trim().to_string() };
        return Err(err.chars().take(400).collect());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/* ---------------- Windows ---------------- */

const WIN_PRELUDE: &str = "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Windows.Forms;Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class LI{[DllImport(\"user32.dll\")]public static extern bool SetProcessDPIAware();[DllImport(\"user32.dll\")]public static extern bool SetCursorPos(int x,int y);[DllImport(\"user32.dll\")]public static extern void mouse_event(uint f,int dx,int dy,int d,UIntPtr e);}';[void][LI]::SetProcessDPIAware();";

fn win_action(act: &str) -> &'static str {
    match act {
        "move" => "[void][LI]::SetCursorPos([int]$env:LX,[int]$env:LY);",
        "click" => "[void][LI]::SetCursorPos([int]$env:LX,[int]$env:LY);Start-Sleep -m 40;[LI]::mouse_event(2,0,0,0,[UIntPtr]::Zero);[LI]::mouse_event(4,0,0,0,[UIntPtr]::Zero);",
        "double_click" => "[void][LI]::SetCursorPos([int]$env:LX,[int]$env:LY);Start-Sleep -m 40;1..2|%{[LI]::mouse_event(2,0,0,0,[UIntPtr]::Zero);[LI]::mouse_event(4,0,0,0,[UIntPtr]::Zero);Start-Sleep -m 60};",
        "right_click" => "[void][LI]::SetCursorPos([int]$env:LX,[int]$env:LY);Start-Sleep -m 40;[LI]::mouse_event(8,0,0,0,[UIntPtr]::Zero);[LI]::mouse_event(16,0,0,0,[UIntPtr]::Zero);",
        "scroll" => "[void][LI]::SetCursorPos([int]$env:LX,[int]$env:LY);[LI]::mouse_event(2048,0,0,[int]$env:LD,[UIntPtr]::Zero);",
        "type" | "key" => "[System.Windows.Forms.SendKeys]::SendWait($env:LT);",
        _ => "$p=[System.Windows.Forms.Cursor]::Position;Write-Output \"$($p.X),$($p.Y)\";",
    }
}

/// SendKeys treats + ^ % ~ ( ) { } [ ] as syntax: wrap each in braces.
pub fn send_keys_text(t: &str) -> String {
    let mut out = String::new();
    for c in t.replace("\r\n", "\n").chars() {
        match c {
            '+' | '^' | '%' | '~' | '(' | ')' | '{' | '}' | '[' | ']' => out.push_str(&format!("{{{c}}}")),
            '\n' => out.push_str("{ENTER}"),
            c => out.push(c),
        }
    }
    out
}

pub fn send_keys_combo(combo: &str) -> String {
    let mut mods = String::new();
    let mut key = String::new();
    for p in combo.to_lowercase().split('+').map(|s| s.trim()).filter(|s| !s.is_empty()) {
        match p {
            "ctrl" | "control" => mods.push('^'),
            "shift" => mods.push('+'),
            "alt" => mods.push('%'),
            "win" | "super" | "cmd" | "meta" => key = "^{ESC}".into(), // SendKeys has no Win key: Ctrl+Esc opens Start
            p if regex::Regex::new(r"^f([1-9]|1[0-6])$").unwrap().is_match(p) => key = format!("{{{}}}", p.to_uppercase()),
            p => {
                key = match p {
                    "enter" | "return" => "{ENTER}".into(),
                    "tab" => "{TAB}".into(),
                    "esc" | "escape" => "{ESC}".into(),
                    "backspace" => "{BACKSPACE}".into(),
                    "delete" | "del" => "{DELETE}".into(),
                    "up" => "{UP}".into(),
                    "down" => "{DOWN}".into(),
                    "left" => "{LEFT}".into(),
                    "right" => "{RIGHT}".into(),
                    "home" => "{HOME}".into(),
                    "end" => "{END}".into(),
                    "pageup" => "{PGUP}".into(),
                    "pagedown" => "{PGDN}".into(),
                    "space" => " ".into(),
                    "insert" => "{INSERT}".into(),
                    p if p.chars().count() == 1 => send_keys_text(p),
                    p => format!("{{{}}}", p.to_uppercase()),
                }
            }
        }
    }
    if !mods.is_empty() && key.chars().count() > 1 && !key.starts_with('{') {
        format!("{mods}({key})")
    } else {
        format!("{mods}{key}")
    }
}

async fn win_act(a: &Value, pt: (i64, i64)) -> Result<String, String> {
    use base64::Engine;
    let act = s(a, "action");
    let mut env = HashMap::new();
    env.insert("LX".to_string(), pt.0.to_string());
    env.insert("LY".to_string(), pt.1.to_string());
    if act == "type" {
        env.insert("LT".into(), send_keys_text(&s(a, "text")));
    }
    if act == "key" {
        let k = { let k = s(a, "keys"); if k.is_empty() { s(a, "text") } else { k } };
        env.insert("LT".into(), send_keys_combo(&k));
    }
    if act == "scroll" {
        let amt = f(a, "amount").map(|v| v.round() as i64).filter(|v| *v != 0).unwrap_or(3);
        env.insert("LD".into(), (-amt * 120 * if s(a, "direction") == "up" { -1 } else { 1 }).to_string());
    }
    let script = format!("{WIN_PRELUDE}{}", win_action(&act));
    let utf16: Vec<u8> = script.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    let enc = base64::engine::general_purpose::STANDARD.encode(utf16);
    exec("powershell.exe", &["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", &enc].map(String::from), env).await
}

/* ---------------- Linux (xdotool) ---------------- */

async fn linux_act(a: &Value, pt: (i64, i64)) -> Result<String, String> {
    let mv = vec!["mousemove".to_string(), pt.0.to_string(), pt.1.to_string()];
    let with = |extra: &[&str]| { let mut v = mv.clone(); v.extend(extra.iter().map(|s| s.to_string())); v };
    let none = HashMap::new();
    match s(a, "action").as_str() {
        "move" => exec("xdotool", &mv, none).await,
        "click" => exec("xdotool", &with(&["click", "1"]), none).await,
        "double_click" => exec("xdotool", &with(&["click", "--repeat", "2", "1"]), none).await,
        "right_click" => exec("xdotool", &with(&["click", "3"]), none).await,
        "scroll" => {
            let n = f(a, "amount").map(|v| v.abs().round() as i64).filter(|v| *v != 0).unwrap_or(3);
            exec("xdotool", &with(&["click", "--repeat", &n.to_string(), if s(a, "direction") == "up" { "4" } else { "5" }]), none).await
        }
        "type" => exec("xdotool", &["type", "--delay", "8", "--", &s(a, "text")].map(String::from), none).await,
        "key" => {
            let k = regex::Regex::new(r"(?i)\benter\b").unwrap().replace_all(&s(a, "keys"), "Return").into_owned();
            exec("xdotool", &["key", "--", &k].map(String::from), none).await
        }
        _ => exec("xdotool", &["getmouselocation", "--shell"].map(String::from), none).await,
    }
}

/* ---------------- macOS (osascript + cliclick) ---------------- */

async fn mac_act(a: &Value, pt: (i64, i64)) -> Result<String, String> {
    let at = format!("{},{}", pt.0, pt.1);
    let none = HashMap::new();
    match s(a, "action").as_str() {
        "move" => exec("cliclick", &[format!("m:{at}")], none).await,
        "click" => exec("cliclick", &[format!("c:{at}")], none).await,
        "double_click" => exec("cliclick", &[format!("dc:{at}")], none).await,
        "right_click" => exec("cliclick", &[format!("rc:{at}")], none).await,
        "type" => {
            let mut env = HashMap::new();
            env.insert("LT".to_string(), s(a, "text"));
            exec("osascript", &["-e".into(), "tell application \"System Events\" to keystroke (system attribute \"LT\")".into()], env).await
        }
        "key" => {
            let keys = s(a, "keys").to_lowercase();
            let mut parts: Vec<&str> = keys.split('+').collect();
            let k = parts.pop().unwrap_or("");
            let mods: Vec<&str> = parts.iter().filter_map(|m| match *m { "cmd" => Some("command down"), "ctrl" => Some("control down"), "alt" => Some("option down"), "shift" => Some("shift down"), _ => None }).collect();
            let code = match k { "enter" | "return" => Some(36), "tab" => Some(48), "esc" | "escape" => Some(53), "backspace" => Some(51), "delete" => Some(117), "up" => Some(126), "down" => Some(125), "left" => Some(123), "right" => Some(124), "space" => Some(49), _ => None };
            let press = match code { Some(c) => format!("key code {c}"), None => format!("keystroke \"{}\"", k.replace(['"', '\\'], "")) };
            let script = format!("tell application \"System Events\" to {press}{}", if mods.is_empty() { String::new() } else { format!(" using {{{}}}", mods.join(", ")) });
            exec("osascript", &["-e".into(), script], none).await
        }
        "scroll" => Err("Scrolling is not supported on macOS yet; use keys (pagedown/pageup).".into()),
        _ => exec("cliclick", &["p".into()], none).await,
    }
}

pub async fn act(a: &Value) -> ToolResult {
    let action = s(a, "action");
    if !ACTIONS.contains(&action.as_str()) {
        return ToolResult::fail(format!("Unknown computer action. Use one of: {}", ACTIONS.join(", ")));
    }
    if action == "screenshot" {
        return match screenshot() {
            Ok((data, w, h)) => ToolResult {
                ok: true,
                output: format!("Screenshot {w}x{h} (coordinates for clicks are in these pixels)."),
                image: Some(data),
                summary: Some(format!("{w}×{h}")),
                ..Default::default()
            },
            Err(e) => ToolResult::fail(format!("Error: {e}")),
        };
    }
    let needs_point = ["move", "click", "double_click", "right_click", "scroll"].contains(&action.as_str());
    let (x, y) = (f(a, "x"), f(a, "y"));
    if needs_point && (x.is_none() || y.is_none()) {
        return ToolResult::fail(format!("{action} needs x and y (screenshot pixels)."));
    }
    let pt = if needs_point { to_screen(x.unwrap(), y.unwrap()) } else { (0, 0) };
    let res = if cfg!(windows) { win_act(a, pt).await } else if cfg!(target_os = "macos") { mac_act(a, pt).await } else { linux_act(a, pt).await };
    match res {
        Ok(out) => {
            // give the UI a moment to react before the next screenshot
            tokio::time::sleep(Duration::from_millis(350)).await;
            ToolResult::ok(format!("{}Done: {}. Take a screenshot to see the result.", if out.is_empty() { String::new() } else { format!("{out}\n") }, describe(a)), "Done")
        }
        Err(e) => {
            let hint = if cfg!(target_os = "linux") { " (needs xdotool)" } else if cfg!(target_os = "macos") { " (needs cliclick: brew install cliclick, and Accessibility permission)" } else { "" };
            ToolResult::fail(format!("Computer action failed{hint}: {e}"))
        }
    }
}
