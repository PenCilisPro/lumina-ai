//! describe(call, cwd) -> how risky a call is and what to show the user
//!                        before it runs (the UI asks for approval)
//! run(id, call, cwd)  -> runs it and returns { ok, output, summary, ... }
//! Text results are capped so one tool call can't flood the context.

use crate::{computer, google::Google, secrets::Secrets};
use once_cell::sync::Lazy;
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::AsyncReadExt;

const MAX_OUT: usize = 30000;
const SKIP_DIRS: [&str; 12] = [".git", "node_modules", ".next", "dist", "build", "out", ".venv", "venv", "__pycache__", ".cache", "target", ".idea"];

#[derive(Debug, Clone, Deserialize)]
pub struct ToolCall {
    pub name: String,
    #[serde(default)]
    pub args: Value,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct ToolResult {
    pub ok: bool,
    pub output: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(rename = "exitCode", skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
}

impl ToolResult {
    pub fn fail(output: impl Into<String>) -> Self {
        ToolResult { ok: false, output: output.into(), ..Default::default() }
    }
    pub fn ok(output: impl Into<String>, summary: impl Into<String>) -> Self {
        ToolResult { ok: true, output: output.into(), summary: Some(summary.into()), ..Default::default() }
    }
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Describe {
    pub risk: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    pub title: String,
    pub detail: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<String>,
}

/// Keep the head and tail of long text.
pub fn cap(s: &str, n: usize) -> String {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= n {
        return s.to_string();
    }
    let head = (n as f64 * 0.6).floor() as usize;
    let tail = (n as f64 * 0.35).floor() as usize;
    let cut = chars.len() - head - tail;
    format!("{}\n\n… [{} characters cut] …\n\n{}", chars[..head].iter().collect::<String>(), cut, chars[chars.len() - tail..].iter().collect::<String>())
}

fn home() -> PathBuf {
    dirs::home_dir().unwrap_or_else(|| PathBuf::from("/"))
}

/// Lexically normalise (no filesystem access), like Node's `path.resolve`.
fn normalize(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::ParentDir => {
                if !out.pop() {
                    out.push("..");
                }
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

pub fn resolve_in(cwd: Option<&Path>, p: &str) -> PathBuf {
    let base = cwd.map(|c| c.to_path_buf()).unwrap_or_else(home);
    let s = if p.is_empty() { "." } else { p };
    let s = if s == "~" || s.starts_with("~/") || s.starts_with("~\\") { home().join(s[1..].trim_start_matches(['/', '\\'])).to_string_lossy().into_owned() } else { s.to_string() };
    let sp = Path::new(&s);
    normalize(&if sp.is_absolute() { sp.to_path_buf() } else { base.join(sp) })
}

pub fn is_inside(cwd: Option<&Path>, full: &Path) -> bool {
    match cwd {
        None => false,
        Some(c) => normalize(full).starts_with(normalize(c)),
    }
}

/* ---------------- shell ---------------- */

struct Shell {
    name: String,
    file: String,
    #[allow(dead_code)]
    powershell: bool,
}

fn pick_shell() -> Shell {
    if cfg!(windows) {
        let mut cands: Vec<PathBuf> = vec![];
        if let Ok(s) = std::env::var("LUMINA_SHELL") {
            cands.push(s.into());
        }
        for var in ["ProgramFiles", "ProgramFiles(x86)"] {
            if let Ok(p) = std::env::var(var) {
                cands.push(Path::new(&p).join("Git/bin/bash.exe"));
            }
        }
        if let Ok(p) = std::env::var("LOCALAPPDATA") {
            cands.push(Path::new(&p).join("Programs/Git/bin/bash.exe"));
        }
        if let Some(b) = cands.into_iter().find(|c| c.is_file()) {
            return Shell { name: "bash (Git Bash)".into(), file: b.to_string_lossy().into(), powershell: false };
        }
        return Shell { name: "PowerShell".into(), file: "powershell.exe".into(), powershell: true };
    }
    let sh = std::env::var("SHELL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "/bin/bash".into());
    let name = Path::new(&sh).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| sh.clone());
    Shell { name, file: sh, powershell: false }
}

pub fn shell_name() -> String {
    pick_shell().name
}

fn kill_tree(pid: u32) {
    #[cfg(windows)]
    {
        let _ = std::process::Command::new("taskkill").args(["/pid", &pid.to_string(), "/T", "/F"]).output();
    }
    #[cfg(unix)]
    {
        // the child leads its own process group (see run_shell): kill the group
        let _ = std::process::Command::new("kill").args(["-KILL", "--", &format!("-{pid}")]).output();
    }
}

/* ---------------- text helpers ---------------- */

fn glob_to_re(glob: &str) -> Regex {
    let g: Vec<char> = glob.replace('\\', "/").chars().collect();
    let esc = |s: &str| regex::escape(s);
    let mut re = String::new();
    let mut i = 0;
    while i < g.len() {
        let c = g[i];
        match c {
            '*' => {
                if g.get(i + 1) == Some(&'*') {
                    if g.get(i + 2) == Some(&'/') {
                        re.push_str("(?:.*/)?");
                        i += 2;
                    } else {
                        re.push_str(".*");
                        i += 1;
                    }
                } else {
                    re.push_str("[^/]*");
                }
            }
            '?' => re.push_str("[^/]"),
            '{' => {
                if let Some(end) = g[i..].iter().position(|&c| c == '}') {
                    let inner: String = g[i + 1..i + end].iter().collect();
                    re.push_str(&format!("(?:{})", inner.split(',').map(esc).collect::<Vec<_>>().join("|")));
                    i += end;
                } else {
                    re.push_str(&esc("{"));
                }
            }
            c => re.push_str(&esc(&c.to_string())),
        }
        i += 1;
    }
    RegexBuilder::new(&format!("^{re}$")).case_insensitive(true).dot_matches_new_line(true).build().unwrap()
}

fn is_binary(buf: &[u8]) -> bool {
    buf.iter().take(8000).any(|&b| b == 0)
}

fn count_lines(s: &str) -> usize {
    if s.is_empty() { 0 } else { s.split('\n').count() }
}

fn plural(n: usize, one: &str, many: &str) -> String {
    format!("{} {}", n, if n == 1 { one } else { many })
}

/// Keep the file's own line endings when the model writes \n.
fn match_eol(original: Option<&str>, text: &str) -> String {
    if original.map_or(false, |o| o.contains("\r\n")) && !text.contains("\r\n") {
        text.replace('\n', "\r\n")
    } else {
        text.to_string()
    }
}

fn lines_of(s: &str) -> Vec<&str> {
    // JS split(/\r?\n/)
    s.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect()
}

fn walk(root: &Path, mut visit: impl FnMut(&Path) -> bool, mut done: impl FnMut() -> bool) {
    let mut stack = vec![root.to_path_buf()];
    let mut seen = 0usize;
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for ent in rd.flatten() {
            let full = ent.path();
            let Ok(ft) = ent.file_type() else { continue };
            if ft.is_dir() {
                if !SKIP_DIRS.contains(&ent.file_name().to_string_lossy().as_ref()) {
                    stack.push(full);
                }
                continue;
            }
            if !ft.is_file() {
                continue;
            }
            seen += 1;
            if seen > 50000 {
                return;
            }
            if !visit(&full) || done() {
                return;
            }
        }
    }
}

fn read_file(full: &Path, offset: Option<i64>, limit: Option<i64>) -> ToolResult {
    let meta = match std::fs::metadata(full) {
        Ok(m) => m,
        Err(e) => return fs_err(&e, full),
    };
    if meta.is_dir() {
        return ToolResult::fail(format!("{} is a folder. Use list_dir.", full.display()));
    }
    if meta.len() > 5 * 1024 * 1024 {
        return ToolResult::fail(format!("File is {} MB — too large. Use grep, or read part with bash.", (meta.len() as f64 / 1048576.0).round()));
    }
    let buf = match std::fs::read(full) {
        Ok(b) => b,
        Err(e) => return fs_err(&e, full),
    };
    if is_binary(&buf) {
        return ToolResult::fail(format!("Binary file ({} bytes) — not shown.", meta.len()));
    }
    let text = String::from_utf8_lossy(&buf);
    let lines = lines_of(&text);
    let start = offset.unwrap_or(1).max(1) as usize;
    let count = limit.filter(|l| *l != 0).unwrap_or(2000).clamp(1, 4000) as usize;
    let slice: Vec<&&str> = lines.iter().skip(start - 1).take(count).collect();
    let body = slice
        .iter()
        .enumerate()
        .map(|(i, l)| {
            let l: String = if l.chars().count() > 2000 { format!("{}…", l.chars().take(2000).collect::<String>()) } else { l.to_string() };
            format!("{:>6}\t{}", start + i, l)
        })
        .collect::<Vec<_>>()
        .join("\n");
    let more = if start - 1 + count < lines.len() {
        format!("\n[{} more lines — read with offset {}]", lines.len() - (start - 1 + count), start + count)
    } else {
        String::new()
    };
    ToolResult::ok(cap(&format!("{body}{more}"), 120000), format!("Read {}", plural(slice.len(), "line", "lines")))
}

fn fs_err(e: &std::io::Error, p: &Path) -> ToolResult {
    if e.kind() == std::io::ErrorKind::NotFound {
        ToolResult::fail(format!("Not found: {}", p.display()))
    } else {
        ToolResult::fail(format!("Error: {e}"))
    }
}

fn edit_file(full: &Path, a: &Value) -> ToolResult {
    if !full.exists() {
        return ToolResult::fail(format!("File not found: {}", full.display()));
    }
    let src = match std::fs::read_to_string(full) {
        Ok(s) => s,
        Err(e) => return fs_err(&e, full),
    };
    let old_s = sv(a, "old_string");
    let new_s = sv(a, "new_string");
    if old_s.is_empty() {
        return ToolResult::fail("old_string is empty. To create or replace a whole file use write_file.");
    }
    let (mut find, mut repl) = (old_s.clone(), new_s.clone());
    if !src.contains(&find) && src.contains("\r\n") {
        find = match_eol(Some(&src), &old_s);
        repl = match_eol(Some(&src), &new_s);
    }
    let n = src.matches(&find).count();
    let name = full.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if n == 0 {
        return ToolResult::fail(format!("old_string was not found in {name}. Read the file again and copy the text exactly, including whitespace."));
    }
    let replace_all = truthy(a.get("replace_all"));
    if n > 1 && !replace_all {
        return ToolResult::fail(format!("old_string appears {n} times. Add surrounding lines to make it unique, or set replace_all: true."));
    }
    let next = if replace_all { src.replace(&find, &repl) } else { src.replacen(&find, &repl, 1) };
    if let Err(e) = std::fs::write(full, next) {
        return fs_err(&e, full);
    }
    let (added, removed) = (count_lines(&new_s), count_lines(&old_s));
    ToolResult::ok(
        format!("Edited {}{}", full.display(), if n > 1 { format!(" ({n} replacements)") } else { String::new() }),
        format!("Added {}, removed {}", plural(added, "line", "lines"), removed),
    )
}

fn sv(a: &Value, k: &str) -> String {
    match a.get(k) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        _ => String::new(),
    }
}
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => false,
        Some(Value::Number(n)) => n.as_f64() != Some(0.0),
        Some(Value::String(s)) => !s.is_empty(),
        _ => true,
    }
}
fn num(a: &Value, k: &str) -> Option<i64> {
    match a.get(k) {
        Some(Value::Number(n)) => n.as_f64().map(|f| f as i64),
        Some(Value::String(s)) => s.trim().parse::<f64>().ok().map(|f| f as i64),
        _ => None,
    }
}

/* ---------------- web, GitHub ---------------- */

pub fn html_to_text(html: &str) -> String {
    static BLOCKS: Lazy<Vec<Regex>> = Lazy::new(|| {
        ["script", "style", "noscript", "svg"].iter().map(|t| Regex::new(&format!(r"(?is)<{t}.*?</{t}>")).unwrap()).collect()
    });
    static BREAKS: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)</(p|div|h[1-6]|li|tr|br|section|article)>").unwrap());
    static TAGS: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]+>").unwrap());
    static SP: Lazy<Regex> = Lazy::new(|| Regex::new(r"[ \t]+").unwrap());
    static NL: Lazy<Regex> = Lazy::new(|| Regex::new(r"\n\s*\n\s*\n+").unwrap());
    let mut t = html.to_string();
    for r in BLOCKS.iter() {
        t = r.replace_all(&t, "").into_owned();
    }
    let t = BREAKS.replace_all(&t, "\n");
    let t = TAGS.replace_all(&t, "");
    let t = t.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'");
    NL.replace_all(&SP.replace_all(&t, " "), "\n\n").trim().to_string()
}

async fn web_fetch(http: &reqwest::Client, url: &str) -> ToolResult {
    let Ok(u) = url::Url::parse(url) else { return ToolResult::fail("Not a valid URL.") };
    if u.scheme() != "https" && u.scheme() != "http" {
        return ToolResult::fail("Only http and https URLs.");
    }
    let r = match http.get(u.clone()).header("User-Agent", "Mozilla/5.0 LuminaCode").header("Accept", "text/html,application/json,text/plain,*/*").timeout(Duration::from_secs(20)).send().await {
        Ok(r) => r,
        Err(e) => return ToolResult::fail(format!("Error: {e}")),
    };
    let status = r.status();
    let ctype = r.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let body = r.text().await.unwrap_or_default();
    let text = if ctype.to_lowercase().contains("html") { html_to_text(&body) } else { body.clone() };
    ToolResult {
        ok: status.is_success(),
        output: format!("HTTP {} {}\n\n{}", status.as_u16(), u, cap(&text, 40000)),
        summary: Some(format!("HTTP {} · {} KB", status.as_u16(), (body.len() as f64 / 1024.0).round())),
        ..Default::default()
    }
}

fn pretty_json(text: &str) -> String {
    serde_json::from_str::<Value>(text).ok().and_then(|v| serde_json::to_string_pretty(&v).ok()).unwrap_or_else(|| text.to_string())
}

async fn github(http: &reqwest::Client, secrets: &Secrets, a: &Value) -> ToolResult {
    let token = secrets.get("github_token");
    if token.is_empty() {
        return ToolResult::fail("GitHub is not connected. Ask the user to run /github login in Lumina Code.");
    }
    let mut p = sv(a, "path");
    if let Some(rest) = p.strip_prefix("https://api.github.com") {
        p = rest.to_string();
    }
    if !p.starts_with('/') {
        p = format!("/{p}");
    }
    let method = { let m = sv(a, "method").to_uppercase(); if m.is_empty() { "GET".into() } else { m } };
    let Ok(m) = reqwest::Method::from_bytes(method.as_bytes()) else { return ToolResult::fail("Bad method.") };
    let mut req = http
        .request(m, format!("https://api.github.com{p}"))
        .bearer_auth(token)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .header("User-Agent", "LuminaCode")
        .header("Content-Type", "application/json")
        .timeout(Duration::from_secs(30));
    if method != "GET" {
        match a.get("body") {
            Some(Value::String(s)) => req = req.body(s.clone()),
            Some(Value::Null) | None => {}
            Some(v) => req = req.body(v.to_string()),
        }
    }
    let r = match req.send().await {
        Ok(r) => r,
        Err(e) => return ToolResult::fail(format!("Error: {e}")),
    };
    let st = r.status();
    let text = r.text().await.unwrap_or_default();
    ToolResult { ok: st.is_success(), output: format!("HTTP {}\n{}", st.as_u16(), cap(&pretty_json(&text), 40000)), summary: Some(format!("{method} {p} → {}", st.as_u16())), ..Default::default() }
}

/* ---------------- the toolbox ---------------- */

pub struct Tools {
    pub secrets: Arc<Secrets>,
    pub google: Arc<Google>,
    http: reqwest::Client,
    running: Mutex<HashMap<String, u32>>,
}

impl Tools {
    pub fn new(secrets: Arc<Secrets>, google: Arc<Google>) -> Tools {
        Tools { secrets, google, http: reqwest::Client::builder().build().unwrap(), running: Mutex::new(HashMap::new()) }
    }

    pub fn shell_name(&self) -> String {
        shell_name()
    }

    pub async fn github_who_am_i(&self) -> Value {
        let r = github(&self.http, &self.secrets, &json!({ "method": "GET", "path": "/user" })).await;
        if !r.ok {
            return json!({ "ok": false, "error": r.output.lines().next().unwrap_or("") });
        }
        let body = r.output.splitn(2, '\n').nth(1).unwrap_or("");
        let login = serde_json::from_str::<Value>(body).ok().and_then(|v| v["login"].as_str().map(String::from)).unwrap_or_default();
        json!({ "ok": true, "login": login })
    }

    pub fn cancel(&self, id: &str) {
        if let Some(pid) = self.running.lock().unwrap().remove(id) {
            kill_tree(pid);
        }
    }
    /// A command is still running (the desktop app waits for this before installing an update).
    pub fn busy(&self) -> bool {
        !self.running.lock().unwrap().is_empty()
    }
    pub fn cancel_all(&self) {
        for (_, pid) in self.running.lock().unwrap().drain() {
            kill_tree(pid);
        }
    }

    /* ---------------- describe: what the user is asked to approve ---------------- */

    pub fn describe(&self, call: &ToolCall, cwd: Option<&Path>) -> Describe {
        let a = &call.args;
        let name = call.name.as_str();
        let method = || { let m = sv(a, "method").to_uppercase(); if m.is_empty() { "GET".to_string() } else { m } };
        let body_preview = || a.get("body").filter(|b| truthy(Some(b))).map(|b| cap(&match b { Value::String(s) => s.clone(), v => serde_json::to_string_pretty(v).unwrap_or_default() }, 4000));
        match name {
            "read_file" | "list_dir" | "glob" | "grep" => {
                let full = resolve_in(cwd, &{ let p = sv(a, "path"); if p.is_empty() { ".".into() } else { p } });
                let inside = is_inside(cwd, &full);
                Describe { risk: if inside { "read" } else { "read-outside" }.into(), path: Some(full.to_string_lossy().into()), title: if inside { String::new() } else { "Read outside the project folder".into() }, detail: full.to_string_lossy().into(), preview: None }
            }
            "write_file" | "edit_file" => {
                let full = resolve_in(cwd, &sv(a, "path"));
                let exists = full.exists();
                let preview = if name == "edit_file" {
                    let minus = sv(a, "old_string").split('\n').map(|l| format!("- {}", l.trim_end_matches('\r'))).collect::<Vec<_>>().join("\n");
                    let plus = sv(a, "new_string").split('\n').map(|l| format!("+ {}", l.trim_end_matches('\r'))).collect::<Vec<_>>().join("\n");
                    format!("{minus}\n{plus}")
                } else {
                    let content = sv(a, "content");
                    let lines = lines_of(&content);
                    let shown = lines.iter().take(40).map(|l| format!("+ {l}")).collect::<Vec<_>>().join("\n");
                    if lines.len() > 40 { format!("{shown}\n… {} more lines", lines.len() - 40) } else { shown }
                };
                Describe {
                    risk: if is_inside(cwd, &full) { "edit" } else { "edit-outside" }.into(),
                    path: Some(full.to_string_lossy().into()),
                    title: if name == "edit_file" { "Edit file" } else if exists { "Overwrite file" } else { "Create file" }.into(),
                    detail: full.to_string_lossy().into(),
                    preview: Some(cap(&preview, 6000)),
                }
            }
            "bash" => Describe {
                risk: "exec".into(),
                title: format!("Run command ({})", shell_name()),
                detail: format!("{}{}", sv(a, "command"), if truthy(a.get("cwd")) { format!("\n(in {})", sv(a, "cwd")) } else { String::new() }),
                ..Default::default()
            },
            "web_fetch" => Describe { risk: "net-read".into(), title: "Fetch".into(), detail: sv(a, "url"), ..Default::default() },
            "github" => { let m = method(); Describe { risk: if m == "GET" { "net-read" } else { "net-write" }.into(), title: "GitHub API".into(), detail: format!("{m} {}", sv(a, "path")), preview: body_preview(), ..Default::default() } }
            "google" => { let m = method(); Describe { risk: if m == "GET" { "net-read" } else { "net-write" }.into(), title: "Google Workspace".into(), detail: format!("{m} {}", sv(a, "url")), preview: body_preview(), ..Default::default() } }
            "computer" => {
                let act = sv(a, "action");
                if act == "screenshot" || act == "cursor_position" {
                    Describe { risk: "screen".into(), title: "Look at the screen".into(), detail: "Take a screenshot".into(), ..Default::default() }
                } else {
                    Describe { risk: "computer".into(), title: "Control the computer".into(), detail: computer::describe(a), ..Default::default() }
                }
            }
            other => Describe { risk: "unknown".into(), title: "Unknown tool".into(), detail: other.into(), ..Default::default() },
        }
    }

    /* ---------------- run ---------------- */

    pub async fn run(&self, id: &str, call: &ToolCall, cwd: Option<&Path>) -> ToolResult {
        let a = &call.args;
        let path_arg = |k: &str, default: &str| { let p = sv(a, k); resolve_in(cwd, if p.is_empty() { default } else { &p }) };
        match call.name.as_str() {
            "read_file" => read_file(&path_arg("path", "."), num(a, "offset"), num(a, "limit")),
            "write_file" => {
                let full = resolve_in(cwd, &sv(a, "path"));
                let old = std::fs::read_to_string(&full).ok();
                if let Some(d) = full.parent() {
                    if let Err(e) = std::fs::create_dir_all(d) {
                        return fs_err(&e, d);
                    }
                }
                let text = match_eol(old.as_deref(), &sv(a, "content"));
                if let Err(e) = std::fs::write(&full, &text) {
                    return fs_err(&e, &full);
                }
                let n = count_lines(&text);
                let verb = if old.is_none() { "Created" } else { "Wrote" };
                ToolResult::ok(format!("{verb} {} ({n} lines)", full.display()), format!("{verb} {}", plural(n, "line", "lines")))
            }
            "edit_file" => edit_file(&resolve_in(cwd, &sv(a, "path")), a),
            "list_dir" => {
                let full = path_arg("path", ".");
                let mut ents: Vec<(String, bool, u64)> = match std::fs::read_dir(&full) {
                    Ok(rd) => rd.flatten().map(|e| { let m = e.metadata().ok(); (e.file_name().to_string_lossy().into_owned(), m.as_ref().map_or(false, |m| m.is_dir()), m.map_or(0, |m| m.len())) }).collect(),
                    Err(e) => return fs_err(&e, &full),
                };
                ents.sort_by(|x, y| y.1.cmp(&x.1).then_with(|| x.0.to_lowercase().cmp(&y.0.to_lowercase()).then_with(|| x.0.cmp(&y.0))));
                let lines: Vec<String> = ents.iter().take(500).map(|(n, d, s)| if *d { format!("{n}/") } else { format!("{n}  ({s} B)") }).collect();
                let more = if ents.len() > 500 { format!("\n… {} more", ents.len() - 500) } else { String::new() };
                ToolResult::ok(format!("{}\n{}{}", full.display(), lines.join("\n"), more), format!("Listed {}", plural(ents.len(), "item", "items")))
            }
            "glob" => {
                let root = path_arg("path", ".");
                let pat = { let p = sv(a, "pattern"); if p.is_empty() { "**/*".to_string() } else { p } };
                let re = glob_to_re(&pat);
                let hits = std::cell::RefCell::new(Vec::<String>::new());
                walk(&root, |f| {
                    let rel = f.strip_prefix(&root).unwrap_or(f).to_string_lossy().replace('\\', "/");
                    if re.is_match(&rel) {
                        hits.borrow_mut().push(rel);
                    }
                    true
                }, || hits.borrow().len() >= 500);
                let mut hits = hits.into_inner();
                hits.sort();
                let n = hits.len();
                let out = if n > 0 { format!("{}{}", hits.join("\n"), if n >= 500 { "\n[first 500 matches]" } else { "" }) } else { format!("No files match {pat}") };
                ToolResult::ok(out, format!("Found {}", plural(n, "file", "files")))
            }
            "grep" => self.grep(a, cwd),
            "bash" => {
                let dir = if truthy(a.get("cwd")) { Some(resolve_in(cwd, &sv(a, "cwd"))) } else { cwd.map(|c| c.to_path_buf()) };
                let mut r = self.run_shell(id, &sv(a, "command"), dir.as_deref(), num(a, "timeout")).await;
                r.summary = Some(match r.exit_code { Some(0) => "Done".into(), None => "Stopped".into(), Some(c) => format!("Exit code {c}") });
                r
            }
            "web_fetch" => web_fetch(&self.http, &sv(a, "url")).await,
            "github" => github(&self.http, &self.secrets, a).await,
            "google" => self.google.request(a).await,
            "computer" => computer::act(a).await,
            other => ToolResult::fail(format!("Unknown tool: {other}. Use one of the tools listed in your instructions.")),
        }
    }

    fn grep(&self, a: &Value, cwd: Option<&Path>) -> ToolResult {
        let p = sv(a, "path");
        let root = resolve_in(cwd, if p.is_empty() { "." } else { &p });
        let re = match RegexBuilder::new(&sv(a, "pattern")).case_insensitive(truthy(a.get("ignore_case"))).build() {
            Ok(r) => r,
            Err(e) => return ToolResult::fail(format!("Invalid regex: {e}")),
        };
        let only = Some(sv(a, "glob")).filter(|g| !g.is_empty()).map(|g| glob_to_re(&if g.contains('/') { g } else { format!("**/{g}") }));
        let max = num(a, "max_results").filter(|n| *n != 0).unwrap_or(200).min(1000) as usize;
        let meta = match std::fs::metadata(&root) {
            Ok(m) => m,
            Err(e) => return fs_err(&e, &root),
        };
        let hits = std::cell::RefCell::new(Vec::<String>::new());
        let rel_base = if meta.is_dir() { root.clone() } else { root.parent().map(|p| p.to_path_buf()).unwrap_or_default() };
        let scan = |f: &Path| -> bool {
            let rel = f.strip_prefix(&rel_base).unwrap_or(f).to_string_lossy().replace('\\', "/");
            if let Some(o) = &only {
                if !o.is_match(&rel) {
                    return true;
                }
            }
            let Ok(m) = std::fs::metadata(f) else { return true };
            if m.len() > 2 * 1024 * 1024 {
                return true;
            }
            let Ok(buf) = std::fs::read(f) else { return true };
            if is_binary(&buf) {
                return true;
            }
            let text = String::from_utf8_lossy(&buf);
            for (i, l) in lines_of(&text).iter().enumerate() {
                if hits.borrow().len() >= max {
                    break;
                }
                if re.is_match(l) {
                    hits.borrow_mut().push(format!("{rel}:{}: {}", i + 1, l.chars().take(300).collect::<String>()));
                }
            }
            true
        };
        if meta.is_dir() {
            walk(&root, scan, || hits.borrow().len() >= max);
        } else {
            scan(&root);
        }
        let hits = hits.into_inner();
        let n = hits.len();
        let out = if n > 0 { format!("{}{}", hits.join("\n"), if n >= max { format!("\n[stopped at {max} matches]") } else { String::new() }) } else { "No matches.".into() };
        ToolResult::ok(out, format!("Found {}", plural(n, "match", "matches")))
    }

    async fn run_shell(&self, id: &str, command: &str, cwd: Option<&Path>, timeout_sec: Option<i64>) -> ToolResult {
        let sh = pick_shell();
        let mut cmd = tokio::process::Command::new(&sh.file);
        if sh.powershell {
            let script = format!("$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.Encoding]::UTF8;{command}");
            let utf16: Vec<u8> = script.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
            use base64::Engine;
            cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", &base64::engine::general_purpose::STANDARD.encode(utf16)]);
        } else {
            cmd.args(["-lc", command]);
        }
        cmd.current_dir(cwd.map(|c| c.to_path_buf()).unwrap_or_else(home))
            .env("LUMINA_CODE", "1").env("GIT_TERMINAL_PROMPT", "0").env("GIT_PAGER", "cat").env("PAGER", "cat")
            .stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).stdin(std::process::Stdio::null())
            .kill_on_drop(true);
        let gh = self.secrets.get("github_token");
        if !gh.is_empty() {
            cmd.env("GH_TOKEN", &gh).env("GITHUB_TOKEN", &gh);
        }
        #[cfg(unix)]
        cmd.process_group(0);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => return ToolResult::fail(format!("Could not start {}: {e}", sh.name)),
        };
        if let Some(pid) = child.id() {
            self.running.lock().unwrap().insert(id.to_string(), pid);
        }
        let out = Arc::new(tokio::sync::Mutex::new(Vec::<u8>::new()));
        let mut readers = vec![];
        for stream in [child.stdout.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>), child.stderr.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>)].into_iter().flatten() {
            let out = out.clone();
            readers.push(tokio::spawn(async move {
                let mut s = stream;
                let mut buf = [0u8; 8192];
                while let Ok(n) = s.read(&mut buf).await {
                    if n == 0 {
                        break;
                    }
                    let mut o = out.lock().await;
                    o.extend_from_slice(&buf[..n]);
                    if o.len() > MAX_OUT * 8 {
                        let text = String::from_utf8_lossy(&o).into_owned();
                        *o = cap(&text, MAX_OUT * 2).into_bytes();
                    }
                }
            }));
        }
        let secs = timeout_sec.filter(|t| *t != 0).unwrap_or(120).clamp(1, 600) as u64;
        let mut timed_out = false;
        let status = match tokio::time::timeout(Duration::from_secs(secs), child.wait()).await {
            Ok(s) => s.ok(),
            Err(_) => {
                timed_out = true;
                if let Some(pid) = child.id() {
                    kill_tree(pid);
                }
                child.wait().await.ok()
            }
        };
        // a grandchild that outlived the shell could hold the pipes open: don't wait for it forever
        for r in readers {
            let _ = tokio::time::timeout(Duration::from_secs(2), r).await;
        }
        self.running.lock().unwrap().remove(id);
        static ANSI: Lazy<Regex> = Lazy::new(|| Regex::new(r"\x1b\[[0-9;?]*[A-Za-z]").unwrap());
        let text = String::from_utf8_lossy(&out.lock().await).into_owned();
        let mut text = cap(&ANSI.replace_all(&text, ""), MAX_OUT);
        let code = status.and_then(|s| s.code());
        if timed_out {
            text.push_str(&format!("\n[timed out after {secs}s]"));
        } else if code.is_none() {
            text.push_str("\n[stopped]");
        }
        ToolResult { ok: code == Some(0) && !timed_out, exit_code: code, output: if text.is_empty() { "(no output)".into() } else { text }, ..Default::default() }
    }
}

/// Tools the UI may call by name (anything else is `Unknown tool`).
pub fn tool_names() -> Map<String, Value> {
    ["read_file", "write_file", "edit_file", "list_dir", "glob", "grep", "bash", "web_fetch", "github", "google", "computer"].iter().map(|n| (n.to_string(), Value::Bool(true))).collect()
}
