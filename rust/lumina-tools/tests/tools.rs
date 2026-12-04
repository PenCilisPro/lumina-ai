use lumina_tools::google::Google;
use lumina_tools::secrets::{MemoryStore, Secrets};
use lumina_tools::{Tools, ToolCall};
use serde_json::{json, Value};
use std::sync::Arc;

fn tools() -> Tools {
    let secrets = Arc::new(Secrets::new(MemoryStore::default()));
    let google = Arc::new(Google::new(secrets.clone(), |_| {}));
    Tools::new(secrets, google)
}
fn call(name: &str, args: Value) -> ToolCall {
    ToolCall { name: name.into(), args }
}

#[tokio::test]
async fn write_read_edit_roundtrip_with_crlf_preserved() {
    let d = tempfile::tempdir().unwrap();
    let t = tools();
    let cwd = Some(d.path());
    let w = t.run("1", &call("write_file", json!({ "path": "a/b.txt", "content": "one\ntwo\nthree\n" })), cwd).await;
    assert!(w.ok, "{}", w.output);
    assert!(w.output.starts_with("Created "));
    // CRLF file stays CRLF when the model writes \n
    std::fs::write(d.path().join("crlf.txt"), "x\r\ny\r\n").unwrap();
    let e = t.run("2", &call("edit_file", json!({ "path": "crlf.txt", "old_string": "x\ny", "new_string": "x\nz" })), cwd).await;
    assert!(e.ok, "{}", e.output);
    assert_eq!(std::fs::read_to_string(d.path().join("crlf.txt")).unwrap(), "x\r\nz\r\n");
    let r = t.run("3", &call("read_file", json!({ "path": "a/b.txt", "offset": 2, "limit": 1 })), cwd).await;
    assert!(r.ok);
    assert!(r.output.starts_with("     2\ttwo"), "{:?}", r.output);
    assert!(r.output.contains("more lines — read with offset 3"));
    // ambiguity and missing text are refused, like the Node tool
    std::fs::write(d.path().join("dup.txt"), "a a").unwrap();
    let dup = t.run("4", &call("edit_file", json!({ "path": "dup.txt", "old_string": "a", "new_string": "b" })), cwd).await;
    assert!(!dup.ok && dup.output.contains("appears 2 times"));
    let all = t.run("5", &call("edit_file", json!({ "path": "dup.txt", "old_string": "a", "new_string": "b", "replace_all": true })), cwd).await;
    assert!(all.ok && all.output.contains("(2 replacements)"));
    let none = t.run("6", &call("edit_file", json!({ "path": "dup.txt", "old_string": "zzz", "new_string": "b" })), cwd).await;
    assert!(!none.ok && none.output.contains("was not found"));
}

#[tokio::test]
async fn glob_grep_and_list() {
    let d = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(d.path().join("src/deep")).unwrap();
    std::fs::create_dir_all(d.path().join("node_modules/x")).unwrap();
    std::fs::write(d.path().join("src/a.rs"), "fn main() {}\nlet needle = 1;\n").unwrap();
    std::fs::write(d.path().join("src/deep/b.rs"), "NEEDLE here\n").unwrap();
    std::fs::write(d.path().join("node_modules/x/c.rs"), "needle\n").unwrap();
    std::fs::write(d.path().join("bin.dat"), [0u8, 1, 2, 3]).unwrap();
    let t = tools();
    let cwd = Some(d.path());
    let g = t.run("g", &call("glob", json!({ "pattern": "**/*.rs" })), cwd).await;
    assert_eq!(g.output, "src/a.rs\nsrc/deep/b.rs", "node_modules must be skipped");
    let g2 = t.run("g", &call("glob", json!({ "pattern": "src/*.{rs,toml}" })), cwd).await;
    assert_eq!(g2.output, "src/a.rs");
    let gr = t.run("gr", &call("grep", json!({ "pattern": "needle", "ignore_case": true })), cwd).await;
    assert!(gr.output.contains("src/a.rs:2: let needle = 1;") && gr.output.contains("src/deep/b.rs:1: NEEDLE here"), "{}", gr.output);
    assert!(!gr.output.contains("node_modules") && !gr.output.contains("bin.dat"));
    let bad = t.run("gr", &call("grep", json!({ "pattern": "(" })), cwd).await;
    assert!(!bad.ok && bad.output.starts_with("Invalid regex"));
    let l = t.run("l", &call("list_dir", json!({})), cwd).await;
    assert!(l.output.contains("src/\n") && l.output.contains("bin.dat  (4 B)"), "{}", l.output);
}

#[cfg(unix)]
#[tokio::test]
async fn bash_runs_times_out_and_cancels() {
    let d = tempfile::tempdir().unwrap();
    let t = Arc::new(tools());
    let cwd = Some(d.path());
    let ok = t.run("b1", &call("bash", json!({ "command": "echo hi; echo err 1>&2; exit 3" })), cwd).await;
    assert!(!ok.ok && ok.exit_code == Some(3) && ok.output.contains("hi") && ok.output.contains("err"));
    assert_eq!(ok.summary.as_deref(), Some("Exit code 3"));
    let slow = t.run("b2", &call("bash", json!({ "command": "sleep 30", "timeout": 1 })), cwd).await;
    assert!(!slow.ok && slow.output.contains("timed out after 1s"), "{}", slow.output);
    // cancel kills the whole process group
    let t2 = t.clone();
    let dp = d.path().to_path_buf();
    let h = tokio::spawn(async move { t2.run("b3", &call("bash", json!({ "command": "sleep 30" })), Some(&dp)).await });
    tokio::time::sleep(std::time::Duration::from_millis(400)).await;
    t.cancel("b3");
    let r = tokio::time::timeout(std::time::Duration::from_secs(5), h).await.expect("cancel must end the command").unwrap();
    assert!(!r.ok && r.output.contains("[stopped]"), "{}", r.output);
}

#[tokio::test]
async fn describe_classifies_risk_like_the_electron_app() {
    let d = tempfile::tempdir().unwrap();
    let t = tools();
    let cwd = Some(d.path());
    let r = t.describe(&call("read_file", json!({ "path": "x.txt" })), cwd);
    assert_eq!(r.risk, "read");
    let r = t.describe(&call("read_file", json!({ "path": "/etc/hosts" })), cwd);
    assert_eq!(r.risk, "read-outside");
    let r = t.describe(&call("read_file", json!({ "path": "../../etc/hosts" })), cwd);
    assert_eq!(r.risk, "read-outside", "dot-dot must not escape the folder");
    let r = t.describe(&call("write_file", json!({ "path": "new.txt", "content": "a\nb" })), cwd);
    assert_eq!((r.risk.as_str(), r.title.as_str()), ("edit", "Create file"));
    let r = t.describe(&call("write_file", json!({ "path": "/tmp/zzz", "content": "a" })), cwd);
    assert_eq!(r.risk, "edit-outside");
    assert_eq!(t.describe(&call("bash", json!({ "command": "ls" })), cwd).risk, "exec");
    assert_eq!(t.describe(&call("github", json!({ "method": "POST", "path": "/x" })), cwd).risk, "net-write");
    assert_eq!(t.describe(&call("github", json!({ "path": "/x" })), cwd).risk, "net-read");
    assert_eq!(t.describe(&call("computer", json!({ "action": "screenshot" })), cwd).risk, "screen");
    assert_eq!(t.describe(&call("computer", json!({ "action": "click", "x": 1, "y": 2 })), cwd).risk, "computer");
    assert_eq!(t.describe(&call("nope", json!({})), cwd).risk, "unknown");
    // serialised shape the UI reads
    let v = serde_json::to_value(t.describe(&call("bash", json!({ "command": "ls" })), cwd)).unwrap();
    assert!(v.get("risk").is_some() && v.get("title").is_some() && v.get("detail").is_some());
}

#[tokio::test]
async fn google_tool_refuses_non_google_hosts_and_unconnected() {
    let t = tools();
    let r = t.run("x", &call("google", json!({ "url": "https://example.com/" })), None).await;
    assert!(!r.ok && r.output.contains("not connected"));
    let r = t.run("x", &call("github", json!({ "path": "/user" })), None).await;
    assert!(!r.ok && r.output.contains("not connected"));
}

#[test]
fn secrets_ui_allowlist() {
    let s = Secrets::new(MemoryStore::default());
    assert!(s.set_from_ui("github_token", "  abc  ").is_ok());
    assert_eq!(s.get("github_token"), "abc");
    assert!(s.set_from_ui("google_refresh_token", "x").is_err(), "the UI must not write the refresh token");
    assert!(s.set_from_ui("anything_else", "x").is_err());
    s.set_from_ui("github_token", "").unwrap();
    assert_eq!(s.get("github_token"), "");
}

#[test]
fn sendkeys_escaping() {
    use lumina_tools::computer::{send_keys_combo, send_keys_text};
    assert_eq!(send_keys_text("a+b(c)\n"), "a{+}b{(}c{)}{ENTER}");
    assert_eq!(send_keys_combo("ctrl+shift+t"), "^+t");
    assert_eq!(send_keys_combo("ctrl+enter"), "^({ENTER})".replace("({ENTER})", "{ENTER}"));
    assert_eq!(send_keys_combo("alt+f4"), "%{F4}");
}
