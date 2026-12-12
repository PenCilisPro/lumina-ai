/* Lumina Code tools — what the agent can do on this computer.
   describe(call, cwd) -> how risky a call is and what to show the user
                          before it runs (the renderer asks for approval)
   run(id, call, ctx)   -> runs it and returns { ok, output, ... }
   Text results are capped so one tool call can't flood the context.   */
"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn, spawnSync } = require("child_process");
/* The Electron-only parts load on first use, so `lumina serve` (plain Node,
   lib/remote/) can run the file and shell tools without Electron. */
function lazy(file, fallback) {
  let m = null;
  return function () {
    if (m) return m;
    try { m = require(file); } catch (e) { m = fallback; }
    return m;
  };
}
const NO_SECRETS = { get: function () { return ""; } };
const NO_APP = {
  request: async function () { return { ok: false, output: "Google Workspace works in the Lumina desktop app only." }; },
  act: async function () { return { ok: false, output: "Screen control works in the Lumina desktop app only." }; },
  describe: function () { return ""; }
};
const secretsMod = lazy("./secrets", NO_SECRETS);
const googleMod = lazy("./google", NO_APP);
const computerMod = lazy("./computer", NO_APP);
const secrets = { get: function (k) { try { return secretsMod().get(k) || ""; } catch (e) { return ""; } } };

const MAX_OUT = 30000;
const SKIP_DIRS = new Set([".git", "node_modules", ".next", "dist", "build", "out", ".venv", "venv", "__pycache__", ".cache", "target", ".idea", ".vs"]);
const running = new Map();

function cap(s, n) {
  s = String(s == null ? "" : s);
  n = n || MAX_OUT;
  if (s.length <= n) return s;
  const head = s.slice(0, Math.floor(n * 0.6));
  const tail = s.slice(-Math.floor(n * 0.35));
  return head + "\n\n… [" + (s.length - head.length - tail.length) + " characters cut] …\n\n" + tail;
}

function resolveIn(cwd, p) {
  const base = cwd || os.homedir();
  let s = String(p || ".");
  if (s === "~" || s.indexOf("~/") === 0 || s.indexOf("~\\") === 0) s = path.join(os.homedir(), s.slice(1));
  return path.resolve(base, s);
}

function isInside(cwd, full) {
  if (!cwd) return false;
  const rel = path.relative(cwd, full);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/* ---------------- shell ---------------- */

let shellCache = null;
function pickShell() {
  if (shellCache) return shellCache;
  if (process.platform === "win32") {
    const candidates = [
      process.env.LUMINA_SHELL,
      path.join(process.env.ProgramFiles || "C:\\Program Files", "Git", "bin", "bash.exe"),
      path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Git", "bin", "bash.exe"),
      path.join(process.env.LOCALAPPDATA || "", "Programs", "Git", "bin", "bash.exe")
    ].filter(Boolean);
    const bash = candidates.find(function (c) { try { return fs.statSync(c).isFile(); } catch (e) { return false; } });
    shellCache = bash
      ? { name: "bash (Git Bash)", file: bash, args: function (c) { return ["-lc", c]; } }
      : { name: "PowerShell", file: "powershell.exe", args: function (c) {
          /* -EncodedCommand: quotes in the command survive argument quoting */
          const script = "$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + c;
          return ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")];
        } };
  } else {
    const sh = process.env.SHELL || "/bin/bash";
    shellCache = { name: path.basename(sh), file: sh, args: function (c) { return ["-lc", c]; } };
  }
  return shellCache;
}
function shellName() { return pickShell().name; }

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
    else process.kill(-child.pid, "SIGKILL");
  } catch (e) { try { child.kill("SIGKILL"); } catch (e2) { /* gone */ } }
}

function runShell(id, command, cwd, timeoutSec) {
  return new Promise(function (resolve) {
    const sh = pickShell();
    const env = Object.assign({}, process.env, { LUMINA_CODE: "1", GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat", PAGER: "cat" });
    const gh = secrets.get("github_token");
    if (gh) { env.GH_TOKEN = gh; env.GITHUB_TOKEN = gh; }
    let out = "";
    let timedOut = false;
    const child = spawn(sh.file, sh.args(command), {
      cwd: cwd || os.homedir(), env: env, windowsHide: true, detached: process.platform !== "win32"
    });
    running.set(id, child);
    const ms = Math.min(Math.max(Number(timeoutSec) || 120, 1), 600) * 1000;
    const timer = setTimeout(function () { timedOut = true; killTree(child); }, ms);
    function add(d) { out += d.toString("utf8"); if (out.length > MAX_OUT * 4) out = cap(out, MAX_OUT * 2); }
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    child.on("error", function (e) {
      clearTimeout(timer); running.delete(id);
      resolve({ ok: false, output: "Could not start " + sh.name + ": " + e.message });
    });
    child.on("close", function (code, signal) {
      clearTimeout(timer); running.delete(id);
      let text = cap(out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ""));
      if (timedOut) text += "\n[timed out after " + ms / 1000 + "s]";
      else if (signal) text += "\n[stopped]";
      resolve({ ok: code === 0 && !timedOut, exitCode: code, output: text || "(no output)" });
    });
  });
}

function cancel(id) { const c = running.get(id); if (c) killTree(c); running.delete(id); }
function cancelAll() { running.forEach(function (c) { killTree(c); }); running.clear(); }

/* ---------------- files ---------------- */

function walk(root, visit, limit) {
  const stack = [root];
  let seen = 0;
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) { if (!SKIP_DIRS.has(ent.name)) stack.push(full); continue; }
      if (!ent.isFile()) continue;
      if (++seen > 50000) return;
      if (visit(full) === false) return;
      if (limit && limit()) return;
    }
  }
}

function globToRe(glob) {
  let re = "";
  const g = String(glob).replace(/\\/g, "/");
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*") {
      if (g[i + 1] === "*") { re += g[i + 2] === "/" ? "(?:.*/)?" : ".*"; i += g[i + 2] === "/" ? 2 : 1; }
      else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else if (c === "{") { const end = g.indexOf("}", i); re += "(?:" + g.slice(i + 1, end).split(",").map(esc).join("|") + ")"; i = end; }
    else re += esc(c);
  }
  return new RegExp("^" + re + "$", "i");
  function esc(s) { return s.replace(/[.+^$()|[\]\\]/g, "\\$&"); }
}

function isBinary(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

function readFile(full, offset, limit) {
  const st = fs.statSync(full);
  if (st.isDirectory()) return { ok: false, output: full + " is a folder. Use list_dir." };
  if (st.size > 5 * 1024 * 1024) return { ok: false, output: "File is " + Math.round(st.size / 1048576) + " MB — too large. Use grep, or read part with bash." };
  const buf = fs.readFileSync(full);
  if (isBinary(buf)) return { ok: false, output: "Binary file (" + st.size + " bytes) — not shown." };
  const lines = buf.toString("utf8").split(/\r?\n/);
  const start = Math.max(1, Number(offset) || 1);
  const count = Math.min(Math.max(Number(limit) || 2000, 1), 4000);
  const slice = lines.slice(start - 1, start - 1 + count);
  const body = slice.map(function (l, i) { return String(start + i).padStart(6) + "\t" + (l.length > 2000 ? l.slice(0, 2000) + "…" : l); }).join("\n");
  const more = start - 1 + count < lines.length ? "\n[" + (lines.length - (start - 1 + count)) + " more lines — read with offset " + (start + count) + "]" : "";
  return { ok: true, output: cap(body + more, 120000), summary: "Read " + slice.length + " line" + (slice.length === 1 ? "" : "s") };
}

function countLines(s) { return s ? s.split(/\r?\n/).length : 0; }

/* keep the file's own line endings when the model writes \n */
function matchEol(original, text) {
  if (original && /\r\n/.test(original) && !/\r\n/.test(text)) return text.replace(/\n/g, "\r\n");
  return text;
}

function editFile(full, a) {
  if (!fs.existsSync(full)) return { ok: false, output: "File not found: " + full };
  const src = fs.readFileSync(full, "utf8");
  const oldS = String(a.old_string == null ? "" : a.old_string);
  const newS = String(a.new_string == null ? "" : a.new_string);
  if (!oldS) return { ok: false, output: "old_string is empty. To create or replace a whole file use write_file." };
  let find = oldS;
  let repl = newS;
  if (src.indexOf(find) < 0 && /\r\n/.test(src)) { find = matchEol(src, oldS); repl = matchEol(src, newS); }
  const n = src.split(find).length - 1;
  if (n === 0) return { ok: false, output: "old_string was not found in " + path.basename(full) + ". Read the file again and copy the text exactly, including whitespace." };
  if (n > 1 && !a.replace_all) return { ok: false, output: "old_string appears " + n + " times. Add surrounding lines to make it unique, or set replace_all: true." };
  const next = a.replace_all ? src.split(find).join(repl) : src.replace(find, function () { return repl; });
  fs.writeFileSync(full, next, "utf8");
  const added = countLines(newS), removed = countLines(oldS);
  return { ok: true, output: "Edited " + full + (n > 1 ? " (" + n + " replacements)" : ""), summary: "Added " + added + " line" + (added === 1 ? "" : "s") + ", removed " + removed };
}

/* ---------------- web, GitHub ---------------- */

function htmlToText(html) {
  return String(html)
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, "")
    .replace(/<\/(p|div|h[1-6]|li|tr|br|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*\n+/g, "\n\n").trim();
}

async function webFetch(url) {
  let u;
  try { u = new URL(url); } catch (e) { return { ok: false, output: "Not a valid URL." }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, output: "Only http and https URLs." };
  const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0 LuminaCode", "Accept": "text/html,application/json,text/plain,*/*" }, signal: AbortSignal.timeout(20000), redirect: "follow" });
  const type = r.headers.get("content-type") || "";
  const body = await r.text();
  const text = /html/i.test(type) ? htmlToText(body) : body;
  return { ok: r.ok, output: "HTTP " + r.status + " " + u.href + "\n\n" + cap(text, 40000), summary: "HTTP " + r.status + " · " + Math.round(body.length / 1024) + " KB" };
}

async function github(a) {
  const token = secrets.get("github_token");
  if (!token) return { ok: false, output: "GitHub is not connected. Ask the user to run /github login in Lumina Code." };
  let p = String(a.path || "");
  if (/^https:\/\/api\.github\.com\//.test(p)) p = p.slice("https://api.github.com".length);
  if (p.charAt(0) !== "/") p = "/" + p;
  const method = String(a.method || "GET").toUpperCase();
  const r = await fetch("https://api.github.com" + p, {
    method: method,
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "LuminaCode", "Content-Type": "application/json" },
    body: a.body != null && method !== "GET" ? (typeof a.body === "string" ? a.body : JSON.stringify(a.body)) : undefined,
    signal: AbortSignal.timeout(30000)
  });
  const text = await r.text();
  let pretty = text;
  try { pretty = JSON.stringify(JSON.parse(text), null, 1); } catch (e) { /* not JSON */ }
  return { ok: r.ok, output: "HTTP " + r.status + "\n" + cap(pretty, 40000), summary: method + " " + p + " → " + r.status };
}

async function githubWhoAmI() {
  const r = await github({ method: "GET", path: "/user" });
  if (!r.ok) return { ok: false, error: r.output.split("\n")[0] };
  try { return { ok: true, login: JSON.parse(r.output.replace(/^HTTP \d+\n/, "")).login }; }
  catch (e) { return { ok: true, login: "" }; }
}

/* ---------------- describe: what the user is asked to approve ---------------- */

const READ_ONLY = { read_file: 1, list_dir: 1, glob: 1, grep: 1 };

function describe(call, cwd) {
  const name = call && call.name;
  const a = (call && call.args) || {};
  if (READ_ONLY[name]) {
    const full = resolveIn(cwd, a.path || ".");
    const inside = isInside(cwd, full);
    return { risk: inside ? "read" : "read-outside", path: full, title: inside ? "" : "Read outside the project folder", detail: full };
  }
  if (name === "write_file" || name === "edit_file") {
    const full = resolveIn(cwd, a.path);
    const exists = fs.existsSync(full);
    let preview = "";
    if (name === "edit_file") {
      preview = String(a.old_string || "").split(/\r?\n/).map(function (l) { return "- " + l; }).join("\n") + "\n" +
                String(a.new_string || "").split(/\r?\n/).map(function (l) { return "+ " + l; }).join("\n");
    } else {
      const lines = String(a.content || "").split(/\r?\n/);
      preview = lines.slice(0, 40).map(function (l) { return "+ " + l; }).join("\n") + (lines.length > 40 ? "\n… " + (lines.length - 40) + " more lines" : "");
    }
    return {
      risk: isInside(cwd, full) ? "edit" : "edit-outside",
      path: full,
      title: name === "edit_file" ? "Edit file" : (exists ? "Overwrite file" : "Create file"),
      detail: full,
      preview: cap(preview, 6000)
    };
  }
  if (name === "bash") return { risk: "exec", title: "Run command (" + shellName() + ")", detail: String(a.command || "") + (a.cwd ? "\n(in " + a.cwd + ")" : "") };
  if (name === "web_fetch") return { risk: "net-read", title: "Fetch", detail: String(a.url || "") };
  if (name === "github") {
    const m = String(a.method || "GET").toUpperCase();
    return { risk: m === "GET" ? "net-read" : "net-write", title: "GitHub API", detail: m + " " + String(a.path || ""), preview: a.body ? cap(typeof a.body === "string" ? a.body : JSON.stringify(a.body, null, 2), 4000) : "" };
  }
  if (name === "google") {
    const m = String(a.method || "GET").toUpperCase();
    return { risk: m === "GET" ? "net-read" : "net-write", title: "Google Workspace", detail: m + " " + String(a.url || ""), preview: a.body ? cap(typeof a.body === "string" ? a.body : JSON.stringify(a.body, null, 2), 4000) : "" };
  }
  if (name === "computer") {
    const act = String(a.action || "");
    if (act === "screenshot" || act === "cursor_position") return { risk: "screen", title: "Look at the screen", detail: "Take a screenshot" };
    return { risk: "computer", title: "Control the computer", detail: computerMod().describe(a) };
  }
  return { risk: "unknown", title: "Unknown tool", detail: String(name) };
}

/* ---------------- run ---------------- */

async function run(id, call, ctx) {
  const name = call && call.name;
  const a = (call && call.args) || {};
  const cwd = ctx.cwd;
  try {
    switch (name) {
      case "read_file":
        return readFile(resolveIn(cwd, a.path), a.offset, a.limit);

      case "write_file": {
        const full = resolveIn(cwd, a.path);
        const old = fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
        fs.mkdirSync(path.dirname(full), { recursive: true });
        const text = matchEol(old, String(a.content == null ? "" : a.content));
        fs.writeFileSync(full, text, "utf8");
        const n = countLines(text);
        return { ok: true, output: (old === null ? "Created " : "Wrote ") + full + " (" + n + " lines)", summary: (old === null ? "Created" : "Wrote") + " " + n + " line" + (n === 1 ? "" : "s") };
      }

      case "edit_file":
        return editFile(resolveIn(cwd, a.path), a);

      case "list_dir": {
        const full = resolveIn(cwd, a.path || ".");
        const ents = fs.readdirSync(full, { withFileTypes: true })
          .sort(function (x, y) { return (y.isDirectory() - x.isDirectory()) || x.name.localeCompare(y.name); });
        const lines = ents.slice(0, 500).map(function (e) {
          if (e.isDirectory()) return e.name + "/";
          let size = "";
          try { size = "  (" + fs.statSync(path.join(full, e.name)).size + " B)"; } catch (err) { /* ignore */ }
          return e.name + size;
        });
        return { ok: true, output: full + "\n" + lines.join("\n") + (ents.length > 500 ? "\n… " + (ents.length - 500) + " more" : ""), summary: "Listed " + ents.length + " item" + (ents.length === 1 ? "" : "s") };
      }

      case "glob": {
        const root = resolveIn(cwd, a.path || ".");
        const re = globToRe(a.pattern || "**/*");
        const hits = [];
        walk(root, function (f) {
          const rel = path.relative(root, f).replace(/\\/g, "/");
          if (re.test(rel)) hits.push(rel);
        }, function () { return hits.length >= 500; });
        hits.sort();
        return { ok: true, output: hits.length ? hits.join("\n") + (hits.length >= 500 ? "\n[first 500 matches]" : "") : "No files match " + a.pattern, summary: "Found " + hits.length + " file" + (hits.length === 1 ? "" : "s") };
      }

      case "grep": {
        const root = resolveIn(cwd, a.path || ".");
        let re;
        try { re = new RegExp(String(a.pattern || ""), a.ignore_case ? "i" : ""); }
        catch (e) { return { ok: false, output: "Invalid regex: " + e.message }; }
        const only = a.glob ? globToRe(a.glob.indexOf("/") < 0 ? "**/" + a.glob : a.glob) : null;
        const hits = [];
        const max = Math.min(Number(a.max_results) || 200, 1000);
        const st = fs.statSync(root);
        function scan(f) {
          const rel = path.relative(st.isDirectory() ? root : path.dirname(root), f).replace(/\\/g, "/");
          if (only && !only.test(rel)) return;
          let buf;
          try { const s = fs.statSync(f); if (s.size > 2 * 1024 * 1024) return; buf = fs.readFileSync(f); } catch (e) { return; }
          if (isBinary(buf)) return;
          const lines = buf.toString("utf8").split(/\r?\n/);
          for (let i = 0; i < lines.length && hits.length < max; i++) {
            if (re.test(lines[i])) hits.push(rel + ":" + (i + 1) + ": " + lines[i].slice(0, 300));
          }
        }
        if (st.isDirectory()) walk(root, scan, function () { return hits.length >= max; });
        else scan(root);
        return { ok: true, output: hits.length ? hits.join("\n") + (hits.length >= max ? "\n[stopped at " + max + " matches]" : "") : "No matches.", summary: "Found " + hits.length + " match" + (hits.length === 1 ? "" : "es") };
      }

      case "bash": {
        const dir = a.cwd ? resolveIn(cwd, a.cwd) : cwd;
        const r = await runShell(id, String(a.command || ""), dir, a.timeout);
        return Object.assign(r, { summary: r.exitCode === 0 ? "Done" : (r.exitCode == null ? "Stopped" : "Exit code " + r.exitCode) });
      }

      case "web_fetch":
        return await webFetch(a.url);

      case "github":
        return await github(a);

      case "google":
        return await googleMod().request(a);

      case "computer":
        return await computerMod().act(a);

      default:
        return { ok: false, output: "Unknown tool: " + name + ". Use one of the tools listed in your instructions." };
    }
  } catch (e) {
    return { ok: false, output: (e && e.code === "ENOENT") ? "Not found: " + (e.path || a.path || "") : "Error: " + (e && e.message || e) };
  }
}

function busy() { return running.size > 0; }

module.exports = { isInside: isInside, resolveIn: resolveIn, busy: busy, describe: describe, run: run, cancel: cancel, cancelAll: cancelAll, shellName: shellName, githubWhoAmI: githubWhoAmI };
