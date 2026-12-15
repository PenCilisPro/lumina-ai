#!/usr/bin/env node
/* Screenshots of the desktop app's update button (js/updates.js), for
   review: Settings → About → Updates in each state, and the sidebar
   banner. Run by .github/workflows/update-screenshots.yml with the
   runner's Chrome:

     node tools/update-shots.js <out-dir>

   Serves a copy of the site with Supabase switched off and fakes the
   desktop bridge (window.luminaDesktop.updates), so nothing is
   downloaded or installed.                                            */
"use strict";
const fs = require("fs");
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

/* runs before the page: the desktop bridge with one update state */
function fakeDesktop(st) {
  const full = Object.assign({ version: "3.6.141", kind: "auto", latest: "", percent: 0, checkedAt: Date.now() - 60000, error: "", downloadUrl: "https://github.com/PenCilisPro/lumina-ai/releases/latest" }, st);
  const ok = async function () { return {}; };
  window.luminaDesktop = {
    info: async function () { return { platform: "win32", cwd: null, shell: "powershell", version: full.version }; },
    remote: { status: async function () { return { available: true, state: "off", enabled: false, folders: [] }; }, setEnabled: ok, addFolder: ok, removeFolder: ok, setName: ok, forget: ok, setTray: ok, setLoginStart: ok, onStatus: function () {}, onOpenSettings: function () {} },
    updates: {
      status: async function () { return full; },
      check: async function () { return full; },
      install: async function () { return { ok: true }; },
      download: async function () { return true; },
      onStatus: function () {},
      onOpenSettings: function () {}
    }
  };
}

const SETTINGS = [
  { name: "1-settings-ready", st: { state: "ready", latest: "3.6.150", percent: 100 } },
  { name: "2-settings-downloading", st: { state: "downloading", latest: "3.6.150", percent: 42 } },
  { name: "3-settings-latest", st: { state: "latest" } },
  { name: "4-settings-zip-available", st: { kind: "manual", state: "available", latest: "3.6.150" } }
];

(async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  const base = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });
  try {
    for (const s of SETTINGS) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: "dark" });
      await ctx.addInitScript(fakeDesktop, s.st);
      const p = await ctx.newPage();
      p.on("pageerror", function (e) { console.error("[page] " + e.message); });
      await p.goto(base + "/settings.html#sec-about");
      await p.waitForSelector("#upd-box:not([hidden])");
      await p.waitForTimeout(600);
      await p.screenshot({ path: path.join(OUT, s.name + ".png") });
      await ctx.close();
    }
    for (const s of [{ name: "5-sidebar-banner-ready", st: { state: "ready", latest: "3.6.150" } }, { name: "6-sidebar-banner-zip", st: { kind: "manual", state: "available", latest: "3.6.150" } }]) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: "dark" });
      await ctx.addInitScript(fakeDesktop, s.st);
      const p = await ctx.newPage();
      p.on("pageerror", function (e) { console.error("[page] " + e.message); });
      await p.goto(base + "/index.html");
      await p.waitForSelector("#upd-banner:not([hidden])");
      await p.waitForTimeout(800);
      await p.screenshot({ path: path.join(OUT, s.name + ".png") });
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log("screenshots in " + OUT + ": " + fs.readdirSync(OUT).join(", "));
})().catch(function (e) { console.error(e); process.exit(1); });
