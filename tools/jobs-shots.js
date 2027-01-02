#!/usr/bin/env node
/* Lumina's questions and checklists (js/jobs.js, js/jobs-ui.js) in a real
   browser: checks, and screenshots for review.

     node tools/jobs-shots.js <out-dir> [chat | cut | code | agent | phone | bot]

   Needs playwright-core (CHROMIUM_PATH for a browser of your own). The site
   and the real server code (server/shared.js) run here with Supabase switched
   off; only the model is pretended, its replies are written below.        */
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");
const { chromium } = require("playwright-core");

const ROOT = path.resolve(__dirname, ".."), OUT = path.resolve(process.argv[2] || "shots");
const H = require("../test/helpers.js");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2" };
const results = [], asked = [];
function check(name, ok, detail) { results.push(!!ok); console.log((ok ? "ok   " : "FAIL ") + name + (ok || detail === undefined ? "" : "  " + JSON.stringify(detail).slice(0, 700))); }
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

/* ---------------- the pretend model ---------------- */

const ASK = "ASK Love it. A few quick questions first.\n" +
  "Q: Who's going?\n- Just me\n- Two of us\n- Family with kids: shorter days\n- Friends\n" +
  "Q: What matters most? (pick any)\n- Food\n- Temples and history\n- Nature\n- Shopping\n" +
  "Q: What's your budget per day?\n- Low: hostels and trains\n- Medium\n- Comfortable";
const ASK_TH = "ASK ได้เลย ขอถามนิดนึงก่อน\nQ: ไปกับใคร?\n- คนเดียว\n- แฟน\n- ครอบครัว: เดินไม่เยอะ\nQ: ชอบแบบไหน? (pick any)\n- คาเฟ่\n- ธรรมชาติ\n- วัดเก่า";
const PLAN = ["Where to stay", "Day 1: Shibuya and Harajuku", "Day 2: Asakusa and Ueno", "Day 3: Day trip to Hakone", "Budget and what to book"];
const PARA = "Start early and keep the afternoon loose. Trains run every few minutes, so nothing here needs a reservation except the two places marked below.\n\n- **Morning:** a slow walk before the crowds\n- **Lunch:** a counter place, about ¥1,200 each\n- **Evening:** the view from a free observation deck";
const work = function (from, to, titles) { return titles.slice(from - 1, to).map(function (t, i) { return "[[step " + (from + i) + "]]\n## " + t + "\n" + PARA; }).join("\n\n"); };
const DECIDE = /You decide how their assistant should start/;
let slow = 12, cutAt = 0, script = null;       /* script: what Lumina Code's model does next */
function textOf(m) { return typeof m.content === "string" ? m.content : (m.content || []).map(function (x) { return x.text || ""; }).join(" "); }
function reply(p) {
  const all = p.messages.map(textOf), sys = all[0], last = all[all.length - 1];
  if (DECIDE.test(sys)) {
    const q = last.slice(last.lastIndexOf("USER: "));
    if (/just answered/.test(last)) return "STEPS\n" + PLAN.map(function (t) { return "- " + t; }).join("\n");
    if (/ทริป/.test(q)) return ASK_TH;
    if (/trip|website/.test(q)) return ASK;
    if (/study plan/.test(q)) return "STEPS\n- Cells and tissue\n- The heart\n- Practice questions";
    return "ANSWER";
  }
  if (/THIS REPLY HAS A CHECKLIST/.test(sys)) {
    const n = (sys.match(/marker on a line of its own: ([^.]*)\./) || ["", ""])[1].match(/\d+/g).map(Number), t = sys.match(/^\d+\. .+$/gm).map(function (x) { return x.replace(/^\d+\. /, ""); });
    return work(n[0], n[n.length - 1], t);
  }
  return "Sure. Here's the short version: it depends on the season, and spring is the easiest.";
}
function sse(text, cut, calls) {
  const enc = new TextEncoder(), parts = (cut ? text.slice(0, cut) : text).match(/[\s\S]{1,18}/gu) || [];
  return new Response(new ReadableStream({ start: async function (c) {
    for (const w of parts) { c.enqueue(enc.encode("data: " + JSON.stringify({ choices: [{ index: 0, delta: { content: w } }] }) + "\n\n")); await sleep(slow); }
    if (calls) c.enqueue(enc.encode("data: " + JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: calls.map(function (x, i) { return { index: i, id: x.id, type: "function", function: { name: x.name, arguments: JSON.stringify(x.args) } }; }) } }] }) + "\n\n"));
    c.enqueue(enc.encode("data: " + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: cut ? "length" : "stop" }] }) + "\n\ndata: [DONE]\n\n"));
    c.close();
  } }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function startServer() {
  const env = H.load({ LUMINA_SEARCH: "0" });
  env.mock.nvidia = function (p) {
    asked.push(p);
    if (p.tools && script) {
      const s = script.shift() || "Done.";
      return typeof s === "string" ? sse(s) : sse("", 0, s);
    }
    const text = reply(p), cut = !DECIDE.test(textOf(p.messages[0])) && cutAt;
    return p.stream ? sse(text, cut) : H.json(200, { choices: [{ message: { role: "assistant", content: text } }] });
  };
  const chat = env.handler("chat.js");
  const server = http.createServer(function (req, res) {
    const rel = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/$/, "/index.html");
    if (rel === "/api/chat") { req.headers.authorization = "Bearer tok-max"; return chat(req, res); }
    if (/^\/api\//.test(rel) || rel === "/sw.js") { res.writeHead(404); return res.end("{}"); }
    const file = path.join(ROOT, rel);
    let body;
    try { if (!file.startsWith(ROOT)) throw 0; body = fs.readFileSync(file); } catch (e) { res.writeHead(404); return res.end(); }
    if (rel === "/js/supabase-config.js") body = String(body).replace(/url:\s*"[^"]*"/, 'url: ""').replace(/anonKey:\s*"[^"]*"/, 'anonKey: ""');
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(body);
  });
  return new Promise(function (r) { server.listen(0, "127.0.0.1", function () { r(server); }); });
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await startServer(), url = "http://127.0.0.1:" + server.address().port;
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, channel: process.env.CHROMIUM_PATH ? undefined : "chrome", args: ["--no-sandbox"] });
  for (const k of process.argv[3] ? [process.argv[3]] : Object.keys(PARTS)) {
    slow = 12; cutAt = 0; asked.length = 0;
    try { await PARTS[k](b, url); } catch (e) { check("The " + k + " part finished", false, String(e.stack || e)); }
  }
  await b.close();
  server.close();
  const bad = results.filter(function (x) { return !x; }).length;
  console.log(results.length - bad + " of " + results.length + " checks passed");
  process.exit(bad ? 1 : 0);
}

async function open(b, url, size, more, before) {
  const c = await b.newContext(Object.assign({ viewport: size, deviceScaleFactor: 2, reducedMotion: "reduce", serviceWorkers: "block" }, more));
  const p = await c.newPage();
  p.setDefaultTimeout(9000);
  p.on("response", async function (r) { if (/api\/chat/.test(r.url()) && r.status() !== 200) console.log("chat " + r.status() + " " + (await r.text()).slice(0, 300)); });
  p.on("pageerror", function (e) { check("No errors on the page", false, String(e.stack || e)); });
  await p.addInitScript(function () { if (!localStorage.getItem("lumina.settings.v1")) localStorage.setItem("lumina.settings.v1", JSON.stringify({ bot: { checkIn: "off" } })); });
  if (before) await p.addInitScript(before);
  await p.goto(url + "/index.html");
  await p.waitForFunction(function () { return window.LM && LM.chat && LM.app && LM.bot; });
  return p;
}
const theme = async function (p, x) { await p.evaluate(function (v) { LM.storage.updateSection("appearance", { theme: v }); LM.themes.apply(); }, x); await sleep(150); };
const both = async function (p, name) { for (const t of [["light", "light"], ["lumina-dark", "dark"]]) { await theme(p, t[0]); await p.screenshot({ path: path.join(OUT, name + "-" + t[1] + ".png") }); } };
const say = async function (p, box, text) { await p.fill(box, text); await p.press(box, "Enter"); };
const states = function (p, root) { return p.$$eval(root + " .jobs-steps:last-of-type li", function (l) { return l.map(function (x) { return x.className.replace("is-", ""); }); }); };

const PARTS = {};

/* ---- the chat, on a computer ---- */
PARTS.chat = async function (b, url) {
  const p = await open(b, url, { width: 1180, height: 820 });
  await say(p, "#composer-input", "hi there, is spring nice?");
  await p.waitForFunction(function () { return /spring is the easiest/.test(document.querySelector("#messages").textContent); });
  check("A question is just answered, with no deciding call", asked.length === 1 && !(await p.$(".jobs")), asked.length);

  await say(p, "#composer-input", "plan me a trip to Tokyo");
  await p.waitForSelector(".jobs-ask");
  check("A vague job gets questions", /Question 1 of 3/.test(await p.textContent(".jobs-head")), await p.textContent(".jobs-head"));
  check("The block itself is never shown", !/```|Q:|pick any\)/.test(await p.textContent("#messages")));
  await both(p, "chat-question");
  await p.click(".jobs-opt:nth-child(2)");
  check("One answer moves on by itself", /Question 2 of 3/.test(await p.textContent(".jobs-head")));
  await p.click(".jobs-opt:nth-child(1)"); await p.click(".jobs-opt:nth-child(3)");
  await p.fill(".jobs-own", "anime shops");
  check("Several answers, and your own", (await p.$$(".jobs-opt.is-on")).length === 2);
  await both(p, "chat-question-many");
  await p.click('[data-jobs="back"]');
  check("Back keeps what you picked", /Two of us/.test(await p.textContent(".jobs-opt.is-on")));
  await p.click('[data-jobs="next"]'); await p.click('[data-jobs="next"]');
  await p.click(".jobs-opt:nth-child(2)");
  check("The last one waits for Send", /Send answers/.test(await p.textContent(".jobs-foot")));
  slow = 30;
  await p.click('[data-jobs="next"]');
  await p.waitForFunction(function () { return document.querySelectorAll(".jobs-steps .is-done").length === 2; }, null, { timeout: 20000 });
  const now = await states(p, "#messages");
  check("The checklist moves on while it writes", now.join() === "done,done,now,todo,todo", now);
  const mine = await p.$$eval("#messages .user-text", function (l) { return l[l.length - 1].textContent; });
  check("Your answers are a message of yours", mine === "Who's going? → Two of us\nWhat matters most? → Food, Nature, anime shops\nWhat's your budget per day? → Medium", mine);
  check("The questions are put away once answered", !(await p.$(".jobs-ask")) && /Asked 3 questions/.test(await p.textContent(".jobs-asked")));
  await both(p, "chat-checklist-live");
  slow = 2;
  await p.waitForFunction(function () { return /All done/.test(document.querySelector("#messages").textContent); }, null, { timeout: 30000 });
  const text = await p.textContent("#messages");
  check("No markers in the text", !/\[\[|step \d/.test(text));
  check("The model never sees the blocks again", !asked.slice(-1)[0].messages.slice(1).some(function (m) { return /```(ask|steps)/.test(textOf(m)); }));
  await both(p, "chat-checklist-done");

};

/* ---- cut short, then Keep going; skip; stop ---- */
PARTS.cut = async function (b, url) {
  const p = await open(b, url, { width: 1180, height: 820 });
  cutAt = 900;
  await say(p, "#composer-input", "make me a study plan for biology");
  await p.waitForSelector('[data-jobs="keep"]', { timeout: 20000 });
  const cut = await states(p, "#messages");
  check("A reply that was cut leaves its step open", cut.join() === "done,done,todo" || cut.join() === "done,todo,todo", cut);
  await both(p, "chat-checklist-cut");
  cutAt = 0;
  const before = cut.filter(function (x) { return x === "done"; }).length;
  await p.click('[data-jobs="keep"]');
  await p.waitForFunction(function () { const l = document.querySelectorAll(".jobs-steps"); return l.length === 2 && /All done/.test(l[1].textContent); }, null, { timeout: 20000 });
  check("Keep going does only what was left", (asked.slice(-1)[0].messages[0].content.match(/Do only what is left now: ([^\n]*)/) || [""])[0].indexOf((before + 1) + ". ") > 0 && !/\[\[step 1\]\]/.test(asked.slice(-1)[0].messages[0].content), asked.slice(-1)[0].messages[0].content.slice(-700));
  await p.reload(); await p.waitForFunction(function () { return window.LM && LM.chat; });
  await p.evaluate(function () { LM.chat.openConversation(LM.storage.listConversations()[0].id); });
  await sleep(300);
  check("Still there after opening the chat again", (await p.$$(".jobs-steps")).length === 2 && /All done/.test(await p.textContent("#messages")));

  await p.evaluate(function () { LM.chat.newChat(); });
  await say(p, "#composer-input", "make me a website");
  await p.waitForSelector(".jobs-ask"); await p.click('[data-jobs="skip"]');
  await p.waitForFunction(function () { return /Skip the questions and use your best guess/.test(document.querySelector("#messages").textContent); });
  slow = 30;
  await p.waitForFunction(function () { return document.querySelectorAll(".jobs-steps .is-done").length === 1; }, null, { timeout: 20000 });
  await p.click("[data-action=stop]");
  await sleep(300);
  check("Stopped: the step it was on stays open", (await states(p, "#messages")).join() === "done,todo,todo,todo,todo", await states(p, "#messages"));
};

/* ---- Lumina Code on the website ---- */
PARTS.code = async function (b, url) {
  const p = await open(b, url, { width: 1180, height: 820 });
  await p.evaluate(function () { LM.app.switchView("code"); });
  await say(p, "#code-input", "make me a website for my shop");
  await p.waitForSelector("#view-code .jobs-ask, #code-term .jobs-ask");
  await sleep(200); await p.screenshot({ path: path.join(OUT, "code-question.png") });
  await p.click("#code-term .jobs-opt:nth-child(1)"); await p.click("#code-term .jobs-opt:nth-child(1)"); await p.click('#code-term [data-jobs="next"]'); await p.click("#code-term .jobs-opt:nth-child(1)"); await p.click('#code-term [data-jobs="next"]');
  await p.waitForFunction(function () { return /All done/.test(document.querySelector("#code-term").textContent); }, null, { timeout: 30000 });
  await sleep(200); await p.screenshot({ path: path.join(OUT, "code-checklist.png") });
  check("Lumina Code has both", !/\[\[step/.test(await p.textContent("#code-term")));

};

/* ---- Lumina Code with tools, as in the desktop app: a pretend computer ---- */
const call = function (name, args) { return { id: "c" + Math.random().toString(36).slice(2), name: name, args: args }; };
const LIST = function (a, b, c) { return call("checklist", { steps: [{ title: "Look at the project", status: a }, { title: "Add the contact form", status: b }, { title: "Run the tests", status: c }] }); };
PARTS.agent = async function (b, url) {
  const p = await open(b, url, { width: 1180, height: 820 }, null, function () {
    const real = { info: async function () { return { cwd: "/home/alex/shop", platform: "linux", shell: "bash", github: false }; },
      describe: async function (c) { return { risk: "read", preview: c.name === "edit_file" ? "+ <form>" : "" }; },
      run: async function (id, c) { await new Promise(function (r) { setTimeout(r, 250); }); return c.args.command === "npm test" && !window.testsPass ? { ok: false, output: "1 failing", summary: "1 failing" } : { ok: true, output: "fine", summary: "Done" }; } };
    window.luminaDesktop = new Proxy(real, { get: function (t, k) { return k in t ? t[k] : typeof k === "string" && !/^(then|toJSON|remote|platform|work|updates)$/.test(k) ? function () { return Promise.resolve(null); } : undefined; } });
  });
  script = [
    [call("ask_user", { questions: [{ question: "Where should messages go?", options: [{ label: "My email" }, { label: "A file", note: "no setup" }] }] })],
    [LIST("done", "todo", "todo")],                                                        /* nothing ran yet: refused */
    [call("list_dir", { path: "." })],
    [LIST("done", "now", "todo"), call("edit_file", { path: "index.html", old_string: "a", new_string: "b" })],
    [LIST("done", "done", "now"), call("bash", { command: "npm test" })],
    [LIST("done", "done", "done")],                                                        /* the tests failed: refused */
    "The form is in, but one test still fails."
  ];
  await p.evaluate(function () { LM.app.switchView("code"); });
  await say(p, "#code-input", "add a contact form to my shop");
  await p.waitForSelector("#code-term .jobs-ask");
  await p.screenshot({ path: path.join(OUT, "agent-question.png") });
  await p.click("#code-term .jobs-opt:nth-child(2)"); await p.click('#code-term [data-jobs="next"]');
  await p.waitForFunction(function () { return document.querySelectorAll("#code-term .is-done").length === 1; });
  await p.screenshot({ path: path.join(OUT, "agent-checklist-live.png") });
  await p.waitForFunction(function () { return /one test still fails/.test(document.querySelector("#code-term").textContent); });
  await sleep(300);
  const st = await states(p, "#code-term"), told = asked.slice(-1)[0].messages.map(textOf).join("\n");
  check("The answer goes back to the model", /The user answered:\nWhere should messages go\? → A file/.test(told));
  check("A tick needs something that ran", /Not ticked: Look at the project/.test(told), told.slice(-900));
  check("A step whose command failed stays open", st.join() === "done,done,todo" && /Not ticked: Run the tests/.test(told), st);
  check("One checklist, at the end", (await p.$$("#code-term .jobs-steps")).length === 1);
  await p.screenshot({ path: path.join(OUT, "agent-checklist.png") });
  script = [[call("bash", { command: "npm test" })], [LIST("done", "done", "done")], "All tests pass now."];
  await p.evaluate(function () { window.testsPass = true; });
  await p.click('#code-term [data-jobs="keep"]');
  await p.waitForFunction(function () { return /All tests pass now/.test(document.querySelector("#code-term").textContent); });
  await sleep(200);
  check("Keep going finishes it", /All done/.test(await p.textContent("#code-term")), await states(p, "#code-term"));
};

/* ---- a phone, in Thai ---- */
PARTS.phone = async function (b, url) {
  const p = await open(b, url, { width: 390, height: 844 }, { hasTouch: true, isMobile: true, locale: "en-US" });
  await say(p, "#composer-input", "วางแผนทริปเชียงใหม่ให้หน่อย");
  await p.waitForSelector(".jobs-ask");
  await sleep(200); await both(p, "phone-question-thai");
  const wide = await p.evaluate(function () { return document.documentElement.scrollWidth - innerWidth; });
  check("Fits a phone", wide <= 0, wide);
  const small = await p.$$eval(".jobs-opt, .jobs-btn", function (l) { return l.filter(function (x) { return x.getBoundingClientRect().height < 42; }).length; });
  check("Everything is big enough to tap", small === 0, small);
};

/* ---- a companion ---- */
PARTS.bot = async function (b, url) {
  const p = await open(b, url, { width: 1180, height: 820 });
  await p.evaluate(function () { LM.app.switchView("bot"); });
  await sleep(500);
  const intro = await p.$(".bm-sheet .bot-primary");
  if (intro) await intro.click();
  slow = 20;
  await say(p, "#bot-input", "plan me a trip to Tokyo");
  await p.waitForSelector("#bot-thread .jobs-ask", { timeout: 15000 });
  await sleep(400); await both(p, "bot-question");
  await p.click("#bot-thread .jobs-opt:nth-child(1)"); await p.click("#bot-thread .jobs-opt:nth-child(1)"); await p.click('#bot-thread [data-jobs="next"]'); await p.click("#bot-thread .jobs-opt:nth-child(1)"); await p.click('#bot-thread [data-jobs="next"]');
  await p.waitForFunction(function () { return document.querySelectorAll("#bot-thread .jobs-steps .is-done").length === 2; }, null, { timeout: 20000 });
  await sleep(200); await both(p, "bot-checklist-live");
  slow = 2;
  await p.waitForFunction(function () { return /All done/.test(document.querySelector("#bot-thread").textContent); }, null, { timeout: 30000 });
  await sleep(1200); await both(p, "bot-checklist-done");
  const said = await p.textContent("#bot-thread");
  check("A companion has both", !/\[\[|```/.test(said) && /Asked 3 questions/.test(said), said.slice(0, 500));
};
main();
