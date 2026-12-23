# Lumina in Rust

A second implementation of the Lumina backend and desktop app. **The existing Node server, the Electron app and the Vercel deployment are untouched and are still what runs in production.**

| Crate | What it is |
|---|---|
| `lumina-server` | axum backend: same routes, status codes, error shapes, SSE events, plans and limits as `server/` + `api/`. |
| `lumina-tools` | GUI-free Lumina Code tools (files, bash, grep, web fetch, GitHub, Google, computer use) plus secret storage. |
| `lumina-desktop` | Tauri 2 shell around the bundled web UI and `lumina-tools`. Not in the workspace (needs WebKitGTK / WebView2). |

## Run the backend

```bash
cargo run -p lumina-server --manifest-path rust/Cargo.toml   # from the repo root; PORT defaults to 8399
```

It reads the same environment as the Node server (`server/.env`, `SUPABASE_*`, `NVIDIA_API_KEY`, `LUMINA_CONNECTOR_KEY`, ...). It is a long-running binary: **Vercel cannot host it**, so it needs a container/VM (Fly, Railway, Northflank, ...). Nothing here deploys it.

## Tests

```bash
cargo test --manifest-path rust/Cargo.toml          # plans/static-route parity, Node<->Rust connector crypto, tools
cargo build -p lumina-server --manifest-path rust/Cargo.toml && node rust/e2e/diff.mjs   # Node vs Rust, 87 request/response checks against one mock
```

Web search differs since 2026-12-23: the Node server looks recent things up by itself through `server/search.js`, while this one still asks DuckDuckGo, and only when told to. The differential test mocks Supabase, NVIDIA, DuckDuckGo and GitHub. It proves wire parity on those paths; it does not prove anything about the real services (web push delivery, OAuth round-trips and real model streams were not exercised).

## Desktop

```bash
node rust/lumina-desktop/scripts/prepare-web.js     # builds the web UI into rust/lumina-desktop/web
cd rust/lumina-desktop && cargo tauri build         # needs the Tauri CLI and platform webview libs
```

- The window loads the UI from a loopback listener (`127.0.0.1`, random port) that also proxies `/api/*` to `LUMINA_BACKEND`.
- Secrets live in the OS keychain (file fallback, mode 0600). **Tokens saved by the Electron app (safeStorage) cannot be read by this app**: users re-enter their GitHub token and Google client.
- **No auto-update yet.** Electron's `latest.yml` feed is not understood by `tauri-plugin-updater`; adding it needs a signing key pair (`cargo tauri signer generate`) and a different release manifest.
- Screenshot support for `computer` is behind `--features screenshot` (xcap) and was not compiled here.
- Rust `regex` has no lookaround/backreferences, so a few `grep` patterns behave differently from the JS tools.
