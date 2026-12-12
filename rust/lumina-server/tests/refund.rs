//! A chat reply that fails gives its usage units back (the Rust twin of
//! test/chat-refund.test.js). A fake Supabase and a fake NVIDIA run on a
//! local port; `MODE` picks what the fake model does.

use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::HeaderMap;
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use bytes::Bytes;
use lumina_server::config::Config;
use lumina_server::state::AppState;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct Fake {
    mode: String,
    usage: HashMap<String, i64>,
    charges: HashMap<String, (String, i64, bool)>,
    refund_calls: usize,
    models_seen: Vec<String>,
    images_seen: bool,
}
type S = Arc<Mutex<Fake>>;

fn token(h: &HeaderMap) -> String {
    h.get("authorization")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .trim_start_matches("Bearer ")
        .to_string()
}

async fn user(h: HeaderMap) -> Json<Value> {
    let t = token(&h);
    Json(
        json!({ "id": format!("uid-{t}"), "email": "u@example.com", "app_metadata": { "plan": "pro" } }),
    )
}

async fn rpc(
    State(s): State<S>,
    Path(f): Path<String>,
    h: HeaderMap,
    Json(args): Json<Value>,
) -> Json<Value> {
    let t = token(&h);
    let mut s = s.lock().unwrap();
    match f.as_str() {
        "lumina_usage_reserve" => {
            let cost = args["cost"].as_i64().unwrap_or(1);
            *s.usage.entry(t.clone()).or_default() += cost;
            let id = format!("charge-{}", s.charges.len() + 1);
            s.charges.insert(id.clone(), (t.clone(), cost, false));
            Json(json!({ "used": s.usage[&t], "charge": id }))
        }
        "lumina_usage_refund" => {
            s.refund_calls += 1;
            let id = args["charge"].as_str().unwrap_or("").to_string();
            let Some((owner, cost, done)) = s.charges.get(&id).cloned() else {
                return Json(Value::Null);
            };
            if owner != t || done {
                return Json(Value::Null);
            }
            s.charges.insert(id, (owner, cost, true));
            let u = s.usage.entry(t).or_default();
            *u = (*u - cost).max(0);
            Json(json!(*u))
        }
        _ => Json(json!(s.usage.get(&t).copied().unwrap_or(0))),
    }
}

fn sse(lines: Vec<Result<&'static str, &'static str>>) -> Response {
    use futures_util::StreamExt;
    // each line a little later, so the headers are out before a break
    let stream = futures_util::stream::iter(lines).then(|l| async move {
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        match l {
            Ok(d) => Ok(Bytes::from(format!("data: {d}\n\n"))),
            Err(e) => Err(std::io::Error::other(e)),
        }
    });
    Response::builder()
        .status(200)
        .header("Content-Type", "text/event-stream")
        .body(Body::from_stream(stream))
        .unwrap()
}

fn json_resp(status: u16, v: Value) -> Response {
    Response::builder()
        .status(status)
        .header("Content-Type", "application/json")
        .body(Body::from(v.to_string()))
        .unwrap()
}

async fn nvidia(State(s): State<S>, Json(body): Json<Value>) -> Response {
    let model = body["model"].as_str().unwrap_or("").to_string();
    let mode = {
        let mut f = s.lock().unwrap();
        f.models_seen.push(model.clone());
        f.images_seen = body["messages"].to_string().contains("image_url");
        f.mode.clone()
    };
    match mode.as_str() {
        "vision_down" if model.contains("-vl-") => json_resp(503, json!({ "error": "overloaded" })),
        "error" => json_resp(503, json!({ "error": "overloaded" })),
        "empty" => json_resp(
            200,
            json!({ "choices": [{ "message": { "role": "assistant", "content": "" } }] }),
        ),
        "stream_ok" => sse(vec![
            Ok(r#"{"choices":[{"delta":{"content":"Hello"}}]}"#),
            Ok("[DONE]"),
        ]),
        "stream_reasoning" => sse(vec![
            Ok(r#"{"choices":[{"delta":{"reasoning_content":"hmm"}}]}"#),
            Ok("[DONE]"),
        ]),
        "stream_break_early" => sse(vec![
            Ok(r#"{"choices":[{"delta":{"role":"assistant"}}]}"#),
            Err("reset"),
        ]),
        "stream_break_late" => sse(vec![
            Ok(r#"{"choices":[{"delta":{"content":"part"}}]}"#),
            Err("reset"),
        ]),
        _ => json_resp(
            200,
            json!({ "choices": [{ "message": { "role": "assistant", "content": "ok" } }] }),
        ),
    }
}

async fn start() -> (String, S) {
    let fake: S = Arc::new(Mutex::new(Fake::default()));
    let mock = Router::new()
        .route("/auth/v1/user", get(user))
        .route("/rest/v1/rpc/{f}", post(rpc))
        .route("/v1/chat/completions", post(nvidia))
        .with_state(fake.clone());
    let ml = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mock_url = format!("http://{}", ml.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(ml, mock).await.unwrap() });

    let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut cfg = Config::from_env(root);
    cfg.nvidia_key = "nvapi-test".into();
    cfg.supa_url = mock_url.clone();
    cfg.supa_anon = "anon".into();
    cfg.open_local = false;
    cfg.nvidia_base = format!("{mock_url}/v1");
    let app = lumina_server::app(AppState::new(cfg));
    let al = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", al.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(al, app).await.unwrap() });
    (url, fake)
}

async fn chat(url: &str, tok: &str, stream: bool) -> (u16, String) {
    let r = reqwest::Client::new()
        .post(format!("{url}/api/chat"))
        .bearer_auth(tok)
        .json(&json!({ "model": "lumina-comet", "messages": [{ "role": "user", "content": "hi" }], "stream": stream }))
        .send()
        .await
        .unwrap();
    let st = r.status().as_u16();
    (st, r.text().await.unwrap_or_default())
}

async fn case(mode: &str, stream: bool) -> (u16, String, i64) {
    let (url, fake) = start().await;
    fake.lock().unwrap().mode = mode.into();
    let (st, body) = chat(&url, "tok", stream).await;
    // the stream's refund runs as the response ends; give it a moment
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    let used = fake.lock().unwrap().usage.get("tok").copied().unwrap_or(0);
    (st, body, used)
}

const COMET: i64 = 2;

#[tokio::test]
async fn an_answer_keeps_its_charge() {
    let (st, _, used) = case("ok", false).await;
    assert_eq!(st, 200);
    assert_eq!(used, COMET);
}

#[tokio::test]
async fn an_upstream_error_is_refunded() {
    let (st, body, used) = case("error", false).await;
    assert_eq!(st, 503);
    assert!(body.contains("overloaded"));
    assert_eq!(used, 0);
}

#[tokio::test]
async fn an_empty_answer_is_refunded() {
    let (_, _, used) = case("empty", false).await;
    assert_eq!(used, 0);
}

#[tokio::test]
async fn a_stream_that_answers_keeps_its_charge() {
    let (_, body, used) = case("stream_ok", true).await;
    assert!(body.contains("Hello"));
    assert_eq!(used, COMET);
}

#[tokio::test]
async fn a_stream_with_only_reasoning_is_refunded() {
    let (_, _, used) = case("stream_reasoning", true).await;
    assert_eq!(used, 0);
}

#[tokio::test]
async fn a_stream_that_breaks_before_answering_is_refunded() {
    let (_, body, used) = case("stream_break_early", true).await;
    assert!(body.contains("upstream_error"));
    assert_eq!(used, 0);
}

#[tokio::test]
async fn a_stream_that_breaks_after_answering_keeps_its_charge() {
    let (_, body, used) = case("stream_break_late", true).await;
    assert!(body.contains("part"));
    assert_eq!(used, COMET);
}

#[tokio::test]
async fn a_refused_message_is_not_counted() {
    let (url, fake) = start().await;
    let daily = lumina_server::plans::Plan::normalize(Some("pro")).daily();
    fake.lock().unwrap().usage.insert("tok".into(), daily);
    let (st, _) = chat(&url, "tok", false).await;
    assert_eq!(st, 429);
    assert_eq!(fake.lock().unwrap().usage["tok"], daily);
}

#[tokio::test]
async fn refund_hands_each_charge_back_once() {
    let fake: S = Arc::new(Mutex::new(Fake::default()));
    let mock = Router::new()
        .route("/rest/v1/rpc/{f}", post(rpc))
        .with_state(fake.clone());
    let ml = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut cfg = Config::from_env(root);
    cfg.supa_url = format!("http://{}", ml.local_addr().unwrap());
    cfg.supa_anon = "anon".into();
    tokio::spawn(async move { axum::serve(ml, mock).await.unwrap() });
    let state = AppState::new(cfg);
    let acct = lumina_server::state::Account {
        id: "u".into(),
        plan: lumina_server::plans::Plan::normalize(Some("pro")),
        email: String::new(),
        token: "tok".into(),
        local: false,
    };
    let bill = lumina_server::state::Bill::default();
    state.charge(&bill, &acct, 3).await;
    state.charge(&bill, &acct, 2).await;
    assert_eq!(fake.lock().unwrap().usage["tok"], 5);
    tokio::join!(state.refund(&bill, &acct), state.refund(&bill, &acct));
    state.refund(&bill, &acct).await;
    let f = fake.lock().unwrap();
    assert_eq!(f.usage["tok"], 0);
    assert_eq!(f.refund_calls, 2);
}

const PNG: &str = "data:image/png;base64,iVBORw0KGgo=";

async fn chat_with(url: &str, body: Value) -> u16 {
    reqwest::Client::new().post(format!("{url}/api/chat")).bearer_auth("tok").json(&body).send().await.unwrap().status().as_u16()
}

#[tokio::test]
async fn an_older_picture_goes_on_without_the_vision_model() {
    let (url, fake) = start().await;
    fake.lock().unwrap().mode = "vision_down".into();
    let st = chat_with(&url, json!({ "model": "lumina-comet", "messages": [
        { "role": "user", "content": [{ "type": "text", "text": "what is this" }, { "type": "image_url", "image_url": { "url": PNG } }] },
        { "role": "assistant", "content": "a cat" },
        { "role": "user", "content": "hello" }
    ] })).await;
    assert_eq!(st, 200);
    let f = fake.lock().unwrap();
    assert_eq!(f.models_seen.len(), 2, "vision first, then the text model");
    assert!(f.models_seen[0].contains("-vl-"));
    assert!(!f.models_seen[1].contains("-vl-"));
    assert!(!f.images_seen, "the pictures stay out of the text model's request");
}

#[tokio::test]
async fn a_new_picture_still_needs_the_vision_model() {
    let (url, fake) = start().await;
    fake.lock().unwrap().mode = "vision_down".into();
    let st = chat_with(&url, json!({ "model": "lumina-comet", "messages": [
        { "role": "user", "content": [{ "type": "image_url", "image_url": { "url": PNG } }] }
    ] })).await;
    assert_eq!(st, 503);
    assert_eq!(fake.lock().unwrap().models_seen.len(), 1);
}
