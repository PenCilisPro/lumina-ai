# Lumina in Rust

The Lumina desktop app, and a second implementation of the Lumina backend. **The desktop app here is the only one** (the Electron app in `desktop/` was removed). **The backend here is not deployed: the Node server and the Vercel deployment are still what runs in production.**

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

The differential test mocks Supabase, NVIDIA, DuckDuckGo and GitHub. It proves wire parity on those paths; it does not prove anything about the real services (web push delivery, OAuth round-trips and real model streams were not exercised).

## Desktop

```bash
node rust/lumina-desktop/scripts/prepare-web.js     # builds the web UI into rust/lumina-desktop/web
node rust/lumina-desktop/scripts/fetch-node.js      # Windows only: node.exe for the `lumina` command
cd rust/lumina-desktop && cargo tauri build --features screenshot   # needs the Tauri CLI and platform webview libs
```

The `Desktop app` GitHub Actions workflow builds it for Windows (NSIS installer) and Linux (.deb, .rpm, .AppImage) on every push, and publishes a GitHub Release on pushes to `main`.

- The window loads the UI from a loopback listener (`127.0.0.1:43824`, or a random port if that one is taken) that also proxies `/api/*` to `LUMINA_BACKEND` (default `https://lumina-ai-sooty-nine.vercel.app`). The port stays the same between launches because the page's storage (the sign-in, settings) belongs to that origin.
- `src/shim.js` exposes `window.luminaDesktop` to the UI (`js/agent.js`, `js/auth.js`); the website never has it.
- **Continue with Google** opens Google in the browser and comes back to `http://127.0.0.1:43823/auth/callback` (`src/oauth.rs`), which must be in Supabase's Redirect URLs.
- **`lumina` command (Windows):** the installer ships `bin/lumina.cmd`, `../bin/lumina.js` and a bundled `node.exe`, and puts the install folder's `bin` on the user's PATH (`windows/hooks.nsh`). `lumina app` opens the window in the current folder (`--cwd=`).
- **Computer use:** Lumina minimizes itself while it acts and comes back when the task ends. Screenshots need `--features screenshot` (xcap); the CI turns it on for Windows only.
- Secrets live in the OS keychain (file fallback, mode 0600). **Tokens saved by the old Electron app (safeStorage) cannot be read by this app**: users re-enter their GitHub token and Google client.
- **Auto-update** (`src/updater.rs`, tauri-plugin-updater). The app checks `releases/latest/download/latest.json` 3 seconds after launch and every 5 minutes, downloads in the background, and installs once no command is running and no reply is streaming (shim.js reports `.generating` through `ui_busy`), then restarts. Windows and the AppImage update; .deb and .rpm installs don't. Only builds made with the signing secrets update: CI turns the updater on through `updater.conf.json` when the repository has these Actions secrets:
  - `TAURI_SIGNING_PRIVATE_KEY`: the contents of the private key file from `npx @tauri-apps/cli signer generate -w <path>`
  - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: the password chosen when generating it
  - `TAURI_UPDATER_PUBKEY`: the contents of the matching `.pub` file

  The release job then writes `latest.json` (`scripts/updater-manifest.js`). Losing the private key means installed copies can't be updated again: keep a backup. Set `LUMINA_NO_UPDATES=1` to turn updates off for one run.
- Rust `regex` has no lookaround/backreferences, so a few `grep` patterns behave differently from the JS tools.

### Connecting accounts (inside Lumina Code)

- `/folder`: choose the project folder. File tools are confined to it unless you approve otherwise.
- `/github login`: paste a fine-grained personal access token.
- `/google setup`, then `/google login`: needs your own Google Cloud OAuth client of type **Desktop app**, with the Gmail, Drive, Docs, Sheets and Calendar APIs enabled and yourself added as a test user.
- `/permissions ask|edits|auto` or **Shift+Tab**.

Computer use on macOS needs `brew install cliclick` and Accessibility permission; on Linux it needs `xdotool`.
