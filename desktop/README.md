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

## Updates

Pushes to `main` publish a GitHub Release. The installed app (the `.exe`
installer) checks it at launch and every 5 minutes and downloads a newer
version in the background (`lib/updates.js`).

- **Settings → About → Updates** shows your version, a *Check for updates*
  button, the download's progress and *Restart to update* once it's ready.
  The same button appears as a banner at the bottom of the sidebar, and in
  the tray menu.
- While the window is open, Lumina waits for that button (quitting also
  installs it). While it's only in the tray, it restarts into the update by
  itself once no command, reply or phone task is running.
- The `.zip` build can't replace itself: it still checks for new versions
  and its button opens the releases page to download the installer.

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

## Background mode: work sent from your phone

Lumina can keep running in the tray (menu bar on a Mac) and take Lumina Code
tasks sent from the web, the iPhone app's browser or another computer.

1. Run `supabase/migrations/20261212000000_lumina_remote.sql` once in
   Supabase → SQL Editor (tables `lumina_devices`, `lumina_remote_tasks`,
   `lumina_remote_events`, all owner-only under Row Level Security).
2. In the desktop app: Settings → Background & remote → turn on
   **Take work from my phone** and **Add a folder**. Work can only run in the
   folders listed there.
3. On the web, in the Code tab, click **Runs on** under the message box and
   pick the computer and folder. Prompts then run on that computer; edits and
   commands still ask first, and the question shows on the page that sent the
   task (Yes / Yes for this task / No). Stop ends the work on the computer.

Without a window, the same thing runs in a terminal:

```bash
lumina folders add .     # allow this folder
lumina serve             # take work until Ctrl+C
```

How it works (`lib/remote/`): the computer polls Supabase every few seconds
with the signed-in user's own token (`relay.js`), claims a queued task, looks
the folder up in its own list (`folders.js`, kept in `remote.json` in the app's
data folder or `~/.lumina/remote.json`), and runs the agent loop locally
(`agent.js`): only file, search, shell and web-fetch tools, nothing outside the
folder (symlinks included), no screen control and no GitHub/Google calls.
Follow-ups continue the same conversation, which stays on the computer.
Settings: **Keep running when I close the window** (on by default) and
**Start Lumina when I sign in** (off by default, adds a login item with
`--background`).

Anyone signed in to your Lumina account can send work to a computer that has
this on, so it is only as safe as that account. Tests: `test/remote-agent.test.js`
(rules and a full task against a fake relay) and `test/remote-rls.test.js`
(the database rules, against a throwaway Postgres when one is installed).
