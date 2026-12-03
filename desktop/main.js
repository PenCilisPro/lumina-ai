/* Lumina desktop — main process.
   - Serves the Lumina UI that ships inside the app (web/) on lumina://app/.
     Only /api/* requests leave the machine: they go to the Lumina backend,
     which holds the model keys and checks the signed-in account.
   - Runs Lumina Code's tools (lib/tools.js) for the renderer over IPC.  */
"use strict";

const { app, BrowserWindow, protocol, net, ipcMain, dialog, shell, Menu, nativeTheme } = require("electron");
const path = require("path");
const fs = require("fs");

const tools = require("./lib/tools");
const secrets = require("./lib/secrets");
const google = require("./lib/google");
const mcp = require("./lib/mcp");
const skills = require("./lib/skills");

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
   at launch and every 4 hours, downloads a newer version in the
   background, and installs it when Lumina restarts. Development runs
   (npm start) and macOS (needs a signed app) skip this.             */
function setupUpdates() {
  if (!app.isPackaged || process.platform === "darwin" || process.env.LUMINA_NO_UPDATES) return;
  let autoUpdater;
  try { autoUpdater = require("electron-updater").autoUpdater; } catch (e) { return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  let asked = false;
  autoUpdater.on("update-downloaded", function (info) {
    if (asked || !win) return;
    asked = true;
    dialog.showMessageBox(win, {
      type: "info",
      title: "Update ready",
      message: "Lumina " + info.version + " is ready to install.",
      detail: "Restart Lumina to finish updating. If you choose Later, it updates the next time you close Lumina.",
      buttons: ["Restart now", "Later"],
      defaultId: 0,
      cancelId: 1
    }).then(function (r) {
      if (r.response === 0) { tools.cancelAll(); autoUpdater.quitAndInstall(true, true); }
    });
  });
  autoUpdater.on("error", function (e) { console.warn("[lumina] update check failed: " + (e && e.message || e)); });
  function check() { autoUpdater.checkForUpdates().catch(function () { /* offline: try later */ }); }
  setTimeout(check, 8000);
  setInterval(check, 4 * 60 * 60 * 1000);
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
      /* the floating Settings panel is an iframe of the bundled app and
         needs window.luminaDesktop too; IPC still only answers frames
         on lumina://app (fromApp)                                   */
      nodeIntegrationInSubFrames: true,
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

  win.loadURL(ORIGIN + "/index.html");
  win.on("closed", function () { win = null; });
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

let cwd = null;

on("desktop:info", function () {
  return {
    platform: process.platform,
    version: app.getVersion(),
    cwd: cwd,
    shell: tools.shellName(),
    home: app.getPath("home"),
    github: !!secrets.get("github_token"),
    google: google.status(),
    mcp: mcp.list(),
    skills: skills.list(cwd)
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

on("desktop:secretSet", function (e, key, value) {
  if (["github_token", "google_client_id", "google_client_secret"].indexOf(key) < 0) throw new Error("Unknown setting");
  secrets.set(key, value ? String(value).trim() : "");
  mcp.secretChanged(key);
  return true;
});
on("desktop:githubCheck", function () { return tools.githubWhoAmI(); });
on("desktop:googleConnect", function () { return google.connect(); });
on("desktop:googleDisconnect", function () { google.disconnect(); return true; });
/* MCP servers */
on("desktop:mcpList", function () { return mcp.list(); });
on("desktop:mcpPresets", function () { return mcp.presets(); });
on("desktop:mcpAdd", function (e, o) { return mcp.add(o || {}); });
on("desktop:mcpRemove", function (e, name) { return mcp.remove(String(name || "")); });
on("desktop:mcpRestart", function (e, name) { return mcp.restart(String(name || "")); });
on("desktop:mcpToken", function (e, name, token) { mcp.setToken(String(name || ""), token); return mcp.restart(String(name || "")); });

/* skills */
on("desktop:skillsList", function (e, withBody) { return skills.list(cwd, !!withBody); });
on("desktop:skillsInstall", function (e, src, all) { return skills.install(src, !!all); });
on("desktop:skillsInstallText", function (e, text, name) { return skills.installText(String(text || ""), String(name || "")); });
on("desktop:skillsRemove", function (e, name) { return skills.remove(cwd, String(name || "")); });
on("desktop:skillsOpenFolder", function () { return shell.openPath(skills.dir()); });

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
    skills.init(app.getPath("userData"));
    mcp.init(app.getPath("userData"));
    mcp.startAll();
    protocol.handle("lumina", handle);
    Menu.setApplicationMenu(process.platform === "darwin" ? Menu.buildFromTemplate([
      { role: "appMenu" }, { role: "editMenu" }, { role: "viewMenu" }, { role: "windowMenu" }
    ]) : null);
    createWindow();
    setupUpdates();
    app.on("activate", function () { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });
  app.on("will-quit", function () { mcp.stopAll(); });
  app.on("window-all-closed", function () { tools.cancelAll(); if (process.platform !== "darwin") app.quit(); });
}

