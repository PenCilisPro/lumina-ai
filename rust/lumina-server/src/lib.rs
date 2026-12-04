//! Lumina AI backend in Rust. Drop-in for `server/server.js` + `api/*.js`:
//! the web, desktop and iOS apps talk to the same routes and get the same
//! status codes and JSON shapes.

pub mod chat;
pub mod config;
pub mod connectors;
pub mod images;
pub mod models;
pub mod plans;
pub mod search;
pub mod state;
pub mod static_routes;
pub mod tasks;

use axum::body::Body;
use axum::extract::{Request, State};
use axum::response::Response;
use axum::routing::any;
use axum::Router;
use serde_json::{json, Value};
use state::{err, Api, AppState};
use std::collections::HashMap;

const MAX_BODY: usize = 6 * 1024 * 1024;

fn cors_preflight() -> Response {
    Response::builder()
        .status(204)
        .header("Access-Control-Allow-Origin", "*")
        .header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
        .header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        .body(Body::empty())
        .unwrap()
}

fn query_map(uri: &http::Uri) -> HashMap<String, String> {
    url::form_urlencoded::parse(uri.query().unwrap_or("").as_bytes()).into_owned().collect()
}

fn auth_of(h: &http::HeaderMap) -> Option<String> {
    h.get("authorization").and_then(|v| v.to_str().ok()).map(String::from)
}

enum Body6 {
    Json(Value),
    Bad(Response),
}

/// Read up to 6 MB and parse JSON the way the Node handlers do: an empty body
/// is `{}`, bad JSON is 400, too large drops the connection like `req.destroy()`.
async fn read_json(body: Body, empty_ok: bool) -> Result<Body6, ()> {
    let bytes = axum::body::to_bytes(body, MAX_BODY).await.map_err(|_| ())?;
    let raw = String::from_utf8_lossy(&bytes).into_owned();
    if raw.is_empty() && empty_ok {
        return Ok(Body6::Json(json!({})));
    }
    match serde_json::from_str::<Value>(&raw) {
        Ok(v) => Ok(Body6::Json(v)),
        Err(_) => Ok(Body6::Bad(chat::api_response(err(400, "Invalid JSON body")))),
    }
}

fn dropped() -> Response {
    // too-large body: Node destroys the socket; the closest HTTP answer is 413
    Response::builder().status(413).body(Body::empty()).unwrap()
}

async fn serve_static(state: &AppState, path: &str) -> Response {
    let not_found = || Response::builder().status(404).header("Content-Type", "text/plain").body(Body::from("Not found")).unwrap();
    let Some((_, file)) = static_routes::ROUTES.iter().find(|(u, _)| *u == path) else { return not_found() };
    let full = state.cfg.root.join(file);
    match tokio::fs::read(&full).await {
        Ok(bytes) => Response::builder()
            .status(200)
            .header("Content-Type", static_routes::mime(file))
            .header("Content-Length", bytes.len())
            .header("Cache-Control", "no-cache")
            .header("Access-Control-Allow-Origin", "*")
            .body(Body::from(bytes))
            .unwrap(),
        Err(_) => not_found(),
    }
}

async fn route(State(state): State<AppState>, req: Request) -> Response {
    let (parts, body) = req.into_parts();
    let method = parts.method.as_str().to_string();
    let path = parts.uri.path().to_string();
    let query = query_map(&parts.uri);
    let auth = auth_of(&parts.headers);

    if method == "OPTIONS" {
        return cors_preflight();
    }
    macro_rules! json_body {
        ($empty_ok:expr) => {
            match read_json(body, $empty_ok).await {
                Ok(Body6::Json(v)) => v,
                Ok(Body6::Bad(r)) => return r,
                Err(()) => return dropped(),
            }
        };
    }
    let api = |a: Api| chat::api_response(a);

    match (method.as_str(), path.as_str()) {
        ("GET", "/api/health") => api((200, json!({ "ok": true, "provider": "nvidia-nim", "keyConfigured": !state.cfg.nvidia_key.is_empty() }))),
        ("GET", "/api/usage") => api(state.usage_report(auth.as_deref()).await),
        ("POST", "/api/account/delete") => api(state.delete_account(auth.as_deref()).await),
        (_, "/api/tasks") | (_, "/api/tasks/tick") | (_, "/api/push") => {
            let needs_body = matches!(method.as_str(), "POST" | "PATCH" | "DELETE");
            let b = if needs_body { json_body!(true) } else { json!({}) };
            if path == "/api/tasks/tick" {
                return api(if method == "POST" { tasks::tick(&state, &parts.headers).await } else { err(404, "Use POST") });
            }
            if path == "/api/push" {
                return api(tasks::push_api(&state, &method, &b, auth.as_deref()).await);
            }
            api(tasks::tasks_api(&state, &method, &query, &b, auth.as_deref()).await)
        }
        (_, "/api/connectors/callback") => {
            let (status, html) = connectors::callback(&state, &query, &parts.headers).await;
            Response::builder().status(status).header("Content-Type", "text/html; charset=utf-8").body(Body::from(html)).unwrap()
        }
        (_, "/api/connectors") => {
            let b = if method == "POST" || method == "PATCH" {
                match read_json(body, true).await {
                    Ok(Body6::Json(v)) => v,
                    Ok(Body6::Bad(_)) => return api(err(400, "Invalid JSON body")),
                    Err(()) => return dropped(),
                }
            } else {
                json!({})
            };
            api(connectors::api(&state, &method, &query, &b, auth.as_deref(), &parts.headers).await)
        }
        ("POST", "/api/images") => {
            let b = match read_json(body, true).await {
                Ok(Body6::Json(v)) => v,
                Ok(Body6::Bad(_)) => return api(err(400, "Invalid JSON body")),
                Err(()) => return dropped(),
            };
            api(images::generate(&state, &b, auth.as_deref()).await)
        }
        ("POST", "/api/chat") => {
            let b = json_body!(true);
            chat::proxy_chat(state, b, auth).await
        }
        _ if path.starts_with("/api/") => api(err(404, "Unknown API endpoint")),
        _ => serve_static(&state, &path).await,
    }
}

pub fn app(state: AppState) -> Router {
    Router::new().fallback(any(route)).with_state(state)
}
