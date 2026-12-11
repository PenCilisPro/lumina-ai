//! POST /api/chat — the model proxy (`proxyChat` in `server/shared.js`).
//!
//! Streaming is a straight pass-through: upstream chunks are forwarded as they
//! arrive, never buffered. Status events (`lumina_status`) are injected
//! *before* the upstream stream on the web-search and connectors paths, with
//! the same wire format the UI already parses.

use crate::connectors::{self, Kit};
use crate::models::{self, Model};
use crate::plans::{self, Kind};
use crate::search;
use crate::state::{err, err_code, Account, Api, AppState, Bill};
use axum::body::Body;
use axum::response::Response;
use bytes::Bytes;
use futures_util::StreamExt;
use serde_json::{json, Map, Value};
use tokio::sync::mpsc;
use tokio_stream::wrappers::ReceiverStream;

pub fn json_response(status: u16, body: &Value) -> Response {
    Response::builder()
        .status(status)
        .header("Content-Type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap()
}

pub fn api_response((status, body): Api) -> Response {
    json_response(status, &body)
}

pub fn sse_status(s: &str) -> Bytes {
    Bytes::from(format!("data: {{\"lumina_status\":\"{s}\"}}\n\n"))
}
pub fn sse_json(v: &Value) -> Bytes {
    Bytes::from(format!("data: {}\n\n", v))
}

fn sse_response(rx: mpsc::Receiver<Bytes>) -> Response {
    let stream = ReceiverStream::new(rx).map(Ok::<Bytes, std::convert::Infallible>);
    Response::builder()
        .status(200)
        .header("Content-Type", "text/event-stream")
        .header("Cache-Control", "no-cache")
        .body(Body::from_stream(stream))
        .unwrap()
}

/// A finished upstream answer: either a stream to pipe through, or a body we
/// already had to read (to inspect an error).
pub struct Up {
    pub status: u16,
    pub ctype: Option<String>,
    pub body: UpBody,
}
pub enum UpBody {
    Bytes(Bytes),
    Resp(reqwest::Response),
}
impl Up {
    fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }
    fn from(r: reqwest::Response) -> Up {
        Up {
            status: r.status().as_u16(),
            ctype: r.headers().get("content-type").and_then(|v| v.to_str().ok()).map(String::from),
            body: UpBody::Resp(r),
        }
    }
    async fn text(self) -> (Up, String) {
        match self.body {
            UpBody::Bytes(b) => {
                let t = String::from_utf8_lossy(&b).into_owned();
                (Up { body: UpBody::Bytes(b), ..self }, t)
            }
            UpBody::Resp(r) => {
                let b = r.bytes().await.unwrap_or_default();
                let t = String::from_utf8_lossy(&b).into_owned();
                (Up { status: self.status, ctype: self.ctype, body: UpBody::Bytes(b) }, t)
            }
        }
    }
}

async fn call_upstream(state: &AppState, payload: &Map<String, Value>) -> Result<reqwest::Response, reqwest::Error> {
    let streaming = payload.get("stream").and_then(|s| s.as_bool()).unwrap_or(false);
    state
        .http
        .post(format!("{}/chat/completions", state.cfg.nvidia_base))
        .header("Accept", if streaming { "text/event-stream" } else { "application/json" })
        .bearer_auth(&state.cfg.nvidia_key)
        .json(payload)
        .send()
        .await
}

const FALLBACK_STATUS: [u16; 9] = [400, 404, 410, 422, 429, 500, 502, 503, 504];

/// The upstream call with Lumina's retries: unreachable -> fallback model,
/// "reasoning_effort rejected" -> retry without it (so the client never
/// re-sends and double-counts), retired/overloaded -> fallback model, and a
/// vision model that's down while the pictures are only context -> the
/// picked text model without them. A reply that still fails leaves one
/// error line in the logs.
async fn upstream_with_fallbacks(
    state: &AppState,
    payload: &mut Map<String, Value>,
    picked: &Model,
    vision: bool,
    text_fallback: bool,
    code: &str,
) -> Result<Up, reqwest::Error> {
    let route = if vision { "vision" } else { "text" };
    let out = upstream_tries(state, payload, picked, vision, text_fallback, code).await;
    match out {
        Ok(up) if !up.ok() => {
            let status = up.status;
            let (up, body) = up.text().await;
            tracing::error!("chat failed: {code} via {} ({route}): HTTP {status} {}", payload["model"], one_line(&body));
            Ok(up)
        }
        Err(e) => {
            tracing::error!("chat failed: {code} via {} ({route}): unreachable {e}", payload["model"]);
            Err(e)
        }
        ok => ok,
    }
}

fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect()
}

async fn upstream_tries(
    state: &AppState,
    payload: &mut Map<String, Value>,
    picked: &Model,
    vision: bool,
    text_fallback: bool,
    code: &str,
) -> Result<Up, reqwest::Error> {
    let mut up = match call_upstream(state, payload).await {
        Ok(r) => Up::from(r),
        Err(e) if text_fallback => {
            return vision_to_text(state, payload, picked, code, &format!("unreachable ({e})")).await;
        }
        Err(e) => {
            let Some(fb) = picked.fallback_id.filter(|_| !vision) else { return Err(e) };
            tracing::warn!("{code}: {} unreachable; using {fb}", payload["model"]);
            payload.insert("model".into(), json!(fb));
            Up::from(call_upstream(state, payload).await?)
        }
    };
    if (up.status == 400 || up.status == 422) && payload.contains_key("reasoning_effort") {
        let (u, txt) = up.text().await;
        let re = regex::Regex::new(r"(?i)reasoning|effort").unwrap();
        if re.is_match(&txt) {
            payload.remove("reasoning_effort");
            up = Up::from(call_upstream(state, payload).await?);
        } else {
            up = u;
        }
    }
    if let Some(fb) = picked.fallback_id.filter(|_| !vision) {
        if !up.ok() && FALLBACK_STATUS.contains(&up.status) {
            let (_, why) = up.text().await;
            tracing::warn!("{code}: {} returned (…{}); using {fb}", payload["model"], why.chars().take(200).collect::<String>());
            payload.insert("model".into(), json!(fb));
            up = Up::from(call_upstream(state, payload).await?);
        }
    }
    if text_fallback && !up.ok() && FALLBACK_STATUS.contains(&up.status) {
        let status = up.status;
        let (_, why) = up.text().await;
        return vision_to_text(state, payload, picked, code, &format!("returned {status} (…{})", why.chars().take(200).collect::<String>())).await;
    }
    Ok(up)
}

/// The vision model is down and the pictures are only context: the same
/// conversation on the picked text model (then its backup), each picture
/// turned into a note.
async fn vision_to_text(
    state: &AppState,
    payload: &mut Map<String, Value>,
    picked: &Model,
    code: &str,
    why: &str,
) -> Result<Up, reqwest::Error> {
    tracing::warn!("{code}: vision model {} {why}; answering on {} without the images", payload["model"], picked.id);
    if let Some(Value::Array(msgs)) = payload.get_mut("messages") {
        models::drop_images(msgs);
    }
    payload.insert("model".into(), json!(picked.id));
    if let Some(min) = picked.min_tokens {
        let cur = payload.get("max_tokens").and_then(|v| v.as_f64());
        if cur.map_or(true, |c| c < min as f64) {
            payload.insert("max_tokens".into(), json!(min));
        }
    }
    let first = call_upstream(state, payload).await;
    let Some(fb) = picked.fallback_id else { return first.map(Up::from) };
    let why2 = match first {
        Ok(r) => {
            let up = Up::from(r);
            if up.ok() || !FALLBACK_STATUS.contains(&up.status) {
                return Ok(up);
            }
            let status = up.status;
            let (_, t) = up.text().await;
            format!("returned {status} (…{})", t.chars().take(200).collect::<String>())
        }
        Err(e) => format!("unreachable ({e})"),
    };
    tracing::warn!("{code}: {} {why2}; using {fb}", payload["model"]);
    payload.insert("model".into(), json!(fb));
    Ok(Up::from(call_upstream(state, payload).await?))
}

fn last_user_text(messages: &[Value]) -> String {
    for m in messages.iter().rev() {
        if m.get("role").and_then(|r| r.as_str()) == Some("user") {
            let txt = match m.get("content") {
                Some(Value::Array(parts)) => parts
                    .iter()
                    .filter(|p| p.get("type").and_then(|t| t.as_str()) == Some("text"))
                    .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
                    .collect::<Vec<_>>()
                    .join(" "),
                Some(Value::String(s)) => s.clone(),
                _ => String::new(),
            };
            let collapsed = txt.split_whitespace().collect::<Vec<_>>().join(" ");
            return collapsed.chars().take(300).collect();
        }
    }
    String::new()
}

fn num(v: Option<&Value>) -> Option<f64> {
    match v {
        Some(Value::Number(n)) => n.as_f64(),
        Some(Value::String(s)) => s.trim().parse().ok(),
        _ => None,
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

/// Everything after validation, running with the response already started
/// (`tx` set) or not (`tx` None).
struct Ctx {
    state: AppState,
    account: Account,
    model_key: String,
    picked: &'static Model,
    vision: bool,
    text_fallback: bool,
    payload: Map<String, Value>,
    web_search: bool,
    kit: Option<Kit>,
    bill: Bill,
}

pub async fn proxy_chat(state: AppState, parsed: Value, auth: Option<String>) -> Response {
    if state.cfg.nvidia_key.is_empty() {
        return api_response(err(500, "NVIDIA_API_KEY is not configured. Set it in server/.env (local) or in your hosting provider's environment variables."));
    }
    let account = match state.identify(auth.as_deref()).await {
        Ok(a) => a,
        Err(e) => return api_response(e),
    };

    let model_key = match parsed.get("model") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => "undefined".to_string(),
        Some(other) => other.to_string(),
    };
    let Some(picked) = models::model(&model_key) else {
        let shown: String = model_key.chars().take(60).collect();
        return api_response(err_code(400, &format!("Unknown model: {shown}"), "bad_model"));
    };
    if !account.plan.can_use_model(&model_key) {
        let need = plans::cheapest_for(Kind::Model, &model_key);
        return api_response((
            403,
            json!({ "error": {
                "message": format!("{} is included with {}. Upgrade to use it.", picked.label, need.label()),
                "code": "plan_required", "plan": need.id()
            } }),
        ));
    }
    let bill = Bill::default();
    if !account.local {
        let cost = plans::cost_of(&model_key);
        let used = state.charge(&bill, &account, cost).await;
        // a message passes while any budget was left before it; a refused
        // one is handed back so the counter shows real use
        if used.map_or(false, |u| u - cost as i64 >= account.plan.daily()) {
            state.refund(&bill, &account).await;
            return api_response((
                429,
                json!({ "error": {
                    "message": format!("You've used today's limit on your {} plan. Bigger models use it up faster. Your limit resets at 00:00 UTC.", account.plan.label()),
                    "code": "usage_limit", "limit": account.plan.daily(), "resetsAt": plans::next_reset(), "plan": account.plan.id()
                } }),
            ));
        }
    }

    let raw_messages: Vec<Value> = parsed.get("messages").and_then(|m| m.as_array()).cloned().unwrap_or_default();
    let vision = models::has_image_parts(&raw_messages);
    // personas (Code / Guard / Flash) keep their prompt even when routed to vision
    let (target_id, target_reasoning, target_persona) = if vision {
        (state.cfg.vision_model.clone(), false, picked.persona)
    } else {
        (picked.id.clone(), picked.reasoning, picked.persona)
    };
    let stream = truthy(parsed.get("stream"));
    let mut messages = models::sanitize_messages(&raw_messages, vision);
    let mut payload = Map::new();
    payload.insert("model".into(), json!(target_id));
    payload.insert("stream".into(), json!(stream));

    let mut temperature = parsed.get("temperature").and_then(|t| t.as_f64());
    // Flash 1.5: small models drift at high temperature, so cap it
    if let Some(maxt) = picked.max_temperature {
        temperature = Some(temperature.unwrap_or(maxt).min(maxt));
    }
    if let Some(t) = temperature {
        payload.insert("temperature".into(), json!(t));
    }
    if truthy(parsed.get("max_tokens")) {
        payload.insert("max_tokens".into(), parsed["max_tokens"].clone());
    }
    // reasoning spends tokens thinking before it answers: give it room
    if let (false, Some(min)) = (vision, picked.min_tokens) {
        let cur = if truthy(payload.get("max_tokens")) { num(payload.get("max_tokens")) } else { None };
        if cur.map_or(true, |c| c < min as f64) {
            payload.insert("max_tokens".into(), json!(min));
        }
    }
    let effort = parsed.get("reasoning_effort").and_then(|e| e.as_str()).unwrap_or("");
    let deep_think = truthy(parsed.get("deep_think"));
    // OpenAI-style APIs accept low|medium|high; "xhigh" is Lumina's own stop
    if target_reasoning && !effort.is_empty() {
        payload.insert("reasoning_effort".into(), json!(if effort == "xhigh" { "high" } else { effort }));
    }
    if !target_reasoning && !deep_think {
        if let Some(p) = models::effort_prompt(effort) {
            models::inject_system_prompt(&mut messages, p);
        }
    }
    models::inject_persona(&mut messages, target_persona);
    // deep think: max reasoning, bigger budget, instructions on every model
    if deep_think {
        if target_reasoning {
            payload.insert("reasoning_effort".into(), json!("high"));
        }
        let cur = if truthy(payload.get("max_tokens")) { num(payload.get("max_tokens")) } else { None };
        if cur.map_or(true, |c| c < 8192.0) {
            payload.insert("max_tokens".into(), json!(8192));
        }
        models::inject_system_prompt(&mut messages, models::DEEP_THINK_PROMPT);
    }
    payload.insert("messages".into(), Value::Array(messages));

    let web_search = truthy(parsed.get("web_search"));
    let want_connectors = truthy(parsed.get("connectors")) && !vision;

    // Streaming + web search: the response starts now so the UI can show
    // "searching…" while the search runs.
    // Streaming + connectors: start only once we know the user has some.
    let mut kit = None;
    if want_connectors && !(stream && web_search) {
        kit = connectors::kit_for(&state, &account).await;
    }
    // a vision request may go on without its pictures, unless the newest
    // user turn is a picture they're asking about
    let text_fallback = vision && !models::last_user_has_image(&raw_messages);
    let ctx = Ctx { state: state.clone(), account, model_key, picked, vision, text_fallback, payload, web_search, kit, bill };

    if stream && (ctx.web_search || ctx.kit.is_some()) {
        let (tx, rx) = mpsc::channel::<Bytes>(64);
        let mut ctx = ctx;
        let late_kit = want_connectors && ctx.kit.is_none();
        tokio::spawn(async move {
            run_started(&mut ctx, tx, late_kit).await;
        });
        return sse_response(rx);
    }
    run_plain(ctx).await
}

fn insert_search_block(payload: &mut Map<String, Value>, block: String) {
    if let Some(Value::Array(msgs)) = payload.get_mut("messages") {
        models::insert_after_system(msgs, json!({ "role": "system", "content": block }));
    }
}

async fn do_search(ctx: &mut Ctx) {
    let msgs: Vec<Value> = ctx.payload.get("messages").and_then(|m| m.as_array()).cloned().unwrap_or_default();
    let last = last_user_text(&msgs);
    let results = search::web_search(&ctx.state.http, &last).await;
    insert_search_block(&mut ctx.payload, search::format_search_block(&last, &results));
}

/// Streaming path where the SSE response is already open.
async fn run_started(ctx: &mut Ctx, tx: mpsc::Sender<Bytes>, late_kit: bool) {
    macro_rules! send {
        ($b:expr) => {
            if tx.send($b).await.is_err() {
                return; // client went away
            }
        };
    }
    if ctx.web_search {
        send!(sse_status("searching_web"));
        do_search(ctx).await;
        send!(sse_status("search_done"));
    }
    if late_kit && ctx.kit.is_none() {
        ctx.kit = connectors::kit_for(&ctx.state, &ctx.account).await;
    }
    if let Some(kit) = ctx.kit.take() {
        let out = connectors::run_loop(
            &ctx.state, &ctx.account, &ctx.model_key, &mut ctx.payload, kit, ctx.picked, Some(&tx), /* stream */ true, &ctx.bill,
        )
        .await;
        match out {
            connectors::LoopEnd::Streamed => return,
            connectors::LoopEnd::Failed => return,
            connectors::LoopEnd::Json(_) => return,
        }
    }
    match upstream_with_fallbacks(&ctx.state, &mut ctx.payload, ctx.picked, ctx.vision, ctx.text_fallback, &ctx.model_key).await {
        Err(_) => {
            ctx.state.refund(&ctx.bill, &ctx.account).await;
            let _ = tx.send(sse_status("upstream_error")).await;
        }
        Ok(up) => {
            if !up.ok() {
                ctx.state.refund(&ctx.bill, &ctx.account).await;
                let _ = tx.send(sse_status("upstream_error")).await;
                return;
            }
            match up.body {
                UpBody::Bytes(b) => {
                    if !json_has_answer(&b) {
                        ctx.state.refund(&ctx.bill, &ctx.account).await;
                    }
                    let _ = tx.send(b).await;
                }
                UpBody::Resp(r) => pump(&ctx.state, &ctx.account, &ctx.bill, r, &tx).await,
            }
        }
    }
}

/// Response not started yet: either JSON, or a pass-through of the upstream.
async fn run_plain(mut ctx: Ctx) -> Response {
    let stream = ctx.payload.get("stream").and_then(|s| s.as_bool()).unwrap_or(false);
    if ctx.web_search {
        // non-streaming search: nothing to flush early
        do_search(&mut ctx).await;
    }
    if let Some(kit) = ctx.kit.take() {
        match connectors::run_loop(
            &ctx.state, &ctx.account, &ctx.model_key, &mut ctx.payload, kit, ctx.picked, None, stream, &ctx.bill,
        )
        .await
        {
            connectors::LoopEnd::Json(api) => return api_response(api),
            _ => return api_response(err(502, "The model failed while using your connectors. Try again.")),
        }
    }
    match upstream_with_fallbacks(&ctx.state, &mut ctx.payload, ctx.picked, ctx.vision, ctx.text_fallback, &ctx.model_key).await {
        Err(e) => {
            // unreachable even after the fallback: nothing was answered
            ctx.state.refund(&ctx.bill, &ctx.account).await;
            api_response(err(502, &format!("Could not reach the NVIDIA API: {e}")))
        }
        Ok(up) => {
            let ct = up.ctype.clone().unwrap_or_else(|| "application/json".into());
            let streamed = up.ok() && ct.to_ascii_lowercase().contains("event-stream") && matches!(up.body, UpBody::Resp(_));
            let b = Response::builder()
                .status(up.status)
                .header("X-Lumina-Route", if ctx.vision { "vision" } else { "text" })
                .header("Content-Type", ct)
                .header("Cache-Control", "no-cache");
            if streamed {
                let UpBody::Resp(r) = up.body else { unreachable!() };
                // chunk-by-chunk: tokens reach the browser as the model writes
                // them; the stream is watched so a reply that ends before its
                // first answer token is refunded
                let (tx, rx) = mpsc::channel::<Bytes>(64);
                tokio::spawn(async move {
                    pump(&ctx.state, &ctx.account, &ctx.bill, r, &tx).await;
                });
                return b.body(Body::from_stream(ReceiverStream::new(rx).map(Ok::<Bytes, std::convert::Infallible>))).unwrap();
            }
            // an error or a whole JSON answer: read it first, so we know
            // whether it holds an answer
            let ok = up.ok();
            let (_, text) = up.text().await;
            if !ok || !json_has_answer(text.as_bytes()) {
                ctx.state.refund(&ctx.bill, &ctx.account).await;
            }
            b.body(Body::from(text)).unwrap()
        }
    }
}

/// Does an OpenAI-style message or SSE delta carry an answer: non-empty
/// content or a tool call? (Reasoning alone isn't an answer.)
fn has_answer(part: Option<&Value>) -> bool {
    let Some(p) = part else { return false };
    p.get("content").and_then(|c| c.as_str()).map_or(false, |c| !c.is_empty())
        || p.get("tool_calls").and_then(|t| t.as_array()).map_or(false, |t| !t.is_empty())
}

fn json_has_answer(b: &[u8]) -> bool {
    serde_json::from_slice::<Value>(b).ok().map_or(false, |v| has_answer(v.pointer("/choices/0/message")))
}

/// Watches SSE lines for the first answer token.
#[derive(Default)]
struct AnswerScan {
    buf: String,
    answered: bool,
}
impl AnswerScan {
    fn feed(&mut self, chunk: &[u8]) {
        if self.answered {
            return;
        }
        self.buf.push_str(&String::from_utf8_lossy(chunk));
        while let Some(nl) = self.buf.find('\n') {
            let line: String = self.buf.drain(..=nl).collect();
            let Some(data) = line.trim().strip_prefix("data:") else { continue };
            let data = data.trim();
            if data.is_empty() || data == "[DONE]" {
                continue;
            }
            if let Ok(v) = serde_json::from_str::<Value>(data) {
                if has_answer(v.pointer("/choices/0/delta")) || has_answer(v.pointer("/choices/0/message")) {
                    self.answered = true;
                    self.buf.clear();
                    return;
                }
            }
        }
        if self.buf.len() > 1 << 20 {
            self.buf.clear();
        }
    }
}

fn idle_limit() -> std::time::Duration {
    let ms = std::env::var("LUMINA_UPSTREAM_IDLE_MS").ok().and_then(|v| v.parse::<u64>().ok()).filter(|v| *v > 0).unwrap_or(120_000);
    std::time::Duration::from_millis(ms)
}

/// Forwards an upstream SSE body to `tx`. If it ends, breaks or goes quiet
/// before any answer token got through, the bill is refunded (before the
/// response ends). Once an answer token got through, or when the client
/// leaves, the charge stays.
async fn pump(state: &AppState, account: &Account, bill: &Bill, r: reqwest::Response, tx: &mpsc::Sender<Bytes>) {
    let mut s = r.bytes_stream();
    let mut scan = AnswerScan::default();
    let idle = idle_limit();
    loop {
        let next = tokio::select! {
            _ = tx.closed() => return, // client went away
            n = tokio::time::timeout(idle, s.next()) => n,
        };
        match next {
            Ok(Some(Ok(b))) => {
                scan.feed(&b);
                if tx.send(b).await.is_err() {
                    return; // client went away
                }
            }
            Ok(None) => {
                if !scan.answered {
                    state.refund(bill, account).await;
                }
                return;
            }
            // hung/failed upstream ends the stream
            Ok(Some(Err(_))) | Err(_) => {
                if !scan.answered {
                    state.refund(bill, account).await;
                }
                let _ = tx.send(sse_status("upstream_error")).await;
                return;
            }
        }
    }
}
