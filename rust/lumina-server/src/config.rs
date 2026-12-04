//! Environment + Supabase configuration, read once at start-up.

use std::path::{Path, PathBuf};

#[derive(Clone)]
pub struct Config {
    pub root: PathBuf,
    pub nvidia_key: String,
    pub supa_url: String,
    pub supa_anon: String,
    pub service_key: String,
    pub open_local: bool,
    pub connector_key_raw: String,
    pub google_id: String,
    pub google_secret: String,
    pub github_id: String,
    pub github_secret: String,
    pub github_slug: String,
    pub public_url: String,
    pub vision_model: String,
    pub nvidia_base: String,
    pub genai_base: String,
    pub image_model_fast: String,
    pub image_model: String,
}

pub fn env(k: &str) -> String {
    std::env::var(k).unwrap_or_default()
}

/// `KEY=value` lines; values already in the environment win. Same rules as
/// the Node server's `server/.env` loader.
pub fn load_dotenv(path: &Path) {
    let Ok(raw) = std::fs::read_to_string(path) else { return };
    for line in raw.lines() {
        let line = line.trim();
        if line.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            let k = k.trim();
            if k.is_empty() || !k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
                continue;
            }
            if std::env::var_os(k).is_none() {
                let v = v.trim().trim_matches(|c| c == '"' || c == '\'');
                std::env::set_var(k, v);
            }
        }
    }
}

fn js_string_field(src: &str, field: &str) -> String {
    let re = regex::Regex::new(&format!(r#"\b{}:\s*"([^"]*)""#, field)).unwrap();
    re.captures(src)
        .map(|c| c[1].to_string())
        .unwrap_or_default()
}

impl Config {
    pub fn from_env(root: PathBuf) -> Config {
        load_dotenv(&root.join("server/.env"));
        let mut url = env("SUPABASE_URL");
        let mut anon = env("SUPABASE_ANON_KEY");
        if url.is_empty() || anon.is_empty() {
            if let Ok(src) = std::fs::read_to_string(root.join("js/supabase-config.js")) {
                if url.is_empty() {
                    url = js_string_field(&src, "url");
                }
                if anon.is_empty() {
                    anon = js_string_field(&src, "anonKey");
                }
            }
        }
        let gated = !url.is_empty() && !anon.is_empty();
        // Without Supabase there are no accounts: only OK on a local dev
        // server. On Vercel (or LUMINA_REQUIRE_AUTH=1) a missing config locks
        // the API instead of opening it to everyone at the top plan.
        let open_local = !gated && env("VERCEL").is_empty() && env("LUMINA_REQUIRE_AUTH") != "1";
        let or = |k: &str, d: &str| {
            let v = env(k);
            if v.is_empty() { d.to_string() } else { v }
        };
        Config {
            root,
            nvidia_key: env("NVIDIA_API_KEY"),
            supa_url: url.trim_end_matches('/').to_string(),
            supa_anon: anon,
            service_key: env("SUPABASE_SERVICE_ROLE_KEY"),
            open_local,
            connector_key_raw: env("LUMINA_CONNECTOR_KEY"),
            google_id: env("GOOGLE_CLIENT_ID"),
            google_secret: env("GOOGLE_CLIENT_SECRET"),
            github_id: env("GITHUB_CLIENT_ID"),
            github_secret: env("GITHUB_CLIENT_SECRET"),
            github_slug: env("GITHUB_APP_SLUG"),
            public_url: env("LUMINA_PUBLIC_URL"),
            vision_model: or("LUMINA_VISION_MODEL", "nvidia/nemotron-3.5-super-vl-120b-a12b"),
            nvidia_base: or("LUMINA_NVIDIA_BASE", "https://integrate.api.nvidia.com/v1"),
            genai_base: or("LUMINA_GENAI_BASE", "https://ai.api.nvidia.com/v1/genai/"),
            image_model_fast: or("LUMINA_IMAGE_MODEL_FAST", "black-forest-labs/flux.2-klein-4b"),
            image_model: or("LUMINA_IMAGE_MODEL", "black-forest-labs/flux.1-schnell"),
        }
    }

    pub fn gated(&self) -> bool {
        !self.supa_url.is_empty() && !self.supa_anon.is_empty()
    }

    pub fn service_headers(&self) -> Vec<(String, String)> {
        let k = &self.service_key;
        if k.starts_with("eyJ") {
            vec![("apikey".into(), k.clone()), ("Authorization".into(), format!("Bearer {k}"))]
        } else {
            vec![("apikey".into(), k.clone())]
        }
    }
}
