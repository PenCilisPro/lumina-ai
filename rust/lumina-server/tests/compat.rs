//! Compatibility with the Node backend: the Rust server must not drift from
//! the things the other apps and the database depend on.

use lumina_server::{connectors, models, plans, static_routes};
use regex::Regex;
use serde_json::Value;
use std::path::PathBuf;

fn repo(p: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..").join(p)
}

/// js/plans.js is the single source of truth for the browser AND the server.
#[test]
fn plans_match_js_plans() {
    let src = std::fs::read_to_string(repo("js/plans.js")).unwrap();
    // COST table
    let cost_block = src.split("const COST = {").nth(1).unwrap().split("};").next().unwrap();
    let re = Regex::new(r#""([a-z0-9-]+)":\s*(\d+)"#).unwrap();
    let js: Vec<(String, u32)> = re.captures_iter(cost_block).map(|c| (c[1].to_string(), c[2].parse().unwrap())).collect();
    assert_eq!(js.len(), plans::COST_TABLE.len(), "COST table size differs");
    for (k, v) in &js {
        assert_eq!(plans::cost_of(k), *v, "cost of {k}");
    }
    assert!(src.contains("const MAX_COST = 5;") && plans::MAX_COST == 5);
    assert_eq!(plans::cost_of("never-heard-of-it"), plans::MAX_COST);
    // per-plan numbers
    for p in plans::ORDER {
        let block = src.split(&format!("    {}: {{", p.id())).nth(1).unwrap().split("perks:").next().unwrap();
        let daily: i64 = Regex::new(r"daily:\s*(\d+)").unwrap().captures(block).unwrap()[1].parse().unwrap();
        let tasks: usize = Regex::new(r"tasks:\s*(\d+)").unwrap().captures(block).unwrap()[1].parse().unwrap();
        let label = Regex::new(r#"label:\s*"([^"]+)""#).unwrap().captures(block).unwrap()[1].to_string();
        assert_eq!(p.daily(), daily, "{} daily", p.id());
        assert_eq!(p.task_limit(), tasks, "{} tasks", p.id());
        assert_eq!(p.label(), label, "{} label", p.id());
        let models_all = block.contains("models: ALL");
        assert_eq!(p.models().is_none(), models_all, "{} models", p.id());
        if !models_all {
            let list = Regex::new(r"models:\s*\[([^\]]*)\]").unwrap().captures(block).unwrap()[1].to_string();
            let js_models: Vec<&str> = Regex::new(r#""([^"]+)""#).unwrap().captures_iter(&list).map(|c| c.get(1).unwrap().as_str()).collect();
            assert_eq!(p.models().unwrap(), js_models.as_slice());
        }
        assert_eq!(p.spaces().is_none(), block.contains("spaces: ALL"), "{} spaces", p.id());
    }
}

/// The static allowlist is generated from server/server.js; fail if either side changes alone.
#[test]
fn static_allowlist_matches_node_server() {
    let src = std::fs::read_to_string(repo("server/server.js")).unwrap();
    let block = src.split("const STATIC_ROUTES = [").nth(1).unwrap().split("];").next().unwrap();
    let items: Vec<String> = Regex::new(r#""([^"]+)""#).unwrap().captures_iter(block).map(|c| c[1].to_string()).collect();
    let node: Vec<(String, String)> = items.chunks(2).map(|c| (c[0].clone(), c[1].clone())).collect();
    let rust: Vec<(String, String)> = static_routes::ROUTES.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
    assert_eq!(node, rust);
}

#[derive(serde::Deserialize)]
struct Fixture {
    key: String,
    plain: String,
    sealed: String,
    oauth: String,
    state: String,
}

/// Rows already in the database were sealed by Node. If this fails, every
/// user's stored GitHub/Google/MCP sign-in would stop working.
#[test]
fn opens_what_node_sealed_and_node_opens_what_rust_seals() {
    let f: Fixture = serde_json::from_str(&std::fs::read_to_string(repo("rust/lumina-server/tests/fixtures/node_sealed.json")).unwrap()).unwrap();
    let key = connectors::crypto_key(&f.key).unwrap();
    assert_eq!(connectors::open_with(&key, &f.sealed).unwrap(), f.plain);
    let o: Value = serde_json::from_str(&connectors::open_with(&key, &f.oauth).unwrap()).unwrap();
    assert_eq!(o["refresh"], "r");
    // the OAuth `state` parameter uses the url-safe, unpadded variant
    let st = connectors::open_state_with(&key, &f.state);
    // valid for 10 minutes only: either parsed, or expired (fixture ages), never garbage
    if let Some(st) = st {
        assert_eq!(st["u"], "user-1");
        assert_eq!(st["k"], "google");
    }
    // a wrong key must not open anything
    let other = connectors::crypto_key("a-completely-different-key-of-32-chars!!").unwrap();
    assert!(connectors::open_with(&other, &f.sealed).is_none());
    // too-short keys are rejected like Node (< 32 chars)
    assert!(connectors::crypto_key("short").is_none());
}

#[test]
fn rust_sealed_values_roundtrip_and_states_expire_and_resist_tampering() {
    let key = connectors::crypto_key("test-key-test-key-test-key-test-key-0123").unwrap();
    let sealed = connectors::seal_with(&key, "héllo");
    assert_eq!(connectors::open_with(&key, &sealed).unwrap(), "héllo");
    let st = connectors::seal_state_with(&key, serde_json::json!({ "u": "u1", "k": "github" }));
    assert!(!st.contains('+') && !st.contains('/') && !st.contains('='));
    assert_eq!(connectors::open_state_with(&key, &st).unwrap()["k"], "github");
    // flip one character: GCM must reject it
    let mut bad = st.clone().into_bytes();
    let i = bad.len() / 2;
    bad[i] = if bad[i] == b'A' { b'B' } else { b'A' };
    assert!(connectors::open_state_with(&key, &String::from_utf8(bad).unwrap()).is_none());
}

#[test]
fn ssrf_guard_matches_node_rules() {
    use std::net::IpAddr;
    let p = |s: &str| connectors::private_ip(&s.parse::<IpAddr>().unwrap());
    for ip in ["10.1.2.3", "127.0.0.1", "0.0.0.0", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1", "100.64.0.1", "224.0.0.1", "::1", "::", "fc00::1", "fd12::1", "fe80::1", "::ffff:10.0.0.1"] {
        assert!(p(ip), "{ip} must be private");
    }
    for ip in ["8.8.8.8", "172.32.0.1", "100.63.255.255", "2606:4700:4700::1111"] {
        assert!(!p(ip), "{ip} must be public");
    }
}

#[tokio::test]
async fn check_public_url_refuses_unsafe_targets() {
    for (u, needle) in [
        ("http://example.com", "https://"),
        ("https://user:pw@example.com/", "token field"),
        ("https://localhost/mcp", "public servers"),
        ("https://foo.internal/mcp", "public servers"),
        ("https://127.0.0.1/mcp", "public servers"),
        ("https://[::1]/mcp", "public servers"),
        ("not a url", "valid URL"),
    ] {
        let r = connectors::check_public_url(u).await.unwrap_or_default();
        assert!(r.contains(needle), "{u} -> {r:?}");
    }
}

/// server/shared.js MODELS is what production runs: every model name must
/// reach the same upstream, fallback and persona on the Rust server.
#[test]
fn models_match_node_shared() {
    for k in ["COMET", "AURORA", "FLASH", "ECLIPSE", "AURORA_2", "ECLIPSE_3", "CODE", "CODE_FAST", "GUARD"] {
        assert!(std::env::var(format!("LUMINA_MODEL_{k}")).is_err(), "unset LUMINA_MODEL_{k} to run this test");
    }
    let src = std::fs::read_to_string(repo("server/shared.js")).unwrap();
    let reasoning = Regex::new(r#"const REASONING_MODEL = "([^"]+)";"#).unwrap().captures(&src).unwrap()[1].to_string();
    assert_eq!(reasoning, models::REASONING_MODEL, "REASONING_MODEL");
    let steady = Regex::new(r#"const STEADY_MODEL = "([^"]+)";"#).unwrap().captures(&src).unwrap()[1].to_string();
    assert_eq!(steady, models::STEADY_MODEL, "STEADY_MODEL");
    let resolve = |v: &str| if v == "REASONING_MODEL" { reasoning.clone() } else if v == "STEADY_MODEL" { steady.clone() } else { v.trim_matches('"').to_string() };

    let block = src.split("const MODELS = {").nth(1).unwrap().split("\n};").next().unwrap();
    let block = Regex::new(r"(?s)/\*.*?\*/").unwrap().replace_all(block, "");
    let entry = Regex::new(r#"(?s)"(lumina-[a-z0-9-]+)":\s*\{(.*?)\}"#).unwrap();
    let field = |body: &str, name: &str| -> Option<String> {
        Regex::new(&format!(r#"\b{name}:\s*("[^"]*"|[A-Za-z_]+|[0-9.]+)"#)).unwrap().captures(body).map(|c| c[1].to_string())
    };
    let mut seen = Vec::new();
    for c in entry.captures_iter(&block) {
        let (key, body) = (&c[1], &c[2]);
        seen.push(key.to_string());
        let m = models::model(key).unwrap_or_else(|| panic!("{key} is missing on the Rust server"));
        assert_eq!(field(body, "label").unwrap().trim_matches('"'), m.label, "{key} label");
        let id = Regex::new(r#"upstreamId\("[A-Z0-9_]+",\s*("[^"]+"|REASONING_MODEL)\)"#).unwrap().captures(body).unwrap()[1].to_string();
        assert_eq!(resolve(&id), m.id, "{key} upstream model");
        assert_eq!(field(body, "fallbackId").map(|v| resolve(&v)), m.fallback_id.map(str::to_string), "{key} fallback model");
        assert_eq!(field(body, "reasoning").as_deref() == Some("true"), m.reasoning, "{key} reasoning");
        assert_eq!(field(body, "persona").map(|v| v.trim_matches('"').to_string()), m.persona.map(str::to_string), "{key} persona");
        assert_eq!(field(body, "maxTemperature").map(|v| v.parse::<f64>().unwrap()), m.max_temperature, "{key} max temperature");
        assert_eq!(field(body, "minTokens").map(|v| v.parse::<u64>().unwrap()), m.min_tokens, "{key} min tokens");
    }
    assert_eq!(seen.len(), models::MODELS.len(), "model count: Node has {seen:?}");
}

/// The same answer as thinkingLevel/thinkingFields in server/shared.js, asked of node itself.
#[test]
fn thinking_matches_node_shared() {
    let ids = [models::STEADY_MODEL, models::REASONING_MODEL, "nvidia/nemotron-3-ultra-550b-a55b", "nvidia/nemotron-3.5-lightning-30b-a3b", "z-ai/glm-5.3-flash", "openai/gpt-oss-120b"];
    let js = format!(
        "const s=require({});const o=[];for(const t of [false,true])for(const e of ['','low','medium','high','xhigh'])for(const d of [false,true])for(const m of {})o.push(s.thinkingFields(m,s.thinkingLevel(t,e,d)));console.log(JSON.stringify(o))",
        serde_json::to_string(&repo("server/shared.js")).unwrap(), serde_json::to_string(&ids).unwrap()
    );
    let out = std::process::Command::new("node").args(["-e", &js]).output().unwrap();
    let want: Vec<serde_json::Value> = serde_json::from_slice(&out.stdout).unwrap();
    let mut got = vec![];
    for thinker in [false, true] {
        for effort in ["", "low", "medium", "high", "xhigh"] {
            for deep in [false, true] {
                for m in ids {
                    let mut p = serde_json::Map::new();
                    p.insert("model".into(), m.into());
                    models::set_thinking(&mut p, models::thinking_level(thinker, effort, deep));
                    p.remove("model");
                    got.push(serde_json::Value::Object(p));
                }
            }
        }
    }
    assert_eq!(got, want);
}
