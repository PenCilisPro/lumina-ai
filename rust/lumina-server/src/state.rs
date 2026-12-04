//! Shared state + account identification + usage (Supabase), the Rust twin of
//! the first half of `server/shared.js`.

use crate::config::Config;
use crate::plans::{self, Plan};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// (status, JSON body) — what every non-streaming endpoint returns.
pub type Api = (u16, Value);

pub fn err(status: u16, message: &str) -> Api {
    (status, json!({ "error": { "message": message } }))
}
pub fn err_code(status: u16, message: &str, code: &str) -> Api {
    (status, json!({ "error": { "message": message, "code": code } }))
}

#[derive(Clone, Debug)]
pub struct Account {
    pub id: String,
    pub plan: Plan,
    pub email: String,
    pub token: String,
    pub local: bool,
}

pub struct Inner {
    pub cfg: Config,
    pub http: reqwest::Client,
    pub http_noredir: reqwest::Client,
    user_cache: Mutex<HashMap<String, (Instant, Value)>>,
    usage_missing_logged: AtomicBool,
    weighted_missing_logged: AtomicBool,
    pub settings_cache: Mutex<HashMap<String, (Instant, String)>>,
    pub access_cache: Mutex<HashMap<String, (i64, String)>>,
}

#[derive(Clone)]
pub struct AppState(pub Arc<Inner>);

impl std::ops::Deref for AppState {
    type Target = Inner;
    fn deref(&self) -> &Inner {
        &self.0
    }
}

pub fn bearer(auth: Option<&str>) -> String {
    let a = auth.unwrap_or("").trim();
    if a.len() > 7 && a[..6].eq_ignore_ascii_case("bearer") && a.as_bytes()[6].is_ascii_whitespace() {
        a[7..].trim().to_string()
    } else {
        String::new()
    }
}

impl AppState {
    pub fn new(cfg: Config) -> AppState {
        let http = reqwest::Client::builder()
            .user_agent("Lumina/2.9")
            .connect_timeout(Duration::from_secs(15))
            .build()
            .expect("http client");
        let http_noredir = reqwest::Client::builder()
            .user_agent("Lumina/2.9")
            .connect_timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("http client");
        AppState(Arc::new(Inner {
            cfg,
            http,
            http_noredir,
            user_cache: Mutex::new(HashMap::new()),
            usage_missing_logged: AtomicBool::new(false),
            weighted_missing_logged: AtomicBool::new(false),
            settings_cache: Mutex::new(HashMap::new()),
            access_cache: Mutex::new(HashMap::new()),
        }))
    }

    pub async fn supabase_user(&self, token: &str) -> Option<Value> {
        if let Some((exp, u)) = self.user_cache.lock().unwrap().get(token) {
            if *exp > Instant::now() {
                return Some(u.clone());
            }
        }
        let r = self
            .http
            .get(format!("{}/auth/v1/user", self.cfg.supa_url))
            .header("apikey", &self.cfg.supa_anon)
            .bearer_auth(token)
            .send()
            .await
            .ok()?;
        if !r.status().is_success() {
            return None;
        }
        let user: Value = r.json().await.ok()?;
        if user.get("id").and_then(|v| v.as_str()).is_some() {
            let mut c = self.user_cache.lock().unwrap();
            if c.len() > 500 {
                c.clear();
            }
            c.insert(token.to_string(), (Instant::now() + Duration::from_secs(60), user.clone()));
            return Some(user);
        }
        None
    }

    pub fn forget_user(&self, token: &str) {
        self.user_cache.lock().unwrap().remove(token);
    }

    /// Who is calling? `Err` is the ready-made API error.
    pub async fn identify(&self, auth: Option<&str>) -> Result<Account, Api> {
        if !self.cfg.gated() {
            if self.cfg.open_local {
                return Ok(Account { id: String::new(), plan: Plan::Ultra, email: String::new(), token: String::new(), local: true });
            }
            return Err(err_code(503, "Lumina's server isn't configured. Please try again later.", "server_config"));
        }
        let token = bearer(auth);
        if token.is_empty() {
            return Err(err_code(401, "Please sign in to use Lumina.", "sign_in"));
        }
        let Some(user) = self.supabase_user(&token).await else {
            return Err(err_code(401, "Your session expired. Please sign in again.", "sign_in"));
        };
        let plan = Plan::normalize(user.pointer("/app_metadata/plan").and_then(|v| v.as_str()));
        Ok(Account {
            id: user["id"].as_str().unwrap_or("").to_string(),
            plan,
            email: user["email"].as_str().unwrap_or("").to_string(),
            token,
            local: false,
        })
    }

    /// `lumina_usage_hit` (spend `cost`) or `lumina_usage_get` (read). `None`
    /// when the SQL functions aren't installed: usage is then untracked
    /// instead of blocking everyone.
    pub async fn usage_rpc(&self, f: &str, token: &str, args: Value) -> Option<i64> {
        let r = self
            .http
            .post(format!("{}/rest/v1/rpc/{}", self.cfg.supa_url, f))
            .header("apikey", &self.cfg.supa_anon)
            .bearer_auth(token)
            .json(&args)
            .send()
            .await
            .ok()?;
        if !r.status().is_success() {
            if !self.usage_missing_logged.swap(true, Ordering::Relaxed) {
                tracing::warn!("usage tracking unavailable ({}). Run supabase/migrations/*_lumina_usage*.sql.", r.status());
            }
            return None;
        }
        let v: Value = r.json().await.ok()?;
        v.as_i64().or_else(|| v.as_f64().map(|f| f as i64))
    }

    /// Spend `cost` units; falls back to the one-per-message counter if the
    /// weighted migration hasn't been applied.
    pub async fn usage_hit(&self, token: &str, cost: u32) -> Option<i64> {
        let n = self.usage_rpc("lumina_usage_hit", token, json!({ "cost": cost })).await;
        if n.is_some() || cost == 1 {
            return n;
        }
        if !self.weighted_missing_logged.swap(true, Ordering::Relaxed) {
            tracing::warn!("lumina_usage_hit(cost) missing; counting 1 per message. Run supabase/migrations/*_lumina_usage_weighted.sql.");
        }
        self.usage_rpc("lumina_usage_hit", token, json!({})).await
    }

    /// Spend a message and say whether it is allowed. A message passes while
    /// any budget was left *before* it, so the last one of the day may
    /// overshoot a little.
    pub async fn over_limit(&self, a: &Account, cost: u32) -> Option<i64> {
        let used = self.usage_hit(&a.token, cost).await?;
        if used - cost as i64 >= a.plan.daily() { Some(used) } else { None }
    }

    pub async fn usage_report(&self, auth: Option<&str>) -> Api {
        let a = match self.identify(auth).await {
            Ok(a) => a,
            Err(e) => return e,
        };
        let used = if a.local { None } else { self.usage_rpc("lumina_usage_get", &a.token, json!({})).await };
        (
            200,
            json!({
                "plan": a.plan.id(), "local": a.local, "email": a.email,
                "used": used, "limit": if a.local { Value::Null } else { json!(a.plan.daily()) },
                "resetsAt": plans::next_reset()
            }),
        )
    }

    pub async fn delete_account(&self, auth: Option<&str>) -> Api {
        if !self.cfg.gated() {
            return err(400, "Accounts are not enabled on this server.");
        }
        if self.cfg.service_key.is_empty() {
            tracing::error!("SUPABASE_SERVICE_ROLE_KEY is not set; account deletion is unavailable.");
            return err(503, "Account deletion is temporarily unavailable. Please contact support.");
        }
        let token = bearer(auth);
        if token.is_empty() {
            return err_code(401, "Please sign in again.", "sign_in");
        }
        // verify directly (bypass the 60 s cache) so a just-revoked session can't delete anything
        self.forget_user(&token);
        let Some(user) = self.supabase_user(&token).await else {
            return err_code(401, "Your session expired. Please sign in again.", "sign_in");
        };
        let id = user["id"].as_str().unwrap_or("");
        let mut req = self.http.delete(format!("{}/auth/v1/admin/users/{}", self.cfg.supa_url, urlencoding::encode(id)));
        for (k, v) in self.cfg.service_headers() {
            req = req.header(k, v);
        }
        match req.send().await {
            Ok(r) if r.status().is_success() || r.status().as_u16() == 404 => {
                self.forget_user(&token);
                (200, json!({ "ok": true }))
            }
            Ok(r) => {
                let s = r.status();
                let t = r.text().await.unwrap_or_default();
                tracing::error!("account delete failed: {} {}", s, t.chars().take(300).collect::<String>());
                err(502, "Could not delete the account. Please try again.")
            }
            Err(e) => {
                tracing::error!("account delete failed: {e}");
                err(502, "Could not delete the account. Please try again.")
            }
        }
    }
}
