#!/usr/bin/env node
/* Checks voice chat (js/voice.js) in real Chrome and takes screenshots and a
   screen recording, for review. Run by .github/workflows/voice-screenshots.yml:

     node tools/voice-shots.js <out-dir> <speech.wav> [<thai.wav>]

   Serves a copy of the site with Supabase switched off and answers
   /api/chat with a canned reply, so no account or model is used.
   1. Browser speech recognition (as in Chrome and Edge): a pretend
      recognizer "hears" scripted sentences; the system voice is replaced by
      one that records what it was asked to say. Checks a full turn, that
      the reply is read sentence by sentence, code is skipped, Space cuts
      Lumina off, and the turn lands in the chat.
   2. The desktop app: the page gets a desktop bridge, Chrome's fake
      microphone plays <speech.wav>, and the real Whisper model transcribes
      it on the machine. Checks that the transcript becomes a message.
   3. Lumina Bot's loudness line against a microphone that plays quiet, then
      loud; asking it to hang up; and the same talk bar and attach menu in
      Lumina Code.
   Exits non-zero if a check fails; results.json lists what was seen.   */
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");
const { chromium } = require("playwright-core");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.resolve(process.argv[2] || "shots");
const WAV = process.argv[3] ? path.resolve(process.argv[3]) : "";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2" };
const THAI = process.argv[4] ? path.resolve(process.argv[4]) : "";
const results = { checks: [] };

function check(name, ok, detail) {
  results.checks.push({ name: name, ok: !!ok, detail: detail === undefined ? "" : detail });
  console.log((ok ? "ok   " : "FAIL ") + name + (detail ? "  " + JSON.stringify(detail).slice(0, 300) : ""));
}

/* the microphone plays its file over and over: without silence after it,
   a turn never ends */
function withPause(file, seconds) {
  const b = fs.readFileSync(file), at = b.indexOf("data"), rate = b.readUInt32LE(28);
  const more = Buffer.alloc(rate * seconds), size = Math.min(b.readUInt32LE(at + 4), b.length - at - 8);
  const out = Buffer.concat([b.subarray(0, at + 8 + size), more]);
  out.writeUInt32LE(size + more.length, at + 4);
  out.writeUInt32LE(out.length - 8, 4);
  const to = path.join(OUT, "speech-and-a-pause.wav");
  fs.writeFileSync(to, out);
  return to;
}

function serve() {
  const server = http.createServer(function (req, res) {
    let rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (rel === "/") rel = "/index.html";
    if (rel === "/sw.js") { res.writeHead(404); res.end(); return; }
    /* the desktop app hands out the speech library itself (desktop/main.js) */
    const lib = /^\/lib\/transformers\/([\w.-]+\.m?js)$/.exec(rel);
    if (lib) {
      const from = /const TRANSFORMERS = "([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, "desktop", "main.js"), "utf8"))[1];
      fetch(from + lib[1]).then(async function (r) {
        res.writeHead(r.ok ? 200 : 502, { "Content-Type": "text/javascript" });
        res.end(r.ok ? Buffer.from(await r.arrayBuffer()) : "");
      }).catch(function () { res.writeHead(502); res.end(); });
      return;
    }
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

const REPLIES = [
  "Bangkok is the capital of Thailand. It's also the biggest city in the country, with about eleven million people. Want some places to visit?",
  "Sure. Here's a tiny script that prints the date:\n\n```js\nconsole.log(new Date().toISOString());\n```\n\nSave it as date.js and run it with Node. " +
    "It prints the current time in UTC. You can change the format with toLocaleString if you want your own time zone. " +
    "That's handy for logs. It also works in the browser console. Let me know if you want it to run every minute."
];

/* the talk bar's own checks: what Lumina and a companion do with a pause,
   a task asked for out loud, and Thai polite endings */
const TASKS = {
  chat: "Sure, it's on your list.\n[[todo: Buy milk | 2030-01-02 18:00]]",
  botAdd: "ได้เลยครับ เพิ่มให้แล้วนะคะ พรุ่งนี้เดี๋ยวเตือนค่ะ\n[[todo: โทรหาแม่ | 2030-01-02 18:00]]",
  botDone: "เก่งมากค่ะ ติ๊กให้แล้วนะครับ คะแนนเต็มไปเลย\n[[done: โทรหาแม่]]"
};
function said(body) {
  const u = (body.messages || []).filter(function (m) { return m.role === "user"; }).pop();
  return u ? String(typeof u.content === "string" ? u.content : JSON.stringify(u.content)) : "";
}

/* /api/chat: OpenAI-style stream, a few words at a time */
function chatRoute(seen) {
  return async function (route) {
    const body = route.request().postDataJSON() || {};
    seen.push(body);
    const user = (body.messages || []).filter(function (m) { return m.role === "user"; }).pop();
    const asked = said(body);
    const text = /buy milk/i.test(asked) ? TASKS.chat : /โทรหาแม่.*เสร็จ|เสร็จแล้ว/.test(asked) ? TASKS.botDone : /โทรหาแม่/.test(asked) ? TASKS.botAdd :
      /call mom/i.test(asked) ? "Okay, noted." : /date/.test(asked) ? REPLIES[1] : REPLIES[0];
    const words = text.split(/(?<= )/);
    let sse = "";
    words.forEach(function (w) { sse += "data: " + JSON.stringify({ choices: [{ delta: { content: w } }] }) + "\n\n"; });
    sse += "data: [DONE]\n\n";
    void user;
    await new Promise(function (r) { setTimeout(r, 700); });
    await route.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: sse });
  };
}

/* runs before the page: a recognizer that "hears" window.__utterances and a
   system voice that records what it says and takes ~45 ms a letter */
function fakeSpeech() {
  window.__utterances = [];
  window.__spoken = [];
  window.__recStarts = 0;
  window.__heardLog = [];
  window.__lastWord = 0;
  document.addEventListener("DOMContentLoaded", function () {
    new MutationObserver(function () {
      const h = document.querySelector(".vb-heard");
      if (h && h.textContent && window.__heardLog[window.__heardLog.length - 1] !== h.textContent) window.__heardLog.push(h.textContent);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  function FakeRec() { this.lang = ""; this.continuous = false; this.interimResults = false; this._on = false; }
  FakeRec.prototype.start = function () {
    const self = this;
    self._on = true;
    window.__recStarts++;
    const said = window.__utterances.shift();
    if (!said) return;
    /* "~2200" in a script is that long without a word */
    const words = said.split(" ");
    let i = 0;
    function result(text, final) {
      const res = [{ transcript: text, confidence: 0.9 }]; res.isFinal = final;
      return { resultIndex: 0, results: [res] };
    }
    (function step() {
      if (!self._on) return;
      i++;
      if (i <= words.length) {
        if (words[i - 1].charAt(0) === "~") { setTimeout(step, +words[i - 1].slice(1)); return; }
        window.__lastWord = Date.now();
        if (self.onresult) self.onresult(result(words.slice(0, i).filter(function (w) { return w.charAt(0) !== "~"; }).join(" "), i === words.length));
        setTimeout(step, 180);
      }
    })();
  };
  FakeRec.prototype.abort = function () { this._on = false; };
  FakeRec.prototype.stop = function () { this._on = false; };
  window.SpeechRecognition = FakeRec;
  window.webkitSpeechRecognition = FakeRec;

  function Utt(text) { this.text = text; this.lang = ""; this.voice = null; this.rate = 1; }
  window.SpeechSynthesisUtterance = Utt;
  const voices = [
    { name: "Microsoft Aria Online (Natural) - English (United States)", lang: "en-US", voiceURI: "aria", default: false },
    { name: "Microsoft David - English (United States)", lang: "en-US", voiceURI: "david", default: true },
    { name: "Google UK English Female", lang: "en-GB", voiceURI: "g-uk", default: false },
    { name: "Microsoft Premwadee Online (Natural) - Thai (Thailand)", lang: "th-TH", voiceURI: "premwadee", default: false }
  ];
  let current = null, timer = null;
  const synth = {
    getVoices: function () { return voices; },
    addEventListener: function () {},
    speak: function (u) {
      if (!u.text) return;
      window.__spoken.push({ text: u.text, voice: u.voice && u.voice.name, rate: u.rate });
      current = u;
      timer = setTimeout(function () { current = null; if (u.onend) u.onend(); }, 300 + u.text.length * 45);
    },
    cancel: function () { clearTimeout(timer); const u = current; current = null; if (u && u.onerror) u.onerror({ error: "interrupted" }); },
    get speaking() { return !!current; }
  };
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
}

/* the desktop app's bridge: every call answers with nothing */
function fakeDesktop() {
  const noop = async function () { return {}; };
  const sub = new Proxy({}, { get: function (t, k) { return /^on[A-Z]/.test(k) ? function () {} : noop; } });
  window.luminaDesktop = new Proxy({}, { get: function (t, k) { return k === "remote" ? sub : (/^on[A-Z]/.test(k) ? function () {} : noop); } });
}

async function phase(page) { return page.evaluate(function () { const r = document.querySelector(".voice-bar"); return r ? r.dataset.phase : ""; }); }
async function waitPhase(page, want, ms) {
  await page.waitForFunction(function (w) { const r = document.querySelector(".voice-bar"); return r && r.dataset.phase === w; }, want, { timeout: ms || 15000, polling: 50 });
}

async function browserSpeech(browser, base, size) {
  const ctx = await browser.newContext({
    viewport: { width: size.w, height: size.h }, deviceScaleFactor: 2, isMobile: !!size.mobile, hasTouch: !!size.mobile,
    colorScheme: "dark", permissions: ["microphone"],
    recordVideo: size.video && !process.env.NO_VIDEO ? { dir: path.join(OUT, "video-tmp"), size: { width: size.w, height: size.h } } : undefined
  });
  await ctx.addInitScript(fakeSpeech);
  const seen = [];
  await ctx.route("**/api/chat", chatRoute(seen));
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", function (e) { errors.push(e.message); console.error("[page] " + e.message); });
  page.on("crash", function () { console.error("[crash] page crashed (" + size.name + ")"); });
  page.on("console", function (m) { if (m.type() === "error") console.error("[console] " + m.text()); });
  console.log("open " + size.name);
  await page.goto(base + "/index.html");
  console.log("loaded " + size.name);
  await page.waitForSelector("#composer-voice", { timeout: 15000 });
  const n = size.name;
  try { await runTurns(page, n, size, seen, errors); }
  catch (e) {
    await page.screenshot({ path: path.join(OUT, n + "-failed.png") }).catch(function () {});
    const st = await page.evaluate(function () { const r = document.querySelector(".voice-bar"); return r ? { phase: r.dataset.phase, status: r.querySelector(".vb-status").textContent, heard: r.querySelector(".vb-heard").textContent, starts: window.__recStarts, heardLog: window.__heardLog, spoken: window.__spoken.length } : null; }).catch(function () { return null; });
    console.error("[state] " + JSON.stringify(st));
    throw e;
  } finally { await ctx.close(); }
}

async function runTurns(page, n, size, seen, errors) {
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, n + "-1-composer.png") });

  await page.evaluate(function () { window.__utterances.push("What's the capital of Thailand"); });
  await page.click("#composer-voice");
  await page.waitForFunction(function () { return window.__heardLog.some(function (t) { return t.split(" ").length >= 3; }); }, null, { polling: 100, timeout: 30000 });
  await page.screenshot({ path: path.join(OUT, n + "-2-listening.png") });
  await waitPhase(page, "thinking");
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(OUT, n + "-3-thinking.png") });
  await waitPhase(page, "speaking");
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(OUT, n + "-4-speaking.png") });
  check(n + ": the chat stays in view while talking, the message box steps aside, no language picker", await page.evaluate(function () {
    const bar = document.querySelector(".voice-bar");
    return !!document.querySelector("#messages .msg.by-voice").offsetParent && !document.querySelector("#composer-area .composer").offsetParent &&
      !bar.querySelector("select[name=lang], select[aria-label*=language]") && bar.getBoundingClientRect().height < window.innerHeight * 0.45;
  }));
  await waitPhase(page, "listening", 30000);
  const spoken1 = await page.evaluate(function () { return window.__spoken.map(function (s) { return s.text; }); });
  if (size.name === "desktop") {
    check("turn 1: heard text was sent as a chat message", seen.length === 1 && JSON.stringify(seen[0].messages).indexOf("capital of Thailand") >= 0);
    check("turn 1: system prompt asks for short spoken replies", JSON.stringify(seen[0].messages[0]).indexOf("voice call") >= 0);
    check("turn 1: reply read out sentence by sentence", spoken1.length === 3 && spoken1[0] === "Bangkok is the capital of Thailand.", spoken1);
    const v = await page.evaluate(function () { return window.__spoken[0].voice; });
    check("turn 1: best-sounding English voice picked", /Aria Online \(Natural\)/.test(v || ""), v);
    check("back to listening after the reply", (await phase(page)) === "listening");

    /* turn 2: cut Lumina off with Space while it reads a long reply */
    await page.evaluate(function () { window.__utterances.push("Write me a script that prints the date"); });
    await page.evaluate(function () { LM.voice.stop(); });
    await page.waitForTimeout(200);
    await page.click("#composer-voice");
    await waitPhase(page, "speaking", 20000);
    await page.waitForTimeout(3500);
    const before = await page.evaluate(function () { return window.__spoken.length; });
    await page.keyboard.press("Space");
    await page.waitForTimeout(300);
    const ph = await phase(page);
    await page.waitForTimeout(2500);
    const spoken2 = await page.evaluate(function () { return window.__spoken.map(function (s) { return s.text; }); });
    check("turn 2: code block not read, a note said instead", spoken2.indexOf("I've put the code in the chat.") >= 0 && !spoken2.some(function (s) { return /console\.log/.test(s); }), spoken2.slice(spoken1.length));
    check("Space interrupts: listening again, nothing more read", ph === "listening" && spoken2.length === before, { phase: ph, before: before, after: spoken2.length });
    await page.click(".vb-gear");
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, n + "-5-settings.png") });
    await page.click(".vb-done");
    await page.click(".vb-end");
    await page.waitForTimeout(500);
    const chatText = await page.evaluate(function () { return document.getElementById("messages").innerText; });
    check("spoken messages carry the voice mark", await page.evaluate(function () { return document.querySelectorAll("#messages .msg.by-voice").length >= 4; }));
    check("both turns are in the chat after the talk", /capital of Thailand/.test(chatText) && /prints the date/.test(chatText) && /Bangkok is the capital/.test(chatText));
    check("talk bar closed, message box back", await page.evaluate(function () { return document.querySelector(".voice-bar").hidden && !!document.querySelector("#composer-area .composer").offsetParent; }));
    await page.screenshot({ path: path.join(OUT, n + "-6-chat-after.png") });
    check("no page errors", errors.length === 0, errors);
  }
}

/* pauses, tasks and Thai endings, at phone size */
async function talkChecks(browser, base) {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "dark", permissions: ["microphone"] });
  await ctx.addInitScript(fakeSpeech);
  const seen = [], times = [];
  const route = chatRoute(seen);
  await ctx.route("**/api/chat", function (r) { times.push(Date.now()); return route(r); });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", function (e) { errors.push(e.message); console.error("[page] " + e.message); });
  try {
    await page.goto(base + "/index.html");
    await page.waitForSelector("#composer-voice", { timeout: 15000 });
    const talk = async function (button, line) {
      const n = seen.length;
      await page.evaluate(function (x) { window.__utterances.push(x); LM.voice.stop(); }, line);
      await page.waitForTimeout(150);
      await page.click(button);
      for (let i = 0; i < 200 && seen.length === n; i++) await page.waitForTimeout(100);
      const lag = times[times.length - 1] - (await page.evaluate(function () { return window.__lastWord; }));
      await waitPhase(page, "listening", 30000);
      return lag;
    };

    let n = seen.length;
    await talk("#composer-voice", "please remind me to ~2100 call mom tomorrow");
    check("a 2 s pause in the middle of a sentence doesn't cut you off", seen.length === n + 1 && /remind me to call mom tomorrow/.test(said(seen[seen.length - 1])), said(seen[seen.length - 1]));
    n = seen.length;
    await talk("#composer-voice", "I want to tell you something. ~2200 It is about bread");
    check("nor after a full stop the recognizer added", seen.length === n + 1 && /something\. It is about bread/.test(said(seen[seen.length - 1])), said(seen[seen.length - 1]));
    n = seen.length;
    await talk("#composer-voice", "I was thinking we could go and ~4000 buy some bread");
    check("an unfinished sentence gets more than 4 s", seen.length === n + 1 && /go and buy some bread/.test(said(seen[seen.length - 1])), said(seen[seen.length - 1]));
    results.lag = {
      finishedEnglish: await talk("#composer-voice", "What is the capital of Thailand today"),
      open: await talk("#composer-voice", "I have a question about Thailand"),
      finishedThai: await talk("#composer-voice", "พรุ่งนี้อากาศเป็นยังไงครับ")
    };
    check("a finished sentence is answered within about three seconds", results.lag.finishedThai < 3000 && results.lag.finishedEnglish < 3000, results.lag);
    n = seen.length;
    await page.evaluate(function () { window.__utterances.push("hang up please"); LM.voice.stop(); });
    await page.waitForTimeout(150);
    await page.click("#composer-voice");
    await page.waitForFunction(function () { return !LM.voice.active(); }, null, { timeout: 8000 });
    check("hang up ends a talk with Lumina, and nothing is sent", seen.length === n);

    await talk("#composer-voice", "add buy milk to my list please");
    const main = await page.evaluate(function () {
      const todos = LM.botStore.data.todos.map(function (x) { return x.title + (x.done ? " (done)" : ""); });
      const last = Array.from(document.querySelectorAll("#messages .msg-assistant")).pop();
      return { todos: todos, text: last.innerText };
    });
    check("Lumina adds a task you ask for out loud and shows it", main.todos.indexOf("Buy milk") >= 0 && /Added: Buy milk/.test(main.text) && !/\[\[/.test(main.text), main);
    check("the to-do markers aren't read out", await page.evaluate(function () { return !window.__spoken.some(function (s) { return /todo|\[\[/.test(s.text); }); }));
    await page.screenshot({ path: path.join(OUT, "phone-7-task.png") });
    await page.evaluate(function () { LM.voice.stop(); });

    /* Lumina Bot */
    await page.click('#tabbar [data-view="bot"]');
    await page.waitForTimeout(600);
    /* the first visit opens "Hi, I'm Lumi"; a phone shows the list of companions */
    const meet = async function () { const b = await page.$(".bm-sheet .bot-primary"); if (b) { await b.click(); await page.waitForTimeout(400); } };
    await meet();
    await page.click('#bot-list [data-id="lumi"]');
    await page.waitForTimeout(600);
    await meet();
    await page.waitForSelector("#bot-call", { timeout: 15000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, "bot-1-composer.png") });
    await page.evaluate(function () { window.__spoken.length = 0; });
    await talk("#bot-call", "ช่วยเตือนให้โทรหาแม่พรุ่งนี้หกโมงเย็นหน่อย");
    await page.screenshot({ path: path.join(OUT, "bot-2-task-added.png") });
    await talk("#bot-call", "โทรหาแม่เสร็จแล้ว");
    await page.screenshot({ path: path.join(OUT, "bot-3-task-done.png") });
    const bot = await page.evaluate(function () {
      return {
        todo: LM.botStore.data.todos.filter(function (x) { return x.title === "โทรหาแม่"; }).map(function (x) { return x.done; }),
        bubbles: Array.from(document.querySelectorAll("#bot-thread .bm.by-voice")).map(function (x) { return x.innerText.replace(/\s+/g, " ").trim(); }),
        rows: document.querySelectorAll("#bot-thread .bm-call").length,
        spoken: window.__spoken.map(function (s) { return s.text; }),
        composer: !!document.querySelector("#bot-composer-area .composer").offsetParent,
        phone: !!document.querySelector("#bot-head #bot-call")
      };
    });
    check("Lumina Bot adds and finishes a task by voice", bot.todo.length === 1 && bot.todo[0] === true, bot.todo);
    check("Lumina Bot shows both sides as voice bubbles, not one call row", bot.bubbles.length >= 4 && bot.rows === 0, bot.bubbles);
    const replies = bot.spoken.concat(bot.bubbles.filter(function (x) { return !/หน่อย$|เสร็จแล้ว$/.test(x); })).join(" ");
    check("Lumina Bot never says khrap or kha, and keeps คะแนน", !/ครับ|ค่ะ|คะ(?!แน)/.test(replies) && /คะแนน/.test(replies), bot.spoken);
    check("the call button in the header is gone", !bot.phone);
    await page.evaluate(function () { LM.voice.stop(); });
    await page.waitForTimeout(200);
    check("no page errors in the talk checks", errors.length === 0, errors);
  } catch (e) {
    await page.screenshot({ path: path.join(OUT, "talk-failed.png") }).catch(function () {});
    throw e;
  } finally { await ctx.close(); }
}

/* a microphone: 2 s of a quiet room, 2 s of soft talk, 2 s of loud talk, over and over */
function micFile(file) {
  const rate = 48000, n = rate * 6, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF"); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / rate, how = [0.0008, 0.02, 0.45][Math.floor(t / 2)];
    const voice = [1, 2, 3, 4, 5].reduce(function (v, h) { return v + Math.sin(2 * Math.PI * 150 * h * t) / h; }, 0) / 2;
    b.writeInt16LE(Math.round(32767 * how * voice * (0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t))), 44 + i * 2);
  }
  fs.writeFileSync(file, b);
}

async function botAndCode(base) {
  const mic = path.join(OUT, "mic.wav");
  micFile(mic);
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : process.env.CHROME_CHANNEL || "chrome", executablePath: process.env.CHROME_PATH || undefined,
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=" + mic, "--autoplay-policy=no-user-gesture-required"]
  });
  const errors = [];
  const open = async function (size, seen) {
    const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, deviceScaleFactor: 2, isMobile: !!size.mobile, hasTouch: !!size.mobile, colorScheme: size.light ? "light" : "dark", permissions: ["microphone"] });
    await ctx.addInitScript(fakeSpeech);
    await ctx.route("**/api/chat", chatRoute(seen));
    const page = await ctx.newPage();
    page.on("pageerror", function (e) { errors.push(e.message); console.error("[page] " + e.message); });
    await page.goto(base + "/index.html");
    await page.waitForSelector("#composer-voice", { timeout: 15000 });
    if (size.light) await page.evaluate(function () { document.documentElement.setAttribute("data-theme", "light"); });
    await page.waitForTimeout(400);
    return page;
  };
  const show = function (page, view) { return page.evaluate(function (v) { document.querySelector('[data-view="' + v + '"]').click(); }, view); };
  const closed = function (page) { return page.waitForFunction(function () { const r = document.querySelector(".voice-bar"); return !r || r.hidden; }, null, { timeout: 8000, polling: 50 }).then(function () { return true; }, function () { return false; }); };
  try {
    /* ---------- Lumina Bot ---------- */
    const seen = [];
    let page = await open({ w: 393, h: 852, mobile: true }, seen);
    await show(page, "bot");
    await page.waitForTimeout(600);
    const meet = async function () { const b = await page.$(".bm-sheet .bot-primary"); if (b) { await b.click(); await page.waitForTimeout(400); } };
    await meet();
    await page.click('#bot-list [data-id="lumi"]');
    await page.waitForTimeout(600);
    await meet();
    await page.waitForSelector("#bot-call", { timeout: 15000 });
    await page.click("#bot-call");
    await waitPhase(page, "listening");
    /* what the line shows against what the microphone hears, for a whole round */
    const line = await page.evaluate(async function () {
      const bars = Array.from(document.querySelectorAll(".vb-line i")), tall = function (b) { return +(/scaleY\(([\d.]+)\)/.exec(b.style.transform) || [0, 0])[1]; }, out = [];
      for (let i = 0; i < 80; i++) { await new Promise(function (r) { setTimeout(r, 90); }); out.push(Math.max.apply(null, bars.slice(-3).map(tall))); }
      return { shown: !!bars[0].offsetParent, bars: bars.length, levels: out };
    });
    const sorted = line.levels.slice().sort(function (a, b) { return a - b; }), at = function (f) { return sorted[Math.floor(f * (sorted.length - 1))]; };
    results.loudness = { quiet: at(0.08), soft: at(0.5), loud: at(0.92) };
    check("Lumina Bot: the line follows the microphone: flat when quiet, tall when loud", line.shown && at(0.08) < 0.2 && at(0.5) > at(0.08) + 0.12 && at(0.92) > at(0.5) + 0.15 && at(0.92) > 0.75, results.loudness);
    const until = async function (f) { for (let i = 0; i < 160; i++) { const l = await page.evaluate(function () { return Array.from(document.querySelectorAll(".vb-line i")).map(function (b) { return +(/scaleY\(([\d.]+)\)/.exec(b.style.transform) || [0, 0])[1]; }); }); if (f(l)) return; await page.waitForTimeout(50); } };
    const mean = function (l) { return l.reduce(function (a, b) { return a + b; }, 0) / l.length; };
    await until(function (l) { return mean(l) < 0.17; });
    await page.screenshot({ path: path.join(OUT, "bot-line-1-quiet.png") });
    await until(function (l) { return mean(l) > 0.62; });
    await page.screenshot({ path: path.join(OUT, "bot-line-2-loud.png") });
    await page.click(".vb-mute");
    await page.waitForTimeout(2300);
    check("Lumina Bot: muted, the line is flat", await page.evaluate(function () { return Array.from(document.querySelectorAll(".vb-line i")).every(function (b) { return /scaleY\(0\.12/.test(b.style.transform); }); }));
    await page.evaluate(function () { LM.voice.stop(); });

    const rows = function () { return page.evaluate(function () { return { n: document.querySelectorAll("#bot-thread .bm").length, spoken: window.__spoken.length, todos: LM.botStore.data.todos.length }; }); };
    for (const words of ["okay thanks you can hang up now", "ขอบคุณนะ วางสายให้หน่อย"]) {
      const before = await rows(), n = seen.length;
      await page.evaluate(function (x) { window.__utterances = [x]; }, words);
      await page.click("#bot-call");
      const off = await closed(page);
      await page.waitForTimeout(700);
      check("Lumina Bot hangs up and does nothing else: " + words, off && seen.length === n && JSON.stringify(await rows()) === JSON.stringify(before), await rows());
      if (!off) await page.evaluate(function () { LM.voice.stop(); });
    }
    for (const words of ["she hung up on me yesterday okay", "เมื่อวานเขาวางสายใส่ฉันนะ"]) {
      const n = seen.length;
      await page.evaluate(function (x) { window.__utterances = [x]; }, words);
      await page.click("#bot-call");
      for (let i = 0; i < 80 && seen.length === n; i++) await page.waitForTimeout(100);
      await waitPhase(page, "speaking", 15000).catch(function () {});
      check("Lumina Bot stays on when hanging up is only talked about: " + words, seen.length === n + 1 && (await phase(page)) === "speaking");
      await page.evaluate(function () { LM.voice.stop(); });
      await page.waitForTimeout(200);
    }
    await page.context().close();

    /* ---------- Lumina Code ---------- */
    for (const size of [{ name: "desktop", w: 1280, h: 800 }, { name: "phone", w: 393, h: 852, mobile: true }, { name: "light", w: 1280, h: 800, light: true }]) {
      const asked = [];
      page = await open(size, asked);
      await page.click("#chat-attach .attach-btn");
      await page.waitForTimeout(350);
      const look = function (id) { return page.evaluate(function (x) {
        const m = document.querySelector(x + " .attach-menu"), i = m.querySelector(".attach-menu-item"), b = document.querySelector(x + " .attach-btn"), c = getComputedStyle(m), d = getComputedStyle(i), e = getComputedStyle(b), r = m.getBoundingClientRect();
        return { inside: r.top >= 0 && r.bottom <= innerHeight, rows: Array.from(m.querySelectorAll("[data-act]")).map(function (y) { return y.dataset.act; }).join(), style: [c.backgroundColor, c.borderColor, c.borderRadius, d.fontFamily, d.fontSize, d.minHeight, d.color, e.width, e.height, e.borderRadius].join(" | ") };
      }, id); };
      const main = await look("#chat-attach");
      await page.screenshot({ path: path.join(OUT, "attach-chat-" + size.name + ".png") });
      await page.keyboard.press("Escape");
      await show(page, "code");
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(OUT, "code-" + size.name + ".png") });
      await page.click("#code-attach .attach-btn");
      await page.waitForTimeout(350);
      const mine = await look("#code-attach");
      await page.screenshot({ path: path.join(OUT, "attach-code-" + size.name + ".png") });
      check("Code (" + size.name + "): the attach button and menu look like main Lumina's, and fit the window", main.style === mine.style && main.rows === mine.rows && main.inside && mine.inside, main.style === mine.style ? [main.inside, mine.inside] : { main: main, code: mine });
      await page.keyboard.press("Escape");
      await page.evaluate(function () { window.__spoken.length = 0; window.__utterances = ["Write me a script that prints the date"]; });
      await page.click("#code-voice");
      await waitPhase(page, "speaking", 20000);
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(OUT, "code-talk-" + size.name + ".png") });
      await waitPhase(page, "listening", 60000);
      const got = await page.evaluate(function () { return { spoken: window.__spoken.map(function (s) { return s.text; }), text: document.getElementById("code-output").innerText, typed: !!document.querySelector(".term-input-row").offsetParent }; });
      check("Code (" + size.name + "): what you say is a prompt, the reply is read out and its code stays on the screen",
        asked.length === 1 && /prints the date/.test(said(asked[0])) && /read aloud/.test(JSON.stringify(asked[0].messages[0])) && got.spoken.indexOf("The code is on the screen.") >= 0 && !got.spoken.some(function (s) { return /console\.log/.test(s); }) && /console\.log/.test(got.text) && !got.typed, got.spoken);
      await page.click(".vb-end");
      await page.waitForTimeout(200);
      check("Code (" + size.name + "): the prompt is back afterwards", await page.evaluate(function () { return !!document.querySelector(".term-input-row").offsetParent && document.querySelector(".voice-bar").hidden; }));
      await page.evaluate(function () { window.__spoken.length = 0; });
      await page.click('.term-acts [data-tact="speak"]');
      await page.waitForTimeout(500);
      check("Code (" + size.name + "): Read aloud reads the reply", await page.evaluate(function () { return window.__spoken.length > 0; }));
      /* the main chat's own talk still goes to the main chat */
      if (size.name === "desktop") {
        await show(page, "chat");
        await page.evaluate(function () { window.__utterances = ["What's the capital of Thailand today"]; });
        await page.click("#composer-voice");
        await waitPhase(page, "speaking", 20000);
        check("after a talk in Code, main Lumina's talk is its own again", await page.evaluate(function () { return !!document.querySelector("#composer-area .voice-bar") && document.querySelectorAll("#messages .msg.by-voice").length === 2; }));
      }
      await page.context().close();
    }
    check("no page errors in Lumina Bot and Code", errors.length === 0, errors);
  } finally { await browser.close(); fs.rmSync(mic, { force: true }); }
}

async function desktopWhisper(base) {
  if (!WAV) { check("whisper: skipped (no wav given)", true); return; }
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : process.env.CHROME_CHANNEL || "chrome", executablePath: process.env.CHROME_PATH || undefined,
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=" + withPause(WAV, 6), "--autoplay-policy=no-user-gesture-required"]
  });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: "dark", permissions: ["microphone"] });
    await ctx.addInitScript(fakeSpeech);
    await ctx.addInitScript(fakeDesktop);
    const seen = [];
    await ctx.route("**/api/chat", chatRoute(seen));
    const page = await ctx.newPage();
    page.on("pageerror", function (e) { console.error("[page] " + e.message); });
    page.on("console", function (m) { if (m.type() === "error" || m.type() === "warning" || /\[voice\]/.test(m.text())) console.error("[console:" + m.type() + "] " + m.text()); });
    page.on("requestfailed", function (r) { console.error("[reqfail] " + r.url() + " " + (r.failure() && r.failure().errorText)); });
    page.on("console", function (m) { if (m.type() === "error") console.error("[console] " + m.text()); });
    await page.goto(base + "/index.html");
    await page.waitForSelector("#composer-voice", { timeout: 15000 });
    await page.click("#composer-voice");
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(OUT, "desktop-app-1-model-loading.png") });
    const engine = await page.evaluate(function () { return { status: document.querySelector(".vb-status").textContent, browserRecognizerStarts: window.__recStarts }; });
    check("desktop app: uses on-device speech model, not the browser's", engine.browserRecognizerStarts === 0, engine);
    /* first use downloads the model (~80 MB), then transcribes on the CPU */
    for (let i = 0; i < 480 && !seen.length; i++) {
      await page.waitForTimeout(500);
      if (i === 20) await page.screenshot({ path: path.join(OUT, "desktop-app-1b-status.png") });
    }
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(OUT, "desktop-app-2-transcribed.png") });
    const heard = seen.length ? JSON.stringify(seen[0].messages.filter(function (m) { return m.role === "user"; }).pop()) : "";
    results.whisperTranscript = heard;
    check("desktop app: Whisper turned the microphone audio into a message", /\b(and so|fellow americ|ask not|your country)/i.test(heard), heard);
    await page.click(".vb-end").catch(function () {});
    /* Lumina Bot's calls listen for Thai and English at once: the same model
       has to tell which one it hears (16 kHz mono files) */
    if (THAI) {
      const hear = function (file) {
        const b = fs.readFileSync(file), at = b.indexOf("data") + 8;
        const pcm = Array.from(new Int16Array(b.buffer.slice(b.byteOffset + at, b.byteOffset + at + ((b.length - at) & ~1))));
        return page.evaluate(function (x) { return LM.voice._hear(Float32Array.from(x, function (v) { return v / 32768; }), "en-US", true); }, pcm);
      };
      const th = await hear(THAI), en = await hear(WAV);
      results.automaticLanguage = { thai: th, english: en };
      check("automatic language: Thai is heard as Thai", th.lang === "th-TH" && /[\u0E00-\u0E7F]{4}/.test(th.text), th);
      check("automatic language: English is heard as English", en.lang === "en-US" && /country/i.test(en.text), en);
    }
    await ctx.close();
  } finally {
    await browser.close();
  }
}

(async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  const base = "http://127.0.0.1:" + server.address().port;
  try { await botAndCode(base); } catch (e) { check("Lumina Bot and Code run", false, String(e && e.stack || e).slice(0, 600)); }
  if (process.env.ONLY === "bot-code") {
    server.close();
    fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
    process.exit(results.checks.every(function (c) { return c.ok; }) ? 0 : 1);
  }
  const browser = await chromium.launch({ channel: process.env.CHROME_PATH ? undefined : process.env.CHROME_CHANNEL || "chrome", executablePath: process.env.CHROME_PATH || undefined, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  browser.on("disconnected", function () { console.error("[browser] disconnected"); });
  try {
    for (const size of [{ name: "desktop", w: 1280, h: 800, video: true }, { name: "phone", w: 393, h: 852, mobile: true }]) {
      try { await browserSpeech(browser, base, size); }
      catch (e) { check(size.name + ": browser speech run", false, String(e && e.stack || e).slice(0, 600)); }
    }
    try { await talkChecks(browser, base); }
    catch (e) { check("talk checks run", false, String(e && e.stack || e).slice(0, 600)); }
  } finally {
    await browser.close();
  }
  try { await desktopWhisper(base); } catch (e) { check("desktop app: whisper run", false, String(e && e.message)); }
  server.close();
  /* the screen recording, under a fixed name */
  const vt = path.join(OUT, "video-tmp");
  if (fs.existsSync(vt)) {
    const f = fs.readdirSync(vt).find(function (x) { return x.endsWith(".webm"); });
    if (f) fs.renameSync(path.join(vt, f), path.join(OUT, "voice-chat-demo.webm"));
    fs.rmSync(vt, { recursive: true, force: true });
  }
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
  const failed = results.checks.filter(function (c) { return !c.ok; });
  console.log(results.checks.length - failed.length + "/" + results.checks.length + " checks passed");
  if (failed.length) process.exit(1);
})().catch(function (e) { console.error(e); process.exit(1); });
