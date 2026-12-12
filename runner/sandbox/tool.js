#!/usr/bin/env node
/* Lumina runner — file tools and web_fetch, run inside a user's sandbox.
   Reads one JSON call on stdin: { name, args } and prints one JSON result:
   { ok, output, summary }. Every path must stay inside WORKSPACE
   (/workspace in the container); anything else is refused.
   Mirrors the file tools in desktop/lib/tools.js so the model sees the
   same behaviour on the desktop app and on the VM.                     */
"use strict";

const fs = require("fs");
const path = require("path");

const WORKSPACE = path.resolve(process.env.LUMINA_WORKSPACE || "/workspace");
const MAX_OUT = 30000;
const SKIP_DIRS = new Set([".git", "node_modules", ".next", "dist", "build", "out", ".venv", "venv", "__pycache__", ".cache", "target"]);

function cap(s, n) {
  s = String(s == null ? "" : s);
  n = n || MAX_OUT;
  if (s.length <= n) return s;
  const head = s.slice(0, Math.floor(n * 0.6));
  const tail = s.slice(-Math.floor(n * 0.35));
  return head + "\n\n… [" + (s.length - head.length - tail.length) + " characters cut] …\n\n" + tail;
}

/* resolve p inside the workspace, following symlinks, or throw */
function inside(p) {
  const s = String(p == null || p === "" ? "." : p);
  const full = path.resolve(WORKSPACE, s);
  let real = full;
  /* the deepest existing parent decides where a new file would land */
  let probe = full;
  while (true) {
    try { real = path.join(fs.realpathSync(probe), path.relative(probe, full)); break; }
    catch (e) {
      const up = path.dirname(probe);
      if (up === probe) break;
      probe = up;
    }
  }
  const root = fs.realpathSync(WORKSPACE);
  const rel = path.relative(root, real);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    const err = new Error("Outside the workspace: " + s + ". Only " + WORKSPACE + " can be used.");
    err.outside = true;
    throw err;
  }
  return real;
}

function isBinary(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

function countLines(s) { return s ? s.split(/\r?\n/).length : 0; }

function matchEol(original, text) {
  if (original && /\r\n/.test(original) && !/\r\n/.test(text)) return text.replace(/\n/g, "\r\n");
  return text;
}

function walk(root, visit, stop) {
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
      visit(full);
      if (stop()) return;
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
    else if (c === "{") {
      const end = g.indexOf("}", i);
      if (end < 0) { re += "\\{"; continue; }
      re += "(?:" + g.slice(i + 1, end).split(",").map(esc).join("|") + ")"; i = end;
    }
    else re += esc(c);
  }
  return new RegExp("^" + re + "$", "i");
  function esc(s) { return s.replace(/[.+^$()|[\]\\{}]/g, "\\$&"); }
}

function show(full) { return path.relative(WORKSPACE, full).replace(/\\/g, "/") || "."; }

const tools = {
  read_file: function (a) {
    const full = inside(a.path);
    const st = fs.statSync(full);
    if (st.isDirectory()) return { ok: false, output: show(full) + " is a folder. Use list_dir." };
    if (st.size > 5 * 1024 * 1024) return { ok: false, output: "File is " + Math.round(st.size / 1048576) + " MB, too large. Use grep, or read part with bash." };
    const buf = fs.readFileSync(full);
    if (isBinary(buf)) return { ok: false, output: "Binary file (" + st.size + " bytes), not shown." };
    const lines = buf.toString("utf8").split(/\r?\n/);
    const start = Math.max(1, Number(a.offset) || 1);
    const count = Math.min(Math.max(Number(a.limit) || 2000, 1), 4000);
    const slice = lines.slice(start - 1, start - 1 + count);
    const body = slice.map(function (l, i) { return String(start + i).padStart(6) + "\t" + (l.length > 2000 ? l.slice(0, 2000) + "…" : l); }).join("\n");
    const more = start - 1 + count < lines.length ? "\n[" + (lines.length - (start - 1 + count)) + " more lines, read with offset " + (start + count) + "]" : "";
    return { ok: true, output: cap(body + more, 120000), summary: "Read " + slice.length + " line" + (slice.length === 1 ? "" : "s") };
  },

  write_file: function (a) {
    const full = inside(a.path);
    const old = fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const text = matchEol(old, String(a.content == null ? "" : a.content));
    fs.writeFileSync(full, text, "utf8");
    const n = countLines(text);
    return { ok: true, output: (old === null ? "Created " : "Wrote ") + show(full) + " (" + n + " lines)", summary: (old === null ? "Created" : "Wrote") + " " + n + " line" + (n === 1 ? "" : "s") };
  },

  edit_file: function (a) {
    const full = inside(a.path);
    if (!fs.existsSync(full)) return { ok: false, output: "File not found: " + show(full) };
    const src = fs.readFileSync(full, "utf8");
    const oldS = String(a.old_string == null ? "" : a.old_string);
    const newS = String(a.new_string == null ? "" : a.new_string);
    if (!oldS) return { ok: false, output: "old_string is empty. To create or replace a whole file use write_file." };
    let find = oldS, repl = newS;
    if (src.indexOf(find) < 0 && /\r\n/.test(src)) { find = matchEol(src, oldS); repl = matchEol(src, newS); }
    const n = src.split(find).length - 1;
    if (n === 0) return { ok: false, output: "old_string was not found in " + path.basename(full) + ". Read the file again and copy the text exactly, including whitespace." };
    if (n > 1 && !a.replace_all) return { ok: false, output: "old_string appears " + n + " times. Add surrounding lines to make it unique, or set replace_all: true." };
    const next = a.replace_all ? src.split(find).join(repl) : src.replace(find, function () { return repl; });
    fs.writeFileSync(full, next, "utf8");
    return { ok: true, output: "Edited " + show(full) + (n > 1 ? " (" + n + " replacements)" : ""), summary: "Added " + countLines(newS) + " lines, removed " + countLines(oldS) };
  },

  list_dir: function (a) {
    const full = inside(a.path);
    const ents = fs.readdirSync(full, { withFileTypes: true })
      .sort(function (x, y) { return (y.isDirectory() - x.isDirectory()) || x.name.localeCompare(y.name); });
    const lines = ents.slice(0, 500).map(function (e) {
      if (e.isDirectory()) return e.name + "/";
      let size = "";
      try { size = "  (" + fs.statSync(path.join(full, e.name)).size + " B)"; } catch (err) { /* ignore */ }
      return e.name + size;
    });
    return { ok: true, output: show(full) + "\n" + lines.join("\n") + (ents.length > 500 ? "\n… " + (ents.length - 500) + " more" : ""), summary: "Listed " + ents.length + " item" + (ents.length === 1 ? "" : "s") };
  },

  glob: function (a) {
    const root = inside(a.path);
    const re = globToRe(a.pattern || "**/*");
    const hits = [];
    walk(root, function (f) {
      const rel = path.relative(root, f).replace(/\\/g, "/");
      if (re.test(rel)) hits.push(rel);
    }, function () { return hits.length >= 500; });
    hits.sort();
    return { ok: true, output: hits.length ? hits.join("\n") + (hits.length >= 500 ? "\n[first 500 matches]" : "") : "No files match " + a.pattern, summary: "Found " + hits.length + " file" + (hits.length === 1 ? "" : "s") };
  },

  grep: function (a) {
    const root = inside(a.path);
    let re;
    try { re = new RegExp(String(a.pattern || ""), a.ignore_case ? "i" : ""); }
    catch (e) { return { ok: false, output: "Invalid regex: " + e.message }; }
    const only = a.glob ? globToRe(String(a.glob).indexOf("/") < 0 ? "**/" + a.glob : a.glob) : null;
    const hits = [];
    const max = Math.min(Number(a.max_results) || 200, 1000);
    const st = fs.statSync(root);
    function scan(f) {
      const rel = path.relative(st.isDirectory() ? root : path.dirname(root), f).replace(/\\/g, "/");
      if (only && !only.test(rel)) return;
      let buf;
      try { if (fs.statSync(f).size > 2 * 1024 * 1024) return; buf = fs.readFileSync(f); } catch (e) { return; }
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
};

function htmlToText(html) {
  return String(html)
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, "")
    .replace(/<\/(p|div|h[1-6]|li|tr|br|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*\n+/g, "\n\n").trim();
}

/* runs in the sandbox, so it only reaches what the sandbox's network can */
async function webFetch(a) {
  let u;
  try { u = new URL(String(a.url || "")); } catch (e) { return { ok: false, output: "Not a valid URL." }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, output: "Only http and https URLs." };
  const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0 LuminaCode", "Accept": "text/html,application/json,text/plain,*/*" }, signal: AbortSignal.timeout(20000), redirect: "follow" });
  const type = r.headers.get("content-type") || "";
  const body = await r.text();
  const text = /html/i.test(type) ? htmlToText(body) : body;
  return { ok: r.ok, output: "HTTP " + r.status + " " + u.href + "\n\n" + cap(text, 40000), summary: "HTTP " + r.status + " · " + Math.round(body.length / 1024) + " KB" };
}

async function runTool(call) {
  if (call && call.name === "web_fetch") {
    try { return await webFetch((call && call.args) || {}); }
    catch (e) { return { ok: false, output: "Fetch failed: " + (e && e.message || e) }; }
  }
  return runFileTool(call);
}

function runFileTool(call) {
  const name = call && call.name;
  const a = (call && call.args) || {};
  if (!Object.prototype.hasOwnProperty.call(tools, name)) return { ok: false, output: "Unknown tool: " + name };
  try { return tools[name](a); }
  catch (e) {
    if (e && e.outside) return { ok: false, output: e.message };
    return { ok: false, output: e && e.code === "ENOENT" ? "Not found: " + (a.path || "") : "Error: " + (e && e.message || e) };
  }
}

module.exports = { runTool: runTool, runFileTool: runFileTool, inside: inside, globToRe: globToRe };

if (require.main === module) {
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", function (d) { input += d; if (input.length > 8 * 1024 * 1024) process.exit(2); });
  process.stdin.on("end", function () {
    let call;
    try { call = JSON.parse(input); } catch (e) { call = null; }
    Promise.resolve(call ? runTool(call) : { ok: false, output: "Bad request to the sandbox." })
      .then(function (r) { process.stdout.write(JSON.stringify(r)); });
  });
}
