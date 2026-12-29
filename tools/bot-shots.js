#!/usr/bin/env node
/* Runs Lumina Bot in the real desktop app (Electron) against a pretend server,
   checks what it does and takes screenshots, for review:

     cd desktop && npm run prepare-web && cd ..
     xvfb-run -a node tools/bot-shots.js <out-dir>

   Needs playwright-core and electron (from desktop/ or NODE_PATH). It works on
   a copy of the app with Supabase switched off, so no account or model is used.
   Calls use Chrome's fake microphone, a pretend system voice, and, because the
   real speech model is a download, a pretend Whisper that returns set lines
   (tools/voice-shots.js runs the real one). Exits non-zero if a check fails. */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { _electron } = require("playwright-core");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.resolve(process.argv[2] || "shots");
const results = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok, detail: detail === undefined ? "" : detail });
  console.log((ok ? "ok   " : "FAIL ") + name + (ok || detail === undefined ? "" : "  " + JSON.stringify(detail).slice(0, 500)));
}
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

/* ---------- the pretend server ---------- */

const pad = function (n) { return String(n).padStart(2, "0"); };
const day = function (d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
const tomorrow = day(new Date(Date.now() + 86400000));
const seen = [];
let slow = 500;

function replyTo(body) {
  const sys = String(body.messages[0].content), last = body.messages[body.messages.length - 1];
  const said = typeof last.content === "string" ? last.content : last.content[0].text;
  if (/daily check-in: one message/.test(sys)) return "Hey, did the invoice to Mai ever go out? Two minutes and it's off your mind.";
  if (/group chat called/.test(sys)) {
    if (/^You are Nova/.test(sys)) return "Pizza. We both know you've already decided, so stop pretending this is a vote.";
    if (/^You are Volt/.test(sys)) return "[Volt]: PIZZA. Then a ten minute walk. Deal? Deal. [[react: 🔥]]";
    return "Either is good. Pick the one you'll enjoy slowly.";
  }
  if (/voice call right now/.test(sys)) return /tea/.test(said) ? "Done, it's on your list. One more star.\n[[todo: Buy tea | " + tomorrow + " 18:00]]" : "I can hear you. What's on your mind tonight?";
  if (/Morning check-in/.test(said)) return "Morning. Mai's invoice slipped from yesterday, so start there, it's a ten minute job. Gym and the dentist call can wait till after lunch.";
  if (/passed/.test(said)) return "Wait, you passed?? One more star. Tell me the score.\n[[react: 🎉]]";
  if (/skip the gym/.test(said)) return "Skip it today, but only today. Tomorrow you go before lunch.";
  if (/remind me/i.test(said)) return "Great question! On it, I'll nudge you at six.\n[[todo: Call mum | " + tomorrow + " 18:00]]\n[[done: gym]]";
  if (/dinner/.test(said)) return "Fri—I mean tomorrow at seven works. Want it in your calendar?\n[[event: Dinner with Mai | " + tomorrow + " 19:00 | " + tomorrow + " 21:00]]\n[[timer: 10 | Pasta]]";
  if (/benchmarks/.test(said)) return "It's out, and it's a clear step up on coding. Want the link to the table?";
  return "Start with Mai's invoice. It slipped from yesterday and it's a ten minute job. Then the dentist call at six.";
}

function startServer() {
  const server = http.createServer(function (req, res) {
    let raw = "";
    req.on("data", function (d) { raw += d; });
    req.on("end", async function () {
      const url = req.url.split("?")[0];
      const json = function (status, v) { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(v)); };
      if (url === "/api/usage") return json(200, { plan: "pro", used: 120, limit: 1000, resetsAt: Date.now() + 3600000 });
      if (url === "/api/report") { seen.push({ report: JSON.parse(raw) }); return json(200, { ok: true }); }
      if (url !== "/api/chat") return json(404, {});
      const body = JSON.parse(raw);
      seen.push(body);
      const last = body.messages[body.messages.length - 1].content;
      if (/break it$/.test(last)) /* the next message carries this one along: only this one fails */ return json(500, { error: { message: "nope" } });
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const send = function (v) { res.write("data: " + JSON.stringify(v) + "\n\n"); };
      if (body.web_search) send({ lumina_status: "searching_web" });
      await sleep(slow);
      const words = replyTo(body).split(/(?<= )/);
      for (const w of words) { send({ choices: [{ delta: { content: w } }] }); await sleep(12); }
      if (body.memory === true && /passed/.test(last)) send({ lumina_status: "memory_updated" });
      res.end("data: [DONE]\n\n");
    });
  });
  return new Promise(function (r) { server.listen(0, "127.0.0.1", function () { r(server); }); });
}

/* ---------- what runs in the page before Lumina ---------- */

function pretend() {
  window.__spoken = [];
  window.__notes = [];
  window.__hear = [];
  const RealNote = window.Notification;
  window.Notification = function (title, o) { window.__notes.push({ title: title, body: o && o.body }); this.close = function () { /* none */ }; };
  window.Notification.permission = "granted";
  window.Notification.requestPermission = function () { return Promise.resolve("granted"); };
  void RealNote;
  const voices = [["Microsoft Aria Online (Natural)", "en-US"], ["Microsoft Guy Online (Natural)", "en-US"], ["Microsoft Jenny Online (Natural)", "en-US"], ["Microsoft Premwadee Online (Natural)", "th-TH"]]
    .map(function (v) { return { name: v[0], lang: v[1], voiceURI: v[0], default: false }; });
  window.SpeechSynthesisUtterance = function (t) { this.text = t; };
  const synth = { getVoices: function () { return voices; }, addEventListener: function () { /* fixed list */ }, cancel: function () { clearTimeout(this.t); },
    speak: function (u) {
      if (!u.text) return;
      window.__spoken.push({ text: u.text, voice: u.voice && u.voice.name, lang: u.lang, rate: u.rate, pitch: u.pitch });
      this.t = setTimeout(function () { if (u.onend) u.onend(); }, 700 + u.text.length * 12);
    } };
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
}
/* in place of js/whisper.js: "hears" the lines in window.__hear */
function pretendEars() {
  document.addEventListener("DOMContentLoaded", function () {
    if (!window.LM || !LM.whisper) return;
    LM.whisper = {
      use: async function () { return {}; }, ready: function () { return true; }, rest: function () { /* none */ },
      hear: async function (name, pcm, o) {
        const h = window.__hear.shift(), lang = o.auto ? (h && h.lang === "th" ? "th-TH" : "en-US") : o.lang;
        window.__asked = { language: lang === "th-TH" ? "thai" : "english" };
        return { text: h ? h.text : "", lang: lang, ms: 1 };
      }
    };
  });
}

/* bots saved by the version before this one */
function oldSave() {
  const now = Date.now();
  return { activeId: "coach1", bots: [
    { id: "seed", name: "Lumina Bot", persona: "", color: "#8b5cf6", shape: "50%", pfp: null, messages: [], createdAt: now, updatedAt: now },
    { id: "coach1", name: "Coach Sam", persona: "Tough love football coach.", color: "#10b981", shape: "30%", pfp: null, createdAt: now, updatedAt: now, messages: [
      { id: "m1", role: "user", content: "legs are dead today", createdAt: now - 86400000 * 2 },
      { id: "m2", role: "assistant", content: "Good. That means Tuesday worked.", createdAt: now - 86400000 * 2 }] }] };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await startServer();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lumina-bot-shots-"));
  const app = path.join(tmp, "app");
  for (const f of ["main.js", "preload.js", "package.json", "lib", "build", "web"]) fs.cpSync(path.join(ROOT, "desktop", f), path.join(app, f), { recursive: true });
  for (const f of fs.readdirSync(path.join(app, "web/js")).filter(function (x) { return /\.js$/.test(x); })) {
    const p = path.join(app, "web/js", f), s = fs.readFileSync(p, "utf8");
    if (s.indexOf("supabase.co") >= 0) fs.writeFileSync(p, s.replace(/url:\s*"https:\/\/[^"]*supabase\.co"/, 'url:""').replace(/anonKey:\s*"[^"]*"/, 'anonKey:""'));
  }
  const wav = path.join(tmp, "talk.wav");
  fs.writeFileSync(wav, speechLikeWav());
  const el = await _electron.launch({
    args: [app, "--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--use-file-for-fake-audio-capture=" + wav, "--user-data-dir=" + path.join(tmp, "profile")],
    env: Object.assign({}, process.env, { LUMINA_BACKEND: "http://127.0.0.1:" + server.address().port, LUMINA_NO_UPDATES: "1" })
  });
  try { await run(el); }
  finally {
    fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
    await el.close().catch(function () { /* closed */ });
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const bad = results.filter(function (r) { return !r.ok; }).length;
  console.log(results.length - bad + " of " + results.length + " checks passed");
  process.exit(bad ? 1 : 0);
}

/* one second of a buzzing vowel, then five of silence (a call waits up to 4.5
   for the rest of a sentence), over and over */
function speechLikeWav() {
  const rate = 16000, n = rate * 6, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < rate; i++) b.writeInt16LE(Math.round(9000 * Math.sin(2 * Math.PI * 160 * i / rate) * Math.abs(Math.sin(2 * Math.PI * 4 * i / rate))), 44 + i * 2);
  return b;
}

async function run(el) {
  await el.context().addInitScript(pretend);
  await el.context().addInitScript(pretendEars);
  const opened = [];
  await el.evaluate(function (e) { e.shell.openPath = async function (p) { global.__opened = (global.__opened || []).concat(require("fs").readFileSync(p, "utf8")); return ""; }; }).catch(function () { /* require isn't there: checked below */ });
  void opened;
  const p = await el.firstWindow();
  const errors = [];
  p.on("pageerror", function (e) { errors.push(String(e.stack || e)); });
  p.on("console", function (m) { if (m.type() === "error" && !/Failed to load resource|ERR_|Not supported/.test(m.text())) errors.push(m.text()); });
  await p.waitForLoadState("domcontentloaded");

  const last = function () { return seen[seen.length - 1]; };
  const set = function (theme) { return p.evaluate(function (th) { LM.storage.updateSection("appearance", { theme: th }); LM.themes.apply(); }, theme); };
  const shot = async function (name) {
    for (const th of [["light", "light"], ["lumina-dark", "dark"]]) { await set(th[0]); await sleep(200); await p.screenshot({ path: path.join(OUT, name + "-" + th[1] + ".png") }); }
  };
  const store = function (k) { return p.evaluate(function (x) { return JSON.parse(localStorage.getItem(x)); }, k); };
  const idle = function () { return p.waitForFunction(function () { return !document.querySelector("#bot-composer-area.generating"); }, null, { timeout: 20000 }); };
  const enter = async function () { await p.press("#bot-input", "Enter"); await sleep(120); };
  const say = async function (t) { await p.fill("#bot-input", t); await enter(); };
  const texts = function () { return p.$$eval("#bot-thread .bm .bm-text", function (l) { return l.map(function (x) { return x.textContent.trim(); }); }); };

  /* ---- an older version's bots come along ---- */
  const now = new Date(), yest = new Date(Date.now() - 86400000);
  const todo = function (id, title, due, allDay) { return { id: id, title: title, due: due, allDay: allDay, remind: false, byCompanion: false, done: false, doneAt: null, createdAt: 1 }; };
  await p.evaluate(function (v) {
    localStorage.clear();
    localStorage.setItem("lumina_bots_v1", JSON.stringify(v.old));
    localStorage.setItem("lumina_bot_todos_v1", JSON.stringify(v.todos));
    localStorage.setItem("lumina.settings.v1", JSON.stringify({ bot: { checkIn: "off", callSounds: true } }));
  }, { old: oldSave(), todos: [todo("t1", "Send the invoice to Mai", new Date(yest.getFullYear(), yest.getMonth(), yest.getDate(), 17).getTime(), false), todo("t2", "Gym, leg day", new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(), true),
    todo("t3", "Call the dentist", new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 58).getTime(), false), todo("t4", "Book the Osaka flights", new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3, 12).getTime(), false), todo("t5", "Ask Ploy about the camera", null, false)] });
  await p.reload();
  await p.waitForFunction(function () { return window.LM && LM.bot && LM.app; });
  await p.evaluate(function () { LM.account.state.name = "Alex"; LM.app.switchView("bot"); });
  await sleep(600);
  check("Meet Lumi opens once", await p.$(".bm-sheet"));
  await shot("meet-lumi");
  await p.click(".bm-sheet .bot-primary");
  const names = await p.$$eval(".bot-item-name", function (l) { return l.map(function (x) { return x.textContent; }); });
  check("Lumi, Nova, Sage and Volt plus the old bot, without the empty starter", names.join() === "Lumi,Nova,Sage,Volt,Coach Sam", names);
  await sleep(300);
  await shot("home");
  await p.click('.bot-item:has-text("Coach Sam")');
  check("The old bot kept its chat", (await texts()).join("|") === "legs are dead today|Good. That means Tuesday worked.", await texts());
  await p.click('.bot-item:has-text("Lumi")');

  /* ---- chat ---- */
  await say("what should I do first today?");
  await p.waitForSelector(".bm-dots", { timeout: 5000 });
  check("Typing dots while it writes", true);
  await say("also skip the gym?");
  check("A message sent meanwhile waits", /Lumi answers this next/.test(await p.textContent("#bot-thread")));
  await shot("queue");
  await idle();
  let t = await texts();
  check("Both got an answer, in order", t.length === 4 && /Mai's invoice/.test(t[1]) && /only today/.test(t[3]), t);
  check("The waiting one is answered as a follow-up", /while you were still writing/.test(last().messages[0].content));
  check("Low effort on Flash, with memory", last().model === "lumina-flash" && last().reasoning_effort === "low" && last().memory === true, [last().model, last().reasoning_effort, last().memory]);
  check("Told it's an AI and never to claim otherwise", /never claim to be human/.test(last().messages[0].content));
  await say("i passed the physics test!!");
  await idle();
  check("It reacted to the good news", await p.$('.bm-me .bm-badge:has-text("🎉")'));
  check("Saved to memory shows", /Saved to memory/.test(await p.textContent("#bot-thread")));
  await say("remind me to call mum tomorrow at 6, and gym is done");
  await idle();
  t = await texts();
  check("Markers and stock phrases are hidden", t[t.length - 1] === "On it, I'll nudge you at six.", t[t.length - 1]);
  let todos = await store("lumina_bot_todos_v1");
  check("The to-do was added with a reminder", todos.some(function (x) { return x.title === "Call mum" && x.remind && x.byCompanion; }), todos);
  check("The gym was ticked off", todos.find(function (x) { return x.id === "t2"; }).done);
  await say("dinner with mai tomorrow at 7?");
  await idle();
  await sleep(900);
  check("An event and a timer wait for Add", (await p.$$(".bm-card [data-add]")).length === 2);
  await shot("chat");
  await p.click(".bm-card:has-text('Pasta') [data-add]");
  check("The timer runs", (await store("lumina_bot_alarms_v1")).length === 1);
  await p.click(".bm-card:has-text('Dinner') [data-skip]");
  check("Not now adds nothing", /Not added/.test(await p.textContent("#bot-thread")));
  await say("can u pull up the sonnet 5.6 benchmarks");
  await p.waitForSelector(".bm-look", { timeout: 5000 });
  check("Looking it up shows during a web search", true);
  await idle();
  check("The search note goes away", !(await p.$(".bm-look")));
  const q = last();
  check("The search gets its question", q.web_search === true && /benchmarks/.test(q.search_query) && q.search_style === "chat");

  /* ---- reactions, reply, report ---- */
  await p.click(".bm-them:last-of-type .bm-bubble", { button: "right" });
  await sleep(200);
  await shot("message-menu");
  await p.click('.bmenu [data-emo="❤️"]');
  check("Your reaction shows", await p.$('.bm-them .bm-badge:has-text("❤️")'));
  await p.dblclick(".bm-them:last-of-type .bm-text");
  check("Double click takes the heart back", !(await p.$('.bm-them .bm-badge:has-text("❤️")')));
  await p.hover(".bm-them:last-of-type .bm-bubble");
  await p.click('.bm-them:last-of-type [data-tool="reply"]');
  await p.fill("#bot-input", "yes please");
  await shot("reply");
  await enter();
  await idle();
  check("The quote goes to the model", /^\(Replying to Lumi.s message: "It.s out/.test(last().messages[last().messages.length - 1].content));
  await p.click(".bm-them:last-of-type .bm-bubble", { button: "right" });
  await p.click('.bmenu-emo [data-more]');
  await p.waitForSelector(".emo-grid button");
  await p.fill(".emo-search", "taco");
  check("Emoji search", (await p.$$(".emo-grid button")).length === 1);
  await p.fill(".emo-search", "");
  await shot("emoji");
  await p.keyboard.press("Escape");
  await p.click(".bm-them:last-of-type .bm-bubble", { button: "right" });
  await p.click('.bmenu-item:has-text("Report")');
  await p.click('[data-reason="wrong"]');
  await shot("report");
  await p.click(".bsheet [type=submit]");
  await p.waitForSelector(".bsheet", { state: "detached" });
  check("The report was sent", last().report && last().report.reason === "wrong" && last().report.app === "desktop" && last().report.companion === "Lumi", last());
  await say("break it");
  await idle();
  check("A failure offers Try again", await p.$("[data-retry]"));
  await p.fill("#bot-input", "");

  /* ---- the thinking slider ---- */
  const level = function () { return p.textContent("#bot-effort .mp-effort"); };
  const asked = async function (text) { await say(text); await idle(); return last().reasoning_effort; };
  check("The slider starts at Low", (await level()) === "Low");
  await p.focus("#bot-effort .mp-btn");
  await p.keyboard.press("Enter");
  await sleep(350);
  check("Opening it puts the keyboard on the slider", await p.evaluate(function () { const a = document.activeElement; return a.getAttribute("role") === "slider" && a.getAttribute("aria-label") === "Effort" && a.getAttribute("aria-valuetext") === "Low"; }));
  await shot("thinking-low");
  await p.keyboard.press("ArrowRight");
  await p.keyboard.press("ArrowRight");
  check("The arrow keys move it", (await level()) === "High" && await p.$eval("#bot-effort .mp-slider", function (x) { return x.getAttribute("aria-valuetext") === "High"; }));
  await sleep(350);
  await shot("thinking-high");
  await p.keyboard.press("Escape");
  check("Escape closes it", await p.$eval("#bot-effort .mp-panel", function (x) { return x.hidden; }));
  check("High is sent", (await asked("so what first?")) === "high", last().reasoning_effort);
  await p.click("#bot-effort .mp-btn");
  await sleep(350);
  const bar = await p.$eval("#bot-effort .mp-track", function (x) { const r = x.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width }; });
  const onScreen = await p.$eval("#bot-effort .mp-panel", function (x) { const r = x.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; });
  check("Its panel fits in the window", onScreen);
  await p.mouse.move(bar.x + 20, bar.y);
  await p.mouse.down();
  await p.mouse.move(bar.x + bar.w * 0.28, bar.y, { steps: 5 });
  const mid = await level();
  await p.mouse.move(bar.x + bar.w - 10, bar.y, { steps: 5 });
  await p.mouse.up();
  check("Dragging moves it", mid === "Medium" && (await level()) === "Ultra Brain", [mid, await level()]);
  await sleep(1200);
  await shot("thinking-ultra-brain");
  await p.keyboard.press("Escape");
  check("Ultra Brain is sent", (await asked("and then?")) === "ultra", last().reasoning_effort);
  check("Nothing failed since", (await p.$$("[data-retry]")).length === 1);
  check("The chat's own slider didn't move", await p.evaluate(function () { return LM.storage.getSettings().ai.thinking === "medium" && LM.storage.getSettings().bot.thinking === "ultra"; }));

  /* ---- the + menu and skills ---- */
  await p.click("#bot-attach .attach-btn");
  await sleep(200);
  await shot("plus-menu");
  await p.keyboard.press("Escape");
  await p.fill("#bot-input", "/stu");
  await sleep(150);
  await shot("skills");
  await p.press("#bot-input", "Enter");
  check("/ turns a skill on", !(await p.$eval("#bot-skill-chip", function (x) { return x.hidden; })));
  await say("explain torque");
  await idle();
  check("The skill reaches the model", /Study Coach/.test(last().messages[0].content));
  await p.click("#bot-skill-chip");

  /* ---- a to-do beside the chat ---- */
  check("There is one sidebar", await p.evaluate(function () { return !!document.querySelector("#sidebar #bot-list") && !document.querySelector("#view-bot #bot-list") && !!document.querySelector(".topbar #bot-head"); }));
  await p.click('.bm-note[data-todo]:has-text("Call mum")');
  await sleep(300);
  const beside = await p.evaluate(function () {
    const a = document.getElementById("bot-side").getBoundingClientRect(), c = document.getElementById("bot-composer-area").getBoundingClientRect();
    return { side: a.width, apart: c.right <= a.left + 1, title: document.querySelector("#bot-side [name=title]").value };
  });
  check("A to-do opens beside the chat, which stays", beside.side > 300 && beside.apart && beside.title === "Call mum", beside);
  await shot("todo-beside-chat");
  await p.fill("#bot-side [name=title]", "Call mum back");
  await p.click("#bot-side [type=submit]");
  check("Saving it there changes the list and closes it", (await store("lumina_bot_todos_v1")).some(function (x) { return x.title === "Call mum back" && x.byCompanion; }) && await p.$eval("#bot-side", function (x) { return x.hidden; }));
  await p.click('.bm-note[data-todo]:has-text("Call mum")');
  await p.click("#bot-side [data-done]");
  check("Mark done works from there", (await store("lumina_bot_todos_v1")).some(function (x) { return x.title === "Call mum back" && x.done; }) && (await p.textContent("#bot-side [data-done]")) === "Mark not done");
  await p.click("#bot-side [data-del]");
  check("Deleting it closes it", await p.$eval("#bot-side", function (x) { return x.hidden; }));
  await p.click('.bm-note[data-todo]:has-text("Call mum")');
  check("A deleted one says so instead of opening", /was deleted/.test(await p.textContent("body")) && await p.$eval("#bot-side", function (x) { return x.hidden; }));
  await p.click(".sidebar [data-side-toggle]");
  await sleep(450);
  await shot("sidebar-closed");
  await p.click(".side-reopen [data-side-toggle]");
  await sleep(400);

  /* ---- a group ---- */
  await p.click("#bot-new");
  await p.click('.bmenu-item:has-text("New group chat")');
  await p.fill(".bsheet [name=name]", "The crew");
  for (const n of ["Nova", "Sage", "Volt"]) await p.click('.bg-list .bp-row:has-text("' + n + '")');
  await shot("group-edit");
  await p.click(".bsheet [type=submit]");
  await say("pizza or ramen tonight?");
  await idle();
  t = await texts();
  check("A group follows the slider too", seen.slice(-3).every(function (x) { return x.reasoning_effort === "ultra"; }), seen.slice(-3).map(function (x) { return x.reasoning_effort; }));
  check("Everyone answers once, without their own name in front", t.length === 4 && /^PIZZA/.test(t[3]), t);
  await p.fill("#bot-input", "@s");
  check("@ offers names", /@Sage/.test(await p.textContent("#bot-mentions")));
  await shot("group");
  await p.press("#bot-input", "Tab");
  await p.type("#bot-input", "you pick");
  await p.press("#bot-input", "Enter");
  await idle();
  check("Only the tagged one answers", (await texts()).length === 6, await texts());

  /* ---- a call ---- */
  await p.click('.bot-item:has-text("Lumi")');
  await p.evaluate(function () { window.__hear = [{ text: "hey can you hear me", lang: "en" }, { text: "พรุ่งนี้หกโมงเย็นเตือนซื้อ tea หน่อย", lang: "th" }]; });
  await p.click("#bot-call");
  await sleep(700);
  await shot("call-starting");
  await p.waitForFunction(function () { return window.__spoken.length >= 1; }, null, { timeout: 25000 });
  await shot("call");
  let spoken = await p.evaluate(function () { return window.__spoken; });
  check("Lumi speaks with its own voice style", spoken[0].rate === 0.94 && spoken[0].pitch === 1.05 && /Natural/.test(spoken[0].voice), spoken[0]);
  check("It heard English", (await p.evaluate(function () { return window.__asked.language; })) === "english");
  await p.waitForFunction(function () { return window.__asked.language === "thai" && window.__spoken.some(function (s) { return /on your list/.test(s.text); }); }, null, { timeout: 25000 });
  check("Then Thai, with no switch pressed", true);
  check("The to-do marker isn't read aloud", !(await p.evaluate(function () { return window.__spoken.some(function (s) { return /todo|\[\[/.test(s.text); }); })));
  check("Calls only read memory", last().memory === "read");
  check("Calls stay at Low, whatever the slider says", last().reasoning_effort === "low", last().reasoning_effort);
  await sleep(500);
  await p.click(".vb-end");
  await idle();
  check("Both sides are in the chat as voice bubbles", (await p.$$("#bot-thread .bm.by-voice")).length === 4 && !(await p.$(".bm-call")) && /Added: Buy tea/.test(await p.textContent("#bot-thread")),
    await p.$$eval("#bot-thread .bm.by-voice", function (l) { return l.length; }));
  await sleep(300);
  await shot("after-call");
  await p.click('.bot-item:has-text("The crew")');
  await p.evaluate(function () { window.__spoken = []; window.__hear = [{ text: "pizza or ramen", lang: "en" }]; });
  await p.click("#bot-call");
  await p.waitForFunction(function () { return window.__spoken.length >= 2; }, null, { timeout: 25000 });
  await shot("group-call");
  spoken = await p.evaluate(function () { return window.__spoken; });
  check("A group call gives each its own voice", spoken[0].voice !== spoken[1].voice, spoken);
  await p.keyboard.press("Escape");
  await idle();

  /* ---- dictation ---- */
  await p.click('.bot-item:has-text("Lumi")');
  await p.evaluate(function () { window.__hear = [{ text: "remind me to buy milk", lang: "en" }]; });
  await p.click("#bot-mic");
  await p.waitForFunction(function () { return document.getElementById("bot-input").value === "remind me to buy milk"; }, null, { timeout: 20000 });
  check("Dictation types into the box", true);
  await p.click("#bot-mic");
  await p.fill("#bot-input", "");

  /* ---- Tasks and You ---- */
  await p.click('#bot-tabs [data-page="tasks"]');
  await sleep(200);
  await shot("tasks");
  await p.click('.bp-head [data-act="new"]');
  await p.fill("#bot-side [name=title]", "Water the plants");
  await p.click("#bot-side [name=hasDue]");
  await shot("todo-edit");
  await p.click("#bot-side [type=submit]");
  await sleep(250);
  check("A to-do you add lands on the list", /Water the plants/.test(await p.textContent("#bot-page")));
  await p.click('#bot-tabs [data-page="you"]');
  await sleep(200);
  await shot("you");
  for (const s of ["voice", "checkin", "model"]) {
    await p.click('#bot-page [data-go="' + s + '"]');
    await sleep(200);
    if (s === "checkin") { await p.click("[name=checkIn]"); await sleep(200); }
    await shot("you-" + s);
    await p.click('#bot-page [data-go=""]');
  }

  /* ---- your own companion ---- */
  await p.click("#bot-new");
  await p.click('.bmenu-item:has-text("New companion")');
  await p.fill(".bsheet [name=name]", "Mochi");
  await p.fill(".bsheet [name=persona]", "A sleepy cat who gives surprisingly good advice.");
  await p.click('[data-body="cat"]');
  await sleep(200);
  await shot("companion-edit");
  await p.click('[data-tab="face"]');
  await p.click('[data-face="40"]');
  await sleep(200);
  await shot("companion-edit-face");
  await p.click('[data-tab="look"]');
  await p.click('[data-look="30"]');
  await sleep(200);
  await shot("companion-edit-colour");
  await p.click(".bsheet [type=submit]");
  await sleep(300);
  check("Your companion opens with its own look", (await p.textContent("#bot-name")) === "Mochi" && (await p.$eval("#bot-head-avatar canvas", function (x) { return x.dataset.bav; })).indexOf("30,40,") === 0 &&
    await p.evaluate(function () { const m = LM.botStore.data.bots.find(function (b) { return b.name === "Mochi"; }); return m.body === "cat" && m.face === 40 && m.look === 30; }));
  await shot("own-companion");

  /* ---- on time ---- */
  await p.evaluate(function () { window.__notes = []; });
  await p.evaluate(function () {
    const S = LM.botStore, x = S.todos.add("Stretch", Date.now() - 1000, false, true, false);
    S.alarms.add({ id: "a1", kind: "timer", title: "Tea", seconds: -1 });
    S.data.checkin = {}; document.querySelector('.bot-item[data-id="lumi"]').click();
    const m = new Date(Date.now() - 60000);
    S.companion("lumi").messages.forEach(function (y) { y.createdAt -= 6 * 3600000; });
    S.setPref({ checkIn: "on", checkInMinutes: m.getHours() * 60 + m.getMinutes() });
    S.data.checkin.since = Date.now() - 86400000;
    return x.id;
  });
  await p.waitForSelector(".ba-sheet", { timeout: 15000 });
  await shot("alarm");
  await p.click(".ba-sheet .bot-primary");
  await p.waitForFunction(function () { return window.__notes.some(function (n) { return n.title === "Lumi"; }); }, null, { timeout: 15000 });
  const notes = await p.evaluate(function () { return window.__notes; });
  check("The check-in stays at Low", seen.some(function (x) { return x.messages && /daily check-in: one message/.test(x.messages[0].content) && x.reasoning_effort === "low"; }));
  check("Reminder, timer and check-in all notify", ["Stretch", "Tea", "Lumi"].every(function (n) { return notes.some(function (x) { return x.title === n; }); }), notes);
  await p.click('.bot-item:has-text("Lumi")');
  check("The check-in is in the chat, as Lumi texting first", /did the invoice to Mai/.test((await texts()).pop()));

  /* ---- after a restart ---- */
  const before = await store("lumina_bots_v1");
  await p.reload();
  await p.waitForFunction(function () { return window.LM && LM.bot && LM.app; });
  await p.evaluate(function () { LM.app.switchView("bot"); });
  await sleep(500);
  const after = await store("lumina_bots_v1");
  check("Nothing is lost on a restart", before.bots.length === after.bots.length && before.bots.every(function (b, i) { return b.messages.length === after.bots[i].messages.length; }) && after.groups.length === 1);
  check("The slider stays where you left it", (await level()) === "Ultra Brain");
  await p.click("#bot-effort .mp-btn");
  await p.click("#bot-effort .mp-reset");
  check("Reset goes back to Low", (await level()) === "Low");
  await p.keyboard.press("Escape");
  check("Low is sent again", (await asked("ok")) === "low", last().reasoning_effort);
  check("Meet Lumi doesn't come back", !(await p.$(".bm-sheet")));

  /* ---- in Thai ---- */
  await p.evaluate(function () { localStorage.setItem("lumina.lang", "th"); });
  await p.reload();
  await p.waitForFunction(function () { return window.LM && LM.bot && LM.app; });
  await p.evaluate(function () { LM.account.state.name = "Alex"; LM.app.switchView("bot"); document.querySelector('.bot-item[data-id="nova"]').click(); });
  await sleep(500);
  await shot("home-thai");
  await p.click("#bot-effort .mp-btn");
  await sleep(350);
  await shot("thinking-thai");
  await p.click("#bot-effort .mp-model-link");
  await sleep(350);
  await shot("thinking-models-thai");
  await p.keyboard.press("Escape");
  await p.keyboard.press("Escape");
  const english = await p.evaluate(function () {
    const own = /^(Lumi|Nova|Sage|Volt|Mochi|Coach Sam|The crew|Alex|Lumina.*|Flash 1\.5|Pro|Send the invoice to Mai|Call the dentist|Water the plants|Stretch|[\d:]+ ?[AP]M|\d+%?)$/;
    const out = [];
    const look = function (root) {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) { const s = w.currentNode.data.trim(), e = w.currentNode.parentElement; if (/[A-Za-z]{3}/.test(s) && !/[\u0E00-\u0E7F]/.test(s) && !own.test(s) && e.offsetParent && !e.closest(".bot-item-preview, .bp-row small, option, time")) out.push(s); }
    };
    look(document.getElementById("view-bot"));
    look(document.getElementById("side-bot"));
    look(document.getElementById("bot-head"));
    document.querySelector('#bot-tabs [data-page="you"]').click();
    look(document.getElementById("bot-page"));
    return out;
  });
  check("Nothing on the home and You screens is left in English", !english.length, english);
  await p.evaluate(function () { localStorage.removeItem("lumina.lang"); });
  await p.reload();
  await p.waitForFunction(function () { return window.LM && LM.bot && LM.app; });
  await p.evaluate(function () { LM.app.switchView("bot"); });

  /* ---- a smaller window: the to-do lies over the chat ---- */
  const size = function (w, h) { return el.evaluate(function (e, s) { const b = e.BrowserWindow.getAllWindows()[0]; b.setMinimumSize(300, 300); b.setSize(s[0], s[1]); }, [w, h]); };
  await size(1000, 700);
  await sleep(400);
  await p.click('#bot-tabs [data-page="tasks"]');
  await p.click('.td-main');
  await sleep(300);
  await shot("medium");
  await p.keyboard.press("Escape");
  await p.click('.bot-item[data-id="lumi"]');

  /* ---- narrow, as on a phone-sized window ---- */
  await size(420, 860);
  await sleep(500);
  check("Narrow: the list and the name go back to the bot's own screen", await p.evaluate(function () { return !!document.querySelector("#view-bot #bot-list") && !!document.querySelector("#bot-chat-pane #bot-head"); }));
  await p.evaluate(function () { document.getElementById("view-bot").classList.remove("show-chat"); });
  await shot("narrow-list");
  await p.click('.bot-item[data-id="lumi"]');
  await sleep(200);
  await shot("narrow");
  await p.click("#bot-effort .mp-btn");
  await sleep(350);
  const above = function () {
    return p.evaluate(function () {
      const r = document.querySelector("#bot-effort .mp-panel").getBoundingClientRect(), c = document.querySelector("#bot-composer-area .composer").getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, box: c.top, ok: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= c.top && r.bottom > c.top - 20 };
    });
  };
  let place = await above();
  check("Narrow: the slider's panel sits above the box", place.ok, place);
  await shot("narrow-thinking");
  await p.evaluate(function () { document.documentElement.setAttribute("data-ui", "phone"); });
  await sleep(300);
  place = await above();
  check("On a phone's website too", place.ok, place);
  await shot("phone-thinking");
  await p.evaluate(function () { document.documentElement.removeAttribute("data-ui"); });
  await p.keyboard.press("Escape");
  check("No errors in the page", !errors.length, errors);
}

main().catch(function (e) { console.error(e); process.exit(1); });
