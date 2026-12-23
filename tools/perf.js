#!/usr/bin/env node
/* How fast Lumina feels on a phone, in numbers. Run by
   .github/workflows/perf.yml with the runner's Chrome:

     node tools/perf.js <site-dir> <out-dir>

   Builds the production bundle of <site-dir> (with Supabase switched off),
   serves it with a pretend model, slows the CPU 4x to stand in for a mid
   phone and measures: opening the app, a long chat, typing, switching
   tabs, dragging the tab bar, a reply streaming in. Screenshots of the
   bottom of each space go to <out-dir>. No account or model is used. */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const cp = require("child_process");
const { chromium } = require("playwright-core");

const SITE = path.resolve(process.argv[2] || path.join(__dirname, ".."));
const OUT = path.resolve(process.argv[3] || "perf-out");
const SLOW = Number(process.env.PERF_SLOWDOWN || 4);
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* a copy of the site with no Supabase, built the way Vercel builds it */
function build() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "perf-"));
  cp.execSync("git -C '" + SITE + "' archive HEAD | tar -x -C '" + dir + "'");
  const f = path.join(dir, "js/supabase-config.js");
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/url:\s*"[^"]*"/, 'url: ""').replace(/anonKey:\s*"[^"]*"/, 'anonKey: ""'));
  fs.symlinkSync(path.join(__dirname, "..", "node_modules"), path.join(dir, "node_modules"));
  cp.execSync("node tools/build.js", { cwd: dir, stdio: "ignore" });
  return path.join(dir, "dist");
}

/* what the pretend model writes: enough markdown to be real work */
const PARA = "Here is **the idea** in plain words, with a little `code` and a [link](https://example.com) along the way. ";
const REPLY = ("## A heading\n\n" + PARA.repeat(3) + "\n\n- first point\n- second point\n- third point\n\n```js\nfunction add(a, b) {\n  return a + b;\n}\n```\n\n").repeat(5);
let asked = [];

function serve(root) {
  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (rel === "/api/chat") {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", async () => {
        const q = JSON.parse(body);
        asked.push(q.messages.filter((m) => m.role !== "system"));
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const send = (o) => res.write("data: " + JSON.stringify(o) + "\n\n");
        const quick = !/long answer/.test(JSON.stringify(q.messages.slice(-1)));
        if (quick) { await sleep(600); send({ choices: [{ delta: { content: "Done." } }] }); }
        else {
          await sleep(500);
          const words = REPLY.match(/\S+\s*/g);
          for (let i = 0; i < words.length && !res.destroyed; i += 4) {
            send({ choices: [{ delta: { content: words.slice(i, i + 4).join("") } }] });
            if (i === 200) await sleep(2500); /* a model that stops to think */
            await sleep(25);
          }
        }
        res.end("data: [DONE]\n\n");
      });
      return;
    }
    if (rel === "/api/usage") { res.writeHead(200, { "Content-Type": "application/json" }); res.end('{"plan":"ultra","local":true}'); return; }
    if (rel.indexOf("/api/") === 0) { res.writeHead(200, { "Content-Type": "application/json" }); res.end('{"ok":true}'); return; }
    if (rel === "/") rel = "/index.html";
    if (rel === "/sw.js") { res.writeHead(404); res.end(); return; }
    const file = path.join(root, rel);
    if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
    let out;
    try { out = fs.readFileSync(file); } catch (e) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(out);
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

/* a heavy user: 120 saved chats, one of them 160 messages long */
function seed(theme) {
  if (sessionStorage.getItem("seeded")) return;
  sessionStorage.setItem("seeded", "1");
  const now = Date.now();
  const answer = "## Plan\n\nHere is **the idea** with some `code`.\n\n- one\n- two\n- three\n\n```py\nfor i in range(10):\n    print(i)\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n" + "A sentence that fills a line or two on a phone screen. ".repeat(6);
  const chats = [];
  for (let c = 0; c < 120; c++) {
    const messages = [];
    const n = c === 0 ? 160 : 8;
    for (let i = 0; i < n; i++) messages.push({ id: "m" + c + "-" + i, role: i % 2 ? "assistant" : "user", content: i % 2 ? answer : "Question " + i + " about the plan, please explain it again?", createdAt: now - (n - i) * 1000 });
    chats.push({ id: "c" + c, title: c === 0 ? "The long chat" : "Chat number " + c, createdAt: now - c * 3600e3, updatedAt: now - c * 3600e3, model: "", messages: messages });
  }
  localStorage.setItem("lumina.conversations.v1", JSON.stringify(chats));
  localStorage.setItem("lumina_bot_met_lumi", "1");
  localStorage.setItem("lumina.settings.v1", JSON.stringify({ appearance: { theme: theme } }));
}

const WATCH = () => {
  window.__long = [];
  new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push({ at: e.startTime, ms: e.duration }))).observe({ type: "longtask", buffered: true });
};

(async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const root = build();
  const server = await serve(root);
  const base = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });
  const R = {}, errors = [];

  async function open(theme, desktop) {
    const ctx = await browser.newContext(desktop ? { viewport: { width: 1280, height: 800 }, colorScheme: "dark" } :
      { viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: theme === "light" ? "light" : "dark" });
    await ctx.addInitScript(seed, theme);
    await ctx.addInitScript(WATCH);
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Performance.enable");
    return { ctx, page, cdp };
  }
  const metrics = async (cdp) => {
    const m = {};
    (await cdp.send("Performance.getMetrics")).metrics.forEach((x) => (m[x.name] = x.value));
    return m;
  };
  const cost = async (p, fn) => {
    const a = await metrics(p.cdp);
    await p.page.evaluate(() => (window.__long.length = 0));
    await fn();
    const b = await metrics(p.cdp);
    const long = await p.page.evaluate(() => window.__long.map((x) => x.ms));
    const d = (k) => Math.round((b[k] - a[k]) * 1000);
    return { script: d("ScriptDuration"), layout: d("LayoutDuration"), style: d("RecalcStyleDuration"), task: d("TaskDuration"), longTasks: long.length, worst: Math.round(Math.max(0, ...long)) };
  };
  /* ms from asking for something until the frame showing it is painted */
  const paint = (page, code) => page.evaluate((code) => new Promise((done) => {
    const t = performance.now();
    (0, eval)(code);
    requestAnimationFrame(() => setTimeout(() => done(Math.round(performance.now() - t)), 0));
  }), code);
  const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];

  const step = async (name, fn) => {
    try { await fn(); } catch (e) { (R.failed = R.failed || {})[name] = String(e.message || e).split("\n")[0]; }
  };

  try {
    const p = await open("lumina-dark");
    const { page, cdp } = p;
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: SLOW });

    /* opening the app, three times */
    const loads = [];
    for (let i = 0; i < 3; i++) {
      await page.goto(base + "/index.html", { waitUntil: "load" });
      await sleep(1500);
      loads.push(await page.evaluate(() => {
        const n = performance.getEntriesByType("navigation")[0];
        const fcp = performance.getEntriesByName("first-contentful-paint")[0];
        return { ready: Math.round(n.domContentLoadedEventEnd), fcp: Math.round(fcp ? fcp.startTime : 0), blocked: Math.round(window.__long.reduce((s, x) => s + x.ms, 0)) };
      }));
    }
    R.open = { readyMs: median(loads.map((x) => x.ready)), firstPaintMs: median(loads.map((x) => x.fcp)), blockedMs: median(loads.map((x) => x.blocked)) };
    R.bytes = {};
    ["js", "css"].forEach((k) => (R.bytes[k] = fs.readdirSync(path.join(root, k)).filter((f) => /^b-/.test(f)).reduce((s, f) => s + fs.statSync(path.join(root, k, f)).size, 0)));

    /* the long chat */
    R.openLongChatMs = await paint(page, "LM.chat.openConversation('c0')");
    await sleep(800);
    const bottom = () => page.evaluate(() => { const m = document.getElementById("messages"); return Math.round(m.scrollHeight - m.scrollTop - m.clientHeight); });
    R.longChatGapFromBottom = await bottom();
    await page.screenshot({ path: path.join(OUT, "phone-chat-dark.png") });

    const scrollUp = () => cost(p, () => page.evaluate(() => new Promise((done) => {
      const m = document.getElementById("messages");
      let n = 0;
      const step = () => { m.scrollTop -= 400; if (++n < 60) requestAnimationFrame(step); else done(); };
      requestAnimationFrame(step);
    })));
    R.scroll = await scrollUp();
    await page.evaluate(() => { const m = document.getElementById("messages"); m.scrollTop = m.scrollHeight; });
    await sleep(500);

    await page.tap("#composer-input");
    R.typing40Keys = await cost(p, async () => { await page.keyboard.type("could you look at this plan once more ok", { delay: 30 }); await sleep(300); });
    R.typedBottomGap = await bottom();
    await page.evaluate(() => { const i = document.getElementById("composer-input"); i.value = ""; i.dispatchEvent(new Event("input")); i.blur(); });
    await sleep(500);

    /* tabs: tap each one, a few times */
    const tabs = { chat: [], code: [], bot: [] };
    for (let i = 0; i < 4; i++) for (const v of ["code", "bot", "chat"]) { tabs[v].push(await paint(page, "LM.app.switchView('" + v + "')")); await sleep(500); }
    R.switchTabMs = { chat: median(tabs.chat), code: median(tabs.code), bot: median(tabs.bot) };
    R.gapAfterSwitching = await bottom();
    /* a place half way up is still there after a visit to another tab */
    const spot = () => page.evaluate(() => { const top = document.getElementById("messages").getBoundingClientRect().top; const m = [...document.querySelectorAll("#messages .msg")].find((x) => x.getBoundingClientRect().bottom > top + 40); return m.dataset.id + " " + Math.round(m.getBoundingClientRect().top - top); });
    await step("keepsPlace", async () => {
      await page.evaluate(() => { document.getElementById("messages").scrollTop -= 3000; });
      await sleep(600);
      const a = await spot();
      await page.evaluate(() => LM.app.switchView("bot"));
      await sleep(500);
      await page.evaluate(() => LM.app.switchView("chat"));
      await sleep(600);
      R.keepsPlace = [a, await spot()];
      await page.screenshot({ path: path.join(OUT, "phone-chat-scrolled.png") });
    });

    /* drag the bar from Chat to Bot: does the highlight keep up, and does
       it ever move backwards after the finger lifts? */
    await page.evaluate(() => LM.app.switchView("chat"));
    await sleep(700);
    const box = await page.locator("#tabbar").boundingBox();
    const y = box.y + box.height / 2;
    const touch = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    const pillX = () => page.evaluate(() => Math.round(document.querySelector(".tab-pill").getBoundingClientRect().x));
    await page.evaluate(() => {
      window.__events = [];
      ["pointerdown", "pointermove", "pointerup", "pointercancel", "click"].forEach((k) =>
        document.addEventListener(k, (e) => window.__events.push(k + " " + (e.target.closest && e.target.closest("#tabbar") ? "bar" : e.target.tagName)), true));
    });
    const lag = [];
    let x = box.x + box.width / 6;
    await touch("touchStart", x);
    for (let i = 0; i < 12; i++) {
      x += box.width / 18;
      await touch("touchMove", x);
      await sleep(16);
      lag.push(await pillX());
    }
    await sleep(200);
    const rest = await pillX();
    await page.evaluate(() => {
      window.__pill = [];
      const el = document.querySelector(".tab-pill");
      const end = performance.now() + 900;
      const step = () => { window.__pill.push(Math.round(el.getBoundingClientRect().x)); if (performance.now() < end) requestAnimationFrame(step); };
      step();
    });
    await touch("touchEnd", x);
    await sleep(1100);
    const trail = await page.evaluate(() => window.__pill);
    let back = 0, peak = -1e9;
    trail.forEach((v) => { peak = Math.max(peak, v); back = Math.max(back, peak - v); });
    R.tabDrag = { followsFinger: lag, atRest: rest, afterLift: trail.filter((v, i) => !i || v !== trail[i - 1]).slice(0, 14), jumpBackPx: back };
    R.tabDragOpened = await page.evaluate(() => document.body.dataset.view);
    R.tabDragEvents = await page.evaluate(() => window.__events.reduce((o, k) => ((o[k] = (o[k] || 0) + 1), o), {}));

    /* the Bot's Tasks and You pages still open and close */
    await step("botPages", async () => {
      await page.evaluate(() => LM.app.switchView("bot"));
      await sleep(600);
      const seen = [];
      for (const name of ["tasks", "you"]) {
        await page.tap('#bot-tabs [data-page="' + name + '"]');
        await sleep(600);
        seen.push(await page.evaluate(() => !document.getElementById("bot-page").hidden && document.getElementById("bot-page").offsetHeight > 100));
        await page.screenshot({ path: path.join(OUT, "phone-bot-" + name + ".png") });
        await page.tap("#bot-back");
        await sleep(600);
      }
      R.botPages = seen;
    });

    /* the bottom of each space, for looking at */
    for (const v of ["chat", "code", "bot"]) {
      await page.evaluate((v) => LM.app.switchView(v), v);
      await sleep(700);
      await page.screenshot({ path: path.join(OUT, "phone-" + v + "-dark.png") });
    }
    await page.evaluate(() => { const b = document.querySelector("#bot-list .bot-item"); if (b) b.click(); });
    await sleep(900);
    await page.screenshot({ path: path.join(OUT, "phone-bot-chat-dark.png") });

    /* a long reply streaming into a short chat, then into the long one */
    const generating = () => page.evaluate(() => LM.chat.generating);
    const sendText = (text) => page.evaluate((text) => {
      const i = document.getElementById("composer-input");
      i.value = text;
      i.dispatchEvent(new Event("input"));
      document.getElementById("composer-send").click();
    }, text);
    const settled = async () => {
      let quiet = 0;
      for (let i = 0; i < 600 && quiet < 15; i++) { quiet = (await generating()) ? 0 : quiet + 1; await sleep(100); }
    };
    await page.evaluate(() => LM.app.switchView("chat"));
    for (const which of [{ name: "streamShortChat", id: "" }, { name: "streamLongChat", id: "c0" }]) {
      await step(which.name, async () => {
        await page.evaluate((id) => (id ? LM.chat.openConversation(id) : LM.chat.newChat()), which.id);
        await sleep(800);
        R[which.name] = await cost(p, async () => { await sendText("give me a long answer"); await sleep(1500); await settled(); });
        R[which.name].gapFromBottom = await bottom();
      });
    }

    /* several messages in a row */
    const thread = () => page.evaluate(() => LM.chat.conversation.messages.map((m) => m.role[0] + ":" + (m.error ? "error " : "") + (m.stopped ? "stopped " : "") + m.content.slice(0, 24).replace(/\s+/g, " ")));
    await step("twoQuick", async () => {
      await page.evaluate(() => LM.chat.newChat());
      await sleep(500);
      asked = [];
      await sendText("first thought");
      await sleep(150);
      await sendText("second thought");
      await sleep(1500); await settled();
      R.twoQuick = { requests: asked.length, turns: asked.map((a) => a.map((m) => m.content)), thread: await thread() };
    });
    await step("whileReplying", async () => {
      await page.evaluate(() => LM.chat.newChat());
      await sleep(500);
      asked = [];
      await sendText("give me a long answer");
      await sleep(2000);
      await sendText("and one more thing");
      await sleep(300);
      await page.screenshot({ path: path.join(OUT, "phone-sent-while-replying.png") });
      await settled();
      R.whileReplying = { requests: asked.length, lastTurn: (asked[asked.length - 1] || []).slice(-1).map((m) => m.content), thread: await thread() };
    });
    await step("closedBeforeReply", async () => {
      await page.evaluate(() => LM.chat.newChat());
      await sleep(500);
      asked = [];
      await sendText("sent just before closing");
      await page.reload({ waitUntil: "load" });
      await sleep(3000);
      R.closedBeforeReply = { requests: asked.length, turns: asked.map((a) => a.slice(-1)[0].content) };
    });
    await p.ctx.close();

    /* light, and desktop */
    const l = await open("light");
    await l.page.goto(base + "/index.html", { waitUntil: "load" });
    await sleep(800);
    await l.page.evaluate(() => LM.chat.openConversation("c0"));
    await sleep(800);
    await l.page.screenshot({ path: path.join(OUT, "phone-chat-light.png") });
    for (const v of ["code", "bot"]) {
      await l.page.evaluate((v) => LM.app.switchView(v), v);
      await sleep(700);
      await l.page.screenshot({ path: path.join(OUT, "phone-" + v + "-light.png") });
    }
    await l.page.evaluate(() => { const b = document.querySelector("#bot-list .bot-item"); if (b) b.click(); });
    await sleep(900);
    await l.page.screenshot({ path: path.join(OUT, "phone-bot-chat-light.png") });
    await l.ctx.close();
    const d = await open("lumina-dark", true);
    await d.page.goto(base + "/index.html", { waitUntil: "load" });
    await sleep(800);
    await d.page.evaluate(() => LM.chat.openConversation("c0"));
    await sleep(800);
    await d.page.screenshot({ path: path.join(OUT, "desktop-chat.png") });
    await d.page.evaluate(() => LM.app.switchView("bot"));
    await sleep(900);
    await d.page.screenshot({ path: path.join(OUT, "desktop-bot.png") });
    await d.ctx.close();
  } finally {
    R.pageErrors = errors;
    console.log("RESULTS " + JSON.stringify(R));
    fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(R, null, 2));
    await browser.close();
    server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
