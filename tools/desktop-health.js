#!/usr/bin/env node
/* Starts the real desktop app and fails when it doesn't finish loading, stops
   answering or its memory climbs. .github/workflows/desktop.yml runs it on the
   built Windows app before a version is published:

     node tools/desktop-health.js <Lumina.exe | app folder> <scenario> <out-dir> [speech.wav]

   Scenarios
     clean   a new profile, signed in, left open
     old     a profile full of chats and companions from an older version
     mic     Lumina Bot's mic beside Send, with speech playing, then stopped
     early   the same mic, stopped while the speech model is still loading
     call    a voice call from the chat, then hung up

   A pretend server answers everything: nobody signs in to anything real and
   no model is called. Only the on-device speech model is really downloaded.
   Sizes are read from the main process, which still answers when the window
   hangs. HEALTH_REPORT_ONLY=1 measures without failing.                  */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { _electron } = require("playwright-core");

const [APP, SCENARIO, OUTDIR, WAV] = [process.argv[2], process.argv[3] || "clean", path.resolve(process.argv[4] || "health"), process.argv[5]];
const REPORT_ONLY = process.env.HEALTH_REPORT_ONLY === "1";
const REF = "ifluozcvuwlmhrljyfte";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (p, ms) => Promise.race([Promise.resolve(p).catch((e) => ({ failed: String(e && e.message || e).split("\n")[0] })), sleep(ms).then(() => ({ late: true }))]);

const out = { app: APP, scenario: SCENARIO, os: os.platform() + " " + os.release(), checks: [], samples: [], notes: [], console: [], errors: [], reports: [] };
const t0 = Date.now();
const at = () => Math.round((Date.now() - t0) / 100) / 10;
function note(s) { out.notes.push(at() + "s " + s); console.log("     " + at() + "s " + s); }
function check(name, ok, detail) {
  out.checks.push({ name, ok: !!ok, detail });
  console.log((ok ? "ok   " : "FAIL ") + name + (detail === undefined ? "" : "  " + JSON.stringify(detail)));
}

function serve() {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", async () => {
      const url = req.url.split("?")[0];
      const json = (s, v) => { res.writeHead(s, { "Content-Type": "application/json" }); res.end(JSON.stringify(v)); };
      if (url === "/api/usage") return json(200, { plan: "pro", used: 12, limit: 1000, resetsAt: Date.now() + 3600000 });
      if (url === "/api/report") { try { out.reports.push(JSON.parse(raw)); } catch (e) { /* not json */ } return json(200, { ok: true }); }
      if (url !== "/api/chat") return json(404, { error: { message: "not here" } });
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const w of "That works. Tell me more about it.".split(/(?<= )/)) { res.write("data: " + JSON.stringify({ choices: [{ delta: { content: w } }] }) + "\n\n"); await sleep(20); }
      res.end("data: [DONE]\n\n");
    });
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

/* what an account that has been used for months has on the device */
function oldProfile() {
  const now = Date.now(), chats = [], line = "Here is a longer answer with **bold**, `code` and a list.\n\n- one\n- two\n\n```js\nconst x = [1, 2, 3].map((n) => n * 2);\n```\n\n";
  for (let c = 0; c < 200; c++) {
    const messages = [];
    for (let m = 0; m < 16; m++) messages.push({ id: "m" + c + "_" + m, role: m % 2 ? "assistant" : "user", content: m % 2 ? line.repeat(3) : "Question " + m + " in chat " + c, createdAt: now - c * 3600000 + m * 1000, model: "Lumina Flash 1.5" });
    chats.push({ id: "c" + c, title: "Old chat " + c, messages, createdAt: now - c * 3600000, updatedAt: now - c * 3600000, model: "Lumina Flash 1.5", pinned: c < 3 });
  }
  const bots = [{ id: "seed", name: "Lumina Bot", persona: "", color: "#8b5cf6", shape: "50%", pfp: null, messages: [], createdAt: now, updatedAt: now }];
  for (let b = 0; b < 8; b++) {
    const messages = [];
    for (let m = 0; m < 300; m++) messages.push({ id: "b" + b + "_" + m, role: m % 2 ? "assistant" : "user", content: "Message " + m + " with some words in it.", createdAt: now - 86400000 * 3 + m * 60000 });
    bots.push({ id: "coach" + b, name: "Coach " + b, persona: "Tough love coach.", color: "#10b981", shape: "30%", pfp: null, createdAt: now, updatedAt: now, messages });
  }
  return { "lumina.conversations.v1": JSON.stringify(chats), "lumina_bots_v1": JSON.stringify({ activeId: "coach1", bots }) };
}

async function main() {
  fs.mkdirSync(OUTDIR, { recursive: true });
  const server = await serve();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "lumina-health-"));
  const args = ["--no-sandbox", "--user-data-dir=" + profile, "--host-resolver-rules=MAP *.supabase.co ~NOTFOUND", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];
  if (WAV) args.push("--use-file-for-fake-audio-capture=" + path.resolve(WAV));
  const isDir = fs.statSync(APP).isDirectory();
  const el = await _electron.launch({
    executablePath: isDir ? undefined : path.resolve(APP), args: (isDir ? [path.resolve(APP)] : []).concat(args),
    env: Object.assign({}, process.env, { LUMINA_BACKEND: "http://127.0.0.1:" + server.address().port, LUMINA_NO_UPDATES: "1" })
  });
  let sampling = true;
  try {
    const user = { id: "11111111-1111-1111-1111-111111111111", aud: "authenticated", role: "authenticated", email: "x@example.com", app_metadata: { plan: "pro" }, user_metadata: { full_name: "Test" }, created_at: "2026-01-01T00:00:00Z" };
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*", "Content-Type": "application/json" };
    await el.context().route(/supabase\.co\//, (r) => {
      const q = r.request(), p = new URL(q.url()).pathname;
      if (q.method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
      if (p === "/auth/v1/user") return r.fulfill({ status: 200, headers: cors, body: JSON.stringify(user) });
      if (p.startsWith("/rest/v1/rpc/")) return r.fulfill({ status: 200, headers: cors, body: "null" });
      if (p.startsWith("/rest/v1/")) return r.fulfill({ status: q.method() === "GET" ? 200 : 201, headers: cors, body: q.method() === "GET" ? "[]" : "" });
      return r.fulfill({ status: 404, headers: cors, body: "{}" });
    });
    const page = await el.firstWindow();
    page.on("console", (m) => { if (out.console.length < 200 && m.type() !== "log") out.console.push(at() + "s " + m.type() + ": " + m.text().slice(0, 400)); });
    page.on("pageerror", (e) => out.errors.push(at() + "s " + String(e.stack || e).slice(0, 600)));
    page.on("crash", () => { out.errors.push(at() + "s the window crashed"); });
    await page.waitForLoadState("load").catch(() => { /* it moves to the sign-in page */ });
    await sleep(1500);
    const keys = Object.assign({ ["sb-" + REF + "-auth-token"]: JSON.stringify({ access_token: "e30." + Buffer.from(JSON.stringify({ sub: user.id, exp: 4102444800 })).toString("base64url") + ".x", refresh_token: "r", token_type: "bearer", expires_in: 999999, expires_at: 4102444800, user }), lumina_bot_met_lumi: "1" }, SCENARIO === "old" ? oldProfile() : {});
    await page.evaluate((k) => { Object.keys(k).forEach((x) => localStorage.setItem(x, k[x])); }, keys);

    /* the size of each part, and whether the window answers, every 2 seconds */
    (async () => {
      while (sampling) {
        const m = await within(el.evaluate(({ app }) => app.getAppMetrics().map((p) => ({ t: p.type, mb: Math.round((p.memory.privateBytes || p.memory.workingSetSize) / 1024), cpu: Math.round(p.cpu.percentCPUUsage) }))), 3000);
        const s = Date.now();
        const a = await within(page.evaluate(() => ({ heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0 })), 1500);
        const ans = a && a.heap !== undefined ? Date.now() - s : null;
        if (Array.isArray(m)) {
          const tab = m.filter((x) => x.t === "Tab");
          const row = { s: at(), total: m.reduce((n, x) => n + x.mb, 0), page: Math.max(0, ...tab.map((x) => x.mb)), gpu: (m.find((x) => x.t === "GPU") || {}).mb, cpu: m.reduce((n, x) => n + x.cpu, 0), answeredMs: ans, heap: a && a.heap };
          out.samples.push(row);
          console.log("     " + JSON.stringify(row));
        }
        await sleep(Math.max(0, 2000 - (Date.now() - s)));
      }
    })();

    const s0 = Date.now();
    await page.goto("lumina://app/index.html", { waitUntil: "load", timeout: 60000 }).catch((e) => out.errors.push("goto: " + e.message.split("\n")[0]));
    const ready = await within(page.waitForFunction(() => window.LM && LM.app && document.querySelector("#composer-input") && document.querySelector("#composer-input").offsetParent, null, { timeout: 30000 }), 31000);
    const loadMs = Date.now() - s0;
    check("the main page opens", ready && !ready.late && !ready.failed && loadMs < 20000, { ms: loadMs, url: page.url(), problem: ready && (ready.failed || ready.late) });
    await page.evaluate(() => { window.__gap = 0; let l = performance.now(); setInterval(() => { const n = performance.now(); window.__gap = Math.max(window.__gap, n - l - 100); l = n; }, 100); });

    if (SCENARIO === "clean" || SCENARIO === "old") {
      await sleep(20000);
      note("opening Lumina Bot");
      await within(page.evaluate(() => LM.app.switchView("bot")), 10000);
      await sleep(20000);
      const g = await within(page.evaluate(() => { const x = window.__gap; window.__gap = 0; return x; }), 5000);
      check("the window keeps answering", typeof g === "number" && g < 2500, { longestPauseMs: typeof g === "number" ? Math.round(g) : g });
      note("back to Chat, then Settings");
      await within(page.evaluate(() => LM.app.switchView("chat")), 10000);
      await sleep(5000);
      await page.goto("lumina://app/settings.html", { waitUntil: "load" }).catch((e) => out.errors.push("settings: " + e.message.split("\n")[0]));
      await sleep(5000);
      check("no page errors", !out.errors.length, out.errors.slice(0, 5));
    }

    if (SCENARIO === "mic" || SCENARIO === "early") {
      await page.evaluate(() => {
        LM.app.switchView("bot");
        const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        window.__tracks = [];
        navigator.mediaDevices.getUserMedia = async (c) => { const s = await real(c); s.getTracks().forEach((t) => window.__tracks.push(t)); return s; };
      });
      await sleep(4000);
      note("pressing the mic");
      await within(page.evaluate(() => document.getElementById("bot-mic").click()), 5000);
      await sleep(SCENARIO === "early" ? 1200 : 75000);
      const said = await within(page.evaluate(() => document.getElementById("bot-input").value), 60000);
      note("typed so far: " + JSON.stringify(said));
      const s = Date.now();
      note("pressing the mic again to stop");
      await within(page.evaluate(() => { document.getElementById("bot-mic").click(); }), 90000);
      const off = await within(page.waitForFunction(() => !document.getElementById("bot-mic").classList.contains("on") && window.__tracks.every((t) => t.readyState === "ended"), null, { timeout: 90000, polling: 50 }), 91000);
      const ms = Date.now() - s;
      check("the mic stops when it's pressed again", off && !off.late && !off.failed && ms < 1000, { ms });
      const g = await within(page.evaluate(() => Math.round(window.__gap)), 90000);
      check("the window keeps answering", typeof g === "number" && g < 1500, { longestPauseMs: g });
      await sleep(20000);
      if (SCENARIO === "mic") check("speech becomes text", /country/i.test(String(await within(page.evaluate(() => document.getElementById("bot-input").value), 60000))));
      note("tracks " + JSON.stringify(await within(page.evaluate(() => window.__tracks.map((t) => t.readyState)), 5000)));
    }

    if (SCENARIO === "call") {
      note("starting a voice call");
      await within(page.evaluate(() => LM.voice.start()), 60000);
      await sleep(75000);
      note("heard " + JSON.stringify(await within(page.evaluate(() => [document.querySelector(".vc-status").textContent, document.querySelector(".vc-heard").textContent]), 30000)));
      const s = Date.now();
      await within(page.evaluate(() => LM.voice.stop()), 90000);
      check("the call ends when you hang up", Date.now() - s < 1000, { ms: Date.now() - s });
      const g = await within(page.evaluate(() => Math.round(window.__gap)), 90000);
      check("the window keeps answering", typeof g === "number" && g < 1500, { longestPauseMs: g });
      await sleep(15000);
    }

    await within(page.screenshot({ path: path.join(OUTDIR, SCENARIO + ".png") }), 15000);
  } catch (e) { check("the run finished", false, String(e.stack || e).slice(0, 800)); }
  sampling = false;
  const top = out.samples.reduce((m, x) => Math.max(m, x.total), 0), end = out.samples.slice(-1)[0] || {};
  const limit = +process.env.HEALTH_MAX_MB || (SCENARIO === "clean" || SCENARIO === "old" ? 700 : 1100);
  check("memory stays under " + limit + " MB", out.samples.length > 3 && top < limit, { highest: top, atTheEnd: end.total, highestCpu: out.samples.reduce((m, x) => Math.max(m, x.cpu), 0) });
  fs.writeFileSync(path.join(OUTDIR, SCENARIO + ".json"), JSON.stringify(out, null, 1));
  ["errors", "console", "reports"].forEach((k) => { if (out[k].length) console.log("---- " + k + "\n" + out[k].map((x) => typeof x === "string" ? x : JSON.stringify(x)).slice(0, 40).join("\n")); });
  const pid = el.process().pid;
  if ((await within(el.close().then(() => 1), 10000)) !== 1) { try { process.kill(pid); } catch (e) { /* gone */ } }
  const bad = out.checks.filter((c) => !c.ok).length;
  console.log(out.checks.length - bad + " of " + out.checks.length + " checks passed");
  process.exit(bad && !REPORT_ONLY ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
