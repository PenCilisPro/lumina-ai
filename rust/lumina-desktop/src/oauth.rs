//! "Continue with Google" for the Lumina account (Supabase Auth), desktop.
//! Google refuses sign-in inside embedded windows, so the sign-in page opens in
//! the user's browser and Supabase sends it back to a one-shot server on
//! 127.0.0.1 with a PKCE code. Only the code passes through here: the page holds
//! the code verifier and swaps the code for a session itself (js/auth.js), so
//! tokens never touch this process.
//!
//! The port is fixed so it can be listed exactly in Supabase → Authentication →
//! URL Configuration → Redirect URLs:
//!   http://127.0.0.1:43823/auth/callback
use axum::extract::{Query, State};
use axum::response::Html;
use axum::routing::get;
use axum::Router;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::oneshot;

pub const PORT: u16 = 43823;
const PATH: &str = "/auth/callback";
const TIMEOUT: Duration = Duration::from_secs(5 * 60);

type Pending = Arc<Mutex<Option<oneshot::Sender<Value>>>>;

pub fn redirect_url() -> String {
    format!("http://127.0.0.1:{PORT}{PATH}")
}

#[derive(Default)]
pub struct OAuth {
    pending: Pending,
}

fn finish(p: &Pending, v: Value) {
    if let Some(tx) = p.lock().unwrap().take() {
        let _ = tx.send(v);
    }
}

fn escape_html(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '&' => "&amp;".to_string(),
            '<' => "&lt;".to_string(),
            '>' => "&gt;".to_string(),
            '"' => "&quot;".to_string(),
            '\'' => "&#39;".to_string(),
            c => c.to_string(),
        })
        .collect()
}

fn page(msg: &str) -> Html<String> {
    Html(format!(
        "<!doctype html><meta charset=utf-8><title>Lumina</title><body style=\"font:16px system-ui;background:#131316;color:#e8e8ec;display:grid;place-items:center;height:100vh;margin:0\"><p>{msg}</p></body>"
    ))
}

struct Ctx {
    pending: Pending,
    on_done: Box<dyn Fn() + Send + Sync>,
}

async fn callback(State(c): State<Arc<Ctx>>, Query(q): Query<HashMap<String, String>>) -> Html<String> {
    // Supabase puts errors in the query (and sometimes the fragment, which never
    // reaches a server: then there is no code and no error here).
    let err = q.get("error_description").or_else(|| q.get("error")).cloned();
    let out = match q.get("code") {
        Some(code) => {
            finish(&c.pending, json!({ "ok": true, "code": code }));
            page("Signed in. You can close this tab and go back to Lumina.")
        }
        None => {
            let shown = err.as_deref().map(|e| format!(": {}", escape_html(e))).unwrap_or_default();
            finish(&c.pending, json!({ "ok": false, "error": err.unwrap_or_else(|| "Google sign-in did not finish.".into()) }));
            page(&format!("Google sign-in did not finish{shown}. Close this tab and try again in Lumina."))
        }
    };
    (c.on_done)();
    out
}

impl OAuth {
    /// Ends the sign-in in progress, if any (a second click on the button).
    pub fn cancel(&self) {
        finish(&self.pending, json!({ "ok": false, "cancelled": true }));
    }

    /// Opens `auth_url` (Supabase's /auth/v1/authorize for Google, built by the page)
    /// in the browser and resolves with { ok, code } once Supabase redirects back,
    /// or { ok:false, error } on cancel, error or timeout.
    pub async fn sign_in(
        &self,
        auth_url: &str,
        open: impl FnOnce(&str) -> Result<(), String>,
        on_done: impl Fn() + Send + Sync + 'static,
    ) -> Value {
        let ok_url = reqwest::Url::parse(auth_url)
            .map(|u| u.scheme() == "https" && u.path().ends_with("/auth/v1/authorize"))
            .unwrap_or(false);
        if !ok_url {
            return json!({ "ok": false, "error": "Bad sign-in address." });
        }
        self.cancel(); // a second click replaces the first attempt

        // the earlier attempt's server may take a moment to let go of the port
        let mut listener = None;
        let mut last_err = None;
        for _ in 0..20 {
            match tokio::net::TcpListener::bind(("127.0.0.1", PORT)).await {
                Ok(l) => {
                    listener = Some(l);
                    break;
                }
                Err(e) => {
                    last_err = Some(e);
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            }
        }
        let Some(listener) = listener else {
            let e = last_err.unwrap();
            let msg = if e.kind() == std::io::ErrorKind::AddrInUse {
                format!("Port {PORT} is busy on this computer, so Google sign-in can't finish. Close the program using it and try again.")
            } else {
                format!("Could not start Google sign-in: {e}")
            };
            return json!({ "ok": false, "error": msg });
        };

        let (tx, rx) = oneshot::channel();
        *self.pending.lock().unwrap() = Some(tx);
        let ctx = Arc::new(Ctx { pending: self.pending.clone(), on_done: Box::new(on_done) });
        let app = Router::new().route(PATH, get(callback)).with_state(ctx);
        let (stop_tx, stop_rx) = oneshot::channel::<()>();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async {
                    let _ = stop_rx.await;
                })
                .await;
        });

        if let Err(e) = open(auth_url) {
            finish(&self.pending, json!({ "ok": false, "error": format!("Could not open your browser: {e}") }));
        }

        let result = match tokio::time::timeout(TIMEOUT, rx).await {
            Ok(Ok(v)) => v,
            Ok(Err(_)) => json!({ "ok": false, "cancelled": true }),
            Err(_) => json!({ "ok": false, "error": "Google sign-in timed out. Try again." }),
        };
        let _ = stop_tx.send(());
        // give the "Signed in" page a moment to reach the browser, then free the port
        let _ = tokio::time::timeout(Duration::from_secs(2), server).await;
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redirect_matches_the_supabase_allow_list_entry() {
        assert_eq!(redirect_url(), "http://127.0.0.1:43823/auth/callback");
    }

    #[test]
    fn escapes_error_text() {
        assert_eq!(escape_html("<b>\"x\"&'"), "&lt;b&gt;&quot;x&quot;&amp;&#39;");
    }

    #[tokio::test]
    async fn refuses_addresses_that_are_not_supabase_authorize() {
        let o = OAuth::default();
        let v = o.sign_in("http://example.com/auth/v1/authorize", |_| Ok(()), || {}).await;
        assert_eq!(v["ok"], false);
        let v = o.sign_in("https://example.com/somewhere", |_| Ok(()), || {}).await;
        assert_eq!(v["error"], "Bad sign-in address.");
    }
}
