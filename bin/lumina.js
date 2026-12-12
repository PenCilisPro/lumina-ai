#!/usr/bin/env node
/* Lumina Code in the terminal. Zero dependencies (Node 18+).
     lumina              interactive session
     lumina "question"   one answer, then exit
     lumina login|logout sign in to your Lumina account (email + password)
     lumina serve        keep Lumina Code running in the background, so your
                         phone or the web can send it work in allowed folders
     lumina folders      list / add / remove the folders it may work in
   Backend, first match wins: LUMINA_URL; this repo's local server (started on
   demand, needs NVIDIA_API_KEY in server/.env); the hosted Lumina backend.
   Shipped with the desktop app as resources/cli (run by its bundled Node).
   ponytail: chat only, no file/shell tools; add when you want an agent loop. */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const { spawn } = require("child_process");

const MODEL = process.env.LUMINA_MODEL || "lumina-code";
const HOSTED = "https://lumina-ai-sooty-nine.vercel.app";
const SERVER = path.join(__dirname, "..", "server", "server.js");
const AUTH_FILE = path.join(os.homedir(), ".lumina", "auth.json");
let base = (process.env.LUMINA_URL || (fs.existsSync(SERVER) ? "http://localhost:" + (process.env.PORT || 8399) : HOSTED)).replace(/\/+$/, "");
const local = /^http:\/\/localhost[:/]/.test(base) && !process.env.LUMINA_URL;
let child = null;

/* ---------- account (hosted backend needs a signed-in user) ---------- */

function supabase() {
  if (process.env.LUMINA_SUPABASE_URL && process.env.LUMINA_SUPABASE_KEY) {
    return { url: process.env.LUMINA_SUPABASE_URL, key: process.env.LUMINA_SUPABASE_KEY };
  }
  const here = [path.join(__dirname, "supabase-config.js"), path.join(__dirname, "..", "js", "supabase-config.js")];
  for (const f of here) {
    try {
      const s = fs.readFileSync(f, "utf8");
      const url = /url:\s*"([^"]+)"/.exec(s), key = /anonKey:\s*"([^"]+)"/.exec(s);
      if (url && key) return { url: url[1], key: key[1] };
    } catch (e) { /* try next */ }
  }
  throw new Error("Supabase settings not found. Set LUMINA_SUPABASE_URL and LUMINA_SUPABASE_KEY.");
}

async function grant(type, body) {
  const sb = supabase();
  const r = await fetch(sb.url + "/auth/v1/token?grant_type=" + type, {
    method: "POST", headers: { "Content-Type": "application/json", apikey: sb.key }, body: JSON.stringify(body)
  });
  const j = await r.json().catch(function () { return {}; });
  if (!r.ok || !j.access_token) throw new Error(j.error_description || j.msg || "Sign-in failed (" + r.status + ")");
  return saveAuth(j);
}

function saveAuth(j) {
  const auth = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (Number(j.expires_in) || 3600) };
  fs.mkdirSync(path.dirname(AUTH_FILE), { recursive: true });
  fs.writeFileSync(AUTH_FILE, JSON.stringify(auth), { mode: 0o600 });
  return auth;
}

/* Browser sign-in: open login.html?next=/cli.html?port&state. After sign-in,
   cli.html sends the browser to http://127.0.0.1:<port>/callback#tokens; that
   page posts the fragment back here, and the state proves it's our round trip. */
const DONE_PAGE = '<!doctype html><meta charset="utf-8"><title>Lumina Code</title>' +
  '<body style="margin:0;height:100vh;display:grid;place-items:center;background:#131316;color:#e4e4ea;font:16px system-ui,sans-serif">' +
  '<div style="text-align:center"><div style="font-size:40px">&#127769;</div><h1 style="font-size:22px;margin:12px 0 6px" id="t">Finishing sign-in…</h1>' +
  '<p style="color:#9a9aa6" id="s"></p></div><script>' +
  'var h=location.hash.slice(1);history.replaceState(null,"","/callback");' +
  'fetch("/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:h}).then(function(r){' +
  'document.getElementById("t").textContent=r.ok?"You\'re signed in to Lumina Code":"Sign-in didn\'t go through";' +
  'document.getElementById("s").textContent=r.ok?"You can close this tab and go back to your terminal.":"Run lumina again in your terminal.";});' +
  '</script>';

function browserLogin(signup) {
  const http = require("http");
  const state = require("crypto").randomBytes(24).toString("base64url");
  const site = local ? HOSTED : base;
  return new Promise(function (resolve, reject) {
    const srv = http.createServer(function (req, res) {
      const u = new URL(req.url, "http://127.0.0.1");
      if (req.method === "GET" && u.pathname === "/callback") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
        res.end(DONE_PAGE);
        return;
      }
      if (req.method === "POST" && u.pathname === "/token") {
        let body = "";
        req.on("data", function (d) { if (body.length < 16384) body += d; });
        req.on("end", function () {
          const p = new URLSearchParams(body);
          if (p.get("state") !== state || !p.get("access_token") || !p.get("refresh_token")) {
            res.writeHead(400); res.end(); return;
          }
          saveAuth({ access_token: p.get("access_token"), refresh_token: p.get("refresh_token"), expires_in: p.get("expires_in") });
          res.writeHead(204); res.end();
          clearTimeout(timer); srv.close(); resolve();
        });
        return;
      }
      res.writeHead(404); res.end();
    });
    const timer = setTimeout(function () { srv.close(); reject(new Error("Sign-in timed out. Run lumina again.")); }, 10 * 60 * 1000);
    srv.listen(0, "127.0.0.1", function () {
      const next = "/cli.html?port=" + srv.address().port + "&state=" + state;
      const url = site + "/login.html?" + (signup ? "mode=signup&" : "") + "next=" + encodeURIComponent(next);
      openBrowser(url);
      console.log(" Opening your browser to " + (signup ? "create your account" : "sign in") + "…");
      console.log(dim(" If it didn't open, go to: " + url));
      console.log(dim(" Waiting for you to finish in the browser (Ctrl+C to cancel)") + "\n");
    });
  });
}

async function token(always) {
  if (process.env.LUMINA_TOKEN) return process.env.LUMINA_TOKEN;
  if (local && !always) return "";
  let a;
  try { a = JSON.parse(fs.readFileSync(AUTH_FILE, "utf8")); } catch (e) { return ""; }
  if (a.expires_at - 60 < Date.now() / 1000) {
    try { a = await grant("refresh_token", { refresh_token: a.refresh_token }); }
    catch (e) { return ""; }
  }
  return a.access_token;
}

function prompt(q, hidden) {
  return new Promise(function (resolve) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = function (s) { if (s.indexOf(q) === 0) rl.output.write(s); };
    rl.question(q, function (a) { rl.close(); if (hidden) process.stdout.write("\n"); resolve(a.trim()); });
  });
}

async function login() {
  const email = await prompt("Email: ");
  const password = await prompt("Password: ", true);
  await grant("password", { email: email, password: password });
  console.log("Signed in. Run `lumina` to start.");
}

/* ---------- backend ---------- */

async function up() {
  try { return (await fetch(base + "/api/health", { signal: AbortSignal.timeout(1500) })).ok; }
  catch (e) { return false; }
}

async function ensureBackend() {
  if (!local) return;
  if (await up()) return;
  child = spawn(process.execPath, [SERVER], { stdio: "ignore" });
  for (let i = 0; i < 20; i++) {
    await new Promise(function (r) { setTimeout(r, 250); });
    if (await up()) return;
  }
  throw new Error("Local Lumina server didn't start. Run `npm start` in the repo to see why.");
}

async function ask(messages) {
  const t = await token();
  let res;
  try {
    res = await fetch(base + "/api/chat", {
      method: "POST",
      headers: Object.assign({ "Content-Type": "application/json", Accept: "text/event-stream" }, t ? { Authorization: "Bearer " + t } : {}),
      body: JSON.stringify({ model: MODEL, messages: messages, stream: true })
    });
  } catch (e) { throw new Error("Can't reach " + base); }
  if (!res.ok) {
    let msg = "HTTP " + res.status;
    try { const j = await res.json(); msg = (j.error && j.error.message) || msg; } catch (e) { /* keep status */ }
    throw new Error(res.status === 401 ? msg + " Run `lumina login`." : msg);
  }
  const dec = new TextDecoder();
  let buf = "", out = "";
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let d;
      try { d = JSON.parse(data); } catch (e) { continue; }
      if (d.error) throw new Error(d.error.message || "stream error");
      const c = d.choices && d.choices[0] && d.choices[0].delta && d.choices[0].delta.content;
      if (typeof c === "string") { process.stdout.write(c); out += c; }
    }
  }
  process.stdout.write("\n");
  return out;
}

/* ---------- welcome screen ---------- */

const TTY = !!(process.stdout.isTTY && process.stdin.isTTY);
const rgb = function (c) { return "\x1b[38;2;" + c.join(";") + "m"; };
const bgc = function (c) { return "\x1b[48;2;" + c.join(";") + "m"; };
const R = "\x1b[0m", DIM = "\x1b[2m", BOLD = "\x1b[1m";
const BLUE = [59, 130, 246], PURPLE = [139, 92, 246];
const paint = function (c, t) { return TTY ? rgb(c) + t + R : t; };
const dim = function (t) { return TTY ? DIM + t + R : t; };

/* Lumi, the mascot. Same drawing as LUMI_MAP in js/code.js: keep in sync. */
const LUMI = [
  "...............",
  "....###.....*..",
  "...###.....***.",
  "..####......*..",
  ".######........",
  ".######........",
  "#######........",
  "########.......",
  "##o##o#####....",
  ".#o##o#######..",
  ".############..",
  "..##########...",
  "...########....",
  "....######.....",
  "....#....#.....",
  "..............."
];

/* two pixels per character cell with half blocks, 24-bit colour */
function lumiLines() {
  const W = LUMI[0].length, H = LUMI.length;
  const color = function (x, y) {
    const ch = LUMI[y][x];
    if (ch === "*") return [255, 255, 255];
    if (ch === "o") return [20, 20, 28];
    if (ch !== "#") return null;
    const t = (x + y) / (W + H);
    return BLUE.map(function (b, i) { return Math.round(b + (PURPLE[i] - b) * t); });
  };
  const out = [];
  for (let y = 0; y < H; y += 2) {
    let line = "";
    for (let x = 0; x < W; x++) {
      const top = color(x, y), bot = color(x, y + 1);
      if (!top && !bot) line += " ";
      else if (top && bot) line += rgb(top) + bgc(bot) + "▀" + R;
      else if (top) line += rgb(top) + "▀" + R;
      else line += rgb(bot) + "▄" + R;
    }
    out.push(line);                        /* full width, so centring keeps the rows aligned */
  }
  while (!out[out.length - 1].replace(/\x1b\[[0-9;]*m/g, "").trim()) out.pop();
  return out;
}

const vis = function (t) { return t.replace(/\x1b\[[0-9;]*m/g, "").length; };
function fit(t, w) {                       /* pad or cut to w visible columns */
  if (vis(t) <= w) return t + " ".repeat(w - vis(t));
  let out = "", n = 0;
  for (const part of t.split(/(\x1b\[[0-9;]*m)/)) {
    if (/^\x1b/.test(part)) { out += part; continue; }
    for (const ch of part) { if (n >= w - 1) break; out += ch; n++; }
  }
  return out + R + "…";
}
const center = function (t, w) { const pad = Math.max(0, Math.floor((w - vis(t)) / 2)); return fit(" ".repeat(pad) + t, w); };

/* Claude Code-style start box: Lumi and the account on the left, tips on the right */
function banner(info) {
  if (!TTY) { console.log("Lumina Code v1.0" + (info.email ? " · " + info.email : "")); return; }
  const total = Math.min(process.stdout.columns || 80, 110);
  const B = function (t) { return paint(PURPLE, t); };
  const left = [
    "",
    BOLD + (info.email ? "Welcome back!" : "Welcome to Lumina Code") + R,
    ""
  ].concat(lumiLines(), [
    "",
    dim("Lumina Code 1.0" + (info.plan ? " · " + info.plan : "")),
    info.email ? dim(info.email) : "",
    dim(process.cwd())
  ]).filter(function (l, i, a) { return l !== "" || i < 3 || a[i - 1] !== ""; });
  const right = [
    paint(PURPLE, "Tips for getting started"),
    "Ask Lumina Code to build, debug, refactor or explain",
    "Run " + paint(BLUE, "lumina app") + " to open the desktop app in this folder",
    "\u0000rule",
    paint(PURPLE, "Commands"),
    "/clear starts over · /exit quits",
    "lumina serve runs in the background for your phone",
    "lumina logout signs out"
  ];
  const title = " Lumina Code " + dim("v1.0") + " ";
  if (total < 76) {                        /* narrow window: one column */
    const w = total - 4;
    console.log(B("╭─") + title + B("─".repeat(Math.max(0, total - 3 - vis(title))) + "╮"));
    left.forEach(function (l) { console.log(B("│") + " " + center(l, w) + " " + B("│")); });
    console.log(B("╰" + "─".repeat(total - 2) + "╯") + "\n");
    return;
  }
  const lw = Math.floor((total - 7) * 0.45), rw = total - 7 - lw;
  const rows = Math.max(left.length, right.length + 1);
  console.log(B("╭─") + title + B("─".repeat(lw + 1 - vis(title)) + "┬" + "─".repeat(rw + 2) + "╮"));
  for (let i = 0; i < rows; i++) {
    let r = i === 0 ? "" : right[i - 1] || "";
    if (r === "\u0000rule") r = dim("─".repeat(rw));
    console.log(B("│") + " " + center(left[i] || "", lw) + " " + B("│") + " " + fit(r, rw) + " " + B("│"));
  }
  console.log(B("╰" + "─".repeat(lw + 2) + "┴" + "─".repeat(rw + 2) + "╯") + "\n");
}

/* plan and email for the box; quiet on any failure */
async function account(t) {
  if (!t) return {};
  try {
    const r = await fetch(base + "/api/usage", { headers: { Authorization: "Bearer " + t }, signal: AbortSignal.timeout(2500) });
    const j = await r.json();
    return { email: j.email || "", plan: j.plan ? j.plan.charAt(0).toUpperCase() + j.plan.slice(1) + " plan" : "" };
  } catch (e) { return {}; }
}

/* arrow-key picker; resolves to the chosen index */
function choose(options) {
  return new Promise(function (resolve) {
    let i = 0;
    const lines = options.length * 2;
    function draw(first) {
      if (!first) process.stdout.write("\x1b[" + lines + "A");
      options.forEach(function (o, k) {
        const on = k === i;
        process.stdout.write("\x1b[2K " + (on ? paint(BLUE, "❯") : " ") + " " + dim((k + 1) + ".") + " " +
          (on ? paint([147, 197, 253], o[0]) : o[0]) + dim(" · " + o[1]) + "\n\n");
      });
    }
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    draw(true);
    function onKey(str, key) {
      key = key || {};
      if (key.ctrl && key.name === "c") { process.stdin.setRawMode(false); done(130); }
      const n = parseInt(str, 10);
      if (key.name === "up" || key.name === "k") i = (i + options.length - 1) % options.length;
      else if (key.name === "down" || key.name === "j") i = (i + 1) % options.length;
      else if (n >= 1 && n <= options.length) i = n - 1;
      else if (key.name === "return") {
        process.stdin.removeListener("keypress", onKey);
        process.stdin.setRawMode(false);
        process.stdin.pause();
        resolve(i);
        return;
      } else return;
      draw(false);
    }
    process.stdin.on("keypress", onKey);
  });
}

function openBrowser(url) {
  /* not `cmd /c start`: cmd would split the URL at its & */
  const cmd = process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
    : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try { spawn(cmd[0], cmd[1], { stdio: "ignore", detached: true }).on("error", function () { /* link is printed */ }).unref(); }
  catch (e) { /* link is printed */ }
}

async function signInScreen() {
  console.log(" Lumina Code works with your Lumina account: Free, Pro, Max or Ultra.\n");
  console.log(" Select login method:\n");
  const pick = await choose([
    ["Lumina account", "sign in with your browser"],
    ["Create an account", "sign up in your browser"]
  ]);
  await browserLogin(pick === 1);
  console.log(paint(BLUE, " ✔") + " Signed in.\n");
  return true;
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === "login") {
    if (args[1] === "--password") return login();   /* for machines without a browser */
    await browserLogin(false);
    console.log("Signed in. Run `lumina` to start.");
    return;
  }
  if (args[0] === "logout") { try { fs.unlinkSync(AUTH_FILE); } catch (e) { /* already out */ } console.log("Signed out."); return; }
  if (args[0] === "serve" || args[0] === "folders") {
    /* Lumina Code in the background: desktop/lib/remote (shipped next to this file as lib/) */
    const lib = [path.join(__dirname, "lib", "remote", "cli.js"), path.join(__dirname, "..", "desktop", "lib", "remote", "cli.js")]
      .find(function (f) { return fs.existsSync(f); });
    if (!lib) throw new Error("This copy of lumina has no background mode.");
    const r = require(lib);
    if (args[0] === "folders") return void (process.exitCode = r.foldersCommand(args.slice(1)));
    return r.serve(args.slice(1), {
      token: function () { return token(true); },
      backend: (process.env.LUMINA_URL || HOSTED).replace(/\/+$/, ""),
      supabaseFiles: [path.join(__dirname, "supabase-config.js"), path.join(__dirname, "..", "js", "supabase-config.js")],
      dim: dim
    });
  }
  await ensureBackend();
  const once = args.join(" ").trim();
  if (once) { await ask([{ role: "user", content: once }]); return; }

  let t = await token();
  if (TTY && !local && !t) {
    banner({});
    if (!(await signInScreen())) return;
    t = await token();
  }
  banner(await account(t));

  const history = [];
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: paint(BLUE, "❯ ") });
  rl.prompt();
  for await (const line of rl) {
    const text = line.trim();
    if (text === "/exit" || text === "/quit") break;
    if (text === "/clear") { history.length = 0; console.log(dim("(cleared)")); }
    else if (text) {
      history.push({ role: "user", content: text });
      try { history.push({ role: "assistant", content: await ask(history) }); }
      catch (e) { history.pop(); console.error("Error: " + e.message); }
    }
    rl.prompt();
  }
}

function done(code) { if (child) child.kill(); process.exit(code); }
main().then(function () { done(0); }, function (e) { console.error("Error: " + e.message); done(1); });
