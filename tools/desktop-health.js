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
     crash   the page's process is ended, as in Task Manager: the window must
             open again (Windows only)
     quit    the page hangs and Lumina is quit: it must really end, because
             a waiting update installs then
     speed   seconds per spoken turn (needs speech.wav, and thai.wav after it)
     voice   Lumina's own voice: really downloaded, timed in English and Thai,
             used in a call, and gone from memory afterwards. The sound is
             kept as .wav files. HEAR_BACK=1: Whisper must understand it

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

const [APP, SCENARIO, OUTDIR, WAV, THAI] = [process.argv[2], process.argv[3] || "clean", path.resolve(process.argv[4] || "health"), process.argv[5], process.argv[6]];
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

/* one second of a buzzing vowel, then three of silence, over and over */
function speechLikeWav(file) {
  const rate = 16000, n = rate * 4, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < rate; i++) b.writeInt16LE(Math.round(9000 * Math.sin(2 * Math.PI * 160 * i / rate) * Math.abs(Math.sin(2 * Math.PI * 4 * i / rate))), 44 + i * 2);
  fs.writeFileSync(file, b);
  return file;
}
/* 16 kHz mono 16-bit */
function samples(file) {
  const b = fs.readFileSync(file), s = b.indexOf("data") + 8;
  return Array.from(new Int16Array(b.buffer.slice(b.byteOffset + s, b.byteOffset + s + ((b.length - s) & ~1))));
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

/* Without Playwright, which would keep hold of the ended page. */
async function crash() {
  const { spawn, execFileSync } = require("child_process");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "lumina-health-"));
  const app = spawn(path.resolve(APP), ["--user-data-dir=" + profile, "--remote-debugging-port=0", "--host-resolver-rules=MAP *.supabase.co ~NOTFOUND"],
    { stdio: "ignore", env: Object.assign({}, process.env, { LUMINA_BACKEND: "http://127.0.0.1:9", LUMINA_NO_UPDATES: "1" }) });
  async function drawn() {
    const port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0];
    const t = (await (await fetch("http://127.0.0.1:" + port + "/json/list")).json()).find((x) => x.type === "page");
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    try {
      return await within(new Promise((yes, no) => {
        ws.onerror = () => no(new Error("no page"));
        ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "document.readyState === 'complete' && document.body.innerText.length > 50 && location.href", returnByValue: true } }));
        ws.onmessage = (e) => { const m = JSON.parse(e.data);
          /* a page that is ending or starting answers with an error: not drawn yet, ask again */
          if (m.id === 1) m.result && m.result.result ? yes(m.result.result.value) : no(new Error((m.error && m.error.message) || "no answer")); };
      }), 2000);
    } finally { ws.close(); }
  }
  async function wait(ms) {
    const s = Date.now();
    let v = "";
    while (Date.now() - s < ms) { try { v = await drawn(); } catch (e) { v = String(e.message); } if (/^lumina:/.test(v)) return { ms: Date.now() - s, url: v }; await sleep(300); }
    return { late: v };
  }
  const pages = () => execFileSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='" + path.basename(APP) + "'\" | Where-Object { $_.CommandLine -like '*--type=renderer*" + path.basename(profile) + "*' } | ForEach-Object { $_.ProcessId }"], { encoding: "utf8" }).trim().split(/\s+/).filter(Boolean);
  try {
    const first = await wait(20000);
    check("the app opens", !!first.url, first);
    const pids = pages();
    note("ending the page's process " + pids);
    pids.forEach((p) => process.kill(+p));
    await sleep(500);
    const again = await wait(15000);
    check("an ended window opens again", pids.length && again.url, again);
  } catch (e) { check("the run finished", false, String(e.stack || e).slice(0, 600)); }
  app.kill();
}
/* how much of two sentences is the same, letter by letter in order: 0 to 1 */
function alike(a, b) {
  const only = (s) => s.replace(/[^ก-๙a-z0-9]/gi, "").toLowerCase();
  a = only(a); b = only(b);
  let row = new Array(b.length + 1).fill(0);
  for (const c of a) {
    const next = [0];
    for (let j = 1; j <= b.length; j++) next[j] = c === b[j - 1] ? row[j - 1] + 1 : Math.max(row[j], next[j - 1]);
    row = next;
  }
  return Math.round(200 * row[b.length] / (a.length + b.length || 1)) / 100;
}
function finish() {
  fs.mkdirSync(OUTDIR, { recursive: true });
  fs.writeFileSync(path.join(OUTDIR, SCENARIO + ".json"), JSON.stringify(out, null, 1));
  const bad = out.checks.filter((c) => !c.ok).length;
  console.log(out.checks.length - bad + " of " + out.checks.length + " checks passed");
  process.exit(bad && !REPORT_ONLY ? 1 : 0);
}

async function main() {
  if (SCENARIO === "crash") { await crash(); return finish(); }
  fs.mkdirSync(OUTDIR, { recursive: true });
  const server = await serve();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "lumina-health-"));
  const args = ["--no-sandbox", "--user-data-dir=" + profile, "--host-resolver-rules=MAP *.supabase.co ~NOTFOUND", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];
  args.push("--use-file-for-fake-audio-capture=" + (WAV ? path.resolve(WAV) : speechLikeWav(path.join(profile, "talk.wav"))));
  const isDir = fs.statSync(APP).isDirectory();
  const el = await _electron.launch({
    executablePath: isDir ? require(path.resolve(APP, "node_modules/electron")) : path.resolve(APP), args: (isDir ? [path.resolve(APP)] : []).concat(args),
    env: Object.assign({}, process.env, { LUMINA_BACKEND: "http://127.0.0.1:" + server.address().port, LUMINA_NO_UPDATES: "1" }, SCENARIO === "voice" ? { LUMINA_VOICE_REST_MS: "15000" } : {})
  });
  let sampling = true;
  const proc = el.process();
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

    if (SCENARIO === "quit") {
      const gone = new Promise((r) => proc.once("exit", () => r("ended")));
      await el.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows()[0];
        w.on("unresponsive", () => { global.__stuck = true; });
        w.webContents.executeJavaScript("setTimeout(function () { for (;;) { /* hung */ } }, 50); 1");
      });
      await sleep(1000);
      const h0 = Date.now();
      let seen = false;
      while (!seen && Date.now() - h0 < 25000) {
        within(page.mouse.click(300, 300), 500);
        await sleep(1000);
        seen = await within(el.evaluate(() => !!global.__stuck), 2000) === true;
      }
      note("noticed as stuck: " + seen + " after " + (Date.now() - h0) + " ms");
      const q = Date.now();
      sampling = false;
      within(el.evaluate(({ app }) => { setTimeout(() => app.quit(), 10); }), 2000);
      const r = await within(gone, 20000);
      check("Lumina ends when its page hangs", r === "ended", { ms: Date.now() - q });
    }

    if (SCENARIO === "speed") {
      const turn = (pcm, lang) => page.evaluate(async (x) => {
        const s = performance.now(), r = await LM.voice._hear(Float32Array.from(x.pcm, (v) => v / 32768), x.lang, true);
        return { ms: Math.round(performance.now() - s), text: r.text, lang: r.lang };
      }, { pcm, lang });
      const en = samples(WAV), th = THAI ? samples(THAI) : null;
      out.speed = { firstIncludingLoading: await turn(en, "en-US") };
      out.speed.english = [await turn(en, "en-US"), await turn(en, "th-TH")];
      if (th) out.speed.thai = [await turn(th, "en-US"), await turn(th, "th-TH")];
      out.speed.info = await page.evaluate(() => [LM.whisper ? LM.whisper.info("voice") : "in the window", navigator.hardwareConcurrency, typeof SharedArrayBuffer, localStorage.getItem("lumina.whisper.speed.v1")]);
      console.log("     " + JSON.stringify(out.speed, null, 1));
      check("English is heard as English", out.speed.english.every((x) => x.lang === "en-US" && /country/i.test(x.text)));
      if (th) check("Thai is heard as Thai", out.speed.thai.every((x) => x.lang === "th-TH" && /[\u0E00-\u0E7F]{4}/.test(x.text)));
      const g = await within(page.evaluate(() => Math.round(window.__gap)), 90000);
      check("the window keeps answering", typeof g === "number" && g < 1500, { longestPauseMs: g });
    }

    if (SCENARIO === "voice") {
      const total = () => (out.samples.slice(-1)[0] || {}).total;
      const st = await within(page.evaluate(() => LM.tts.own), 5000);
      check("this computer can have Lumina's own voice", st && st.supported, st);
      note("downloading both voices");
      const d0 = Date.now();
      await page.evaluate(() => { LM.tts.warm(["en-US", "th-TH"]); });
      const got = await within(page.waitForFunction(() => LM.tts.ready("en") && LM.tts.ready("th"), null, { timeout: 240000, polling: 250 }), 241000);
      check("both voices arrive", got && !got.late && !got.failed, { ms: Date.now() - d0, status: await page.evaluate(() => LM.tts.own) });
      const before = total();
      const lines = [
        ["en-cold", "en-US", "Hi, I'm Lumi. How's your day going?"],
        ["en", "en-US", "You have a meeting at 9:30 tomorrow, so remember to send the file on Discord."],
        ["th-cold", "th-TH", "สวัสดี เราชื่อลูมิ วันนี้เป็นไงบ้าง"],
        ["th", "th-TH", "พรุ่งนี้มีประชุมตอน 9:30 น. อย่าลืมส่งไฟล์ให้ครูก่อนหกโมงเย็นนะ"]
      ];
      out.voice = {};
      for (const [name, lang, text] of lines) {
        const r = await within(page.evaluate(async (x) => {
          const parts = [];
          if (!window.__parts) luminaDesktop.voice.onAudio((m) => { if (m.pcm) window.__parts.push([Array.from(m.pcm), m.pause]); });
          window.__parts = parts;
          const s = performance.now(), v = LM.tts.best(x.lang);
          let first = 0;
          await new Promise((yes) => LM.tts.line(x.text, { lang: x.lang, voice: v, rate: 1 }).play(() => { first = performance.now() - s; }, yes));
          return { voice: v.name, firstSoundMs: Math.round(first), endedMs: Math.round(performance.now() - s), parts };
        }, { lang, text }), 90000);
        if (!r || !r.parts) { check(name + ": the line is read", false, r); continue; }
        const pcm = [].concat(...r.parts.map((p) => p[0].concat(new Array(Math.round(p[1] * 24000)).fill(0))));
        const b = Buffer.alloc(44 + pcm.length * 2);
        b.write("RIFF", 0); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
        b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(pcm.length * 2, 40);
        pcm.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
        fs.writeFileSync(path.join(OUTDIR, "voice-" + name + ".wav"), b);
        out.voice[name] = { voice: r.voice, firstSoundMs: r.firstSoundMs, endedMs: r.endedMs, seconds: Math.round(pcm.length / 240) / 100 };
        check(name + ": read by Lumina's own voice", r.parts.length && /Lumina/.test(r.voice) && r.firstSoundMs < (/cold/.test(name) ? 15000 : 8000), out.voice[name]);
        if (process.env.HEAR_BACK === "1") {
          const heard = await within(page.evaluate(async (x) => {
            const n = Math.floor(x.pcm.length * 2 / 3), p = new Float32Array(n);
            for (let i = 0; i < n; i++) { const k = i * 1.5, a = Math.floor(k); p[i] = x.pcm[a] + ((x.pcm[a + 1] || 0) - x.pcm[a]) * (k - a); }
            return (await LM.whisper.hear("voice", p, { lang: x.lang, auto: false })).text;
          }, { pcm, lang }), 180000);
          out.voice[name].heardBack = heard;
          /* the small Whisper misspells Thai, so the whole sentence is compared, not one word:
             these lines score 0.68 or more, an unrelated Thai sentence at most 0.33 */
          const want = text.replace("9:30 น.", "9 โมงครึ่ง").replace("หกโมง", "6 โมง"), score = alike(want, String(heard));
          check(name + ": Whisper hears the same sentence back", score >= (/^th/.test(name) ? 0.55 : 0.8), { heard, score });
        }
      }
      if (process.env.HEAR_BACK === "1") await page.evaluate(() => LM.whisper.end("voice"));

      note("a call: something is heard, a reply is written word by word");
      const turn = await within(page.evaluate(async () => {
        const real = LM.whisper, log = { phases: [] };
        LM.whisper = { ready: () => true, use: () => Promise.resolve(), rest() { /* nothing to end */ }, hear: async () => (log.heard ? { text: "", lang: "en-US", ms: 100 } : { text: "what should I do today", lang: "en-US", ms: 100 }) };
        const words = "Start with the chemistry sheet, because it's due first. Then take a break and go outside for a while. After that, finish the video.".split(/(?<= )/);
        const host = {
          bot: false, title: "Lumi", who: "lumi", members: [], lang: "en-US", auto: false, setLang() { /* fixed */ }, mount() { /* no face */ }, busy: () => false, stop() { /* done */ },
          onPhase: (p) => log.phases.push([p, Math.round(performance.now())]),
          send: async (text, o) => { log.heard = log.heard || performance.now(); for (const w of words) { await new Promise((r) => setTimeout(r, 60)); log.firstWord = log.firstWord || performance.now(); o.delta(w); } return {}; }
        };
        /* the fake microphone beeps all the time: don't let that interrupt */
        const kept = localStorage.getItem("lumina.voice.v1");
        localStorage.setItem("lumina.voice.v1", JSON.stringify(Object.assign(JSON.parse(kept || "{}"), { bargeSet: true, bargeIn: false })));
        LM.voice.start(host);
        await new Promise((r) => { const i = setInterval(() => { const p = log.phases.map((x) => x[0]), s = p.lastIndexOf("speaking"); if (s > 0 && p.indexOf("listening", s) > 0) { clearInterval(i); r(); } }, 50); setTimeout(r, 50000); });
        LM.voice.stop();
        if (kept === null) localStorage.removeItem("lumina.voice.v1"); else localStorage.setItem("lumina.voice.v1", kept);
        LM.whisper = real;
        const speaking = log.phases.filter((p) => p[0] === "speaking").map((p) => p[1]);
        return { firstWordToVoiceMs: Math.round(speaking[0] - log.firstWord), sentences: speaking.length, tookMs: Math.round(speaking[speaking.length - 1] - speaking[0]), phases: log.phases.map((p) => p[0]).join(" ") };
      }), 70000);
      out.voice.call = turn;
      check("in a call the voice starts while the reply is still being written", turn && turn.sentences >= 3 && turn.firstWordToVoiceMs < 6000, turn);
      const g = await within(page.evaluate(() => Math.round(window.__gap)), 5000);
      check("the window keeps answering", typeof g === "number" && g < 1500, { longestPauseMs: g });
      const top = Math.max(...out.samples.map((x) => x.total));
      await sleep(22000);
      check("the voice's memory comes back", total() < before + 120, { before, highest: top, after: total() });
      check("no page errors", !out.errors.length, out.errors.slice(0, 5));
    }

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
      await sleep(SCENARIO === "early" ? 1200 : 45000);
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
      await sleep(10000);
      if (SCENARIO === "mic" && WAV) check("speech becomes text", /country/i.test(String(await within(page.evaluate(() => document.getElementById("bot-input").value), 60000))));
      await sleep(36000);
      check("the memory comes back once the mic is off", (out.samples.slice(-1)[0] || {}).total < 450, { mb: (out.samples.slice(-1)[0] || {}).total });
      note("tracks " + JSON.stringify(await within(page.evaluate(() => window.__tracks.map((t) => t.readyState)), 5000)));
    }

    if (SCENARIO === "call") {
      note("starting a voice call");
      await within(page.evaluate(() => LM.voice.start()), 60000);
      await sleep(45000);
      note("heard " + JSON.stringify(await within(page.evaluate(() => [document.querySelector(".vb-status").textContent, document.querySelector(".vb-heard").textContent]), 30000)));
      const s = Date.now();
      await within(page.evaluate(() => LM.voice.stop()), 90000);
      check("the call ends when you hang up", Date.now() - s < 1000, { ms: Date.now() - s });
      const g = await within(page.evaluate(() => Math.round(window.__gap)), 90000);
      check("the window keeps answering", typeof g === "number" && g < 1500, { longestPauseMs: g });
      await sleep(40000);
      check("the memory comes back after the call", (out.samples.slice(-1)[0] || {}).total < 450, { mb: (out.samples.slice(-1)[0] || {}).total });
    }

    if (SCENARIO !== "quit") await within(page.screenshot({ path: path.join(OUTDIR, SCENARIO + ".png") }), 15000);
  } catch (e) { check("the run finished", false, String(e.stack || e).slice(0, 800)); }
  sampling = false;
  const top = out.samples.reduce((m, x) => Math.max(m, x.total), 0), end = out.samples.slice(-1)[0] || {};
  const limit = +process.env.HEALTH_MAX_MB || (SCENARIO === "clean" || SCENARIO === "old" ? 500 : process.env.HEAR_BACK === "1" ? 2400 : 2000);   /* Whisper and the voice together */
  if (SCENARIO !== "quit") check("memory stays under " + limit + " MB", out.samples.length > 3 && top < limit, { highest: top, atTheEnd: end.total, highestCpu: out.samples.reduce((m, x) => Math.max(m, x.cpu), 0) });
  ["errors", "console", "reports"].forEach((k) => { if (out[k].length) console.log("---- " + k + "\n" + out[k].map((x) => typeof x === "string" ? x : JSON.stringify(x)).slice(0, 40).join("\n")); });
  if ((await within(el.close().then(() => 1), 10000)) !== 1) { try { proc.kill(); } catch (e) { /* gone */ } }
  finish();
}
main().catch((e) => { console.error(e); process.exit(1); });
