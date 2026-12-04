use lumina_server::{app, config::Config, models, state::AppState};

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    // run from the repo root, like `npm start`; LUMINA_ROOT overrides
    let root = std::env::var("LUMINA_ROOT").map(std::path::PathBuf::from).unwrap_or_else(|_| std::env::current_dir().unwrap());
    let cfg = Config::from_env(root);
    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8399);
    println!("Lumina backend (Rust) running on http://localhost:{port}");
    println!("  NVIDIA key: {}", if cfg.nvidia_key.is_empty() { "MISSING — set NVIDIA_API_KEY in server/.env" } else { "configured" });
    println!("  Models: {}", models::MODELS.iter().map(|m| format!("{} -> {}", m.key, m.id)).collect::<Vec<_>>().join(", "));
    if !cfg.gated() && !cfg.open_local {
        tracing::error!("Supabase is not configured: the API refuses every request until SUPABASE_URL and SUPABASE_ANON_KEY are set.");
    }
    let state = AppState::new(cfg);
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await.expect("bind");
    axum::serve(listener, app(state)).await.expect("serve");
}
