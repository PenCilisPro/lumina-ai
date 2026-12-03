/* Skills for Lumina: folders with a SKILL.md, the same format Claude Code
   and Codex use:
       my-skill/
         SKILL.md      ---\nname: my-skill\ndescription: when to use it\n---\n<instructions>
         scripts/…     optional files the instructions refer to
   Where skills come from (first match of a name wins):
     project   <folder>/.claude/skills, <folder>/.agents/skills
     lumina    <userData>/skills          (installed with /skills install)
     claude    ~/.claude/skills           (Claude Code's own)
     codex     ~/.codex/skills            (Codex's own)
     agents    ~/.agents/skills
   Lumina Code sees each skill's name and description and loads the full
   instructions with the `skill` tool when a task fits. The chat's Skill
   pill uses the instructions as a system prompt.                      */
"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const secrets = require("./secrets");

const MAX_FILES = 200;
const MAX_FILE = 5 * 1024 * 1024;
const MAX_TOTAL = 25 * 1024 * 1024;

let ownDir = null;

function init(dir) {
  ownDir = path.join(dir, "skills");
  fs.mkdirSync(ownDir, { recursive: true });
}

function roots(cwd) {
  const home = os.homedir();
  const r = [];
  if (cwd) {
    r.push({ source: "project", dir: path.join(cwd, ".claude", "skills") });
    r.push({ source: "project", dir: path.join(cwd, ".agents", "skills") });
  }
  r.push({ source: "lumina", dir: ownDir });
  r.push({ source: "claude", dir: path.join(home, ".claude", "skills") });
  r.push({ source: "codex", dir: path.join(home, ".codex", "skills") });
  r.push({ source: "agents", dir: path.join(home, ".agents", "skills") });
  return r;
}

/* minimal YAML frontmatter: key: value, quoted values, and > / | blocks */
function parse(text) {
  const src = String(text).replace(/^﻿/, "");
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(src);
  const meta = {};
  if (!m) return { meta: meta, body: src.trim() };
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    let v = kv[2].trim();
    if (v === ">" || v === "|" || v === ">-" || v === "|-") {
      const block = [];
      while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || lines[i + 1].trim() === "")) block.push(lines[++i].trim());
      v = block.join(v.charAt(0) === ">" ? " " : "\n").trim();
    } else if (/^(["']).*\1$/.test(v)) {
      v = v.slice(1, -1);
    }
    meta[kv[1].toLowerCase()] = v;
  }
  return { meta: meta, body: src.slice(m[0].length).trim() };
}

function readSkill(dir, source) {
  const f = path.join(dir, "SKILL.md");
  let text;
  try { text = fs.readFileSync(f, "utf8"); } catch (e) { return null; }
  const p = parse(text);
  const name = (p.meta.name || path.basename(dir)).trim();
  return { name: name, description: (p.meta.description || "").trim(), source: source, dir: dir, body: p.body };
}

function list(cwd, withBody) {
  const seen = new Set();
  const out = [];
  roots(cwd).forEach(function (r) {
    let ents;
    try { ents = fs.readdirSync(r.dir, { withFileTypes: true }); } catch (e) { return; }
    ents.forEach(function (e) {
      if (!e.isDirectory() && !e.isSymbolicLink()) return;
      if (e.name.charAt(0) === ".") return;
      const s = readSkill(path.join(r.dir, e.name), r.source);
      if (!s || seen.has(s.name.toLowerCase())) return;
      seen.add(s.name.toLowerCase());
      if (!withBody) delete s.body;
      out.push(s);
    });
  });
  return out.sort(function (a, b) { return a.name.localeCompare(b.name); });
}

function find(cwd, name) {
  const n = String(name || "").toLowerCase().trim();
  return list(cwd, true).find(function (s) { return s.name.toLowerCase() === n; }) || null;
}

/* what the agent gets back from the `skill` tool */
function load(cwd, name) {
  const s = find(cwd, name);
  if (!s) return { ok: false, output: "No skill called " + name + ". Installed: " + (list(cwd).map(function (x) { return x.name; }).join(", ") || "none") + "." };
  const files = [];
  (function walk(d, rel) {
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    ents.forEach(function (e) {
      if (files.length >= 100 || e.name.charAt(0) === ".") return;
      const r = rel ? rel + "/" + e.name : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else if (r !== "SKILL.md") files.push(r);
    });
  })(s.dir, "");
  return {
    ok: true,
    output: "Skill: " + s.name + "\nFolder: " + s.dir + "\n" +
      (files.length ? "Other files in the folder (read them with read_file using the full path, run scripts with bash):\n" + files.map(function (f) { return "  " + f; }).join("\n") + "\n" : "") +
      "\n" + s.body,
    summary: "Loaded " + s.name
  };
}

function isSkillPath(cwd, full) {
  return roots(cwd).some(function (r) {
    const rel = path.relative(r.dir, full);
    return rel && !rel.startsWith("..") && !path.isAbsolute(rel);
  });
}

/* ---------------- install ---------------- */

function safeName(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 64) || "skill";
}

function safeRel(rel) {
  const n = path.posix.normalize(String(rel).replace(/\\/g, "/"));
  if (!n || n.startsWith("..") || n.startsWith("/") || n.split("/").some(function (p) { return p === ".." || p === ".git"; })) return null;
  return n;
}

/* github.com/o/r, github.com/o/r/tree/ref/path, o/r, o/r/path */
function parseGithub(src) {
  let s = String(src).trim().replace(/\.git$/, "");
  let m = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)(?:\/(?:tree|blob)\/([^/]+)(?:\/(.*))?)?\/?$/i.exec(s);
  if (m) return { owner: m[1], repo: m[2], ref: m[3] || "", sub: (m[4] || "").replace(/\/?SKILL\.md$/i, "").replace(/\/+$/, "") };
  m = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:\/(.+))?$/.exec(s);
  if (m && !fs.existsSync(s)) return { owner: m[1], repo: m[2], ref: "", sub: (m[3] || "").replace(/\/?SKILL\.md$/i, "").replace(/\/+$/, "") };
  return null;
}

async function gh(url, raw) {
  const headers = { "User-Agent": "LuminaDesktop", "X-GitHub-Api-Version": "2022-11-28", Accept: raw ? "application/vnd.github.raw" : "application/vnd.github+json" };
  const t = secrets.get("github_token");
  if (t) headers.Authorization = "Bearer " + t;
  const r = await fetch(url, { headers: headers, signal: AbortSignal.timeout(30000) });
  if (!r.ok) {
    const hint = r.status === 404 ? " (not found, or private: run /github login)" : r.status === 403 ? " (rate limited: /github login raises the limit)" : "";
    throw new Error("GitHub " + r.status + hint + " for " + url.replace("https://api.github.com", ""));
  }
  return raw ? Buffer.from(await r.arrayBuffer()) : r.json();
}

async function rawFile(url) {
  const r = await fetch(url, { headers: { "User-Agent": "LuminaDesktop" }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error("Download failed (" + r.status + "): " + url);
  return Buffer.from(await r.arrayBuffer());
}

async function installFromGithub(g, all) {
  const base = "https://api.github.com/repos/" + g.owner + "/" + g.repo;
  const ref = g.ref || (await gh(base)).default_branch;
  const tree = await gh(base + "/git/trees/" + encodeURIComponent(ref) + "?recursive=1");
  const blobs = (tree.tree || []).filter(function (e) { return e.type === "blob"; });
  const prefix = g.sub ? g.sub + "/" : "";
  const skillDirs = blobs
    .filter(function (e) { return /(^|\/)SKILL\.md$/.test(e.path) && (e.path === prefix + "SKILL.md" || e.path.indexOf(prefix) === 0); })
    .map(function (e) { return e.path.replace(/\/?SKILL\.md$/, ""); });
  if (!skillDirs.length) throw new Error("No SKILL.md found in " + g.owner + "/" + g.repo + (g.sub ? "/" + g.sub : "") + ".");
  if (skillDirs.length > 1 && !all) {
    return { ok: false, choose: skillDirs.map(function (d) { return { name: path.posix.basename(d), path: g.owner + "/" + g.repo + "/" + d }; }) };
  }
  const installed = [];
  for (const d of skillDirs.slice(0, 50)) {
    const pre = d ? d + "/" : "";
    const files = blobs.filter(function (e) { return e.path.indexOf(pre) === 0 && !skillDirs.some(function (o) { return o !== d && o.length > d.length && e.path.indexOf(o + "/") === 0; }); });
    if (files.length > MAX_FILES) throw new Error("Skill " + d + " has " + files.length + " files (limit " + MAX_FILES + ").");
    let total = 0;
    const got = [];
    for (const f of files) {
      if ((f.size || 0) > MAX_FILE) continue;
      total += f.size || 0;
      if (total > MAX_TOTAL) throw new Error("Skill " + d + " is larger than 25 MB.");
      const rel = safeRel(f.path.slice(pre.length));
      if (!rel) continue;
      const enc = f.path.split("/").map(encodeURIComponent).join("/");
      /* without a token, raw.githubusercontent.com spares the 60/hour API limit */
      const buf = secrets.get("github_token")
        ? await gh(base + "/contents/" + enc + "?ref=" + encodeURIComponent(ref), true)
        : await rawFile("https://raw.githubusercontent.com/" + g.owner + "/" + g.repo + "/" + encodeURIComponent(ref) + "/" + enc);
      got.push({ rel: rel, buf: buf });
    }
    installed.push(write(got, path.posix.basename(d) || g.repo, g.owner + "/" + g.repo + (d ? "/" + d : "") + "@" + ref));
  }
  return { ok: true, installed: installed };
}

function installFromFolder(dir, all) {
  const full = path.resolve(dir.replace(/^~(?=$|[\\/])/, os.homedir()));
  if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) throw new Error("Not a folder: " + full);
  const dirs = [];
  if (fs.existsSync(path.join(full, "SKILL.md"))) dirs.push(full);
  else {
    fs.readdirSync(full, { withFileTypes: true }).forEach(function (e) {
      if (e.isDirectory() && fs.existsSync(path.join(full, e.name, "SKILL.md"))) dirs.push(path.join(full, e.name));
    });
  }
  if (!dirs.length) throw new Error("No SKILL.md in " + full + " or its subfolders.");
  if (dirs.length > 1 && !all) return { ok: false, choose: dirs.map(function (d) { return { name: path.basename(d), path: d }; }) };
  const installed = dirs.map(function (d) {
    const got = [];
    let total = 0;
    (function walk(cur, rel) {
      fs.readdirSync(cur, { withFileTypes: true }).forEach(function (e) {
        if (e.name === ".git" || e.name === "node_modules") return;
        const r = rel ? rel + "/" + e.name : e.name;
        const p = path.join(cur, e.name);
        if (e.isDirectory()) return walk(p, r);
        if (!e.isFile()) return;
        const st = fs.statSync(p);
        if (st.size > MAX_FILE) return;
        total += st.size;
        if (got.length >= MAX_FILES || total > MAX_TOTAL) throw new Error("Skill " + path.basename(d) + " is too large (limit " + MAX_FILES + " files, 25 MB).");
        got.push({ rel: r, buf: fs.readFileSync(p) });
      });
    })(d, "");
    return write(got, path.basename(d), d);
  });
  return { ok: true, installed: installed };
}

function write(files, fallbackName, origin) {
  const md = files.find(function (f) { return f.rel === "SKILL.md"; });
  if (!md) throw new Error("No SKILL.md in " + origin + ".");
  const p = parse(md.buf.toString("utf8"));
  const name = safeName(p.meta.name || fallbackName);
  const dest = path.join(ownDir, name);
  const tmp = dest + ".installing";
  fs.rmSync(tmp, { recursive: true, force: true });
  files.forEach(function (f) {
    const out = path.join(tmp, f.rel);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, f.buf);
  });
  fs.writeFileSync(path.join(tmp, ".lumina-source"), origin + "\n");
  fs.rmSync(dest, { recursive: true, force: true });
  fs.renameSync(tmp, dest);
  return { name: p.meta.name || name, description: p.meta.description || "", files: files.length, origin: origin };
}

/* a SKILL.md uploaded or pasted in Settings */
function installText(text, fallbackName) {
  const p = parse(text);
  if (!p.meta.name && !fallbackName) throw new Error("The skill needs a name: add “name: my-skill” to the top of SKILL.md.");
  if (!p.body) throw new Error("SKILL.md has no instructions after its header.");
  return write([{ rel: "SKILL.md", buf: Buffer.from(String(text), "utf8") }], safeName(p.meta.name || fallbackName), "uploaded");
}

async function install(src, all) {
  src = String(src || "").trim();
  if (!src) throw new Error("Give a GitHub URL, owner/repo[/path], or a folder.");
  const looksLocal = /^([A-Za-z]:[\\/]|[\\/]|~|\.)/.test(src) || fs.existsSync(src);
  if (looksLocal) return installFromFolder(src, all);
  const g = parseGithub(src);
  if (!g) throw new Error("Couldn't read " + src + ". Use https://github.com/owner/repo/tree/main/path, owner/repo/path, or a local folder.");
  return installFromGithub(g, all);
}

function remove(cwd, name) {
  const s = find(cwd, name);
  if (!s) return { ok: false, error: "No skill called " + name + "." };
  if (s.source !== "lumina") return { ok: false, error: s.name + " belongs to " + ({ claude: "Claude Code", codex: "Codex", agents: "~/.agents", project: "this project" })[s.source] + ". Delete its folder to remove it: " + s.dir };
  fs.rmSync(s.dir, { recursive: true, force: true });
  return { ok: true, name: s.name };
}

module.exports = { init: init, list: list, load: load, install: install, installText: installText, remove: remove, isSkillPath: isSkillPath, dir: function () { return ownDir; } };
