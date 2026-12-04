//! Google Workspace for Lumina Code: Gmail, Drive, Docs, Sheets, Calendar.
//! Sign-in is OAuth 2.0 for installed apps (loopback redirect + PKCE) on the
//! user's OWN Google Cloud "Desktop app" client. Tokens stay on this computer.
//! Only `*.googleapis.com` is reachable with the token.

use crate::secrets::Secrets;
use crate::tools::{cap, ToolResult};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::RngCore;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const SCOPES: [&str; 7] = [
    "openid",
    "email",
    "https://www.googleapis.com/auth/gmail.modify",
    "https://www.googleapis.com/auth/drive",
    "https://www.googleapis.com/auth/documents",
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/calendar",
];

pub struct Google {
    secrets: Arc<Secrets>,
    http: reqwest::Client,
    access: Mutex<(String, i64)>,
    /// Opens a URL in the user's browser (the shell supplies it).
    open_url: Box<dyn Fn(&str) + Send + Sync>,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn rand_b64(n: usize) -> String {
    let mut b = vec![0u8; n];
    rand::thread_rng().fill_bytes(&mut b);
    URL_SAFE_NO_PAD.encode(b)
}

fn html_page(msg: &str) -> String {
    format!("<!doctype html><meta charset=utf-8><title>Lumina</title><body style=\"font:16px system-ui;background:#131316;color:#e8e8ec;display:grid;place-items:center;height:100vh;margin:0\"><p>{msg}</p></body>")
}
fn esc(s: &str) -> String {
    s.replace(['<', '>', '&'], "")
}

impl Google {
    pub fn new(secrets: Arc<Secrets>, open_url: impl Fn(&str) + Send + Sync + 'static) -> Google {
        Google { secrets, http: reqwest::Client::new(), access: Mutex::new((String::new(), 0)), open_url: Box::new(open_url) }
    }

    pub fn status(&self) -> Value {
        json!({
            "configured": !self.secrets.get("google_client_id").is_empty(),
            "connected": !self.secrets.get("google_refresh_token").is_empty(),
            "email": self.secrets.get("google_email"),
        })
    }

    async fn token_post(&self, form: &[(&str, String)]) -> Result<Value, String> {
        let r = self.http.post("https://oauth2.googleapis.com/token").form(form).send().await.map_err(|e| e.to_string())?;
        let ok = r.status().is_success();
        let st = r.status().as_u16();
        let j: Value = r.json().await.unwrap_or(Value::Null);
        if !ok || j["access_token"].as_str().map_or(true, |s| s.is_empty()) {
            return Err(j["error_description"].as_str().or(j["error"].as_str()).map(String::from).unwrap_or_else(|| format!("HTTP {st}")));
        }
        Ok(j)
    }

    /// `{ok, email}` or `{ok:false, error}`. Waits up to 5 minutes for the browser.
    pub async fn connect(&self) -> Value {
        let client_id = self.secrets.get("google_client_id");
        let client_secret = self.secrets.get("google_client_secret");
        if client_id.is_empty() {
            return json!({ "ok": false, "error": "Set up Google first: /google setup" });
        }
        let verifier = rand_b64(48);
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let state = rand_b64(16);
        let Ok(listener) = TcpListener::bind("127.0.0.1:0").await else { return json!({ "ok": false, "error": "Could not open a local port for sign-in." }) };
        let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
        let redirect = format!("http://127.0.0.1:{port}/callback");

        let mut auth = url::Url::parse("https://accounts.google.com/o/oauth2/v2/auth").unwrap();
        auth.query_pairs_mut()
            .append_pair("client_id", &client_id)
            .append_pair("redirect_uri", &redirect)
            .append_pair("response_type", "code")
            .append_pair("scope", &SCOPES.join(" "))
            .append_pair("code_challenge", &challenge)
            .append_pair("code_challenge_method", "S256")
            .append_pair("state", &state)
            .append_pair("access_type", "offline")
            .append_pair("prompt", "consent");
        (self.open_url)(auth.as_str());

        let wait = async {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else { return json!({ "ok": false, "error": "Sign-in listener failed." }) };
                let mut buf = vec![0u8; 8192];
                let n = tokio::time::timeout(Duration::from_secs(5), sock.read(&mut buf)).await.ok().and_then(|r| r.ok()).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).into_owned();
                let target = req.lines().next().unwrap_or("").split_whitespace().nth(1).unwrap_or("").to_string();
                let Ok(u) = url::Url::parse(&format!("http://127.0.0.1{target}")) else { continue };
                let respond = |status: &str, msg: String| {
                    let body = html_page(&msg);
                    format!("HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
                };
                if u.path() != "/callback" {
                    let _ = sock.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                    continue;
                }
                let q = |k: &str| u.query_pairs().find(|(a, _)| a == k).map(|(_, v)| v.into_owned()).unwrap_or_default();
                if q("state") != state {
                    let _ = sock.write_all(respond("200 OK", "Sign-in failed (state mismatch). Close this tab and try again.".into()).as_bytes()).await;
                    continue;
                }
                if !q("error").is_empty() {
                    let _ = sock.write_all(respond("200 OK", "Google sign-in was cancelled. You can close this tab.".into()).as_bytes()).await;
                    return json!({ "ok": false, "error": q("error") });
                }
                let mut form = vec![
                    ("code", q("code")),
                    ("client_id", client_id.clone()),
                    ("code_verifier", verifier.clone()),
                    ("grant_type", "authorization_code".to_string()),
                    ("redirect_uri", redirect.clone()),
                ];
                if !client_secret.is_empty() {
                    form.push(("client_secret", client_secret.clone()));
                }
                match self.token_post(&form).await {
                    Ok(j) => {
                        if let Some(rt) = j["refresh_token"].as_str() {
                            self.secrets.set("google_refresh_token", rt);
                        }
                        let access = j["access_token"].as_str().unwrap_or("").to_string();
                        *self.access.lock().unwrap() = (access.clone(), now_ms() + (j["expires_in"].as_i64().unwrap_or(3600) - 60) * 1000);
                        let mut email = String::new();
                        if let Ok(r) = self.http.get("https://openidconnect.googleapis.com/v1/userinfo").bearer_auth(&access).send().await {
                            if let Ok(me) = r.json::<Value>().await {
                                email = me["email"].as_str().unwrap_or("").to_string();
                            }
                        }
                        self.secrets.set("google_email", &email);
                        let msg = format!("Lumina is connected to Google{}. You can close this tab.", if email.is_empty() { String::new() } else { format!(" as {}", esc(&email)) });
                        let _ = sock.write_all(respond("200 OK", msg).as_bytes()).await;
                        return json!({ "ok": true, "email": email });
                    }
                    Err(e) => {
                        let _ = sock.write_all(respond("200 OK", format!("Sign-in failed: {}", esc(&e))).as_bytes()).await;
                        return json!({ "ok": false, "error": e });
                    }
                }
            }
        };
        tokio::time::timeout(Duration::from_secs(300), wait).await.unwrap_or_else(|_| json!({ "ok": false, "error": "Timed out waiting for Google sign-in." }))
    }

    pub fn disconnect(&self) {
        let rt = self.secrets.get("google_refresh_token");
        if !rt.is_empty() {
            let http = self.http.clone();
            tokio::spawn(async move {
                let _ = http.post(format!("https://oauth2.googleapis.com/revoke?token={}", urlencoding::encode(&rt))).send().await;
            });
        }
        self.secrets.set("google_refresh_token", "");
        self.secrets.set("google_email", "");
        *self.access.lock().unwrap() = (String::new(), 0);
    }

    async fn token(&self) -> Result<String, String> {
        {
            let a = self.access.lock().unwrap();
            if !a.0.is_empty() && a.1 > now_ms() {
                return Ok(a.0.clone());
            }
        }
        let rt = self.secrets.get("google_refresh_token");
        if rt.is_empty() {
            return Ok(String::new());
        }
        let mut form = vec![("client_id", self.secrets.get("google_client_id")), ("grant_type", "refresh_token".to_string()), ("refresh_token", rt)];
        let cs = self.secrets.get("google_client_secret");
        if !cs.is_empty() {
            form.push(("client_secret", cs));
        }
        let j = self.token_post(&form).await.map_err(|e| format!("Google sign-in expired ({e}). Run /google login again."))?;
        let t = j["access_token"].as_str().unwrap_or("").to_string();
        *self.access.lock().unwrap() = (t.clone(), now_ms() + (j["expires_in"].as_i64().unwrap_or(3600) - 60) * 1000);
        Ok(t)
    }

    /// The agent's `google` tool: any `https://*.googleapis.com` REST call.
    pub async fn request(&self, a: &Value) -> ToolResult {
        let t = match self.token().await {
            Ok(t) => t,
            Err(e) => return ToolResult::fail(format!("Error: {e}")),
        };
        if t.is_empty() {
            return ToolResult::fail("Google is not connected. Ask the user to run /google login in Lumina Code.");
        }
        let url = a.get("url").and_then(|u| u.as_str()).unwrap_or("");
        let Ok(u) = url::Url::parse(url) else { return ToolResult::fail("url must be a full https://*.googleapis.com URL.") };
        let host = u.host_str().unwrap_or("");
        if u.scheme() != "https" || !(host == "googleapis.com" || host.ends_with(".googleapis.com")) {
            return ToolResult::fail("Only https://*.googleapis.com URLs can use the Google token.");
        }
        let method = a.get("method").and_then(|m| m.as_str()).filter(|m| !m.is_empty()).unwrap_or("GET").to_uppercase();
        let Ok(m) = reqwest::Method::from_bytes(method.as_bytes()) else { return ToolResult::fail("Bad method.") };
        let mut req = self.http.request(m, u.clone()).bearer_auth(&t).header("Accept", "application/json").header("Content-Type", "application/json").timeout(Duration::from_secs(30));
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
        let pretty = serde_json::from_str::<Value>(&text).ok().and_then(|v| serde_json::to_string_pretty(&v).ok()).unwrap_or(text);
        let pretty = if pretty.chars().count() > 40000 { format!("{}\n… [cut]", pretty.chars().take(40000).collect::<String>()) } else { pretty };
        let _ = cap;
        ToolResult {
            ok: st.is_success(),
            output: format!("HTTP {}\n{}", st.as_u16(), pretty),
            summary: Some(format!("{method} {host}{} → {}", u.path().chars().take(40).collect::<String>(), st.as_u16())),
            ..Default::default()
        }
    }
}
