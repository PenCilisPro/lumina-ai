#!/usr/bin/env node
/* Screenshots of "Runs on: my computer" (js/remote.js) and Settings →
   Background & remote (js/computer-settings.js), for review. Run by
   .github/workflows/remote-screenshots.yml with the runner's Chrome:

     node tools/remote-shots.js <out-dir>

   Serves a copy of the site with Supabase switched off, then fakes the
   signed-in Supabase client and the desktop bridge in the page, so no
   account or database is touched.                                     */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { chromium } = require("playwright-core");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.resolve(process.argv[2] || "shots");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2" };

function serve() {
  const server = http.createServer(function (req, res) {
    let rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (rel === "/") rel = "/index.html";
    if (rel === "/sw.js") { res.writeHead(404); res.end(); return; }
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    let body;
    try { body = fs.readFileSync(file); } catch (e) { res.writeHead(404); res.end(); return; }
    if (rel === "/js/supabase-config.js") body = Buffer.from(String(body).replace(/url:\s*"[^"]*"/, 'url: ""').replace(/anonKey:\s*"[^"]*"/, 'anonKey: ""'));
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(body);
  });
  return new Promise(function (r) { server.listen(0, "127.0.0.1", function () { r(server); }); });
}

/* runs in the page: a pretend Supabase client with two computers and a task */
function fakeSupabase() {
  const now = Date.now();
  const devices = [
    { id: "d1", name: "PenCil's PC", kind: "desktop", platform: "win32", accepting: true, last_seen: new Date(now - 4000).toISOString(),
      folders: [{ id: "f1", name: "lumina-ai", path: "C:\\Users\\pencil\\dev\\lumina-ai" }, { id: "f2", name: "portfolio", path: "C:\\Users\\pencil\\dev\\portfolio" }] },
    { id: "d2", name: "MacBook Air (terminal)", kind: "cli", platform: "darwin", accepting: true, last_seen: new Date(now - 3 * 3600e3).toISOString(),
      folders: [{ id: "f3", name: "notes", path: "/Users/pencil/notes" }] }
  ];
  const events = [];
  let id = 0;
  function ev(kind, data) { events.push({ id: ++id, task_id: "t1", kind: kind, data: data }); }
  window.__remoteScript = function () {
    ev("text", { delta: "I'll find where the footer year is set and update it." });
    ev("tool", { id: "a", label: "Search for ©", status: "done", summary: "2 matches", output: "landing.html:412  © 2025 Lumina\nindex.html:88  © 2025 Lumina" });
    ev("tool", { id: "b", label: "Edit landing.html", status: "running" });
    ev("ask", { askId: "k1", risk: "edit", title: "Edit file", detail: "C:\\Users\\pencil\\dev\\lumina-ai\\landing.html", preview: "- <footer>© 2025 Lumina</footer>\n+ <footer>© 2026 Lumina</footer>" });
  };
  function builder(table) {
    const q = { table: table, op: "select", filters: {} };
    const b = {
      select: function () { return b; }, order: function () { return b; }, limit: function () { return b; },
      eq: function (k, v) { q.filters[k] = v; return b; }, gt: function (k, v) { q.filters.gt = v; return b; }, in: function () { return b; },
      insert: function (row) { q.op = "insert"; q.row = row; return b; }, delete: function () { q.op = "delete"; return b; },
      single: function () { return b; }, maybeSingle: function () { q.one = true; return b; },
      then: function (ok, bad) { return Promise.resolve(run(q)).then(ok, bad); }
    };
    return b;
  }
  function run(q) {
    if (q.table === "lumina_devices") return { data: devices, error: null };
    if (q.table === "lumina_remote_tasks" && q.op === "insert") return { data: { id: "t1" }, error: null };
    if (q.table === "lumina_remote_tasks") return { data: { status: "waiting", error: "" }, error: null };
    if (q.table === "lumina_remote_events" && q.op === "insert") return { data: null, error: null };
    if (q.table === "lumina_remote_events") return { data: events.filter(function (e) { return e.id > (q.filters.gt || 0); }), error: null };
    return { data: [], error: null };
  }
  const client = { from: builder };
  LM.auth.isConfigured = function () { return true; };
  LM.auth.getClient = function () { return client; };
  LM.auth.getSession = async function () { return { access_token: "x", user: { email: "pencil@example.com" } }; };
}

/* runs before the page: the desktop app's bridge, for the Settings page */
function fakeDesktop() {
  const st = {
    available: true, state: "online", enabled: true, deviceId: "d1", deviceName: "PenCil's PC", tray: true, trayAvailable: true,
    loginStart: false, loginStartAvailable: true, error: "",
    folders: [{ id: "f1", name: "lumina-ai", path: "C:\\Users\\pencil\\dev\\lumina-ai" }, { id: "f2", name: "portfolio", path: "C:\\Users\\pencil\\dev\\portfolio" }]
  };
  const ok = async function () { return st; };
  window.luminaDesktop = {
    info: async function () { return { platform: "win32", cwd: null, shell: "powershell", version: "3.6.5" }; },
    remote: { status: ok, setEnabled: ok, addFolder: ok, removeFolder: ok, setName: ok, forget: ok, setTray: ok, setLoginStart: ok, onStatus: function () {}, onOpenSettings: function () {} }
  };
}

(async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  const base = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });
  try {
    for (const size of [{ name: "desktop", w: 1280, h: 800 }, { name: "phone", w: 393, h: 852, mobile: true }]) {
      const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, deviceScaleFactor: 2, isMobile: !!size.mobile, hasTouch: !!size.mobile, colorScheme: "dark" });
      const page = await ctx.newPage();
      page.on("pageerror", function (e) { console.error("[page] " + e.message); });
      await page.goto(base + "/index.html?view=code");
      await page.waitForSelector("#code-where", { state: "attached" });
      await page.evaluate(fakeSupabase);
      await page.evaluate(function () { localStorage.setItem("lumina.remote.target.v1", JSON.stringify({ deviceId: "d1", folderId: "f1" })); return LM.remotePC.loadDevices(true); });
      await page.waitForTimeout(400);
      await page.click("#code-where");
      await page.waitForSelector(".term-where-menu .tw-folder");
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(OUT, size.name + "-1-runs-on-menu.png") });
      await page.keyboard.press("Escape");
      await page.evaluate(function () { window.__remoteScript(); });
      await page.fill("#code-input", "Update the footer year to 2026 on the landing page");
      await page.keyboard.press("Enter");
      await page.waitForSelector(".tl-ask", { timeout: 15000 });
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(OUT, size.name + "-2-asks-on-phone.png") });
      await ctx.close();

      const sctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, deviceScaleFactor: 2, isMobile: !!size.mobile, hasTouch: !!size.mobile, colorScheme: "dark" });
      await sctx.addInitScript(fakeDesktop);
      const sp = await sctx.newPage();
      sp.on("pageerror", function (e) { console.error("[page] " + e.message); });
      await sp.goto(base + "/settings.html");
      await sp.evaluate(fakeSupabase);
      await sp.evaluate(function () {
        document.querySelectorAll("[data-auth-signedin-only]").forEach(function (el) { el.hidden = false; });
        location.hash = "#sec-computer";
        return LM.computerSettings.refresh();
      });
      await sp.waitForTimeout(1500);
      await sp.screenshot({ path: path.join(OUT, size.name + "-3-settings.png"), fullPage: true });
      await sctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log("screenshots in " + OUT + ": " + fs.readdirSync(OUT).join(", "));
})().catch(function (e) { console.error(e); process.exit(1); });
