#!/usr/bin/env node
/* Screenshots of chat projects (js/projects.js) for review: the sidebar
   section, a project's page, the "Move to project" menu and a new chat
   in a project. Run by .github/workflows/projects-screenshots.yml with
   the runner's Chrome:

     node tools/projects-shots.js <out-dir>

   Serves a copy of the site with Supabase switched off and fills
   localStorage with a sample project and chats, so no account or
   database is touched.                                                */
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

/* runs before the page: a sample project with two chats, plus loose chats */
function seed() {
  if (sessionStorage.getItem("seeded")) return;
  sessionStorage.setItem("seeded", "1");
  const now = Date.now();
  const H = 3600e3;
  const notes = "Unit 4: Renewable energy\n\n- Hydropower turns falling water into electricity.\n- Solar panels use the photovoltaic effect.\n".repeat(40);
  localStorage.setItem("lumina.projects.v1", JSON.stringify([
    { id: "p1", name: "Science homework", createdAt: now - 72 * H, updatedAt: now - H,
      instructions: "I'm in grade 10. Explain things step by step in simple English, and check my answers before giving the right one.",
      files: [
        { id: "f1", name: "unit-4-notes.md", kind: "text", text: notes, addedAt: now - 70 * H },
        { id: "f2", name: "worksheet-energy.pdf", kind: "pdf", text: "Worksheet questions\n".repeat(300), pages: 3, addedAt: now - 50 * H }
      ] },
    { id: "p2", name: "Lumina launch", createdAt: now - 200 * H, updatedAt: now - 30 * H, instructions: "", files: [] }
  ]));
  function conv(id, title, ago, projectId) {
    const c = { id: id, title: title, createdAt: now - ago, updatedAt: now - ago, model: "", messages: [
      { id: id + "a", role: "user", content: title + "?", createdAt: now - ago },
      { id: id + "b", role: "assistant", content: "Sure, here's a start.", createdAt: now - ago + 1000 }
    ] };
    if (projectId) c.projectId = projectId;
    return c;
  }
  localStorage.setItem("lumina.conversations.v1", JSON.stringify([
    conv("c1", "How does a hydro dam make power", 1 * H, "p1"),
    conv("c2", "Check my worksheet answers", 26 * H, "p1"),
    conv("c3", "Landing page headline ideas", 30 * H, "p2"),
    conv("c4", "Weekend trip to Chiang Mai", 3 * H),
    conv("c5", "Fix my Python loop", 50 * H)
  ]));
}

(async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  const base = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });
  const errors = [];
  try {
    for (const size of [{ name: "desktop", w: 1280, h: 800 }, { name: "phone", w: 393, h: 852, mobile: true }]) {
      const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, deviceScaleFactor: 2, isMobile: !!size.mobile, hasTouch: !!size.mobile, colorScheme: "dark" });
      await ctx.addInitScript(seed);
      const page = await ctx.newPage();
      page.on("pageerror", function (e) { errors.push(e.message); console.error("[page] " + e.message); });
      const shot = function (n) { return page.screenshot({ path: path.join(OUT, size.name + "-" + n + ".png") }); };
      const openSidebar = async function () {
        if (!size.mobile) return;
        await page.click("#menu-btn");
        await page.waitForTimeout(400);
      };

      await page.goto(base + "/index.html");
      await page.waitForSelector(".proj-row", { state: "attached" });
      /* open the first project's chat list */
      await page.evaluate(function () { localStorage.setItem("lumina.projects.expanded.v1", JSON.stringify(["p1"])); LM.app.refreshSidebar(); });
      await openSidebar();
      await page.waitForTimeout(300);
      await shot("1-sidebar");

      /* "Move to project" from a loose chat's menu */
      await page.evaluate(function () {
        const conv = LM.storage.listConversations().find(function (c) { return c.id === "c4"; });
        const el = document.querySelector('[data-id="c4"]') || document.querySelector("#conversation-list");
        const r = el.getBoundingClientRect();
        LM.projects.openMoveMenu(conv, { left: r.left + 40, top: r.bottom, bottom: r.bottom });
      });
      await page.waitForTimeout(300);
      await shot("2-move-menu");
      await page.keyboard.press("Escape");
      await page.mouse.click(5, 5);

      /* the project's page */
      await page.evaluate(function () { LM.projects.openSheet("p1"); });
      await page.waitForSelector(".proj-sheet");
      await page.waitForTimeout(500);
      await shot("3-project-page");
      if (size.mobile) {
        await page.evaluate(function () { const s = document.querySelector(".proj-sheet"); if (s) s.scrollTop = s.scrollHeight; });
        await page.waitForTimeout(300);
        await shot("4-project-page-files");
      }

      /* a new chat in the project */
      await page.evaluate(function () { LM.projects.closeSheet(); LM.projects.newChatIn("p1"); });
      await page.waitForTimeout(500);
      await shot("5-new-chat-in-project");
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log("screenshots in " + OUT + ": " + fs.readdirSync(OUT).join(", "));
  if (errors.length) { console.error(errors.length + " page error(s)"); process.exit(1); }
})().catch(function (e) { console.error(e); process.exit(1); });
