/* Lumina desktop — main process.
   - Serves the Lumina UI that ships inside the app (web/) on lumina://app/.
     Only /api/* requests leave the machine: they go to the Lumina backend,
     which holds the model keys and checks the signed-in account.
   - Runs Lumina Code's tools (lib/tools.js) for the renderer over IPC.
   - Background mode (lib/remote): stays in the tray when the window closes
     and takes Lumina Code work sent from the phone or the web, in the
     folders listed in Settings → Background & remote.                  */
"use strict";

const { app, BrowserWindow, protocol, net, ipcMain, dialog, shell, Menu, Tray, nativeImage, nativeTheme, globalShortcut, Notification, utilityProcess } = require("electron");
const path = require("path");
const fs = require("fs");

const tools = require("./lib/tools");
const secrets = require("./lib/secrets");
const google = require("./lib/google");
const cursor = require("./lib/cursor");
const computer = require("./lib/computer");
const oauth = require("./lib/oauth");
const remote = require("./lib/remote");
const updatesLib = require("./lib/updates");
const errors = require("./lib/errors");
const { createVoice } = require("./lib/voice");

const BACKEND = (process.env.LUMINA_BACKEND || "https://lumina-ai-sooty-nine.vercel.app").replace(/\/+$/, "");
const WEB = path.join(__dirname, "web");
const ORIGIN = "lumina://app";
const TRANSFORMERS = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.0.2/dist/";

protocol.registerSchemesAsPrivileged([{
  scheme: "lumina",
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
}]);

/* The on-device speech model (js/whisper.js) may use several processor cores,
   which needs memory shared between workers. Only the bundled app runs here. */
app.commandLine.appendSwitch("enable-features", "SharedArrayBuffer");

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
  ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".woff2": "font/woff2", ".txt": "text/plain"
};

async function handle(req) {
  const u = new URL(req.url);
  if (u.host !== "app") return new Response("Not found", { status: 404 });

  if (u.pathname.startsWith("/api/")) {
    const headers = {};
    req.headers.forEach(function (v, k) {
      if (["authorization", "content-type", "accept", "x-lumina-packed"].indexOf(k) >= 0) headers[k] = v;
    });
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    try {
      return await net.fetch(BACKEND + u.pathname + u.search, {
        method: req.method,
        headers: headers,
        body: hasBody ? Buffer.from(await req.arrayBuffer()) : undefined
      });
    } catch (e) {
      /* being offline isn't a fault: the page keeps the message and sends it later */
      if (net.isOnline()) errors.report({ kind: "BackendUnreachable", message: "Could not reach Lumina: " + e.message, place: "api " + u.pathname });
      return new Response(JSON.stringify({ error: { message: "Could not reach Lumina: " + e.message, code: "unreachable" } }), {
        status: 502, headers: { "Content-Type": "application/json" }
      });
    }
  }

  /* the speech library (js/whisper.js), one fixed version. Its threads only
     start from an address of the app's own. */
  const lib = /^\/lib\/transformers\/([\w.-]+\.m?js)$/.exec(u.pathname);
  if (lib) {
    try {
      const r = await net.fetch(TRANSFORMERS + lib[1]);
      if (!r.ok) throw new Error(String(r.status));
      return new Response(r.body, { headers: { "Content-Type": MIME[".js"], "Cache-Control": "public, max-age=31536000, immutable" } });
    } catch (e) { return new Response("", { status: 502 }); }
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
let tray = null;
let service = null;
let quitting = false;
/* launched at sign-in (Settings → Start at login): no window until asked */
const BACKGROUND_LAUNCH = process.argv.indexOf("--background") >= 0;

/* ---------------- updates ----------------
   lib/updates.js: checks GitHub Releases at launch and every 5 minutes and
   downloads a newer version in the background. With the window open it
   waits for "Restart to update" (Settings → About, the corner button or
   the tray menu); with only the tray it restarts into the update once
   nothing is running. The .zip build, macOS and non-AppImage Linux get a
   "Download" button instead. LUMINA_NO_UPDATES turns it all off.      */
let updates = null;

function setupUpdates() {
  if (process.env.LUMINA_NO_UPDATES) return;
  const kind = updatesLib.installKind({
    isPackaged: app.isPackaged,
    platform: process.platform,
    /* the NSIS installer leaves "Uninstall Lumina.exe" beside Lumina.exe; the .zip doesn't */
    hasUninstaller: fs.existsSync(path.join(path.dirname(process.execPath), "Uninstall " + app.getName() + ".exe")),
    appImage: !!process.env.APPIMAGE
  });
  let autoUpdater = null;
  if (kind === "auto") {
    try { autoUpdater = require("electron-updater").autoUpdater; } catch (e) { return; }
  }
  updates = updatesLib.createUpdates({
    version: app.getVersion(),
    kind: autoUpdater || kind !== "auto" ? kind : "manual",
    autoUpdater: autoUpdater,
    fetchText: async function (url) {
      const r = await net.fetch(url, { headers: { "User-Agent": "LuminaDesktop/" + app.getVersion() } });
      if (!r.ok) throw new Error("GitHub answered " + r.status + ".");
      return r.text();
    },
    openUrl: function (url) { shell.openExternal(url); },
    /* never cut off work: a command running, a phone task, or a reply
       streaming (chat, bot and code mark their composer with .generating) */
    isBusy: async function () {
      if (tools.busy() || (service && service.busy())) return true;
      if (!win || win.isDestroyed()) return false;
      /* page not ready, crashed or stuck: idle, or a frozen window could never be updated away */
      return Promise.race([
        win.webContents.executeJavaScript("!!document.querySelector('.generating')").then(Boolean, function () { return false; }),
        new Promise(function (r) { setTimeout(r, 3000, false); })
      ]);
    },
    isWindowOpen: function () { return !!(win && !win.isDestroyed() && win.isVisible()); },
    beforeInstall: function () { quitting = true; tools.cancelAll(); cursor.hide(); dropStuckPage(); },
    onChange: function (st) {
      if (win && !win.isDestroyed()) win.webContents.send("update:status", st);
      updateTray();
    }
  });
  updates.start();
}

function createWindow(hidden) {
  nativeTheme.themeSource = "dark";
  win = new BrowserWindow({
    show: !hidden,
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
  /* plugin side panels (js/plugins.js) are sealed srcdoc iframes: no frame
     inside the app may load anything else, so a panel can't send what it
     sees to a website by navigating itself there */
  win.webContents.on("will-frame-navigate", function (e) {
    if (e.isMainFrame) return;
    const url = String(e.url || "");
    if (url === "about:srcdoc" || url === "about:blank" || url.startsWith(ORIGIN + "/")) return;
    e.preventDefault();
  });
  win.webContents.session.setPermissionRequestHandler(function (wc, perm, cb) {
    cb(["clipboard-sanitized-write", "clipboard-read", "notifications", "media"].indexOf(perm) >= 0);
  });

  win.loadURL(ORIGIN + "/index.html" + (argCwd(process.argv) ? "?view=code" : "")); /* started by `lumina`: open Lumina Code */
  /* with background mode, closing the window keeps Lumina in the tray. The
     page stays loaded (hidden) because it holds the sign-in the background
     agent uses. */
  win.on("close", function (e) {
    if (quitting || !keepInTray()) { dropStuckPage(); return; }
    e.preventDefault();
    win.hide();
    /* out of sight, so nothing may keep listening */
    if (stuck) dropStuckPage();
    else win.webContents.executeJavaScript("window.LM && LM.voice && LM.voice.hush && LM.voice.hush()").catch(function () { /* no page */ });
    if (process.platform === "darwin" && app.dock) app.dock.hide();
    if (updates) updates.windowHidden();      /* an update waiting: install once idle */
  });
  win.on("closed", function () { win = null; cursor.hide(); });

  /* A page that crashed, ran out of memory or was ended in Task Manager leaves
     an empty window: load it again, unless it keeps happening. */
  stuck = false;
  const wc = win.webContents, crashes = [];
  wc.on("render-process-gone", function (e, details) {
    stuck = false;
    if (quitting || details.reason === "clean-exit") return;
    const now = Date.now();
    crashes.push(now);
    if (crashes.filter(function (t) { return now - t < 60000; }).length > 3) return;
    setTimeout(function () { if (!wc.isDestroyed()) wc.loadURL(ORIGIN + "/index.html"); }, 300);
  });
  win.on("responsive", function () { stuck = false; });
  win.on("unresponsive", function () {
    if (stuck) return;
    stuck = true;
    errors.report({ kind: "WindowStuck", message: "the window stopped answering", place: "renderer" });
    if (!win || !win.isVisible()) return;
    dialog.showMessageBox({
      type: "warning", title: "Lumina", message: "Lumina isn't answering",
      detail: "You can wait, or reload the window. Your saved chats stay.",
      buttons: ["Wait", "Reload"], defaultId: 0, cancelId: 0
    }).then(function (r) { if (r.response === 1) dropStuckPage(); });
  });
}

/* ends a page that doesn't answer, which also frees its memory and the
   microphone. The window loads it again, unless Lumina is closing. */
let stuck = false;
function dropStuckPage() {
  if (stuck && win && !win.isDestroyed()) win.webContents.forcefullyCrashRenderer();
}

function showWindow() {
  if (!win || win.isDestroyed()) createWindow(false);
  if (process.platform === "darwin" && app.dock) app.dock.show();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/* ---------------- background mode ----------------
   app settings (userData/app-settings.json): tray (keep running when the
   window closes, default on) and loginStart (default off).             */
function appSettingsFile() { return path.join(app.getPath("userData"), "app-settings.json"); }
function appSettings() {
  try { return Object.assign({ tray: true, loginStart: false }, JSON.parse(fs.readFileSync(appSettingsFile(), "utf8"))); }
  catch (e) { return { tray: true, loginStart: false }; }
}
function saveAppSettings(patch) {
  const next = Object.assign(appSettings(), patch);
  fs.writeFileSync(appSettingsFile(), JSON.stringify(next, null, 2));
  return next;
}
function keepInTray() { return appSettings().tray && !!tray; }

function applyLoginStart(on) {
  if (process.platform === "linux") return false;      /* no login items API on Linux */
  try {
    app.setLoginItemSettings({ openAtLogin: !!on, openAsHidden: true, args: ["--background"] });
    return true;
  } catch (e) { return false; }
}

/* the background agent signs in as whoever is signed in to the (hidden) window */
async function accessToken() {
  if (!win || win.isDestroyed()) return "";
  try {
    return String(await win.webContents.executeJavaScript(
      "(window.LM && LM.auth && LM.auth.getSession ? LM.auth.getSession().then(function (s) { return s && s.access_token || ''; }) : '')"
    ) || "");
  } catch (e) { return ""; }
}

const STATE_TEXT = {
  off: "Background work is off",
  online: "Ready for work from your phone",
  working: "Working on a task from your phone",
  "signed-out": "Sign in to take work from your phone",
  error: "Background work stopped: see Settings"
};

function statusLine(st) {
  if (!st) return STATE_TEXT.off;
  if (st.state === "working" && st.waiting) return "Waiting for your OK on your phone";
  if (st.state === "working" && st.task) return "Working in " + st.task.folder;
  return STATE_TEXT[st.state] || STATE_TEXT.off;
}

let lastState = "";
function remoteChanged(st) {
  updateTray(st);
  if (win && !win.isDestroyed()) win.webContents.send("remote:status", st);
  /* a short note when a phone task starts while the window is hidden */
  if (st.state === "working" && lastState !== "working" && (!win || !win.isVisible()) && Notification.isSupported()) {
    try { new Notification({ title: "Lumina is working", body: (st.task && st.task.prompt) || "A task from your phone", silent: true }).show(); } catch (e) { /* ignore */ }
  }
  lastState = st.state;
}

function updateTray(st) {
  if (!tray) return;
  st = st || (service && service.status());
  const line = statusLine(st);
  tray.setToolTip("Lumina: " + line);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Lumina", click: showWindow },
    { type: "separator" },
    { label: line, enabled: false },
    { label: "Take work from my phone", type: "checkbox", checked: !!(st && st.enabled),
      click: function (item) { service.setEnabled(item.checked).then(updateTray); } },
    { label: "Background & remote settings…", click: function () { showWindow(); win.webContents.send("remote:openSettings"); } },
    { type: "separator" },
    updateTrayItem(),
    { type: "separator" },
    { label: "Quit Lumina", click: function () { quitting = true; app.quit(); } }
  ]));
}

/* tray: "Restart to update to 3.6.150" when one is ready, otherwise a check */
function updateTrayItem() {
  const u = updates && updates.status();
  if (!u) return { label: "Lumina " + app.getVersion(), enabled: false };
  if (u.state === "ready") return { label: "Restart to update to " + u.latest, click: function () { updates.install({ force: false }).then(function (r) { if (r.reason === "busy") { showWindow(); win.webContents.send("update:openSettings"); } }); } };
  if (u.state === "downloading") return { label: "Downloading Lumina " + u.latest + "… " + u.percent + "%", enabled: false };
  if (u.state === "available") return { label: "Download Lumina " + u.latest + "…", click: updates.openDownload };
  if (u.state === "checking") return { label: "Checking for updates…", enabled: false };
  return { label: "Check for updates", click: function () { updates.check(); } };
}

function createTray() {
  let img = nativeImage.createFromPath(path.join(__dirname, "build", "icon.png"));
  if (!img.isEmpty()) img = img.resize({ width: process.platform === "darwin" ? 18 : 16, height: process.platform === "darwin" ? 18 : 16 });
  try {
    tray = new Tray(img);
  } catch (e) { tray = null; return; }                  /* no tray on this desktop: the window just closes */
  tray.on("click", function () { if (process.platform !== "darwin") showWindow(); });
  tray.on("double-click", showWindow);
  updateTray();
}

function startRemote() {
  const sb = remote.readSupabase([path.join(WEB, "js", "supabase-config.js")]);
  if (!sb) { console.warn("[lumina] background mode off: no Supabase settings"); return; }
  service = remote.createService({
    configFile: path.join(app.getPath("userData"), "remote.json"),
    historyDir: path.join(app.getPath("userData"), "remote-tasks"),
    kind: "desktop",
    supabase: sb,
    backend: BACKEND,
    token: accessToken,
    tools: tools,
    log: function (m) { console.log("[lumina remote] " + m); },
    onChange: remoteChanged
  });
  service.start();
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

/* Lumina Bot: a file it made, as a PDF (js/bot-files.js) */
on("files:pdf", function (e, html) { return require("./lib/pdf").htmlToPdf(html); });
/* what the file tools can do here and not in a terminal */
tools.setHost({ trash: function (p) { return shell.trashItem(p); }, pdf: function (html) { return require("./lib/pdf").htmlToPdf(html); } });

/* Lumina Bot: jobs with files on this computer (js/bot-work.js), in the
   folders allowed in Settings → Background & remote */
let work = null;
function works() {
  if (!work) work = require("./lib/remote/local").createLocal({
    configFile: path.join(app.getPath("userData"), "remote.json"), historyDir: path.join(app.getPath("userData"), "bot-work"),
    tools: tools, backend: BACKEND, token: accessToken,
    emit: function (id, ev) { if (win && !win.isDestroyed()) win.webContents.send("work:event", id, ev); },
    log: function (m) { console.log("[lumina bot work] " + m); }
  });
  return work;
}
on("work:folders", function () { return works().folders(); });
on("work:addFolder", async function () {
  if (!service) throw new Error("This build can't work in folders.");
  const r = await dialog.showOpenDialog(win, { title: "Pick a folder Lumina may work in", properties: ["openDirectory"] });
  if (r.canceled || !r.filePaths.length) return null;
  const f = service.addFolder(r.filePaths[0]);
  return { id: f.id, name: f.name, path: f.path };
});
on("work:start", function (e, q) { return works().start(q); });
on("work:events", function (e, id) { return works().events(String(id || "")); });
on("work:answer", function (e, id, askId, choice) { return works().answer(String(id || ""), askId, choice); });
on("work:stop", function (e, id) { return works().stop(String(id || "")); });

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
/* Settings → Background & remote */
on("remote:status", function () {
  const a = appSettings();
  return Object.assign({}, service ? service.status() : { state: "off", enabled: false, folders: [] }, {
    available: !!service, tray: a.tray, trayAvailable: !!tray, loginStart: a.loginStart,
    loginStartAvailable: process.platform !== "linux", line: statusLine(service && service.status())
  });
});
on("remote:setEnabled", async function (e, onOff) { if (!service) throw new Error("Background mode isn't available in this build."); const st = await service.setEnabled(!!onOff); updateTray(st); return st; });
on("remote:addFolder", async function () {
  if (!service) throw new Error("Background mode isn't available in this build.");
  const r = await dialog.showOpenDialog(win, { title: "Allow Lumina to work in a folder from your phone", properties: ["openDirectory"] });
  if (r.canceled || !r.filePaths.length) return null;
  return service.addFolder(r.filePaths[0]);
});
on("remote:removeFolder", function (e, id) { return service ? service.removeFolder(String(id || "")) : false; });
on("remote:setName", function (e, name) { return service ? service.setName(name) : null; });
on("remote:forget", async function () { const st = service ? await service.forget() : null; updateTray(st); return st; });
on("remote:setTray", function (e, onOff) { return saveAppSettings({ tray: !!onOff }); });
on("remote:setLoginStart", function (e, onOff) {
  const ok = applyLoginStart(!!onOff);
  if (!ok) throw new Error("Start at login isn't available on this system.");
  return saveAppSettings({ loginStart: !!onOff });
});

/* Settings → About → Updates, and the corner button (js/updates.js) */
const NO_UPDATES = { version: app.getVersion(), kind: "off", state: "idle", latest: "", percent: 0, checkedAt: 0, error: "", downloadUrl: updatesLib.RELEASES_PAGE };
on("update:status", function () { return updates ? updates.status() : NO_UPDATES; });
on("update:check", function () { return updates ? updates.check() : NO_UPDATES; });
on("update:install", function (e, opts) { return updates ? updates.install({ force: !!(opts && opts.force) }) : { ok: false, reason: "not-ready" }; });
on("update:download", function () { if (updates) return updates.openDownload(); shell.openExternal(updatesLib.RELEASES_PAGE); return true; });

/* a chat reply finished while the window was in the tray or minimized */
const notes = new Set();                                /* kept, or the click is lost to garbage collection */
on("desktop:replyDone", function (e, o) {
  if (!o || !Notification.isSupported() || (win && !win.isDestroyed() && win.isVisible() && !win.isMinimized())) return false;
  const body = o.ok === false ? "Lumina couldn't finish this reply. Open the chat to try again."
    : String(o.body || "").replace(/```[\s\S]*?(```|$)/g, " [code] ").replace(/[#*_`>|]+/g, "").replace(/\s+/g, " ").trim().slice(0, 180) || "Your reply is ready.";
  const n = new Notification({ title: String(o.title || "Lumina").slice(0, 80), body: body });
  notes.add(n);
  n.on("close", function () { notes.delete(n); });
  n.on("click", function () {
    notes.delete(n);
    showWindow();
    win.webContents.send("desktop:openChat", String(o.conversation || ""));
  });
  n.show();
  return true;
});

on("desktop:openPath", function (e, p) {
  const full = path.resolve(cwd || app.getPath("home"), String(p || "."));
  return shell.openPath(full);
});

/* Lumina Bot: an event you clicked Add on, opened in the calendar app to save.
   Only a calendar file is written, under a name chosen here. */
on("desktop:openEvent", async function (e, text) {
  text = String(text || "");
  if (text.length > 20000 || !/^BEGIN:VCALENDAR\r\n[\s\S]*END:VCALENDAR\r\n$/.test(text)) throw new Error("Not a calendar event");
  const dir = fs.mkdtempSync(path.join(app.getPath("temp"), "lumina-event-"));
  const file = path.join(dir, "event.ics");
  fs.writeFileSync(file, text);
  const err = await shell.openPath(file);
  if (err) throw new Error(err);
  return true;
});
/* a click on one of the bot's notifications brings the window back from the tray */
on("desktop:show", function () { showWindow(); return true; });

/* Lumina's own voice (lib/voice): made in a process of its own, played by the page */
let voice = null;
function ownVoice() {
  if (!voice) voice = createVoice({
    dir: path.join(app.getPath("userData"), "voices"),
    restMs: +process.env.LUMINA_VOICE_REST_MS || 0,
    fork: function () { return utilityProcess.fork(path.join(__dirname, "lib", "voice", "host.js"), [], { serviceName: "Lumina voice" }); },
    fetch: function (url) { return net.fetch(url); },
    send: function (channel, value) { if (win && !win.isDestroyed()) win.webContents.send(channel, value); },
    log: function (e, place) { errors.report({ kind: "Voice", message: e.message, place: place }); }
  });
  return voice;
}
on("voice:status", function () { return ownVoice().status(); });
on("voice:prepare", function (e, lang) { return ownVoice().prepare(lang === "th" ? "th" : "en"); });
on("voice:warm", function (e, lang, extra) { return ownVoice().warm(lang === "th" ? "th" : "en", extra); });
on("voice:say", function (e, line) { return ownVoice().say(line || {}); });
on("voice:skip", function (e, id) { ownVoice().skip(id); return true; });

/* error tracking: main-process exceptions and crashed processes (lib/errors.js) */
errors.install(app);

/* one instance: a second launch focuses the open window */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", function (e, argv) {
    if (argv.indexOf("--background") >= 0) return;     /* already running */
    showWindow();
  });
  /* Windows shows a page's notifications (Lumina Bot's reminders) only for a named app; same id as the installer's */
  if (process.platform === "win32") app.setAppUserModelId("ai.lumina.desktop");
  app.whenReady().then(function () {
    secrets.init(app.getPath("userData"));
    google.init(app.getPath("userData"));
    protocol.handle("lumina", handle);
    Menu.setApplicationMenu(process.platform === "darwin" ? Menu.buildFromTemplate([
      { role: "appMenu" }, { role: "editMenu" }, { role: "viewMenu" }, { role: "windowMenu" }
    ]) : null);
    createTray();
    createWindow(BACKGROUND_LAUNCH);
    if (BACKGROUND_LAUNCH && process.platform === "darwin" && app.dock) app.dock.hide();
    /* keep the login item in step with the setting (e.g. after a reinstall) */
    if (appSettings().loginStart) applyLoginStart(true);
    startRemote();
    setupUpdates();
    app.on("activate", showWindow);
  });
  app.on("before-quit", function () { quitting = true; dropStuckPage(); if (voice) voice.stop(); if (service) service.stop(); });
  app.on("before-quit-for-update", function () { quitting = true; });   /* electron-updater */
  app.on("will-quit", function () { try { globalShortcut.unregisterAll(); } catch (e) { /* ignore */ } });
  app.on("window-all-closed", function () { oauth.cancel(); tools.cancelAll(); cursor.hide(); if (process.platform !== "darwin") app.quit(); });
}

