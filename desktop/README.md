# Lumina for the desktop

An Electron app that ships the Lumina UI inside it (it does not load the
website) and turns **Lumina Code** into an agent that works on your computer.

- `main.js`: window, the `lumina://app/` scheme that serves the bundled UI from
  `web/`, and the IPC the UI uses. Only `/api/*` goes to the Lumina backend
  (`LUMINA_BACKEND`, default `https://lumina-ai-sooty-nine.vercel.app`), which
  holds the model keys and checks your account.
- `preload.js`: exposes `window.luminaDesktop` to the UI.
- `lib/tools.js`: read/write/edit files, list, glob, grep, shell (Git Bash if
  installed, otherwise PowerShell, on Windows), web fetch and the GitHub API.
- `lib/google.js`: Google Workspace sign-in (OAuth loopback + PKCE) and API calls.
- `lib/computer.js`: screenshots, mouse and keyboard.
- `lib/secrets.js`: tokens, encrypted with the OS keychain (DPAPI on Windows).
- `../js/agent.js`: the agent loop, tool-call format, approval prompts and
  permission modes (runs in the UI; inactive on the website).

## Run and build

```bash
cd desktop
npm install
npm start          # builds the web UI into web/ and opens the app
npm run dist:win   # Windows installer + zip in out/ (best run on Windows)
```

Building the installer needs Windows (or Wine on Linux for the zip only). The
`Desktop app` GitHub Actions workflow builds it on `windows-latest`; download
the `Lumina-Windows` artifact from the run.

## Connecting accounts (inside Lumina Code)

- `/folder`: choose the project folder. File tools are confined to it unless
  you approve otherwise.
- `/github login`: paste a fine-grained personal access token.
- `/google setup`, then `/google login`: needs your own Google Cloud OAuth
  client of type **Desktop app**, with the Gmail, Drive, Docs, Sheets and
  Calendar APIs enabled and yourself added as a test user.
- `/permissions ask|edits|auto` or **Shift+Tab**.

Computer use on macOS needs `brew install cliclick` and Accessibility
permission; on Linux it needs `xdotool`.
