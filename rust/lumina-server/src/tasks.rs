//! Scheduled tasks + Web Push (`server/tasks.js`). pg_cron POSTs
//! /api/tasks/tick every minute; each due task runs on the user's model, the
//! answer is stored, and the user's devices get a push notification.

use crate::models;
use crate::plans::{self, Kind, Plan};
use crate::search;
use crate::state::{err_code, Api, AppState};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::{DateTime, NaiveDateTime, Utc};
use futures_util::future::join_all;
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::time::{Duration, Instant};
use subtle::ConstantTimeEq;

const TASK_MODELS: [&str; 6] = ["lumina-flash", "lumina-comet", "lumina-aurora", "lumina-eclipse", "lumina-aurora-2", "lumina-eclipse-3"];
const SCHEDULES: [&str; 5] = ["once", "hourly", "daily", "weekdays", "weekly"];
const PER_TICK: i64 = 6;
const RUN_TIMEOUT_MS: u64 = 48000;
const MAX_OUTPUT_TOKENS: u64 = 2048;
const RUN_LIST_COLS: &str = "id,task_id,started_at,finished_at,status,error,seen";

fn enc(s: &str) -> String {
    urlencoding::encode(s).into_owned()
}

/* ---------------- database (PostgREST with the service key) ---------------- */

#[derive(Debug)]
pub struct DbErr {
    pub status: u16,
    pub code: String,
    pub message: String,
}

impl AppState {
    async fn db(&self, path: &str, method: reqwest::Method, body: Option<Value>, prefer: Option<&str>) -> Result<Value, DbErr> {
        let mut r = self
            .http
            .request(method, format!("{}/rest/v1/{}", self.cfg.supa_url, path))
            .header("Content-Type", "application/json");
        for (k, v) in self.cfg.service_headers() {
            r = r.header(k, v);
        }
        if let Some(p) = prefer {
            r = r.header("Prefer", p);
        }
        if let Some(b) = body {
            r = r.body(b.to_string());
        }
        let resp = r.send().await.map_err(|e| DbErr { status: 0, code: String::new(), message: format!("database: {e}") })?;
        let status = resp.status().as_u16();
        let text = resp.text().await.unwrap_or_default();
        let data: Value = if text.is_empty() { Value::Null } else { serde_json::from_str(&text).unwrap_or(Value::String(text.clone())) };
        if !(200..300).contains(&status) {
            let msg = data.get("message").and_then(|m| m.as_str()).map(String::from).unwrap_or_else(|| text.chars().take(200).collect());
            return Err(DbErr { status, code: data.get("code").and_then(|c| c.as_str()).unwrap_or("").into(), message: format!("database {status}: {msg}") });
        }
        Ok(data)
    }
    async fn dbq(&self, path: &str) -> Result<Value, DbErr> {
        self.db(path, reqwest::Method::GET, None, None).await
    }

    /* ---------------- settings: tick secret, Web Push keys ---------------- */

    async fn setting(&self, key: &str) -> Result<Option<String>, DbErr> {
        if let Some((exp, v)) = self.settings_cache.lock().unwrap().get(key) {
            if *exp > Instant::now() {
                return Ok(Some(v.clone()));
            }
        }
        let rows = self.dbq(&format!("lumina_settings?key=eq.{}&select=value", enc(key))).await?;
        let value = rows.get(0).and_then(|r| r.get("value")).and_then(|v| v.as_str()).filter(|v| !v.is_empty()).map(String::from);
        if let Some(v) = &value {
            self.settings_cache.lock().unwrap().insert(key.into(), (Instant::now() + Duration::from_secs(300), v.clone()));
        }
        Ok(value)
    }

    /// VAPID keys are made once, on first use, and kept in the database. Two
    /// servers racing both insert-or-ignore, then read back whichever pair
    /// won. Same key format as the Node `web-push` package (url-safe base64).
    async fn vapid_keys(&self) -> Result<(String, String), DbErr> {
        let (p, s) = (self.setting("vapid_public").await?, self.setting("vapid_private").await?);
        if let (Some(p), Some(s)) = (p, s) {
            return Ok((p, s));
        }
        let sk = p256::SecretKey::random(&mut rand::thread_rng());
        let public = URL_SAFE_NO_PAD.encode(sk.public_key().to_sec1_bytes());
        let private = URL_SAFE_NO_PAD.encode(sk.to_bytes());
        self.db(
            "lumina_settings?on_conflict=key",
            reqwest::Method::POST,
            Some(json!([{ "key": "vapid_public", "value": public }, { "key": "vapid_private", "value": private }])),
            Some("resolution=ignore-duplicates,return=minimal"),
        )
        .await?;
        self.settings_cache.lock().unwrap().remove("vapid_public");
        self.settings_cache.lock().unwrap().remove("vapid_private");
        Ok((self.setting("vapid_public").await?.unwrap_or_default(), self.setting("vapid_private").await?.unwrap_or_default()))
    }
}

/* ---------------- validation ---------------- */

fn valid_tz(tz: &Value) -> bool {
    tz.as_str().map_or(false, |t| !t.is_empty() && t.len() <= 64 && t.parse::<chrono_tz::Tz>().is_ok())
}

/// JS `new Date(v)` for the inputs the UI sends (ISO strings, epoch ms).
fn parse_date(v: &Value) -> Option<DateTime<Utc>> {
    match v {
        Value::Number(n) => DateTime::from_timestamp_millis(n.as_i64()?),
        Value::String(s) => {
            let s = s.trim();
            if let Ok(d) = DateTime::parse_from_rfc3339(s) {
                return Some(d.with_timezone(&Utc));
            }
            for f in ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"] {
                if let Ok(n) = NaiveDateTime::parse_from_str(s, f) {
                    return Some(n.and_utc());
                }
            }
            None
        }
        _ => None,
    }
}

fn iso(d: DateTime<Utc>) -> String {
    d.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn js_str(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(true)) => "true".into(),
        _ => String::new(),
    }
}

/// -> Ok(row) | Err(message). `partial`: only check the fields given.
pub fn clean_task(b: &Value, plan: Plan, partial: bool) -> Result<Map<String, Value>, String> {
    let has = |k: &str| b.get(k).is_some();
    let mut row = Map::new();
    if !partial || has("title") {
        let t = js_str(b.get("title")).split_whitespace().collect::<Vec<_>>().join(" ");
        if t.is_empty() {
            return Err("Give the task a name.".into());
        }
        row.insert("title".into(), json!(t.chars().take(80).collect::<String>()));
    }
    if !partial || has("prompt") {
        let p = js_str(b.get("prompt")).trim().to_string();
        if p.is_empty() {
            return Err("Write what Lumina should do.".into());
        }
        if p.encode_utf16().count() > 4000 {
            return Err("The instructions are too long (4,000 characters at most).".into());
        }
        row.insert("prompt".into(), json!(p));
    }
    if !partial || has("model") {
        let m = js_str(b.get("model"));
        if !TASK_MODELS.contains(&m.as_str()) {
            return Err("Pick a model for this task.".into());
        }
        if !plan.can_use_model(&m) {
            let need = plans::cheapest_for(Kind::Model, &m);
            return Err(format!("{} is included with {}. Pick another model or upgrade.", models::model(&m).unwrap().label, need.label()));
        }
        row.insert("model".into(), json!(m));
    }
    if has("web_search") {
        row.insert("web_search".into(), json!(truthy(b.get("web_search"))));
    }
    if !partial || has("schedule") {
        let s = b.get("schedule").and_then(|s| s.as_str()).unwrap_or("");
        if !SCHEDULES.contains(&s) {
            return Err("Pick how often the task runs.".into());
        }
        row.insert("schedule".into(), json!(s));
    }
    if has("at_time") {
        let t = js_str(b.get("at_time"));
        if !Regex::new(r"^([01]\d|2[0-3]):[0-5]\d$").unwrap().is_match(&t) {
            return Err("Pick a valid time.".into());
        }
        row.insert("at_time".into(), json!(t));
    }
    if has("weekday") {
        let w = b.get("weekday").and_then(|w| w.as_f64().or_else(|| w.as_str().and_then(|s| s.trim().parse().ok())));
        match w {
            Some(w) if (0.0..=6.0).contains(&w) && w.floor() == w => row.insert("weekday".into(), json!(w as i64)),
            _ => return Err("Pick a day of the week.".into()),
        };
    }
    if has("run_at") {
        let Some(d) = parse_date(&b["run_at"]) else { return Err("Pick a valid date and time.".into()) };
        if d.timestamp_millis() < Utc::now().timestamp_millis() - 5 * 60000 {
            return Err("That time has already passed.".into());
        }
        row.insert("run_at".into(), json!(iso(d)));
    }
    if !partial || has("tz") {
        if !valid_tz(b.get("tz").unwrap_or(&Value::Null)) {
            return Err("Unknown time zone.".into());
        }
        row.insert("tz".into(), b["tz"].clone());
    }
    if has("enabled") {
        row.insert("enabled".into(), json!(truthy(b.get("enabled"))));
    }
    if !partial {
        if row.get("schedule") == Some(&json!("once")) && !row.contains_key("run_at") {
            return Err("Pick when the task should run.".into());
        }
        if row.get("schedule") == Some(&json!("weekly")) && !row.contains_key("weekday") {
            return Err("Pick a day of the week.".into());
        }
    }
    Ok(row)
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => false,
        Some(Value::Number(n)) => n.as_f64() != Some(0.0),
        Some(Value::String(s)) => !s.is_empty(),
        _ => true,
    }
}

/* ---------------- user API ---------------- */

fn fail(status: u16, message: &str, code: Option<&str>) -> Api {
    match code {
        Some(c) => err_code(status, message, c),
        None => crate::state::err(status, message),
    }
}

fn friendly_db_error(e: &DbErr) -> Api {
    if e.code == "42P01" || e.code == "PGRST205" || Regex::new(r"(?i)does not exist|schema cache").unwrap().is_match(&e.message) {
        tracing::error!("scheduled tasks tables missing: run supabase/migrations/*_lumina_tasks.sql. {}", e.message);
        return fail(503, "Scheduled tasks aren't set up on the server yet.", None);
    }
    tracing::error!("tasks: {}", e.message);
    fail(500, "Something went wrong with scheduled tasks. Please try again.", None)
}

async fn who_for_tasks(state: &AppState, auth: Option<&str>) -> Result<crate::state::Account, Api> {
    if !state.cfg.gated() {
        return Err(fail(400, "Scheduled tasks need accounts (Supabase) to be set up on this server.", None));
    }
    if state.cfg.service_key.is_empty() {
        tracing::error!("SUPABASE_SERVICE_ROLE_KEY is not set; scheduled tasks are unavailable.");
        return Err(fail(503, "Scheduled tasks are temporarily unavailable.", None));
    }
    state.identify(auth).await
}

fn arr(v: &Value) -> Vec<Value> {
    v.as_array().cloned().unwrap_or_default()
}

pub async fn tasks_api(state: &AppState, method: &str, query: &HashMap<String, String>, body: &Value, auth: Option<&str>) -> Api {
    let me = match who_for_tasks(state, auth).await {
        Ok(a) => a,
        Err(e) => return e,
    };
    let uid = enc(&me.id);
    let id = query.get("id").cloned().filter(|s| !s.is_empty());
    let q = |k: &str| query.get(k).cloned().filter(|s| !s.is_empty());
    let mine = format!("id=eq.{}&user_id=eq.{}", enc(id.as_deref().unwrap_or("")), uid);
    use reqwest::Method as M;

    let res: Result<Api, DbErr> = async {
        if method == "GET" {
            if let Some(run) = q("run") {
                let rows = arr(&state.dbq(&format!("lumina_task_runs?id=eq.{}&user_id=eq.{}&select=*", enc(&run), uid)).await?);
                if rows.is_empty() {
                    return Ok(fail(404, "That result no longer exists.", None));
                }
                return Ok((200, json!({ "run": rows[0] })));
            }
            let tasks = state.dbq(&format!("lumina_tasks?user_id=eq.{uid}&order=created_at.asc&select=*")).await?;
            let runs = state.dbq(&format!("lumina_task_runs?user_id=eq.{uid}&order=started_at.desc&limit=60&select={RUN_LIST_COLS}")).await?;
            return Ok((200, json!({ "tasks": tasks, "runs": runs, "limit": me.plan.task_limit(), "plan": me.plan.id(), "models": TASK_MODELS })));
        }
        if method == "POST" && q("seen").is_some() {
            state.db(&format!("lumina_task_runs?user_id=eq.{uid}&seen=eq.false"), M::PATCH, Some(json!({ "seen": true })), Some("return=minimal")).await?;
            return Ok((200, json!({ "ok": true })));
        }
        if method == "POST" && id.is_some() && q("run").is_some() {
            let rows = arr(&state.dbq(&format!("lumina_tasks?{mine}&select=id,enabled")).await?);
            if rows.is_empty() {
                return Ok(fail(404, "That task no longer exists.", None));
            }
            if rows[0]["enabled"] != json!(true) {
                state.db(&format!("lumina_tasks?{mine}"), M::PATCH, Some(json!({ "enabled": true })), Some("return=minimal")).await?;
            }
            let updated = state.db(&format!("lumina_tasks?{mine}"), M::PATCH, Some(json!({ "next_run_at": iso(Utc::now()) })), Some("return=representation")).await?;
            return Ok((200, json!({ "task": updated.get(0).cloned().unwrap_or(Value::Null) })));
        }
        if method == "POST" {
            let mut row = match clean_task(body, me.plan, false) {
                Ok(r) => r,
                Err(m) => return Ok(fail(400, &m, Some("invalid"))),
            };
            let count = arr(&state.dbq(&format!("lumina_tasks?user_id=eq.{uid}&select=id")).await?).len();
            let limit = me.plan.task_limit();
            if limit == 0 {
                let need = plans::cheapest_for(Kind::Space, "tasks");
                return Ok(fail(403, &format!("Scheduled tasks are included with {} and above. Upgrade to schedule tasks.", need.label()), Some("plan_required")));
            }
            if count >= limit {
                return Ok(fail(403, &format!("Your {} plan includes {} scheduled tasks. Delete one or upgrade to add more.", me.plan.label(), limit), Some("plan_required")));
            }
            row.insert("user_id".into(), json!(me.id));
            if row.get("schedule") != Some(&json!("once")) {
                row.insert("run_at".into(), Value::Null);
            }
            let rows = state.db("lumina_tasks", M::POST, Some(Value::Object(row)), Some("return=representation")).await?;
            return Ok((200, json!({ "task": rows.get(0).cloned().unwrap_or(Value::Null) })));
        }
        if method == "PATCH" && id.is_some() {
            let row = match clean_task(body, me.plan, true) {
                Ok(r) => r,
                Err(m) => return Ok(fail(400, &m, Some("invalid"))),
            };
            if row.is_empty() {
                return Ok(fail(400, "Nothing to change.", None));
            }
            let cur = arr(&state.dbq(&format!("lumina_tasks?{mine}&select=schedule,run_at,weekday")).await?);
            if cur.is_empty() {
                return Ok(fail(404, "That task no longer exists.", None));
            }
            let sched = row.get("schedule").and_then(|s| s.as_str()).or_else(|| cur[0]["schedule"].as_str()).unwrap_or("").to_string();
            let has_run_at = row.get("run_at").map_or(false, |v| !v.is_null()) || !cur[0]["run_at"].is_null();
            if sched == "once" && !has_run_at {
                return Ok(fail(400, "Pick when the task should run.", Some("invalid")));
            }
            if sched == "weekly" && !row.contains_key("weekday") && cur[0]["weekday"].is_null() {
                return Ok(fail(400, "Pick a day of the week.", Some("invalid")));
            }
            // turning a finished one-off back on needs a time that hasn't passed
            if sched == "once" && row.get("enabled") == Some(&json!(true)) && !row.contains_key("run_at") {
                let t = cur[0]["run_at"].as_str().and_then(|s| parse_date(&json!(s))).map(|d| d.timestamp_millis()).unwrap_or(0);
                if t < Utc::now().timestamp_millis() - 5 * 60000 {
                    return Ok(fail(400, "That time has already passed. Pick a new time.", Some("invalid")));
                }
            }
            let rows = arr(&state.db(&format!("lumina_tasks?{mine}"), M::PATCH, Some(Value::Object(row)), Some("return=representation")).await?);
            if rows.is_empty() {
                return Ok(fail(404, "That task no longer exists.", None));
            }
            return Ok((200, json!({ "task": rows[0] })));
        }
        if method == "DELETE" && id.is_some() {
            state.db(&format!("lumina_tasks?{mine}"), M::DELETE, None, Some("return=minimal")).await?;
            return Ok((200, json!({ "ok": true })));
        }
        Ok(fail(404, "Unknown request.", None))
    }
    .await;
    res.unwrap_or_else(|e| friendly_db_error(&e))
}

pub async fn push_api(state: &AppState, method: &str, body: &Value, auth: Option<&str>) -> Api {
    let me = match who_for_tasks(state, auth).await {
        Ok(a) => a,
        Err(e) => return e,
    };
    use reqwest::Method as M;
    let res: Result<Api, DbErr> = async {
        if method == "GET" {
            let (public, _) = state.vapid_keys().await?;
            return Ok((200, json!({ "publicKey": public })));
        }
        let endpoint = js_str(body.get("endpoint"));
        if !Regex::new(r"^https://\S{8,}$").unwrap().is_match(&endpoint) || endpoint.len() > 1000 {
            return Ok(fail(400, "Invalid push subscription.", None));
        }
        if method == "POST" {
            let k = body.get("keys").cloned().unwrap_or(Value::Null);
            let (p, a) = (k.get("p256dh").and_then(|x| x.as_str()), k.get("auth").and_then(|x| x.as_str()));
            match (p, a) {
                (Some(p), Some(a)) if p.len() <= 200 && a.len() <= 100 => {
                    state.db("lumina_push_subs?on_conflict=endpoint", M::POST, Some(json!({ "endpoint": endpoint, "user_id": me.id, "p256dh": p, "auth": a })), Some("resolution=merge-duplicates,return=minimal")).await?;
                    return Ok((200, json!({ "ok": true })));
                }
                _ => return Ok(fail(400, "Invalid push subscription.", None)),
            }
        }
        if method == "DELETE" {
            state.db(&format!("lumina_push_subs?endpoint=eq.{}&user_id=eq.{}", enc(&endpoint), enc(&me.id)), M::DELETE, None, Some("return=minimal")).await?;
            return Ok((200, json!({ "ok": true })));
        }
        Ok(fail(404, "Unknown request.", None))
    }
    .await;
    res.unwrap_or_else(|e| friendly_db_error(&e))
}

/* ---------------- running a task ---------------- */

fn local_now(tz: &str) -> String {
    match tz.parse::<chrono_tz::Tz>() {
        Ok(z) => Utc::now().with_timezone(&z).format("%A, %B %-d, %Y at %-I:%M %p").to_string(),
        Err(_) => Utc::now().format("%a, %d %b %Y %H:%M:%S GMT").to_string(),
    }
}

const TASK_PROMPT: &str = "This is a scheduled task the user set up in Lumina. It runs automatically, with no one there to answer follow-up questions, and the result is delivered to them later. Do the task directly and completely; never ask clarifying questions; if something is ambiguous, make a sensible choice and say so in one line. Start with the result itself, not with a preamble about the task.";

async fn user_plan(state: &AppState, uid: &str) -> Option<Plan> {
    let mut r = state.http.get(format!("{}/auth/v1/admin/users/{}", state.cfg.supa_url, enc(uid)));
    for (k, v) in state.cfg.service_headers() {
        r = r.header(k, v);
    }
    let resp = r.send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let u: Value = resp.json().await.ok()?;
    Some(Plan::normalize(u.pointer("/app_metadata/plan").and_then(|p| p.as_str())))
}

async fn complete(state: &AppState, task: &Value) -> Result<String, String> {
    if state.cfg.nvidia_key.is_empty() {
        return Err("The AI service isn't configured on the server.".into());
    }
    let model_key = task["model"].as_str().unwrap_or("");
    let picked = models::model(model_key).ok_or("Unknown model.")?;
    let tz = task["tz"].as_str().unwrap_or("UTC");
    let prompt = task["prompt"].as_str().unwrap_or("");
    let raw = vec![
        json!({ "role": "system", "content": format!("{TASK_PROMPT}\n\nIt is now {} ({tz}).", local_now(tz)) }),
        json!({ "role": "user", "content": prompt }),
    ];
    let mut messages = models::sanitize_messages(&raw, false);
    models::inject_persona(&mut messages, picked.persona);
    if truthy(task.get("web_search")) {
        let q: String = prompt.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect();
        let results = search::web_search(&state.http, &q).await;
        let short: String = prompt.chars().take(300).collect();
        models::insert_after_system(&mut messages, json!({ "role": "system", "content": search::format_search_block(&short, &results) }));
    }
    let mut payload = Map::new();
    payload.insert("model".into(), json!(picked.id));
    payload.insert("messages".into(), Value::Array(messages));
    payload.insert("stream".into(), json!(false));
    // reasoning models think before answering: leave room for the answer
    payload.insert("max_tokens".into(), json!(if picked.min_tokens.is_some() { MAX_OUTPUT_TOKENS.max(6000) } else { MAX_OUTPUT_TOKENS }));
    if let Some(t) = picked.max_temperature {
        payload.insert("temperature".into(), json!(t));
    }
    if picked.reasoning {
        payload.insert("reasoning_effort".into(), json!("medium"));
    }
    let level = models::thinking_level(picked.reasoning, "medium", false);
    models::set_thinking(&mut payload, level);

    let call = |p: &Map<String, Value>| {
        let p = p.clone();
        async move {
            let r = state
                .http
                .post(format!("{}/chat/completions", state.cfg.nvidia_base))
                .header("Accept", "application/json")
                .bearer_auth(&state.cfg.nvidia_key)
                .timeout(Duration::from_millis(RUN_TIMEOUT_MS))
                .json(&p)
                .send()
                .await?;
            let st = r.status().as_u16();
            let d = r.json::<Value>().await.ok();
            Ok::<_, reqwest::Error>((st, d))
        }
    };
    let slow = "The task took too long to finish. Try a shorter task or a faster model.".to_string();
    let wrap = |e: reqwest::Error| if e.is_timeout() { slow.clone() } else { e.to_string() };
    let (mut st, mut data) = call(&payload).await.map_err(wrap)?;
    if (st == 400 || st == 422) && (payload.contains_key("reasoning_effort") || payload.contains_key("chat_template_kwargs")) {
        payload.remove("reasoning_effort");
        payload.remove("chat_template_kwargs");
        (st, data) = call(&payload).await.map_err(wrap)?;
    }
    // same fallback as chat: the primary upstream is unavailable
    if let Some(fb) = picked.fallback_id {
        if !(200..300).contains(&st) && [400, 404, 410, 422, 429, 500, 502, 503, 504].contains(&st) {
            payload.insert("model".into(), json!(fb));
            models::set_thinking(&mut payload, level);
            (st, data) = call(&payload).await.map_err(wrap)?;
        }
    }
    if !(200..300).contains(&st) {
        tracing::error!("task {} upstream {st}", task["id"]);
        return Err(format!("The AI service returned an error ({st}). It will try again at the next scheduled time."));
    }
    let content = data.as_ref().and_then(|d| d.pointer("/choices/0/message/content")).and_then(|c| c.as_str()).unwrap_or("");
    let out = Regex::new(r"(?is)^\s*<think>.*?</think>\s*").unwrap().replace(content, "").trim().to_string();
    if out.is_empty() {
        return Err("The model returned an empty answer.".into());
    }
    Ok(out)
}

fn snippet(s: &str, n: usize) -> String {
    let t = Regex::new(r"(?s)```.*?```").unwrap().replace_all(s, " [code] ");
    let t = Regex::new(r"[#*_`>|]+").unwrap().replace_all(&t, "");
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    if t.chars().count() > n { format!("{}…", t.chars().take(n - 1).collect::<String>()) } else { t }
}

async fn notify(state: &AppState, user_id: &str, message: Value, subject: &str) {
    use web_push::{ContentEncoding, SubscriptionInfo, VapidSignatureBuilder, WebPushMessageBuilder};
    enum Push {
        Gone,
        Other(String),
    }
    fn other<E: std::fmt::Display>(e: E) -> Push {
        Push::Other(e.to_string())
    }
    let Ok(subs) = state.dbq(&format!("lumina_push_subs?user_id=eq.{}&select=endpoint,p256dh,auth", enc(user_id))).await else { return };
    let subs = arr(&subs);
    if subs.is_empty() {
        return;
    }
    let Ok((_, private)) = state.vapid_keys().await else { return };
    let payload = message.to_string();
    join_all(subs.iter().map(|s| {
        let (endpoint, p256dh, auth) = (js_str(s.get("endpoint")), js_str(s.get("p256dh")), js_str(s.get("auth")));
        let (private, payload) = (private.clone(), payload.clone());
        async move {
            let sent: Result<(), Push> = async {
                let info = SubscriptionInfo::new(&endpoint, &p256dh, &auth);
                let mut sig = VapidSignatureBuilder::from_base64(&private, &info).map_err(other)?;
                sig.add_claim("sub", subject);
                let mut b = WebPushMessageBuilder::new(&info);
                b.set_payload(ContentEncoding::Aes128Gcm, payload.as_bytes());
                b.set_vapid_signature(sig.build().map_err(other)?);
                b.set_ttl(24 * 3600);
                // build_request/parse_response are private without an HTTP client
                // feature, so the (small) request is assembled here and sent with reqwest
                let m = b.build().map_err(other)?;
                let mut req = state.http.post(m.endpoint.to_string()).header("TTL", m.ttl.to_string());
                if let Some(p) = m.payload {
                    req = req
                        .header("Content-Encoding", p.content_encoding.to_str())
                        .header("Content-Type", "application/octet-stream");
                    for (k, v) in p.crypto_headers {
                        req = req.header(k, v);
                    }
                    req = req.body(p.content);
                }
                let resp = req.send().await.map_err(other)?;
                let status = resp.status().as_u16();
                match status {
                    200..=299 => Ok(()),
                    404 | 410 => Err(Push::Gone),
                    st => Err(Push::Other(format!("HTTP {st}"))),
                }
            }
            .await;
            match sent {
                Ok(()) => {}
                // the device unsubscribed or the subscription expired: forget it
                Err(Push::Gone) => {
                    let _ = state.db(&format!("lumina_push_subs?endpoint=eq.{}", enc(&endpoint)), reqwest::Method::DELETE, None, Some("return=minimal")).await;
                }
                Err(Push::Other(e)) => tracing::warn!("push failed: {}", e.chars().take(160).collect::<String>()),
            }
        }
    }))
    .await;
}

async fn run_task(state: &AppState, task: &Value, site_url: &str) -> (Option<String>, bool) {
    use reqwest::Method as M;
    let tid = task["id"].as_str().map(String::from).unwrap_or_else(|| task["id"].to_string());
    let uid = task["user_id"].as_str().unwrap_or("").to_string();
    let run = match state.db("lumina_task_runs", M::POST, Some(json!({ "task_id": task["id"], "user_id": uid })), Some("return=representation")).await {
        Ok(r) => r.get(0).cloned().unwrap_or(Value::Null),
        Err(e) => {
            tracing::error!("task {tid} failed: {}", e.message);
            return (None, false);
        }
    };
    let mut output: Option<String> = None;
    let mut error: Option<String> = None;
    let mut pause = false;
    let r: Result<String, String> = async {
        let plan = user_plan(state, &uid).await.ok_or("Couldn't look up your account.")?;
        if !plan.can_use_space("tasks") {
            pause = true;
            let need = plans::cheapest_for(Kind::Space, "tasks");
            return Err(format!("Scheduled tasks are included with {} and above, so this task was paused.", need.label()));
        }
        let mk = task["model"].as_str().unwrap_or("");
        if !plan.can_use_model(mk) {
            return Err(format!("{} isn't included with your {} plan. Edit the task to pick another model.", models::model(mk).map_or(mk, |m| m.label), plan.label()));
        }
        let cost = plans::cost_of(mk);
        let used = state.db("rpc/lumina_usage_hit_for", M::POST, Some(json!({ "uid": uid, "cost": cost })), None).await.map_err(|e| e.message)?;
        if let Some(u) = used.as_i64() {
            if u - cost as i64 >= plan.daily() {
                return Err(format!("You'd used today's limit on your {} plan, so this run was skipped. Your limit resets at 00:00 UTC.", plan.label()));
            }
        }
        complete(state, task).await
    }
    .await;
    match r {
        Ok(o) => output = Some(o),
        Err(e) => error = Some(e.chars().take(500).collect()),
    }
    let rid = run["id"].as_str().map(String::from).unwrap_or_else(|| run["id"].to_string());
    let _ = state.db(
        &format!("lumina_task_runs?id=eq.{}", enc(&rid)),
        M::PATCH,
        Some(json!({ "status": if error.is_some() { "error" } else { "ok" }, "output": output, "error": error, "finished_at": iso(Utc::now()) })),
        Some("return=minimal"),
    ).await;
    if pause {
        let _ = state.db(&format!("lumina_tasks?id=eq.{}", enc(&tid)), M::PATCH, Some(json!({ "enabled": false })), Some("return=minimal")).await;
    }
    let title = task["title"].as_str().unwrap_or("Task");
    notify(
        state,
        &uid,
        json!({
            "title": if error.is_some() { format!("{title} didn't run") } else { title.to_string() },
            "body": match (&error, &output) { (Some(e), _) => snippet(e, 140), (_, Some(o)) => snippet(o, 160), _ => String::new() },
            "url": format!("/index.html#task-run={rid}"),
            "tag": format!("lumina-task-{tid}")
        }),
        site_url,
    )
    .await;
    (Some(rid), error.is_none())
}

fn safe_equal(a: &str, b: &str) -> bool {
    !a.is_empty() && a.len() == b.len() && a.as_bytes().ct_eq(b.as_bytes()).into()
}

/// POST /api/tasks/tick (pg_cron, every minute)
pub async fn tick(state: &AppState, headers: &http::HeaderMap) -> Api {
    use reqwest::Method as M;
    if !state.cfg.gated() || state.cfg.service_key.is_empty() {
        return fail(503, "Scheduled tasks aren't configured.", None);
    }
    let secret = match state.setting("tick_secret").await {
        Ok(s) => s,
        Err(e) => return friendly_db_error(&e),
    };
    let given = headers.get("x-lumina-tick").and_then(|v| v.to_str().ok()).unwrap_or("");
    match secret {
        Some(s) if safe_equal(given, &s) => {}
        _ => return fail(401, "Not allowed.", None),
    }
    let host: String = headers
        .get("x-forwarded-host")
        .or_else(|| headers.get("host"))
        .and_then(|h| h.to_str().ok())
        .unwrap_or("")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | ':' | '-'))
        .collect();
    let site = if host.is_empty() { "https://lumina.invalid".to_string() } else { format!("https://{host}") };

    let res: Result<Api, DbErr> = async {
        // housekeeping: a run whose function was killed mid-way never finishes
        let stale = iso(Utc::now() - chrono::Duration::minutes(5));
        state.db(&format!("lumina_task_runs?status=eq.running&started_at=lt.{}", enc(&stale)), M::PATCH,
            Some(json!({ "status": "error", "error": "The run was interrupted. It will try again at the next scheduled time.", "finished_at": iso(Utc::now()) })), Some("return=minimal")).await?;
        // keep 60 days of results
        let old = iso(Utc::now() - chrono::Duration::days(60));
        state.db(&format!("lumina_task_runs?started_at=lt.{}", enc(&old)), M::DELETE, None, Some("return=minimal")).await?;
        let due = state.db("rpc/lumina_tasks_claim", M::POST, Some(json!({ "lim": PER_TICK })), None).await?;
        let due = arr(&due);
        let results = join_all(due.iter().map(|t| run_task(state, t, &site))).await;
        Ok((200, json!({ "ran": results.len(), "ok": results.iter().filter(|r| r.1).count() })))
    }
    .await;
    res.unwrap_or_else(|e| friendly_db_error(&e))
}
