/* Lumina desktop — main process.
   - Serves the Lumina UI that ships inside the app (web/) on lumina://app/.
     Only /api/* requests leave the machine: they go to the Lumina backend,
     which holds the model keys and checks the signed-in account.
   - Runs Lumina Code's tools (lib/tools.js) for the renderer over IPC.  */
"use strict";

const { app, BrowserWindow, protocol, net, ipcMain, dialog, shell, Menu, nativeTheme, globalShortcut } = require("electron");
const path = require("path");
const fs = require("fs");

const tools = require("./lib/tools");
const secrets = require("./lib/secrets");
const google = require("./lib/google");
const cursor = require("./lib/cursor");
const computer = require("./lib/computer");
const oauth = require("./lib/oauth");

const BACKEND = (process.env.LUMINA_BACKEND || "https://lumina-ai-sooty-nine.vercel.app").replace(/\/+$/, "");
const WEB = path.join(__dirname, "web");
const ORIGIN = "lumina://app";

protocol.registerSchemesAsPrivileged([{
  scheme: "lumina",
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
}]);

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".woff2": "font/woff2", ".txt": "text/plain"
};

async function handle(req) {
  const u = new URL(req.url);
  if (u.host !== "app") return new Response("Not found", { status: 404 });

  if (u.pathname.startsWith("/api/")) {
    const headers = {};
    req.headers.forEach(function (v, k) {
      if (["authorization", "content-type", "accept"].indexOf(k) >= 0) headers[k] = v;
    });
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    try {
      return await net.fetch(BACKEND + u.pathname + u.search, {
        method: req.method,
        headers: headers,
        body: hasBody ? Buffer.from(await req.arrayBuffer()) : undefined
      });
    } catch (e) {
      return new Response(JSON.stringify({ error: { message: "Could not reach Lumina: " + e.message } }), {
        status: 502, headers: { "Content-Type": "application/json" }
      });
    }
  }

  let rel = decodeURIComponent(u.pathname);
  if (rel === "/" || rel === "") rel = "/index.html";
  const file = path.normalize(path.join(WEB, rel));
  if (file !== WEB && !file.startsWith(WEB + path.sep)) return new Response("Forbidden", { status: 403 });
  try {
    const data = await fs.promises.readFile(file);
    return new Response(data, { headers: { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream" } });
  } catch (e) {
    return new Response("Not found", { status: 404 });
  }
}

let win = null;

/* ---------------- automatic updates ----------------
   The installed app checks GitHub Releases (package.json build.publish)
   at launch and every 5 minutes, downloads a newer version in the
   background, and restarts into it as soon as no command is running.
   There is no prompt. Development runs (npm start), macOS (needs a
   signed app) and the .zip build skip this.                         */
const UPDATE_CHECK_MS = 5 * 60 * 1000;

function setupUpdates() {
  if (!app.isPackaged || process.platform === "darwin" || process.env.LUMINA_NO_UPDATES) return;
  let autoUpdater;
  try { autoUpdater = require("electron-updater").autoUpdater; } catch (e) { return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  let installing = false;
  autoUpdater.on("update-downloaded", function () {
    if (installing) return;
    installing = true;
    /* never cut off work: wait until no command is running and no reply is streaming
       (chat, bot and code all mark their composer with a .generating class) */
    (async function tryInstall() {
      let replying = false;
      try { replying = !!(win && await win.webContents.executeJavaScript("!!document.querySelector('.generating')")); } catch (e) { /* page not ready: treat as idle */ }
      if (tools.busy() || replying) return setTimeout(tryInstall, 5000);
      tools.cancelAll();
      cursor.hide();
      autoUpdater.quitAndInstall(true, true);
    })();
  });
  autoUpdater.on("error", function (e) { console.warn("[lumina] update check failed: " + (e && e.message || e)); });
  function check() { autoUpdater.checkForUpdates().catch(function () { /* offline: try later */ }); }
  setTimeout(check, 3000);
  setInterval(check, UPDATE_CHECK_MS);
}

function createWindow() {
  nativeTheme.themeSource = "dark";
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 760,
    minHeight: 520,
    title: "Lumina",
    backgroundColor: "#131316",
    autoHideMenuBar: true,
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true
    }
  });
  win.webContents.setUserAgent(win.webContents.getUserAgent() + " LuminaDesktop/" + app.getVersion());

  /* the window only ever shows the bundled app; links open in the browser */
  win.webContents.setWindowOpenHandler(function (d) {
    if (/^https?:/i.test(d.url)) shell.openExternal(d.url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", function (e, url) {
    if (!url.startsWith(ORIGIN + "/")) {
      e.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });
  win.webContents.session.setPermissionRequestHandler(function (wc, perm, cb) {
    cb(["clipboard-sanitized-write", "clipboard-read", "notifications", "media"].indexOf(perm) >= 0);
  });

  win.loadURL(ORIGIN + "/index.html" + (argCwd(process.argv) ? "?view=code" : "")); /* started by `lumina`: open Lumina Code */
  win.on("closed", function () { win = null; cursor.hide(); });
}

/* ---------------- IPC: everything the renderer may ask for ----------------
   Only the bundled UI (lumina://app) can call these. The renderer asks
   the user before any call that writes, runs or acts (see js/agent.js);
   this side still confines relative paths to the chosen folder.        */

function fromApp(e) {
  try { return new URL(e.senderFrame.url).origin === ORIGIN || e.senderFrame.url.startsWith(ORIGIN + "/"); }
  catch (err) { return false; }
}

function on(name, fn) {
  ipcMain.handle(name, async function (e) {
    if (!fromApp(e)) throw new Error("Not allowed");
    const args = Array.prototype.slice.call(arguments, 1);
    return fn.apply(null, [e].concat(args));
  });
}

/* `lumina` in a terminal (build/bin/lumina.cmd) passes the folder it was typed in */
function argCwd(argv) {
  const a = (argv || []).find(function (x) { return x.indexOf("--cwd=") === 0; });
  if (!a) return null;
  const d = a.slice(6).replace(/"/g, "");
  try { return fs.statSync(d).isDirectory() ? path.resolve(d) : null; } catch (e) { return null; }
}

let cwd = argCwd(process.argv);

on("desktop:info", function () {
  return {
    platform: process.platform,
    version: app.getVersion(),
    cwd: cwd,
    shell: tools.shellName(),
    home: app.getPath("home"),
    github: !!secrets.get("github_token"),
    google: google.status()
  };
});

on("desktop:pickFolder", async function () {
  const r = await dialog.showOpenDialog(win, { title: "Choose a folder for Lumina Code", properties: ["openDirectory", "createDirectory"] });
  if (r.canceled || !r.filePaths.length) return null;
  cwd = r.filePaths[0];
  return cwd;
});

on("desktop:setCwd", function (e, dir) {
  const d = path.resolve(cwd || app.getPath("home"), String(dir || ""));
  if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) throw new Error("Not a folder: " + d);
  cwd = d;
  return cwd;
});

on("desktop:describe", function (e, call) { return tools.describe(call, cwd); });
on("desktop:run", function (e, id, call) { return tools.run(id, call, { cwd: cwd, win: win }); });
on("desktop:cancel", function (e, id) { tools.cancel(id); return true; });

/* Computer use: Lumina steps out of the way (so screenshots show the real
   desktop), the neon edge glow goes up, and everything comes back when the
   task ends or a question needs answering. */
let minimizedForComputer = false;
function endComputer() {
  try { globalShortcut.unregister("Escape"); } catch (e) { /* ignore */ }
  try { if (win && !win.isDestroyed()) win.webContents.setBackgroundThrottling(true); } catch (e) { /* ignore */ }
  computer.stop();
  if (minimizedForComputer && win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
  minimizedForComputer = false;
}
on("desktop:computerBegin", async function () {
  await computer.start();
  /* a minimized window is throttled: keep the agent loop running at full speed */
  try { if (win && !win.isDestroyed()) win.webContents.setBackgroundThrottling(false); } catch (e) { /* ignore */ }
  /* Lumina is out of sight, so Esc (anywhere) stops the task and brings it back */
  try {
    if (!globalShortcut.isRegistered("Escape")) {
      globalShortcut.register("Escape", function () {
        if (computer.isActing()) return;   /* the model pressing Esc itself */
        tools.cancelAll();
        endComputer();
        if (win && !win.isDestroyed()) win.webContents.send("desktop:computerStop");
      });
    }
  } catch (e) { /* no shortcut: the task can still be stopped from the window */ }
  if (win && !win.isMinimized()) {
    win.minimize();
    minimizedForComputer = true;
    await new Promise(function (r) { setTimeout(r, 600); });   /* let the minimize animation finish */
  }
  return true;
});
on("desktop:computerEnd", function () { endComputer(); return true; });

on("desktop:secretSet", function (e, key, value) {
  if (["github_token", "google_client_id", "google_client_secret"].indexOf(key) < 0) throw new Error("Unknown setting");
  secrets.set(key, value ? String(value).trim() : "");
  return true;
});
on("desktop:githubCheck", function () { return tools.githubWhoAmI(); });
on("desktop:googleConnect", function () { return google.connect(); });
on("desktop:googleDisconnect", function () { google.disconnect(); return true; });

/* "Continue with Google" for the Lumina account (lib/oauth.js) */
on("desktop:authRedirectUrl", function () { return oauth.redirectUrl(); });
on("desktop:authGoogle", function (e, authUrl) {
  return oauth.signIn(authUrl, function () {
    if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
});
on("desktop:authCancel", function () { oauth.cancel(); return true; });
on("desktop:openPath", function (e, p) {
  const full = path.resolve(cwd || app.getPath("home"), String(p || "."));
  return shell.openPath(full);
});

/* one instance: a second launch focuses the open window */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", function () {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(function () {
    secrets.init(app.getPath("userData"));
    google.init(app.getPath("userData"));
    protocol.handle("lumina", handle);
    Menu.setApplicationMenu(process.platform === "darwin" ? Menu.buildFromTemplate([
      { role: "appMenu" }, { role: "editMenu" }, { role: "viewMenu" }, { role: "windowMenu" }
    ]) : null);
    createWindow();
    setupUpdates();
    app.on("activate", function () { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });
  app.on("will-quit", function () { try { globalShortcut.unregisterAll(); } catch (e) { /* ignore */ } });
  app.on("window-all-closed", function () { oauth.cancel(); tools.cancelAll(); cursor.hide(); if (process.platform !== "darwin") app.quit(); });
}

