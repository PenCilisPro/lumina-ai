//! Loopback listener: serves the bundled web UI and forwards /api/* to the Lumina backend,
//! streaming both ways (the chat endpoint is SSE). Bound to 127.0.0.1 on a fixed port when it is free.
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::Response;
use axum::Router;
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub struct Proxy {
    pub backend: String,
    pub web: PathBuf,
    pub http: reqwest::Client,
}

fn mime(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "webmanifest" => "application/manifest+json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "txt" => "text/plain",
        _ => "application/octet-stream",
    }
}

fn plain(status: StatusCode, msg: &str) -> Response {
    Response::builder().status(status).body(Body::from(msg.to_string())).unwrap()
}

/// Lexically resolve `rel` under `root`; None if it would leave it.
pub fn safe_join(root: &Path, rel: &str) -> Option<PathBuf> {
    let mut out = root.to_path_buf();
    for part in rel.split('/') {
        match part {
            "" | "." => {}
            ".." => return None,
            p if p.contains('\\') || p.contains('\0') || p.contains(':') => return None,
            p => out.push(p),
        }
    }
    Some(out)
}

async fn handle(State(p): State<Arc<Proxy>>, req: Request) -> Response {
    let path = req.uri().path().to_string();
    if path.starts_with("/api/") {
        return api(&p, req).await;
    }
    if req.method() != Method::GET && req.method() != Method::HEAD {
        return plain(StatusCode::METHOD_NOT_ALLOWED, "Method not allowed");
    }
    let decoded = urldecode(&path);
    let rel = if decoded == "/" || decoded.is_empty() { "/index.html".to_string() } else { decoded };
    let Some(file) = safe_join(&p.web, &rel) else { return plain(StatusCode::FORBIDDEN, "Forbidden") };
    match tokio::fs::read(&file).await {
        Ok(data) => Response::builder().header(header::CONTENT_TYPE, mime(&file)).body(Body::from(data)).unwrap(),
        Err(_) => plain(StatusCode::NOT_FOUND, "Not found"),
    }
}

fn urldecode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

async fn api(p: &Proxy, req: Request) -> Response {
    let (parts, body) = req.into_parts();
    let url = format!("{}{}", p.backend, parts.uri.path_and_query().map(|x| x.as_str()).unwrap_or("/"));
    let mut headers = HeaderMap::new();
    for k in [header::AUTHORIZATION, header::CONTENT_TYPE, header::ACCEPT] {
        if let Some(v) = parts.headers.get(&k) {
            headers.insert(k, v.clone());
        }
    }
    let mut rb = p.http.request(parts.method.clone(), &url).headers(headers);
    if parts.method != Method::GET && parts.method != Method::HEAD {
        match axum::body::to_bytes(body, 8 * 1024 * 1024).await {
            Ok(b) => rb = rb.body(b),
            Err(_) => return plain(StatusCode::PAYLOAD_TOO_LARGE, "Request too large"),
        }
    }
    match rb.send().await {
        Ok(r) => {
            let mut out = Response::builder().status(r.status().as_u16());
            for k in ["content-type", "cache-control", "x-lumina-route"] {
                if let Some(v) = r.headers().get(k) {
                    out = out.header(k, v.clone());
                }
            }
            out.header("x-accel-buffering", HeaderValue::from_static("no")).body(Body::from_stream(r.bytes_stream())).unwrap()
        }
        Err(e) => {
            let msg = serde_json::json!({ "error": { "message": format!("Could not reach Lumina: {e}") } }).to_string();
            Response::builder().status(502).header(header::CONTENT_TYPE, "application/json").body(Body::from(msg)).unwrap()
        }
    }
}

/// The page's origin is http://127.0.0.1:<port>, and the browser keeps localStorage (the
/// Supabase session, settings, cached chats) per origin. A port that changed at every launch
/// would sign people out every time, so the app uses this one and only falls back to a
/// random port when something else holds it.
pub const PORT: u16 = 43824;

/// Bind 127.0.0.1:PORT (or a random port if it is taken), serve in the background, return the port.
pub async fn start(p: Proxy) -> std::io::Result<u16> {
    let listener = match tokio::net::TcpListener::bind(("127.0.0.1", PORT)).await {
        Ok(l) => l,
        Err(_) => tokio::net::TcpListener::bind("127.0.0.1:0").await?,
    };
    let port = listener.local_addr()?.port();
    let app = Router::new().fallback(handle).with_state(Arc::new(p));
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    Ok(port)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn joins_stay_inside() {
        let r = Path::new("/web");
        assert_eq!(safe_join(r, "/js/a.js").unwrap(), Path::new("/web/js/a.js"));
        assert!(safe_join(r, "/../etc/passwd").is_none());
        assert!(safe_join(r, "/js/../../x").is_none());
        assert!(safe_join(r, "/a\\b").is_none());
        assert!(safe_join(r, "/C:/x").is_none());
    }
    #[test]
    fn decodes_percent() {
        assert_eq!(urldecode("/a%2fb%20c"), "/a/b c");
        assert_eq!(urldecode("/%2e%2e/x"), "/../x");
        assert_eq!(urldecode("/100%"), "/100%");
    }
}
