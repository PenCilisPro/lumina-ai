#!/usr/bin/env node
/* Lumina Code in the terminal. Zero dependencies (Node 18+).
     lumina              interactive session
     lumina "question"   one answer, then exit
     lumina login|logout sign in to your Lumina account (browser, or --password)
     lumina serve        keep Lumina Code running in the background, so your
                         phone or the web can send it work in allowed folders
     lumina folders      list / add / remove the folders it may work in
   Backend, first match wins: LUMINA_URL; this repo's local server (started on
   demand, needs NVIDIA_API_KEY in server/.env); the hosted Lumina backend.
   Shipped with the desktop app as resources/cli (run by its bundled Node).
   The session UI: a boxed input with a slash-command menu, streamed markdown
   answers, a spinner while Lumina works, Esc to interrupt; questions you
   answer with the arrow keys before a job, and a checklist under a long one
   (js/jobs.js, shared with the apps). Works in cmd,
   PowerShell, Windows Terminal and any VT100 terminal.
   ponytail: chat only, no file/shell tools; add when you want an agent loop. */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const { spawn } = require("child_process");

const HOSTED = "https://lumina-ai-sooty-nine.vercel.app";
const SERVER = path.join(__dirname, "..", "server", "server.js");
const DIR = path.join(os.homedir(), ".lumina");
const AUTH_FILE = path.join(DIR, "auth.json");
const SETTINGS_FILE = path.join(DIR, "settings.json");
const HISTORY_FILE = path.join(DIR, "history.jsonl");
const VERSION = "1.4";
/* what changed in this version; shown once on the first start after an update */
const NEWS = "Lumina asks a few questions before a bigger job, and ticks off a checklist while it works";
const DOCS_URL = "https://github.com/PenCilisPro/lumina-ai#lumina-command-cmd-powershell-any-terminal";

/* models the CLI offers in /model; the server decides what each plan may use */
const MODELS = [
  ["lumina-code", "Lumina Code 1.0", "best for code (default)"],
  ["lumina-code-fast", "Lumina Code Fast 1.0", "quicker answers for small edits"],
  ["lumina-comet", "Lumina Comet 1.0", "fast everyday chat"],
  ["lumina-aurora", "Lumina Aurora 1.0", "balanced intelligence and speed"],
  ["lumina-eclipse", "Lumina Eclipse 1.0", "thinks before it answers"],
  ["lumina-flash", "Lumina Flash 1.5", "smallest and fastest"]
];
function readJSON(f) { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return {}; } }
let MODEL = process.env.LUMINA_MODEL || readJSON(SETTINGS_FILE).model || "lumina-code";
const modelLabel = function (id) { const m = MODELS.find(function (x) { return x[0] === id; }); return m ? m[1] : id; };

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

/* questions and checklists (js/jobs.js); beside the packaged command it is in lib/docs.
   Without it Lumina just answers, as older versions do. */
const JOBS = (function () {
  for (const f of ["../js/jobs.js", "./lib/docs/jobs.js"]) { try { return require(f); } catch (e) { if (e.code !== "MODULE_NOT_FOUND") throw e; } }
  return null;
})();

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

/* Streams one answer. h: { signal, onText, onReasoning, onStatus, onCut, loginHint }.
   Resolves to the full answer text. */
async function ask(messages, h) {
  h = h || {};
  const t = await token();
  messages = messages.map(function (m) { return { role: m.role, content: m.content }; });
  let res;
  try {
    res = await fetch(base + "/api/chat", {
      method: "POST",
      signal: h.signal,
      headers: Object.assign({ "Content-Type": "application/json", Accept: "text/event-stream" }, t ? { Authorization: "Bearer " + t } : {}),
      body: JSON.stringify(Object.assign({ model: MODEL, messages: messages, stream: true }, h.flags || {}))
    });
  } catch (e) {
    if (h.signal && h.signal.aborted) throw e;
    throw new Error("Can't reach " + base);
  }
  if (!res.ok) {
    let msg = "HTTP " + res.status;
    const raw = await res.text().catch(function () { return ""; });
    try {
      const j = JSON.parse(raw);
      msg = (j.error && j.error.message) || msg;
      if (j.error && j.error.code === "plan_required") msg += " Type /model to pick a model on your plan.";
    } catch (e) {                          /* not JSON: show what came back, briefly */
      const t = raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
      if (t) msg += ": " + t;
    }
    throw new Error(res.status === 401 ? msg + " " + (h.loginHint || "Run `lumina login`.") : msg);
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
      if (d.lumina_status) {
        if (d.lumina_status === "upstream_error" && !out) throw new Error("Lumina's model didn't answer. Try again in a moment.");
        if (h.onStatus) h.onStatus(d);
        continue;
      }
      if (d.choices && d.choices[0] && d.choices[0].finish_reason === "length" && h.onCut) h.onCut();
      const delta = (d.choices && d.choices[0] && d.choices[0].delta) || {};
      if (typeof delta.reasoning_content === "string" && delta.reasoning_content && h.onReasoning) h.onReasoning(delta.reasoning_content);
      if (typeof delta.content === "string" && delta.content) {
        out += delta.content;
        if (h.onText) h.onText(delta.content); else process.stdout.write(delta.content);
      }
    }
  }
  return out;
}

/* ---------- terminal basics ---------- */

const TTY = !!(process.stdout.isTTY && process.stdin.isTTY);
const OUT_TTY = !!process.stdout.isTTY;
const write = function (s) { process.stdout.write(s); };
const cols = function () { return Math.max(30, process.stdout.columns || 80); };
const rgb = function (c) { return "\x1b[38;2;" + c.join(";") + "m"; };
const bgc = function (c) { return "\x1b[48;2;" + c.join(";") + "m"; };
const R = "\x1b[0m", DIM = "\x1b[2m", BOLD = "\x1b[1m", ITAL = "\x1b[3m", UNDER = "\x1b[4m", STRIKE = "\x1b[9m";
const BLUE = [59, 130, 246], PURPLE = [139, 92, 246];
const SKY = [147, 197, 253], LILAC = [196, 181, 253], VIOLET = [192, 132, 252];
const RED = [248, 113, 113], GREEN = [134, 239, 172], AMBER = [251, 191, 36];
const BORDER = [88, 92, 130], SOFT = [168, 172, 198], CODE_FG = [226, 232, 240], COMMENT = [118, 122, 148];
const paint = function (c, t) { return OUT_TTY ? rgb(c) + t + R : t; };
const dim = function (t) { return OUT_TTY ? DIM + t + R : t; };
const mix = function (a, b, t) { return a.map(function (v, i) { return Math.round(v + (b[i] - v) * t); }); };

/* the old console host (cmd/PowerShell outside Windows Terminal) lacks some glyphs */
const FANCY = process.platform !== "win32" || !!(process.env.WT_SESSION || process.env.TERM_PROGRAM || process.env.ConEmuANSI);
const G = FANCY
  ? { spin: ["◐", "◓", "◑", "◒"], dot: "✦", tick: "✔", cross: "✘", prompt: "❯", bar: "▎", bullet: "•", tl: "╭", bl: "╰", todo: "○", on: "◉", off: "○" }
  : { spin: ["-", "\\", "|", "/"], dot: "*", tick: "√", cross: "x", prompt: ">", bar: "|", bullet: "-", tl: "┌", bl: "└", todo: "-", on: "[x]", off: "[ ]" };

/* display width: combining marks (Thai vowels and tones included) take no
   column, CJK and emoji take two */
const MARK = /\p{M}/u;
function cpw(ch) {
  const c = ch.codePointAt(0);
  if (c < 32 || (c >= 0x7f && c < 0xa0) || c === 0x200b || c === 0x200d || (c >= 0xfe00 && c <= 0xfe0f)) return 0;
  if (c >= 0x300 && MARK.test(ch)) return 0;
  if ((c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf && c !== 0x303f) || (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1faff) || (c >= 0x20000 && c <= 0x3fffd)) return 2;
  return 1;
}
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
function strw(s) { let n = 0; for (const ch of s.replace(ANSI, "")) n += cpw(ch); return n; }
const vis = strw;
function fit(t, w) {                       /* pad or cut to w visible columns */
  const n0 = strw(t);
  if (n0 <= w) return t + " ".repeat(w - n0);
  let out = "", n = 0, full = false;
  for (const part of t.split(/(\x1b\[[0-9;?]*[A-Za-z])/)) {
    if (/^\x1b/.test(part)) { out += part; continue; }
    for (const ch of part) {
      const c = cpw(ch);
      if (full || n + c > w - 1) { full = true; break; }
      out += ch; n += c;
    }
  }
  return out + R + "…" + " ".repeat(Math.max(0, w - 1 - n));
}
const center = function (t, w) { const pad = Math.max(0, Math.floor((w - vis(t)) / 2)); return fit(" ".repeat(pad) + t, w); };

/* word-wrap styled segments [{t, s}] to `width` columns. Every row starts
   with a prefix (first / rest), so we always know how many rows we drew. */
function wrap(segs, width, first, rest) {
  const lines = [];
  const restW = strw(rest);
  let line = first, w = strw(first), empty = true;
  function br() { lines.push(line + R); line = rest; w = restW; empty = true; }
  for (const sg of segs) {
    const s = OUT_TTY ? sg.s || "" : "", e = s ? R : "";
    for (const tok of sg.t.split(/(\s+)/)) {
      if (!tok) continue;
      const tw = strw(tok);
      if (/^\s+$/.test(tok)) {
        if (w + tw > width) { br(); continue; }
        if (empty && lines.length) continue;   /* no leading spaces on wrapped rows */
        line += s + tok + e; w += tw;
        continue;
      }
      if (w + tw > width && !empty) br();
      if (w + tw <= width) { line += s + tok + e; w += tw; empty = false; continue; }
      let piece = "";                     /* longer than a row: cut it */
      for (const ch of tok) {
        const c = cpw(ch);
        if (w + c > width && piece) { line += s + piece + e; piece = ""; br(); }
        piece += ch; w += c;
      }
      line += s + piece + e; empty = false;
    }
  }
  lines.push(line + R);
  return lines;
}

/* ---------- markdown, rendered as it streams ---------- */

/* `code` | **bold** | __bold__ | *italic* | _italic_ | ~~strike~~ | [text](url) */
const INLINE = /(`+)([^`]+?)\1|\*\*(?=\S)(.+?)\*\*|__(?=\S)(.+?)__|(^|[^\w*])\*(?=[^\s*])(.+?)\*(?!\w)|(^|[^\w])_(?=[^\s_])(.+?)_(?!\w)|~~(.+?)~~|\[([^\]\n]+)\]\(([^)\s]+)\)/g;
function inline(text, base) {
  base = base || "";
  const segs = [];
  let last = 0, m;
  INLINE.lastIndex = 0;
  while ((m = INLINE.exec(text))) {
    const pre = m[5] !== undefined ? m[5] : m[7] !== undefined ? m[7] : "";
    segs.push({ t: text.slice(last, m.index) + pre, s: base });
    if (m[2] !== undefined) segs.push({ t: m[2], s: rgb(LILAC) });
    else if (m[3] !== undefined || m[4] !== undefined) segs.push({ t: m[3] !== undefined ? m[3] : m[4], s: base + BOLD });
    else if (m[6] !== undefined || m[8] !== undefined) segs.push({ t: m[6] !== undefined ? m[6] : m[8], s: base + ITAL });
    else if (m[9] !== undefined) segs.push({ t: m[9], s: base + STRIKE });
    else {
      segs.push({ t: m[10], s: rgb(SKY) + UNDER });
      if (m[11] !== m[10]) segs.push({ t: " (" + m[11] + ")", s: DIM });
    }
    last = INLINE.lastIndex;
  }
  segs.push({ t: text.slice(last), s: base });
  return segs.filter(function (s) { return s.t; });
}
const plainOf = function (segs) { return segs.map(function (s) { return s.t; }).join(""); };

/* light syntax colouring for fenced code */
const KEYWORDS = new Set(("const let var function return if else for while do break continue switch case default class extends new " +
  "import from export as async await try catch finally throw typeof instanceof in of this super null undefined true false void " +
  "def elif lambda pass raise with yield None True False and or not is self global nonlocal print " +
  "fn pub use mod struct enum impl trait match mut ref where loop crate static unsafe dyn " +
  "func go defer package type interface map chan select range public private protected int string bool float double char long " +
  "echo then fi done esac local export function param foreach elseif end begin rescue module require nil").split(" "));
const HASH_LANGS = /^(py|python|sh|bash|zsh|shell|console|ps|ps1|powershell|pwsh|rb|ruby|yaml|yml|toml|r|perl|pl|dockerfile|makefile|make|ini|conf|cmake|nix|elixir|ex|exs|gitignore|env)$/i;
const CODE_TOK = /(\/\/.*$|\/\*.*?(?:\*\/|$)|#.*$|"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?|\b\d[\d_]*(?:\.\d+)?\b|[A-Za-z_$][\w$]*)/g;
function highlight(line, lang) {
  const hash = HASH_LANGS.test(lang || "");
  const segs = [], plain = rgb(CODE_FG);
  let last = 0, m;
  CODE_TOK.lastIndex = 0;
  while ((m = CODE_TOK.exec(line))) {
    let t = m[0], s = plain;
    if ((t.startsWith("//") || t.startsWith("/*")) && hash) { t = t.slice(0, 1); CODE_TOK.lastIndex = m.index + 1; }
    else if (t.startsWith("#") && !hash) { CODE_TOK.lastIndex = m.index + 1; t = "#"; }
    else if (/^(\/\/|\/\*|#)/.test(t)) s = rgb(COMMENT) + ITAL;
    else if (/^["'`]/.test(t)) s = rgb(GREEN);
    else if (/^\d/.test(t)) s = rgb(AMBER);
    else if (KEYWORDS.has(t)) s = rgb(VIOLET);
    else if (line.charAt(m.index + t.length) === "(") s = rgb(SKY);
    segs.push({ t: line.slice(last, m.index), s: plain }, { t: t, s: s });
    last = m.index + t.length;
  }
  segs.push({ t: line.slice(last), s: plain });
  return segs.filter(function (x) { return x.t; });
}

/* One markdown line -> display rows (no response indent). Pure: returns the
   fence state after the line, which the caller commits only for whole lines. */
function mdLine(raw, st, width) {
  st = Object.assign({}, st);
  const fence = /^\s*(```+|~~~+)\s*([\w+#.-]*)\s*$/.exec(raw);
  if (fence && (!st.code || fence[1].charAt(0) === st.fence.charAt(0) && fence[1].length >= st.fence.length && !fence[2])) {
    if (st.code) { st.code = false; return { rows: [dim(G.bl + "─")], st: st }; }
    st.code = true; st.fence = fence[1]; st.lang = fence[2];
    return { rows: [dim(G.tl + "─" + (st.lang ? " " + st.lang : ""))], st: st };
  }
  if (st.code) return { rows: wrap(highlight(raw.replace(/\t/g, "  "), st.lang), width, dim("│ "), dim("│ ")), st: st };
  if (!raw.trim()) return { rows: [""], st: st };
  let m;
  if ((m = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(raw))) {
    const style = BOLD + (m[1].length === 1 ? rgb(PURPLE) : m[1].length === 2 ? rgb(BLUE) : "");
    return { rows: wrap(inline(m[2], style), width, "", ""), st: st };
  }
  if (/^ {0,3}([-*_])( *\1){2,} *$/.test(raw)) return { rows: [dim("─".repeat(Math.min(width, 48)))], st: st };
  if ((m = /^\s*>\s?(.*)$/.exec(raw))) return { rows: wrap(inline(m[1], rgb(SOFT) + ITAL), width, dim(G.bar + " "), dim(G.bar + " ")), st: st };
  if ((m = /^(\s*)([-*+])\s+(.*)$/.exec(raw))) {
    const ind = " ".repeat(Math.min(m[1].length, 8));
    return { rows: wrap(inline(m[3]), width, ind + paint(PURPLE, G.bullet) + " ", ind + "  "), st: st };
  }
  if ((m = /^(\s*)(\d+[.)])\s+(.*)$/.exec(raw))) {
    const ind = " ".repeat(Math.min(m[1].length, 8));
    return { rows: wrap(inline(m[3]), width, ind + paint(PURPLE, m[2]) + " ", ind + " ".repeat(m[2].length + 1)), st: st };
  }
  return { rows: wrap(inline(raw), width, "", ""), st: st };
}

const isTableRow = function (l) { return /^\s*\|.*\|\s*$/.test(l); };
const isTableRule = function (l) { return /^\s*\|?[\s:|-]+\|?\s*$/.test(l) && l.indexOf("-") >= 0; };

/* pipe tables, aligned once every row we have is known */
function tableRows(lines, width) {
  const rows = lines.filter(function (l) { return !isTableRule(l); }).map(function (l) {
    return l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(function (c) { return inline(c.trim()); });
  });
  const n = Math.max.apply(null, rows.map(function (r) { return r.length; }));
  const w = [];
  for (let i = 0; i < n; i++) w[i] = Math.max.apply(null, rows.map(function (r) { return r[i] ? strw(plainOf(r[i])) : 0; }));
  const total = w.reduce(function (a, b) { return a + b; }, 0) + 3 * (n - 1);
  const sep = dim(" │ ");
  if (total > width) {                     /* too wide to align: one row per line */
    return [].concat.apply([], rows.map(function (r, k) {
      const segs = [];
      r.forEach(function (c, i) { if (i) segs.push({ t: " │ ", s: DIM }); c.forEach(function (s) { segs.push(k ? s : { t: s.t, s: (s.s || "") + BOLD }); }); });
      return wrap(segs, width, "", "  ");
    }));
  }
  const out = [];
  rows.forEach(function (r, k) {
    out.push(w.map(function (cw, i) {
      const segs = r[i] || [];
      const txt = segs.map(function (s) { return OUT_TTY ? (s.s || "") + (k ? "" : BOLD) + s.t + R : s.t; }).join("");
      return txt + " ".repeat(cw - strw(plainOf(segs)));
    }).join(sep));
    if (k === 0) out.push(dim(w.map(function (cw) { return "─".repeat(cw); }).join("─┼─")));
  });
  return out;
}

/* Streams markdown to the terminal. Whole lines are drawn once, styled. The
   line still arriving (and a table still growing) is drawn "live" and
   redrawn on each chunk: we wrap everything ourselves, so we always know
   how many rows to erase. */
function Renderer() {
  this.st = {}; this.buf = ""; this.table = []; this.live = 0;
  this.started = false; this.lastBlank = true;
  this.foot = [];                           /* rows that stay under the text while it is written */
}
Renderer.prototype.width = function () { return cols() - 3; };
Renderer.prototype.prefix = function (first) { return first && !this.started && !this.labelled ? paint(BLUE, G.dot) + " " : "  "; };
Renderer.prototype.clearLive = function () {
  if (!this.live) return;
  write((this.live > 1 ? "\x1b[" + (this.live - 1) + "A" : "") + "\r\x1b[J");
  this.live = 0;
};
Renderer.prototype.commit = function (rows) {
  let out = "";
  for (const row of rows) {
    const blank = !row.replace(ANSI, "").trim();
    if (blank && this.lastBlank) continue;  /* no leading or doubled blank lines */
    out += this.prefix(true) + row + "\n";
    this.started = true; this.lastBlank = blank;
  }
  write(out);
};
Renderer.prototype.flushTable = function () {
  if (!this.table.length) return;
  this.commit(tableRows(this.table, this.width()));
  this.table = [];
};
Renderer.prototype.drawLive = function () {
  let rows = this.table.length ? tableRows(this.table, this.width()) : [];
  if (this.buf && (this.buf.trim() || this.st.code)) rows = rows.concat(mdLine(this.buf, this.st, this.width()).rows);
  if (this.foot.length && rows.length + this.foot.length + 2 < (process.stdout.rows || 24)) rows = rows.concat(rows.length || !this.lastBlank ? [""] : [], this.foot);
  if (!rows.length) return;
  const self = this;
  this.clearLive();
  write(rows.map(function (r, i) { return self.prefix(i === 0) + r; }).join("\n"));
  this.live = rows.length;
};
Renderer.prototype.write = function (chunk) {
  this.clearLive();
  this.buf += chunk;
  let i;
  while ((i = this.buf.indexOf("\n")) >= 0) {
    const line = this.buf.slice(0, i).replace(/\r$/, "");
    this.buf = this.buf.slice(i + 1);
    if (!this.st.code && isTableRow(line)) { this.table.push(line); continue; }
    this.flushTable();
    const r = mdLine(line, this.st, this.width());
    this.st = r.st;
    this.commit(r.rows);
  }
  this.drawLive();
};
Renderer.prototype.end = function () {
  this.clearLive();
  if (this.buf && !this.st.code && isTableRow(this.buf)) { this.table.push(this.buf); this.buf = ""; }
  this.flushTable();
  if (this.buf) { const r = mdLine(this.buf, this.st, this.width()); this.st = r.st; this.commit(r.rows); this.buf = ""; }
  if (this.st.code) this.commit([dim(G.bl + "─")]);
  this.st = {};
};

/* ---------- the checklist under an answer ---------- */

/* steps: js/jobs.js read(). i: the frame of the turning step, or -1 when it's over.
   room: rows it may take; with fewer, only the step at hand is shown */
function checklistRows(steps, i, room) {
  const done = steps.length - JOBS.left(steps).length, W = cols() - 8;
  const head = BOLDED("Checklist") + dim(done === steps.length ? " · all done" : " · " + done + " of " + steps.length + " done");
  const row = function (x) {
    const now = x.state === "now" && i >= 0;
    const title = vis(x.title) > W ? fit(x.title, W) : x.title;
    return x.state === "done" ? paint(GREEN, G.tick) + " " + dim(title) : now ? paint(BLUE, G.spin[i % G.spin.length]) + " " + BOLDED(title) : dim(G.todo) + " " + title;
  };
  if (steps.length + 2 > room) return [head].concat(steps.filter(function (x) { return x.state === "now" && i >= 0; }).map(row));
  return [head].concat(steps.map(row));
}
const BOLDED = function (t) { return OUT_TTY ? BOLD + t + R : t; };

/* ---------- spinner ---------- */

const VERBS = ["Thinking", "Lighting up", "Orbiting", "Glowing", "Illuminating", "Shimmering", "Waxing", "Moonwalking", "Brightening"];
const STATUS = {
  searching_web: "Searching the web",
  search_done: "Reading the results",
  connectors: "Checking your connectors",
  tool: function (d) { return "Using " + (d.tool || "a connector"); },
  tools_done: "Writing the answer"
};
function Spinner(indent) { this.timer = null; this.indent = indent || ""; }
Spinner.prototype.start = function (label) {
  this.label = label; this.t0 = Date.now(); this.i = 0;
  write("\x1b[?25l");
  this.tick();
  this.timer = setInterval(this.tick.bind(this), 110);
};
Spinner.prototype.tick = function () {
  const sec = Math.floor((Date.now() - this.t0) / 1000);
  const c = mix(BLUE, PURPLE, (Math.sin(this.i / 5) + 1) / 2);
  const frame = G.spin[Math.floor(this.i / 2) % G.spin.length];
  this.i++;
  const s = paint(c, frame + " " + this.label + "…") + dim(" (" + sec + "s" + (TTY ? " · esc to interrupt" : "") + ")");
  const w = cols() - 2 - this.indent.length;
  write("\r\x1b[2K" + this.indent + (strw(s) > w ? fit(s, w) : s));
};
Spinner.prototype.stop = function () {
  if (!this.timer) return;
  clearInterval(this.timer); this.timer = null;
  write("\r\x1b[2K\x1b[?25h");
};

/* ---------- welcome screen ---------- */

/* Lumi, the mascot the CLI and the desktop Code view have always shown.
   Same drawing as LUMI_MAP in js/code.js: keep the two in sync. */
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
    return mix(BLUE, PURPLE, (x + y) / (W + H));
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
    out.push(line);
  }
  while (out.length && !out[out.length - 1].replace(ANSI, "").trim()) out.pop();
  return out;
}

function settings() { return readJSON(SETTINGS_FILE); }
function saveSettings(patch) {
  const s = Object.assign(settings(), patch);
  try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(SETTINGS_FILE, JSON.stringify(s, null, 2)); return true; }
  catch (e) { return false; }
}

/* Free accounts can only use Flash (js/plans.js). A Free account that
   would start on another model starts on Flash instead, unless
   LUMINA_MODEL asks for something else. The choice isn't saved. */
const FREE_MODELS = ["lumina-flash"];
let planDefault = false;
function fitModelToPlan(info) {
  if (process.env.LUMINA_MODEL || (info.planId || "").toLowerCase() !== "free") return;
  if (FREE_MODELS.indexOf(MODEL) >= 0) return;
  MODEL = FREE_MODELS[0];
  planDefault = true;
}

/* where the starting model came from, for the header */
function modelSource() {
  if (process.env.LUMINA_MODEL) return "LUMINA_MODEL";
  if (planDefault) return "Free plan";
  if (settings().model) return process.platform === "win32" ? "~\\.lumina\\settings.json" : "~/.lumina/settings.json";
  return "default";
}

function shortPath(p) {
  const home = os.homedir();
  return home && (p === home || p.indexOf(home + path.sep) === 0) ? "~" + p.slice(home.length) : p;
}

/* Header: Lumi with the name, model and folder beside it, then what's new
   (once per update) and where the model came from. Returns its row count. */
function banner(info, fresh) {
  if (!TTY) { console.log("Lumina Code v" + VERSION + (info.email ? " · " + info.email : "")); return 0; }
  const W = cols() - 1;
  const who = info.local ? "local server" : info.email ? (info.plan || info.email) : "not signed in";
  const side = [
    BOLD + "Lumina Code" + R + " " + dim("v" + VERSION),
    dim(modelLabel(MODEL) + " · " + who),
    dim(shortPath(process.cwd())),
    ""
  ];
  const logo = lumiLines();
  const rows = [];
  const top = Math.max(0, Math.floor((logo.length - 3) / 2));   /* name, model, folder beside the middle of the moon */
  logo.forEach(function (l, i) { rows.push(fit(" " + l + "   " + fit(side[i - top] || "", Math.max(0, W - 19)), W)); });
  rows.push("");
  if (fresh) {
    const seen = settings().seenVersion;
    if (seen !== VERSION) {
      const lead = seen ? "Updated to v" + VERSION + ": " : "New in v" + VERSION + ": ";
      wrap([{ t: lead, s: BOLD }, { t: NEWS, s: "" }], W - 1, " ", " ").forEach(function (r) { rows.push(r); });
      wrap([{ t: DOCS_URL + " for details", s: rgb(COMMENT) }], W - 1, " ", " ").forEach(function (r) { rows.push(r); });
      rows.push("");
      saveSettings({ seenVersion: VERSION });
    }
  }
  rows.push(" " + paint(PURPLE, G.dot) + " Using " + paint(PURPLE, modelLabel(MODEL)) + dim(" (from " + modelSource() + ")") + " · " + paint(BLUE, "/model"));
  rows.push("");
  write(rows.join("\n") + "\n");
  return rows.length;
}

/* A fresh screen like a new tab: push what was there into the scrollback,
   draw the header at the top and leave the input at the bottom. */
function startScreen(info) {
  if (!TTY) return banner(info);
  const H = process.stdout.rows || 24;
  write("\n".repeat(H) + "\x1b[H\x1b[J");
  const used = banner(info, true);
  const pad = H - used - INPUT_ROWS;
  if (pad > 0) write("\n".repeat(pad));
  slack = Math.max(0, pad);
}

/* plan, email and today's usage; quiet on any failure */
async function account(t) {
  if (!t && !local) return {};
  try {
    const r = await fetch(base + "/api/usage", { headers: t ? { Authorization: "Bearer " + t } : {}, signal: AbortSignal.timeout(2500) });
    const j = await r.json();
    if (!r.ok) return {};
    return {
      email: j.email || "", local: !!j.local, used: j.used, limit: j.limit, windows: j.windows || {}, planId: j.local ? "" : String(j.plan || ""),
      plan: j.plan && !j.local ? j.plan.charAt(0).toUpperCase() + j.plan.slice(1) + " plan" : ""
    };
  } catch (e) { return {}; }
}

/* ---------- keyboard ---------- */

/* One keypress listener for the whole session; each screen swaps in its
   handler. Pastes are told apart from typing two ways: bracketed paste
   (Windows Terminal, most Unix terminals) and, for consoles without it, a
   stdin chunk with a line break that isn't its last key. */
let onKey = null;
let chunkMulti = false;
let keysOn = false;
const idleKey = function (str, key) { if (key.ctrl && key.name === "c") done(130); };
function startKeys() {
  if (keysOn || !TTY) return;
  keysOn = true;
  process.stdin.on("data", function (d) {
    const s = String(d), k = s.search(/[\r\n]/);
    chunkMulti = s.charAt(0) !== "\x1b" && k >= 0 && k < s.length - 1;   /* a line break with more after it */
  });
  readline.emitKeypressEvents(process.stdin, { escapeCodeTimeout: 50 });
  process.stdin.on("keypress", function (str, key) { (onKey || idleKey)(str, key || {}); });
  process.stdin.setRawMode(true);
  process.stdin.resume();
  onKey = idleKey;
  write("\x1b[?2004h");
}
function restoreTerminal() {
  if (!OUT_TTY) return;
  process.stdout.write("\x1b[?2004l\x1b[?25h");
  if (keysOn) { try { process.stdin.setRawMode(false); } catch (e) { /* closed */ } }
}

/* arrow-key picker; resolves to the chosen index, or -1 on Esc */
function choose(options, start) {
  return new Promise(function (resolve) {
    let i = start || 0, drawn = false;
    const lines = options.length * 2;
    function draw() {
      let s = drawn ? "\x1b[" + lines + "A" : "";
      drawn = true;
      options.forEach(function (o, k) {
        const on = k === i;
        s += "\x1b[2K " + (on ? paint(BLUE, G.prompt) : " ") + " " + dim((k + 1) + ".") + " " +
          (on ? paint(SKY, o[0]) : o[0]) + dim(" · " + o[1]) + "\n\n";
      });
      write(s);
    }
    function end(v) {
      onKey = idleKey;
      write("\x1b[" + lines + "A\r\x1b[J\x1b[?25h");
      resolve(v);
    }
    write("\x1b[?25l");
    draw();
    onKey = function (str, key) {
      if (key.ctrl && key.name === "c") { write("\x1b[?25h"); done(130); }
      const n = parseInt(str, 10);
      if (key.name === "escape") return end(-1);
      if (key.name === "return") return end(i);
      if (key.name === "up" || key.name === "k") i = (i + options.length - 1) % options.length;
      else if (key.name === "down" || key.name === "j" || key.name === "tab") i = (i + 1) % options.length;
      else if (n >= 1 && n <= options.length) i = n - 1;
      else return;
      draw();
    };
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
  write(" Lumina Code works with your Lumina account: Free, Pro, Max or Ultra.\n\n");
  write(" Select login method:\n\n");
  const pick = await choose([
    ["Lumina account", "sign in with your browser"],
    ["Create an account", "sign up in your browser"]
  ]);
  if (pick < 0) return false;
  await browserLogin(pick === 1);
  write(paint(BLUE, " " + G.tick) + " Signed in.\n\n");
  return true;
}

/* ---------- prompt history ---------- */

function loadHistory() {
  let lines;
  try { lines = fs.readFileSync(HISTORY_FILE, "utf8").split("\n").filter(Boolean); } catch (e) { return []; }
  const h = lines.map(function (l) { try { return JSON.parse(l); } catch (e) { return null; } })
    .filter(function (x) { return typeof x === "string"; }).slice(-200);
  if (lines.length > 1000) { try { fs.writeFileSync(HISTORY_FILE, h.map(function (x) { return JSON.stringify(x); }).join("\n") + "\n"); } catch (e) { /* keep going */ } }
  return h;
}
const hist = [];
function addHistory(t) {
  if (hist[hist.length - 1] === t) return;
  hist.push(t);
  try { fs.mkdirSync(DIR, { recursive: true }); fs.appendFileSync(HISTORY_FILE, JSON.stringify(t) + "\n", { mode: 0o600 }); }
  catch (e) { /* history is a nicety */ }
}

/* ---------- the input box ---------- */

const COMMANDS = [
  ["/help", "Show commands and keyboard shortcuts"],
  ["/clear", "Start a new conversation"],
  ["/compact", "Swap this chat for a summary, to free up context"],
  ["/model", "Choose the Lumina model"],
  ["/continue", "Do what is left on the checklist"],
  ["/copy", "Copy Lumina's last answer"],
  ["/status", "Account, usage, model and server"],
  ["/login", "Sign in to your Lumina account"],
  ["/logout", "Sign out"],
  ["/exit", "Quit Lumina Code"]
];
const ALIASES = { "/quit": "/exit", "/q": "/exit", "/?": "/help", "/new": "/clear", "/reset": "/clear" };
const SHORTCUTS = [
  ["/", "commands"], ["\\ + enter", "new line"], ["↑ ↓", "history"],
  ["tab", "complete"], ["esc", "clear · interrupt"], ["shift+tab", "switch mode"],
  ["alt+enter", "new line"], ["ctrl+c", "twice to exit"], ["ctrl+l", "clear screen"]
];
/* shift+tab cycles these; each adds its flags to the chat request */
const MODES = [
  { name: "chat", flags: null, color: null },
  { name: "web search", flags: { web_search: true }, color: SKY },
  { name: "deep think", flags: { deep_think: true }, color: AMBER }
];
let mode = 0;
let acct = {};
let typeahead = "";                        /* keys typed while Lumina was answering */
let notice = "";                           /* one-off line shown right-aligned above the input */
const INPUT_ROWS = 4;                      /* rule, prompt, rule, mode line */
let slack = 0;                             /* blank rows between the header and the input on a fresh screen */
const TRIES = [
  "explain what a race condition is",
  "write a bash script that renames photos by date",
  "review this function (paste it in)",
  "turn this error message into plain English",
  "draft a README for my CLI tool"
];
const tryText = TRIES[Math.floor(Math.random() * TRIES.length)];

function modeLine() {
  const m = MODES[mode];
  const label = "» " + m.name + " mode" + (mode ? " on" : "");
  return (m.color ? paint(m.color, label) : dim(label)) + dim(" (shift+tab to cycle)");
}
function footerRight() {
  return paint(PURPLE, modelLabel(MODEL)) + (acct.plan ? dim(" · " + acct.plan) : "");
}

/* Resolves to the submitted text, or null to quit. The box is redrawn in
   place: we remember how far the cursor sits below its top border. */
function readInput() {
  return new Promise(function (resolve) {
    let buf = Array.from(typeahead.replace(/\t/g, "  "));
    typeahead = "";
    let cur = buf.length, hi = hist.length, draft = "", sel = 0, help = false, armed = false, armTimer = null;
    let pasting = false, above = 0, lift = 0, lastText = "", resizeTimer = null, soon = null;
    const text = function () { return buf.join(""); };
    function matches() {
      const t = text();
      if (!/^\/\S*$/.test(t)) return [];
      return COMMANDS.filter(function (c) { return c[0].indexOf(t.toLowerCase()) === 0; });
    }
    function layout(textW) {
      const rows = [""];
      let r = 0, col = 0, cr = 0, cc = 0;
      for (let i = 0; i <= buf.length; i++) {
        if (i === cur) { cr = r; cc = col; }
        if (i === buf.length) break;
        const ch = buf[i];
        if (ch === "\n") { rows.push(""); r++; col = 0; continue; }
        const w = cpw(ch);
        if (col + w > textW) { rows.push(""); r++; col = 0; if (i === cur) { cr = r; cc = 0; } }
        rows[r] += ch; col += w;
      }
      if (cc >= textW) { if (cr === rows.length - 1) rows.push(""); cr++; cc = 0; }
      return { rows: rows, cr: cr, cc: cc };
    }
    const note1 = notice;
    notice = "";
    function draw() {
      const W = cols() - 1, textW = W - 2;
      const t = text();
      if (t !== lastText) { sel = 0; lastText = t; }
      const lay = layout(textW);
      const maxRows = Math.max(3, (process.stdout.rows || 24) - 10);
      const top = Math.max(0, Math.min(lay.cr - maxRows + 1, lay.rows.length - maxRows));
      const shown = lay.rows.slice(top, top + maxRows);
      const rule = paint(BORDER, "─".repeat(W));
      const lines = [];
      if (note1) lines.push(fit(" ".repeat(Math.max(0, W - strw(note1))) + dim(note1), W));
      lines.push(rule);
      const head = lines.length;
      shown.forEach(function (row, k) {
        const lead = k === 0 && top === 0 ? paint(BLUE, G.prompt) : " ";
        const body = !buf.length && k === 0 ? dim("Try \"" + tryText + "\"") : row;
        lines.push(lead + " " + fit(body, textW));
      });
      lines.push(rule);
      const left = armed ? paint(AMBER, "Press Ctrl+C again to exit")
        : pasting ? dim("pasting…")
        : modeLine();
      const right = footerRight();
      const gap = W - 2 - strw(left) - strw(right);
      lines.push("  " + left + (gap > 1 ? " ".repeat(gap) + right : ""));
      const m = matches();
      if (m.length) {
        sel = Math.min(sel, m.length - 1);
        m.forEach(function (c, k) {
          const on = k === sel;
          const name = c[0] + " ".repeat(Math.max(1, 12 - c[0].length));
          lines.push(fit("  " + (on ? paint(SKY, name + c[1]) : name + dim(c[1])), W));
        });
      } else if (help) {
        const cw = Math.max(20, Math.floor((W - 2) / 3));
        for (let i = 0; i < SHORTCUTS.length; i += 3) {
          lines.push("  " + SHORTCUTS.slice(i, i + 3).map(function (s) {
            return fit(paint(SKY, s[0]) + " " + dim(s[1]), cw);
          }).join(""));
        }
      }
      const target = head + lay.cr - top;
      /* On a fresh screen the input sits at the bottom; anything that makes
         it taller (menu, shortcuts, long text) grows up into the blank rows
         instead of scrolling the header away. */
      const want = Math.max(0, Math.min(slack, lines.length - INPUT_ROWS));
      const up = above + Math.max(0, want - lift);
      let out = "\x1b[?25l" + (up > 0 ? "\x1b[" + up + "A" : "") + "\r\x1b[J" + "\n".repeat(Math.max(0, lift - want)) + lines.join("\n");
      lift = want;
      const back = lines.length - 1 - target;
      if (back > 0) out += "\x1b[" + back + "A";
      out += "\r\x1b[" + (2 + lay.cc) + "C\x1b[?25h";
      above = target;
      write(out);
    }
    function finish(val) {
      clearTimeout(armTimer); clearImmediate(soon);
      process.stdout.removeListener("resize", onResize);
      const up = above + slack - lift;          /* the conversation starts right under the header */
      write((up > 0 ? "\x1b[" + up + "A" : "") + "\r\x1b[J");
      slack = 0;
      onKey = idleKey;
      resolve(val);
    }
    function submit(t) {
      if (!t.trim()) return;
      addHistory(t);
      finish(t);
    }
    function insert(s) { const a = Array.from(s); buf.splice.apply(buf, [cur, 0].concat(a)); cur += a.length; }
    function lineStart() { let i = cur; while (i > 0 && buf[i - 1] !== "\n") i--; return i; }
    function lineEnd() { let i = cur; while (i < buf.length && buf[i] !== "\n") i++; return i; }
    function wordLeft() { let i = cur; while (i > 0 && /\s/.test(buf[i - 1])) i--; while (i > 0 && !/\s/.test(buf[i - 1])) i--; return i; }
    function wordRight() { let i = cur; while (i < buf.length && /\s/.test(buf[i])) i++; while (i < buf.length && !/\s/.test(buf[i])) i++; return i; }
    function vertical(dir) {               /* move between lines of a multi-line message */
      const s = lineStart(), col = cur - s;
      if (dir < 0) {
        if (s === 0) return false;
        let ps = s - 1; while (ps > 0 && buf[ps - 1] !== "\n") ps--;
        cur = Math.min(ps + col, s - 1);
      } else {
        const e = lineEnd();
        if (e === buf.length) return false;
        let ne = e + 1; while (ne < buf.length && buf[ne] !== "\n") ne++;
        cur = Math.min(e + 1 + col, ne);
      }
      return true;
    }
    function recall(dir) {
      if (dir < 0 && hi > 0) { if (hi === hist.length) draft = text(); hi--; }
      else if (dir > 0 && hi < hist.length) hi++;
      else return;
      buf = Array.from(hi === hist.length ? draft : hist[hi]);
      cur = buf.length;
    }
    function onResize() {
      if (slack) { above += lift; slack = 0; lift = 0; }   /* rows no longer line up; stop growing upward */
      clearTimeout(resizeTimer); resizeTimer = setTimeout(draw, 60);
    }
    process.stdout.on("resize", onResize);

    onKey = function (str, key) {
      const name = key.name, ctrl = !!key.ctrl, meta = !!key.meta;
      if (name === "paste-start") { pasting = true; return draw(); }
      if (name === "paste-end") { pasting = false; return draw(); }
      const paste = pasting || chunkMulti;
      /* pasted text is drawn once it is all in: a draw per letter made long pastes take minutes */
      if (paste && !ctrl && !meta && (name === "return" || name === "enter" || name === "tab" || (str && str >= " " && str !== "\x7f"))) {
        insert(name === "tab" ? "  " : str >= " " ? str : "\n");
        if (!pasting) { clearImmediate(soon); soon = setImmediate(draw); }
        return;
      }
      if (armed && !(ctrl && name === "c")) armed = false;
      const m = matches();
      if (ctrl && name === "c") {
        if (buf.length) { buf = []; cur = 0; }
        else if (armed) return finish(null);
        else {
          armed = true; clearTimeout(armTimer);
          armTimer = setTimeout(function () { armed = false; draw(); }, 2000);
        }
      } else if (ctrl && name === "d") {
        if (!buf.length) return finish(null);
        buf.splice(cur, 1);
      } else if (name === "return" && !ctrl) {
        if (meta || paste) insert("\n");
        else if (cur > 0 && buf[cur - 1] === "\\") buf[cur - 1] = "\n";
        else if (m.length) return submit(m[Math.min(sel, m.length - 1)][0]);
        else return submit(text());
      } else if (name === "enter" || (ctrl && name === "j")) insert("\n");
      else if (name === "tab" && key.shift) mode = (mode + 1) % MODES.length;
      else if (name === "tab" && !paste) { if (m.length) { buf = Array.from(m[Math.min(sel, m.length - 1)][0] + " "); cur = buf.length; } }
      else if (name === "escape") { if (help) help = false; else { buf = []; cur = 0; } }
      else if (name === "up") { if (m.length) sel = (sel + m.length - 1) % m.length; else if (!vertical(-1)) recall(-1); }
      else if (name === "down") { if (m.length) sel = (sel + 1) % m.length; else if (!vertical(1)) recall(1); }
      else if (name === "left") cur = ctrl || meta ? wordLeft() : Math.max(0, cur - 1);
      else if (name === "right") cur = ctrl || meta ? wordRight() : Math.min(buf.length, cur + 1);
      else if (name === "home" || (ctrl && name === "a")) cur = lineStart();
      else if (name === "end" || (ctrl && name === "e")) cur = lineEnd();
      else if (meta && name === "b") cur = wordLeft();
      else if (meta && name === "f") cur = wordRight();
      else if (name === "backspace" && (ctrl || meta)) { const w = wordLeft(); buf.splice(w, cur - w); cur = w; }
      else if (ctrl && name === "w") { const w = wordLeft(); buf.splice(w, cur - w); cur = w; }
      else if (name === "backspace") { if (cur > 0) { buf.splice(cur - 1, 1); cur--; } }
      else if (name === "delete") buf.splice(cur, 1);
      else if (ctrl && name === "u") { const s = lineStart(); buf.splice(s, cur - s); cur = s; }
      else if (ctrl && name === "k") buf.splice(cur, lineEnd() - cur);
      else if (ctrl && name === "l") { write("\x1b[2J\x1b[H"); above = 0; lift = 0; slack = 0; }
      else if (str === "?" && !buf.length && !paste) help = !help;
      else if (name === "tab") insert("  ");
      else if (str && !ctrl && !meta && str >= " " && str !== "\x7f") insert(str);
      else return;
      draw();
    };
    draw();
  });
}

/* the submitted message, kept in the scrollback above Lumina's answer */
/* Each turn is headed by who wrote it: your name, then "Lumina". */
let userName = "";
function speaker(name, color) { return BOLD + paint(color, fit(name, 32).replace(/\s+$/, "") + ":") + R + "\n"; }

/* The account's display name, as the apps show it (js/account.js):
   full_name, then name, then the part of the email before the @. It is
   read from the sign-in token, so it needs no extra request. Signed out
   or on the local server: the computer's user name. */
function nameFrom(t, info) {
  let m = {}, email = info && info.email || "";
  try {
    const p = JSON.parse(Buffer.from(String(t).split(".")[1], "base64url").toString("utf8"));
    m = p.user_metadata || {};
    email = email || p.email || "";
  } catch (e) { /* no token or not a JWT */ }
  const n = String(m.full_name || m.name || (email ? email.split("@")[0] : "")).replace(/[\x00-\x1f\x7f]/g, "").trim();
  if (n) return n;
  try { return os.userInfo().username || "You"; } catch (e) { return "You"; }
}

function echo(t) {
  const W = cols() - 1;
  let out = speaker(userName || "You", SKY);
  t.split("\n").forEach(function (line) {
    out += wrap([{ t: line, s: rgb(SOFT) }], W, "  ", "  ").join("\n") + "\n";
  });
  write(out);
}

const note = function (t) { write("  " + t + "\n"); };
const ok = function (t) { note(paint(GREEN, G.tick) + " " + t); };
const fail = function (t) { note(paint(RED, G.cross + " " + t)); };

/* ---------- one answer, with spinner and Esc to stop ---------- */

/* jobs: what "Keep going" still has to do. -> { text: as it came, cut } */
async function respond(history, jobs) {
  const ctrl = new AbortController();
  const sp = new Spinner("  "), md = new Renderer();
  md.labelled = true;
  let got = "", shown = "", thinkT0 = 0, first = true, cut = false, steps = null, frame = 0, turning = null;
  const before = history.filter(function (m) { return m.role === "assistant"; }).map(function (m) { return { raw: m.content, broken: m.cut }; });
  const footer = function (i) { return steps ? checklistRows(steps, i, Math.max(4, (process.stdout.rows || 24) - 8)) : []; };
  /* the text without the blocks and markers of js/jobs.js, which only ever grows */
  const show = function (live) {
    const r = JOBS ? JOBS.read(got, { live: live, broken: cut }) : { text: got };
    steps = r.steps ? JOBS.withEarlier(r.steps, before) : null;
    md.foot = footer(live ? frame : -1);
    const add = r.text.indexOf(shown) === 0 ? r.text.slice(shown.length) : "";
    shown += add;
    if (!add && !md.foot.length) return;
    if (first) {
      first = false; sp.stop();
      if (thinkT0) write(dim("  Thought for " + Math.max(1, Math.round((Date.now() - thinkT0) / 1000)) + "s") + "\n\n");
    }
    md.write(add);
    if (live && steps && !turning) { write("\x1b[?25l"); turning = setInterval(function () { frame++; md.foot = footer(frame); md.clearLive(); md.drawLive(); }, 220); }
  };
  const finish = function () {
    clearInterval(turning);
    sp.stop();
    if (got) show(false);
    const rows = steps ? footer(-1) : [];
    md.foot = [];
    md.end();
    if (rows.length) write((md.lastBlank ? "" : "\n") + rows.map(function (r) { return "  " + r + "\n"; }).join(""));
    if (turning) write("\x1b[?25h");
  };
  write(speaker("Lumina", PURPLE));
  onKey = function (str, key) {
    if (key.name === "escape" || (key.ctrl && key.name === "c")) { ctrl.abort(); return; }
    if (key.name === "return" || key.name === "paste-start" || key.name === "paste-end") return;
    if (str && !key.ctrl && !key.meta && str >= " " && str !== "\x7f") typeahead += str;
    else if (key.name === "backspace") typeahead = typeahead.slice(0, -1);
  };
  sp.start(VERBS[Math.floor(Math.random() * VERBS.length)]);
  try {
    await ask(history, {
      signal: ctrl.signal,
      flags: Object.assign({}, MODES[mode].flags, JOBS ? { jobs: jobs || true } : {}),
      onCut: function () { cut = true; },
      loginHint: "Type /login to sign in.",
      onReasoning: function () { if (!thinkT0) { thinkT0 = Date.now(); sp.label = "Thinking"; } },
      onStatus: function (d) { const l = STATUS[d.lumina_status]; if (l) sp.label = typeof l === "function" ? l(d) : l; },
      onText: function (c) { got += c; show(true); }
    });
    finish();
    return { text: got, cut: cut };
  } catch (e) {
    cut = true;
    finish();
    if (!ctrl.signal.aborted) throw e;
    note(dim("└ Interrupted. Your next message continues from here."));
    return { text: got, cut: true };
  } finally {
    onKey = idleKey;
  }
}

/* ---------- questions before a job ----------
   One at a time. -> your answers as a message, SKIP, or null on Esc (then you
   type what you like). Space ticks where several are fine; the row for your
   own words takes what you type. */
const SKIP = "Skip the questions and use your best guess.";
function interview(list) {
  return new Promise(function (resolve) {
    const st = list.map(function () { return { on: [], own: "" }; });
    let at = 0, row = 0, drawn = 0;
    const picked = function (i) { return st[i].on.slice().sort(function (a, b) { return a - b; }).map(function (n) { return list[i].options[n].text; }).concat(st[i].own.trim() ? [st[i].own.trim()] : []); };
    function draw() {
      const q = list[at], s = st[at], n = q.options.length, W = cols() - 4, out = [];
      out.push(dim(list.length > 1 ? "Question " + (at + 1) + " of " + list.length : "One question"));
      wrap([{ t: q.q, s: BOLD }, { t: q.many ? "  pick any" : "", s: DIM }], W, "", "").forEach(function (r) { out.push(r); });
      out.push("");
      const line = function (k, mark, name, more) {
        const on = k === row;
        wrap([{ t: name, s: on ? rgb(SKY) : "" }, { t: more ? " · " + more : "", s: DIM }], W, (on ? paint(BLUE, G.prompt) : " ") + " " + mark + " ", " ".repeat(3 + vis(mark))).forEach(function (r) { out.push(r); });
      };
      q.options.forEach(function (o, k) { line(k, q.many ? (s.on.indexOf(k) >= 0 ? paint(BLUE, G.on) : dim(G.off)) : dim((k + 1) + "."), o.text, o.note); });
      line(n, q.many ? dim(" ".repeat(vis(G.off))) : dim((n + 1) + "."), s.own || (row === n ? "" : "Type your own answer"), "");
      if (row === n) out[out.length - 1] = out[out.length - 1] + (OUT_TTY ? "\x1b[7m \x1b[0m" : "");
      line(n + 1, q.many ? dim(" ".repeat(vis(G.off))) : dim((n + 2) + "."), "Skip the questions", "");
      out.push("");
      out.push(dim((q.many ? "space to tick · enter for " + (at < list.length - 1 ? "the next one" : "done") : "enter to pick") + (at ? " · " + "← back" : "") + " · esc to type something else"));
      let s2 = "";
      if (drawn) s2 += "\x1b[" + drawn + "A\r\x1b[J";
      s2 += out.map(function (r) { return "  " + r + "\n"; }).join("");
      drawn = out.length;
      write(s2);
    }
    function end(v) {
      onKey = idleKey;
      write("\x1b[" + drawn + "A\r\x1b[J\x1b[?25h");
      resolve(v);
    }
    function next() {
      if (!picked(at).length) return;
      if (at === list.length - 1) return end(JOBS.answers(list, list.map(function (x, i) { return picked(i); })));
      at++; row = 0;
      draw();
    }
    function press(k) {                       /* a row was chosen */
      const q = list[at], n = q.options.length;
      if (k === n + 1) return end(SKIP);
      row = k;
      if (k === n) { if (st[at].own.trim()) { if (!q.many) st[at].on = []; return next(); } return draw(); }
      if (q.many) { const i = st[at].on.indexOf(k); if (i >= 0) st[at].on.splice(i, 1); else st[at].on.push(k); return draw(); }
      st[at] = { on: [k], own: "" };
      next();
    }
    write("\x1b[?25l");
    draw();
    onKey = function (str, key) {
      const q = list[at], n = q.options.length, typing = row === n;
      if (key.ctrl && key.name === "c") { write("\x1b[?25h"); done(130); }
      if (key.name === "escape") return end(null);
      if (key.name === "paste-start" || key.name === "paste-end") return;
      if (key.name === "up" || (key.name === "tab" && key.shift)) row = (row + n + 1) % (n + 2);
      else if (key.name === "down" || key.name === "tab") row = (row + 1) % (n + 2);
      else if (key.name === "return") { if (q.many && row < n && picked(at).length) return next(); return press(row); }
      else if (key.name === "left") { if (!at) return; at--; row = Math.max(0, st[at].on[0] === undefined ? list[at].options.length : st[at].on[0]); }
      else if (typing && key.name === "backspace") st[at].own = Array.from(st[at].own).slice(0, -1).join("");
      else if (typing && str && !key.ctrl && !key.meta && str >= " " && str !== "\x7f") st[at].own += str.replace(/[\r\n]+/g, " ");
      else if (key.name === "space") return press(row);
      else if (/^[1-9]$/.test(str || "") && +str <= n + 2) return press(+str - 1);
      else if (str && !key.ctrl && !key.meta && str > " " && str !== "\x7f") { row = n; st[at].own += str; }     /* just start typing */
      else return;
      draw();
    };
  });
}

/* what the last checklist still has open: { steps: [titles], left: [numbers] } or null */
function openWork(history) {
  const last = history[history.length - 1];
  if (!JOBS || !last || last.role !== "assistant") return null;
  const r = JOBS.read(last.content, { broken: last.cut });
  if (!r.steps) return null;
  const steps = JOBS.withEarlier(r.steps, history.slice(0, -1).filter(function (m) { return m.role === "assistant"; }).map(function (m) { return { raw: m.content, broken: m.cut }; }));
  const left = steps.map(function (x, i) { return x.state === "done" ? 0 : i + 1; }).filter(Boolean);
  return left.length ? { steps: steps.map(function (x) { return x.title; }), left: left } : null;
}
const keepGoing = function (w) { return "Keep going: " + w.left.map(function (n) { return w.steps[n - 1]; }).join(", "); };

/* one message and its answer, with the questions in between if there are any */
async function turn(history, text, jobs) {
  for (;;) {
    history.push({ role: "user", content: text });
    let r;
    try { r = await respond(history, jobs); }
    catch (e) { history.pop(); return fail(e.message); }
    if (!r.text) { history.pop(); return; }
    history.push({ role: "assistant", content: r.text, cut: r.cut });
    const ask = JOBS && JOBS.read(r.text).ask;
    if (!ask) {
      const w = openWork(history);
      if (w) { write("\n"); note(dim(w.left.length + (w.left.length === 1 ? " step" : " steps") + " left · /continue does " + (w.left.length === 1 ? "it" : "them"))); }
      return;
    }
    write("\n");
    text = await interview(ask);
    jobs = null;
    if (text === null) return;
    echo(text);
    write("\n");
  }
}

/* ---------- slash commands ---------- */

function copyText(t) {
  const tries = process.platform === "win32" ? [["clip", [], Buffer.from("﻿" + t, "utf16le")]]
    : process.platform === "darwin" ? [["pbcopy", [], t]]
    : [["wl-copy", [], t], ["xclip", ["-selection", "clipboard"], t], ["xsel", ["--clipboard", "--input"], t]];
  return tries.reduce(function (p, c) {
    return p.then(function (done) {
      if (done) return true;
      return new Promise(function (res) {
        try {
          const pr = spawn(c[0], c[1], { stdio: ["pipe", "ignore", "ignore"] });
          pr.on("error", function () { res(false); });
          pr.on("close", function (code) { res(code === 0); });
          pr.stdin.on("error", function () { /* reported by close */ });
          pr.stdin.end(c[2]);
        } catch (e) { res(false); }
      });
    });
  }, Promise.resolve(false));
}

function helpText() {
  write("  " + paint(PURPLE, "Commands") + "\n");
  COMMANDS.forEach(function (c) { note(paint(SKY, c[0] + " ".repeat(12 - c[0].length)) + c[1]); });
  write("\n  " + paint(PURPLE, "Shortcuts") + "\n");
  [
    ["enter", "send your message"],
    ["\\ + enter", "new line (alt+enter and ctrl+j work too)"],
    ["↑ ↓", "earlier messages; move between lines"],
    ["tab", "complete a command"],
    ["shift+tab", "switch mode: chat, web search, deep think"],
    ["esc", "clear what you typed · stop Lumina mid-answer"],
    ["ctrl+l", "clear the screen"],
    ["ctrl+c", "clear what you typed · press twice to exit"]
  ].forEach(function (s) { note(paint(SKY, s[0] + " ".repeat(12 - s[0].length)) + s[1]); });
  write("\n  " + paint(PURPLE, "Outside a session") + "\n");
  note(paint(SKY, "lumina serve") + "   keeps Lumina Code running for your phone or the web");
  note(paint(SKY, "lumina folders") + " lists the folders it may work in");
}

async function setModel(id) {
  MODEL = id;
  planDefault = false;
  saveSettings({ model: id });             /* on failure this session still uses it */
  ok("Using " + paint(PURPLE, modelLabel(id)) + (process.env.LUMINA_MODEL ? dim(" (LUMINA_MODEL is set, so new sessions start on " + process.env.LUMINA_MODEL + ")") : ""));
}

/* ---------- the context window ----------
   Counted as in the apps (js/context.js): what the chat takes of what the model holds. */
const CTX = (function () { try { return require("../js/context.js"); } catch (e) { return { tokensOf: function (t) { return Math.ceil(t.length / 4); } }; } })();
const takes = function (history) { return history.reduce(function (n, m) { return n + CTX.tokensOf(m.content) + 4; }, 0); };
const holds = function () { return (acct.windows || {})[MODEL] || 1048576; };
const short = function (n) { return n >= 999500 ? Math.round(n / 100000) / 10 + "M" : n >= 1000 ? Math.round(n / 1000) + "K" : String(n); };
function contextText(history) {
  const n = takes(history), p = n / holds() * 100;
  return (n ? (p < 1 ? "<1%" : "≈" + Math.round(p) + "%") : "0%") + dim(" · " + short(n) + " of " + short(holds()) + " tokens");
}
const SUMMARY = "[Summary of this chat up to here. The messages before it were compacted, so rely on this:]\n";
/* the same request as the website's (js/ai.js compactAsk) */
const compactAsk = function (focus) {
  return "Pause the conversation and write a summary of this whole chat so far. It will replace the messages above, so the chat must be able to go on from it alone.\n" +
    "- Write it in the language this chat is mostly in.\n" +
    "- Keep, exactly: what the user wants and prefers, what was decided, names, numbers, dates, links, and any code or text that will be needed again.\n" +
    "- End with what is still open and the next step.\n" +
    "- Use short headings and lists, under 900 words. No greeting, no questions, nothing new." + (focus ? "\nPay special attention to: " + focus : "");
};
async function compact(history, focus) {
  const was = takes(history);
  if (was < 1500) return note(dim("Nothing to compact yet."));
  const ctrl = new AbortController(), sp = new Spinner("  ");
  onKey = function (str, key) { if (key.name === "escape" || (key.ctrl && key.name === "c")) ctrl.abort(); };
  sp.start("Compacting this chat");
  try {
    const text = await ask(history.concat({ role: "user", content: compactAsk(focus) }), {
      signal: ctrl.signal, loginHint: "Type /login to sign in.", onText: function () { /* not shown: it is for the model */ },
      flags: { web_search: false, read_pages: false, reasoning_effort: "low", temperature: 0.2, max_tokens: 4096 }
    });
    sp.stop();
    if (!text || !text.trim()) return fail("The model stopped before the summary was finished. Try again.");
    history.splice(0, history.length, { role: "user", content: SUMMARY + text.trim() }, { role: "assistant", content: "Understood. I'll go on from this summary." });
    return ok("Chat compacted " + dim("· ≈" + short(was) + " → ≈" + short(takes(history)) + " tokens. Lumina now reads a summary of what's above."));
  } catch (e) {
    sp.stop();
    if (ctrl.signal.aborted) return note(dim("Kept the chat as it was."));
    return fail("Couldn't compact this chat. " + e.message);
  } finally { onKey = idleKey; }
}

/* returns "exit" to end the session */
async function runCommand(line, history) {
  const parts = line.trim().split(/\s+/);
  const cmd = ALIASES[parts[0].toLowerCase()] || parts[0].toLowerCase();
  const arg = parts.slice(1).join(" ").trim();
  switch (cmd) {
    case "/exit": return "exit";
    case "/help": helpText(); return;
    case "/clear":
      history.length = 0;
      startScreen(acct);
      return "quiet";
    case "/compact": return compact(history, arg);
    case "/continue": {
      const w = openWork(history);
      if (!w) return note(dim("No checklist has anything left to do."));
      return turn(history, keepGoing(w), w);
    }
    case "/model": {
      if (arg) {
        const a = arg.toLowerCase();
        const m = MODELS.find(function (x) { return x[0] === a || x[1].toLowerCase() === a; }) ||
          MODELS.find(function (x) { return x[1].toLowerCase().indexOf(a) >= 0 || x[0].indexOf(a) >= 0; });
        if (m) return setModel(m[0]);
        return fail("No model called \"" + arg + "\". Type /model to pick from the list.");
      }
      write("  " + paint(PURPLE, "Choose a model") + dim(" · enter to pick, esc to keep " + modelLabel(MODEL)) + "\n\n");
      const opts = MODELS.map(function (m) { return [m[1] + (m[0] === MODEL ? " " + G.tick : ""), m[2]]; });
      const i = await choose(opts, Math.max(0, MODELS.findIndex(function (m) { return m[0] === MODEL; })));
      write("\x1b[2A\r\x1b[J");             /* drop the picker's heading too */
      if (i >= 0) return setModel(MODELS[i][0]);
      return note(dim("Kept " + modelLabel(MODEL)));
    }
    case "/copy": {
      const last = history.slice().reverse().find(function (m) { return m.role === "assistant"; });
      if (!last) return note(dim("Nothing to copy yet."));
      /* the note shows right-aligned above the next input, not in the scrollback */
      const said = JOBS ? JOBS.plain(last.content) : last.content;
      if (await copyText(said)) notice = "copied " + said.length + " characters to the clipboard";
      else {
        write("\x1b]52;c;" + Buffer.from(said).toString("base64") + "\x07");
        notice = "sent " + said.length + " characters to your terminal's clipboard";
      }
      return "quiet";
    }
    case "/status": {
      const a = await account(await token());
      if (a.email || a.plan || a.local) acct = a;
      const row = function (k, v) { note(dim(k + " ".repeat(10 - k.length)) + v); };
      row("Model", paint(PURPLE, modelLabel(MODEL)) + dim(" · " + MODEL + " · from " + modelSource()));
      row("Context", contextText(history));
      row("Mode", MODES[mode].name + dim(" · shift+tab to switch"));
      row("Account", a.local ? "Local server, no sign-in needed" : a.email ? a.email + (a.plan ? dim(" · " + a.plan) : "") : "Not signed in · type /login");
      if (typeof a.used === "number" && a.limit) row("Today", a.used + " of " + a.limit + " messages used");
      row("Server", base);
      row("Version", "Lumina Code " + VERSION + dim(" · Node " + process.versions.node));
      return;
    }
    case "/login":
      if (local) return note(dim("The local server doesn't need a sign-in."));
      await browserLogin(false);
      acct = await account(await token());
      userName = nameFrom(await token(), acct);
      fitModelToPlan(acct);
      return ok("Signed in" + (acct.email ? " as " + acct.email : "") + "." + (planDefault ? " Using " + modelLabel(MODEL) + ", the model on the Free plan." : ""));
    case "/logout":
      try { fs.unlinkSync(AUTH_FILE); } catch (e) { /* already out */ }
      acct = {};
      userName = nameFrom("", {});
      return ok("Signed out. Type /login to sign in again.");
    default:
      return fail("Unknown command " + parts[0] + ". Type /help to see the commands.");
  }
}
const isCommand = function (t) {
  const w = t.split(/\s+/)[0].toLowerCase();
  return /^\/\S*$/.test(w) && (!!ALIASES[w] || COMMANDS.some(function (c) { return c[0] === w; }) || !/\s/.test(t.trim()));
};

/* ---------- sessions ---------- */

async function session() {
  startKeys();
  hist.push.apply(hist, loadHistory());
  let t = await token();
  if (!local && !t) {
    banner({});
    if (!(await signInScreen())) return;
    t = await token();
  }
  acct = await account(t);
  userName = nameFrom(t, acct);
  fitModelToPlan(acct);
  startScreen(acct);
  const history = [];
  for (;;) {
    const line = await readInput();
    if (line === null) break;
    echo(line);
    if (isCommand(line.trim())) {
      write("\n");
      const r = await runCommand(line, history);
      if (r === "exit") break;
      if (r !== "quiet") write("\n");
      continue;
    }
    write("\n");
    await turn(history, line);
    write("\n");
  }
}

/* stdin or stdout isn't a terminal (piped): plain lines in, plain text out */
async function plainSession() {
  banner({});
  const history = [];
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
  rl.prompt();
  for await (const line of rl) {
    const text = line.trim();
    if (text === "/exit" || text === "/quit") break;
    if (text === "/clear") { history.length = 0; console.log("(cleared)"); }
    else if (text) {
      history.push({ role: "user", content: text });
      try { history.push({ role: "assistant", content: await ask(history) }); process.stdout.write("\n"); }
      catch (e) { history.pop(); console.error("Error: " + e.message); }
    }
    rl.prompt();
  }
}

async function oneShot(q) {
  if (!OUT_TTY) { await ask([{ role: "user", content: q }]); write("\n"); return; }
  const sp = new Spinner(), md = new Renderer();
  let first = true;
  sp.start(VERBS[Math.floor(Math.random() * VERBS.length)]);
  try {
    await ask([{ role: "user", content: q }], {
      onReasoning: function () { sp.label = "Thinking"; },
      onStatus: function (d) { const l = STATUS[d.lumina_status]; if (l) sp.label = typeof l === "function" ? l(d) : l; },
      onText: function (c) { if (first) { first = false; sp.stop(); } md.write(c); }
    });
  } finally { sp.stop(); md.end(); }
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
  if (once) return oneShot(once);
  return TTY ? session() : plainSession();
}

function done(code) { restoreTerminal(); if (child) child.kill(); process.exit(code); }
if (require.main === module) {
  process.on("SIGINT", function () { done(130); });
  process.stdout.on("error", function (e) { if (e.code === "EPIPE") done(0); });   /* piped into head and friends */
  main().then(function () { done(0); }, function (e) { restoreTerminal(); console.error("Error: " + e.message); done(1); });
} else {
  module.exports = { cpw: cpw, strw: strw, fit: fit, wrap: wrap, mdLine: mdLine, nameFrom: nameFrom };   /* for test/cli.test.js */
}
