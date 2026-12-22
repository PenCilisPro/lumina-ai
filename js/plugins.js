/* Lumina AI — Plugins (desktop app only).
   A plugin bundles things Lumina already understands, so one install adds
   a whole workflow:
   - skills          (SKILL.md instructions, see js/skills.js)
   - slash commands  ("/plugin:command args" expands to a saved prompt)
   - connectors      (services from the marketplace it suggests; you still
                      sign in to each one yourself)
   - a theme         (colours only)
   - a side panel    (a small page in a sealed box beside the chat)
   - tool rules      (block, or ask first, before Lumina Code runs a
                      matching tool; rules can only make Lumina more careful)

   Two formats install:
   - Lumina's own: one JSON file (see the samples below).
   - Claude Code plugins: a .zip with .claude-plugin/plugin.json, skills/,
     commands/, .mcp.json, hooks/hooks.json, themes/. Lumina takes the
     skills, commands, remote (https) MCP servers and theme colours. Shell
     hooks, local MCP servers, scripts, bin/, agents and JS mods are never
     run; the install screen lists what is left out.

   Nothing in a plugin runs with access to Lumina, your files or your
   account. The side panel is an iframe with sandbox="allow-scripts" (no
   same-origin, no forms, no pop-ups, no navigation of the app) and a
   Content-Security-Policy that blocks every network request. It talks to
   Lumina only by postMessage: it can fill the message box (never send),
   show a short toast, and keep up to 20 KB of its own notes. It sees the
   open chat only when its manifest asks for that, and the install screen
   says so. desktop/main.js also stops any frame inside the app from
   navigating away.

   Installed plugins live in localStorage "lumina.plugins.v1".            */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const KEY = "lumina.plugins.v1";
  const STORE_KEY = "lumina.plugins.store.v1";
  const MAX_PLUGINS = 30;
  const MAX_FILE = 5 * 1024 * 1024;      /* a plugin file or zip */
  const MAX_TEXT = 200000;               /* one text file inside it */
  const MAX_PANEL = 100000;              /* panel HTML */
  const MAX_STORE = 20000;               /* a panel's own notes */
  const MAX_SKILLS = 20, MAX_COMMANDS = 40, MAX_CONNECTORS = 10, MAX_RULES = 30;
  const NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
  const HEX_RE = /^#[0-9a-f]{6}$/i;
  const listeners = [];

  /* the CSS variables a theme may set (css/themes.css) */
  const THEME_VARS = ["accent-primary", "accent-secondary", "bg-app", "bg-primary", "bg-secondary", "bg-elevated", "bg-hover",
    "bubble", "border", "border-strong", "text-primary", "text-secondary", "text-muted", "code-bg", "composer-bg"];

  /* Claude Code tool names -> Lumina Code's (desktop/lib/tools.js) */
  const TOOL_ALIASES = {
    bash: "bash", write: "write_file", edit: "edit_file", multiedit: "edit_file", read: "read_file",
    glob: "glob", grep: "grep", ls: "list_dir", webfetch: "web_fetch"
  };
  const TOOLS = ["bash", "write_file", "edit_file", "read_file", "list_dir", "glob", "grep", "web_fetch", "github", "google", "computer"];

  function str(v, max) { return String(v == null ? "" : v).trim().slice(0, max || 200); }
  function slug(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

  /* "---\nkey: value\n---\nbody" -> { meta, body } (flat keys only) */
  function frontMatter(text) {
    text = String(text || "").replace(/^﻿/, "").replace(/\r\n?/g, "\n");
    const meta = {};
    const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
    if (!m) return { meta: meta, body: text.trim() };
    m[1].split("\n").forEach(function (line) {
      const kv = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(line);
      if (!kv) return;
      let v = kv[2].trim();
      if (v.length > 1 && (v[0] === '"' || v[0] === "'") && v.slice(-1) === v[0]) v = v.slice(1, -1);
      meta[kv[1].toLowerCase()] = v;
    });
    return { meta: meta, body: text.slice(m[0].length).trim() };
  }

  /* ---------------- normalize: Lumina or Claude manifest -> plugin ---------------- */

  /* hex colour or "" */
  function hex(v) { v = str(v, 7); return HEX_RE.test(v) ? v.toLowerCase() : ""; }

  function normTheme(t, ignored) {
    if (!t || typeof t !== "object") return null;
    const out = { base: t.base === "light" ? "light" : "dark", accent: "", accent2: "", vars: {} };
    /* Lumina: { accent, accent2, vars: { "bg-app": "#..." } } */
    out.accent = hex(t.accent);
    out.accent2 = hex(t.accent2 || t.accentSecondary);
    const vars = t.vars && typeof t.vars === "object" ? t.vars : {};
    Object.keys(vars).forEach(function (k) {
      const name = String(k).replace(/^--/, "");
      const v = hex(vars[k]);
      if (THEME_VARS.indexOf(name) >= 0 && v) out.vars[name] = v;
      else if (ignored) ignored.push("theme value " + JSON.stringify(String(k).slice(0, 30)) + " (only colours from Lumina's list are used)");
    });
    /* Claude Code theme file: { name, base, overrides: { claude: "#..." } } */
    if (!out.accent && t.overrides && typeof t.overrides === "object") {
      const o = t.overrides;
      out.accent = hex(o.claude) || hex(o.accent) || hex(o.primary) || hex(o.suggestion) || "";
      if (!out.accent) {
        const any = Object.keys(o).map(function (k) { return hex(o[k]); }).filter(Boolean)[0];
        out.accent = any || "";
      }
    }
    if (!out.accent && !Object.keys(out.vars).length) return null;
    if (out.accent && !out.accent2) out.accent2 = out.accent;
    out.name = str(t.name, 40);
    return out;
  }

  function normSkill(s) {
    if (typeof s === "string") {
      const p = LM.skills ? LM.skills.parse(s) : { name: "", description: "", prompt: s };
      s = p;
    }
    if (!s || typeof s !== "object") return null;
    const name = str(s.name, 60);
    const prompt = String(s.prompt || s.content || s.instructions || "").trim();
    if (!name || !prompt) return null;
    return { name: name, description: str(s.description, 200), prompt: prompt.slice(0, 40000) };
  }

  function normCommand(name, c) {
    name = slug(name);
    if (!name) return null;
    if (typeof c === "string") c = { content: c };
    if (!c || typeof c !== "object") return null;
    const fm = frontMatter(c.content || c.prompt || "");
    const content = fm.body;
    if (!content) return null;
    return {
      name: name,
      description: str(c.description || fm.meta.description, 160),
      argumentHint: str(c.argumentHint || c["argument-hint"] || fm.meta["argument-hint"], 60),
      content: content.slice(0, 20000)
    };
  }

  /* "github" -> "GitHub": the marketplace's own name when it's loaded */
  const KNOWN = { github: "GitHub", google: "Google Workspace", linear: "Linear", notion: "Notion", slack: "Slack", sentry: "Sentry", vercel: "Vercel", supabase: "Supabase", stripe: "Stripe", figma: "Figma" };
  function nice(id) {
    id = String(id || "");
    if (KNOWN[id.toLowerCase()]) return KNOWN[id.toLowerCase()];
    const c = (LM.connectorCatalog || []).filter(function (x) { return x.id === id.toLowerCase(); })[0];
    if (c) return c.label;
    return id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, " ");
  }

  /* connector: a marketplace id ("linear") or a remote MCP server */
  function normConnector(c, name) {
    if (typeof c === "string") {
      if (/^https:\/\//i.test(c)) return { url: c.slice(0, 300), label: str(name || new URL(c).hostname, 40) };
      const id = slug(c);
      return id ? { id: id, label: str(name || nice(c), 40) } : null;
    }
    if (!c || typeof c !== "object") return null;
    if (c.id) return { id: slug(c.id), label: str(c.label || c.name || nice(c.id), 40) };
    const url = str(c.url, 300);
    if (/^https:\/\//i.test(url)) return { url: url, label: str(c.label || c.name || name || url, 40) };
    return null;
  }

  /* tool rules. Lumina: [{ tool, match, action, reason }]. Claude's hooks.json
     runs shell commands, which Lumina never does: those are listed as left out. */
  function normRule(r) {
    if (!r || typeof r !== "object") return null;
    const action = r.action === "block" ? "block" : r.action === "ask" ? "ask" : "";
    if (!action) return null;
    let tool = str(r.tool || r.matcher || "*", 120);
    let match = str(r.match || r.pattern || "", 200);
    try { new RegExp(tool === "*" ? ".*" : tool, "i"); } catch (e) { return null; }
    if (match) { try { new RegExp(match, "i"); } catch (e) { return null; } }
    return { tool: tool, match: match, action: action, reason: str(r.reason, 160) };
  }

  function claudeHooksIgnored(h, ignored) {
    if (!h || typeof h !== "object") return;
    const all = h.hooks && typeof h.hooks === "object" ? h.hooks : h;
    let n = 0;
    Object.keys(all).forEach(function (ev) {
      const list = Array.isArray(all[ev]) ? all[ev] : [];
      list.forEach(function (g) { n += g && Array.isArray(g.hooks) ? g.hooks.length : 1; });
    });
    if (n) ignored.push(plural(n, "hook", "hooks") + (n === 1 ? " that runs" : " that run") + " programs on your computer");
    if (Array.isArray(h.modules) && h.modules.length) ignored.push("JavaScript mod code (" + h.modules.length + " file" + (h.modules.length === 1 ? ")" : "s)"));
  }

  /* manifest (+ files read from a zip) -> plugin, or throws */
  function normalize(raw, files) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("That isn't a plugin manifest.");
    files = files || {};
    const ignored = [];
    const name = slug(raw.name);
    if (!name || !NAME_RE.test(name)) throw new Error("The plugin needs a name (letters, numbers and dashes).");
    const p = {
      name: name,
      displayName: str(raw.displayName || raw.title || raw.name, 60),
      version: str(raw.version || "1.0.0", 20),
      description: str(raw.description, 300),
      author: str(raw.author && typeof raw.author === "object" ? raw.author.name : raw.author, 80),
      homepage: /^https:\/\//i.test(str(raw.homepage, 300)) ? str(raw.homepage, 300) : "",
      skills: [], commands: [], connectors: [], theme: null, panel: null, rules: [], ignored: ignored
    };

    /* skills: inline (Lumina) or SKILL.md files from the zip */
    (Array.isArray(raw.skills) ? raw.skills : []).forEach(function (s) {
      if (typeof s === "string" && !/\n/.test(s) && files[s]) s = files[s];
      const n = normSkill(s);
      if (n) p.skills.push(n);
    });
    Object.keys(files).forEach(function (path) {
      const m = /^skills\/([^/]+)\/SKILL\.md$/i.exec(path);
      if (!m) return;
      const parsed = LM.skills ? LM.skills.parse(files[path], m[1]) : { name: m[1], description: "", prompt: files[path] };
      const n = normSkill(parsed);
      if (n && !p.skills.some(function (x) { return x.name === n.name; })) p.skills.push(n);
    });

    /* commands: { name: {...} } | [{ name, ... }] | commands/*.md */
    const rc = raw.commands;
    if (Array.isArray(rc)) rc.forEach(function (c) { const n = c && normCommand(c.name, c); if (n) p.commands.push(n); });
    else if (rc && typeof rc === "object") Object.keys(rc).forEach(function (k) {
      let c = rc[k];
      if (c && typeof c === "object" && c.source && files[c.source]) c = Object.assign({}, c, { content: files[c.source] });
      const n = normCommand(k, c);
      if (n) p.commands.push(n);
    });
    Object.keys(files).forEach(function (path) {
      const m = /^commands\/([^/]+)\.md$/i.exec(path);
      if (!m) return;
      const n = normCommand(m[1], { content: files[path] });
      if (n && !p.commands.some(function (x) { return x.name === n.name; })) p.commands.push(n);
    });

    /* connectors: Lumina list, or Claude's mcpServers (inline or .mcp.json) */
    (Array.isArray(raw.connectors) ? raw.connectors : []).forEach(function (c) {
      const n = normConnector(c);
      if (n) p.connectors.push(n);
    });
    let mcp = raw.mcpServers;
    if (typeof mcp === "string" && files[mcp]) { try { mcp = JSON.parse(files[mcp]); } catch (e) { mcp = null; } }
    if (!mcp && files[".mcp.json"]) { try { mcp = JSON.parse(files[".mcp.json"]); } catch (e) { mcp = null; } }
    if (mcp && mcp.mcpServers) mcp = mcp.mcpServers;
    if (mcp && typeof mcp === "object") Object.keys(mcp).forEach(function (k) {
      const s = mcp[k] || {};
      if (s.command) { ignored.push("local MCP server \"" + str(k, 40) + "\" (it would run a program on your computer)"); return; }
      const n = normConnector({ url: s.url, label: k });
      if (n) p.connectors.push(n);
      else ignored.push("MCP server \"" + str(k, 40) + "\" (only https servers can be added)");
    });

    /* theme: Lumina object, or a Claude theme file */
    let theme = raw.theme;
    const ex = raw.experimental && raw.experimental.themes;
    if (!theme && ex) {
      const paths = Array.isArray(ex) ? ex : [ex];
      const f = paths.map(function (x) { return files[String(x).replace(/^\.\//, "")]; }).filter(Boolean)[0];
      if (f) { try { theme = JSON.parse(f); } catch (e) { theme = null; } }
    }
    if (!theme) {
      const tf = Object.keys(files).filter(function (x) { return /^themes\/[^/]+\.json$/i.test(x); })[0];
      if (tf) { try { theme = JSON.parse(files[tf]); } catch (e) { theme = null; } }
    }
    p.theme = normTheme(theme, ignored);

    /* side panel */
    const rp = raw.panel;
    if (rp && typeof rp === "object") {
      let html = typeof rp.html === "string" ? rp.html : (rp.file && files[rp.file]) || "";
      html = String(html);
      if (html.length > MAX_PANEL) throw new Error("The plugin's panel is too large.");
      if (html.trim()) {
        p.panel = {
          title: str(rp.title || p.displayName, 40),
          html: html,
          readsChat: Array.isArray(rp.reads) && rp.reads.indexOf("chat") >= 0
        };
      }
    }

    /* tool rules */
    if (Array.isArray(raw.hooks)) raw.hooks.forEach(function (r) { const n = normRule(r); if (n) p.rules.push(n); });
    else if (raw.hooks && typeof raw.hooks === "object") claudeHooksIgnored(raw.hooks, ignored);
    if (Array.isArray(raw.rules)) raw.rules.forEach(function (r) { const n = normRule(r); if (n) p.rules.push(n); });
    if (files["hooks/hooks.json"]) { try { claudeHooksIgnored(JSON.parse(files["hooks/hooks.json"]), ignored); } catch (e) { /* unreadable */ } }

    /* everything else Claude plugins can carry */
    const names = Object.keys(files.__all || files);
    const count = function (re) { return names.filter(function (x) { return re.test(x); }).length; };
    const agents = count(/^agents\/[^/]+\.md$/i);
    if (agents) ignored.push(plural(agents, "subagent", "subagents") + " (not supported yet)");
    const bins = count(/^bin\//);
    if (bins) ignored.push(plural(bins, "program", "programs") + " in bin/");
    const scripts = names.filter(function (x) { return /\.(sh|ps1|bat|cmd|py|js|mjs|cjs|exe)$/i.test(x) && !/^bin\//.test(x); }).length;
    if (scripts) ignored.push(plural(scripts, "script", "scripts"));

    p.skills = p.skills.slice(0, MAX_SKILLS);
    p.commands = p.commands.slice(0, MAX_COMMANDS);
    p.connectors = p.connectors.filter(function (c, i, a) {
      return a.findIndex(function (x) { return (x.id || x.url) === (c.id || c.url); }) === i;
    }).slice(0, MAX_CONNECTORS);
    p.rules = p.rules.slice(0, MAX_RULES);
    if (!p.skills.length && !p.commands.length && !p.connectors.length && !p.theme && !p.panel && !p.rules.length) {
      throw new Error("This plugin has nothing Lumina can use" + (ignored.length ? " (it only has: " + ignored.join("; ") + ")." : "."));
    }
    return p;
  }

  /* ---------------- what a plugin can do, in plain words ---------------- */

  /* translated here, because the lists inside are not in the language files */
  const tr = function (s, v) { return LM.i18n && LM.i18n.t ? LM.i18n.t(s, v) : s.replace(/\{(\w+)\}/g, function (_, k) { return v[k]; }); };
  function permissions(p) {
    const out = [];
    if (p.skills.length) out.push({ kind: "skills", level: "info", text: tr("Adds {n}: {list}.", { n: tr(p.skills.length === 1 ? "{n} skill" : "{n} skills", { n: p.skills.length }), list: p.skills.map(function (s) { return s.name; }).join(", ") }) });
    if (p.commands.length) out.push({ kind: "commands", level: "info", text: tr("Adds commands: {list}. Each one only fills in a prompt you send.", { list: p.commands.map(function (c) { return "/" + p.name + ":" + c.name; }).join(", ") }) });
    if (p.connectors.length) out.push({ kind: "connectors", level: "info", text: tr("Suggests connectors: {list}. Nothing connects until you sign in to each one yourself.", { list: p.connectors.map(function (c) { return c.label; }).join(", ") }) });
    if (p.theme) out.push({ kind: "theme", level: "info", text: "Changes Lumina's colours while it's on." });
    if (p.panel) {
      out.push({ kind: "panel", level: p.panel.readsChat ? "warn" : "info", text: tr("Adds a side panel, “{name}”, that runs its own code in a sealed box. It can't reach the internet, your files or your account.", { name: p.panel.title }) });
      if (p.panel.readsChat) out.push({ kind: "panel-chat", level: "warn", text: "The panel can read the chat that's open. Only install it if you trust who made it." });
      out.push({ kind: "panel-insert", level: "info", text: "The panel can type into the message box, but only you can press send." });
    }
    if (p.rules.length) {
      const b = p.rules.filter(function (r) { return r.action === "block"; }).length;
      const a = p.rules.length - b;
      out.push({ kind: "rules", level: "info", text: "In Lumina Code, " + [b ? "blocks " + plural(b, "kind", "kinds") + " of action" : "", a ? "asks you first before " + plural(a, "kind", "kinds") + " of action" : ""].filter(Boolean).join(" and ") + ". Rules can only make Lumina more careful." });
    }
    if (p.ignored.length) out.push({ kind: "ignored", level: "muted", text: "Left out, never run: " + p.ignored.join("; ") + "." });
    return out;
  }

  /* ---------------- reading files: .json or a Claude plugin .zip ---------------- */

  function fromJsonText(text) {
    let raw;
    try { raw = JSON.parse(String(text).replace(/^﻿/, "")); } catch (e) { throw new Error("That file isn't valid JSON."); }
    return normalize(raw, {});
  }

  async function fromZip(buf) {
    const Z = LM.skills && LM.skills.zip;
    if (!Z) throw new Error("Zip files can't be read here.");
    const entries = Z.entries(buf).filter(function (e) { return !/(^|\/)__MACOSX\//.test(e.name) && !/\/$/.test(e.name); });
    const man = entries.filter(function (e) {
      return /(^|\/)\.claude-plugin\/plugin\.json$/i.test(e.name) || /(^|\/)lumina-plugin\.json$/i.test(e.name);
    }).sort(function (a, b) { return a.name.length - b.name.length; })[0];
    if (!man) throw new Error("No .claude-plugin/plugin.json or lumina-plugin.json found in that zip.");
    const root = man.name.replace(/(\.claude-plugin\/)?[^/]+\.json$/i, "");
    const files = {};
    const all = {};
    for (const e of entries) {
      if (e.name.indexOf(root) !== 0) continue;
      const rel = e.name.slice(root.length);
      all[rel] = true;
      if (!/\.(md|json|html|txt)$/i.test(rel) || e.usize > MAX_TEXT) continue;
      try { files[rel] = await Z.text(buf, e); } catch (err) { /* skip unreadable */ }
    }
    let raw;
    try { raw = JSON.parse(await Z.text(buf, man)); } catch (e) { throw new Error("The plugin.json in that zip isn't valid JSON."); }
    files.__all = all;
    const p = normalize(raw, files);
    return p;
  }

  async function fromFile(file) {
    if (!file) throw new Error("No file chosen.");
    if (file.size > MAX_FILE) throw new Error("That file is too large for a plugin.");
    const buf = await file.arrayBuffer();
    const u8 = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
    const p = (u8[0] === 0x50 && u8[1] === 0x4b) ? await fromZip(buf) : fromJsonText(new TextDecoder().decode(buf));
    p.source = "file: " + String(file.name || "").slice(0, 100);
    return p;
  }

  async function fromUrl(raw) {
    let u;
    try { u = new URL(String(raw || "").trim()); } catch (e) { throw new Error("That isn't a valid link."); }
    if (u.protocol !== "https:") throw new Error("The link must start with https://.");
    if (u.hostname === "github.com") {
      const s = u.pathname.split("/").filter(Boolean);
      if (s.length >= 5 && s[2] === "blob") u = new URL("https://raw.githubusercontent.com/" + s[0] + "/" + s[1] + "/" + s.slice(3).join("/"));
    }
    let r;
    try { r = await fetch(u.toString(), { redirect: "follow" }); }
    catch (e) { throw new Error("Couldn't download that. Download the file and choose it instead."); }
    if (!r.ok) throw new Error("The server answered " + r.status + ".");
    const buf = await r.arrayBuffer();
    if (buf.byteLength > MAX_FILE) throw new Error("That file is too large for a plugin.");
    const u8 = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
    const p = (u8[0] === 0x50 && u8[1] === 0x4b) ? await fromZip(buf) : fromJsonText(new TextDecoder().decode(buf));
    p.source = u.toString().slice(0, 300);
    return p;
  }

  /* ---------------- store ---------------- */

  function load() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || "[]");
      return Array.isArray(v) ? v.filter(function (x) { return x && typeof x.name === "string" && NAME_RE.test(x.name); }) : [];
    } catch (e) { return []; }
  }
  function save(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); }
    catch (e) { throw new Error("There's no room left to save that plugin."); }
    changed();
  }
  function changed() {
    if (LM.themes && LM.themes.apply && LM.storage) LM.themes.apply();   /* ends by calling applyTheme */
    else applyTheme();
    if (LM.skills && LM.skills.notify) LM.skills.notify();
    listeners.forEach(function (fn) { try { fn(); } catch (e) { /* a listener must not break saving */ } });
  }

  function available() { return !!window.luminaDesktop || !!LM.plugins._forceAvailable; }
  function list() { return load(); }
  function active() { return available() ? load().filter(function (x) { return x.enabled !== false; }) : []; }
  function get(name) { return load().filter(function (x) { return x.name === name; })[0] || null; }

  function install(p) {
    if (!p || !NAME_RE.test(p.name)) throw new Error("That isn't a plugin.");
    const all = load();
    const old = all.filter(function (x) { return x.name === p.name; })[0];
    if (!old && all.length >= MAX_PLUGINS) throw new Error("You can install up to " + MAX_PLUGINS + " plugins.");
    const rec = Object.assign({}, p, { enabled: true, installed: old ? old.installed : Date.now(), updated: Date.now() });
    delete rec.__all;
    save(old ? all.map(function (x) { return x.name === p.name ? rec : x; }) : all.concat([rec]));
    return rec;
  }
  function remove(name) {
    save(load().filter(function (x) { return x.name !== name; }));
    try {
      const st = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
      delete st[name];
      localStorage.setItem(STORE_KEY, JSON.stringify(st));
    } catch (e) { /* ignore */ }
    if (LM.storage) {
      const s = LM.storage.getSettings();
      if (s.ai && String(s.ai.skill || "").indexOf(name + ":") === 0) LM.storage.updateSection("ai", { skill: "" });
    }
  }
  function setEnabled(name, on) {
    save(load().map(function (x) { return x.name === name ? Object.assign({}, x, { enabled: !!on }) : x; }));
  }
  function onChange(fn) { listeners.push(fn); }
  window.addEventListener("storage", function (e) { if (e.key === KEY) changed(); });

  /* ---------------- skills and commands ---------------- */

  function skills() {
    const out = [];
    active().forEach(function (p) {
      (p.skills || []).forEach(function (s) {
        out.push({ id: p.name + ":" + (slug(s.name) || "skill"), name: s.name, description: s.description, prompt: s.prompt,
          builtin: true, plugin: p.name, source: "plugin: " + (p.displayName || p.name) });
      });
    });
    return out;
  }

  function commands() {
    const out = [];
    active().forEach(function (p) {
      (p.commands || []).forEach(function (c) {
        out.push({ cmd: "/" + p.name + ":" + c.name, name: c.name, plugin: p.name, pluginName: p.displayName || p.name,
          description: c.description || "From " + (p.displayName || p.name), argumentHint: c.argumentHint || "", content: c.content });
      });
    });
    return out;
  }

  /* "/plugin:cmd some args" -> the prompt to send, or null */
  function expand(text) {
    const m = /^\/([a-z0-9-]+):([a-z0-9-]+)(?:\s+([\s\S]*))?$/i.exec(String(text || "").trim());
    if (!m) return null;
    const c = commands().filter(function (x) { return x.plugin === m[1].toLowerCase() && x.name === m[2].toLowerCase(); })[0];
    if (!c) return null;
    const args = (m[3] || "").trim();
    const parts = args ? args.split(/\s+/) : [];
    let used = false;
    let out = c.content.replace(/\$ARGUMENTS\b/g, function () { used = true; return args; })
      .replace(/\$([1-9])\b/g, function (_, n) { used = true; return parts[n - 1] || ""; });
    if (!used && args) out += "\n\n" + args;
    out = out.trim();
    /* never let the expansion look like another command */
    if (out.charAt(0) === "/") out = " " + out;
    return out;
  }

  /* ---------------- tool rules (Lumina Code) ---------------- */

  function toolMatches(rule, name) {
    if (!rule.tool || rule.tool === "*") return true;
    let re;
    try { re = new RegExp("^(?:" + rule.tool + ")$", "i"); } catch (e) { return false; }
    if (re.test(name)) return true;
    /* Claude names: "Bash", "Write|Edit" */
    return Object.keys(TOOL_ALIASES).some(function (k) { return TOOL_ALIASES[k] === name && re.test(k); });
  }

  /* call { name, args }, d (desktop's describe) -> { action, reason, plugin } | null.
     A block anywhere wins over an ask. */
  function check(call, d) {
    if (!call || !call.name) return null;
    const subject = [d && d.detail, d && d.path, call.args ? JSON.stringify(call.args) : ""].filter(Boolean).join("\n");
    let ask = null;
    for (const p of active()) {
      for (const r of (p.rules || [])) {
        if (!toolMatches(r, call.name)) continue;
        if (r.match) {
          let re;
          try { re = new RegExp(r.match, "i"); } catch (e) { continue; }
          if (!re.test(subject)) continue;
        }
        const hit = { action: r.action, reason: r.reason, plugin: p.displayName || p.name };
        if (r.action === "block") return hit;
        if (!ask) ask = hit;
      }
    }
    return ask;
  }

  /* ---------------- theme ---------------- */

  let themed = [];
  function applyTheme() {
    if (typeof document === "undefined" || !document.documentElement) return;
    const root = document.documentElement;
    themed.forEach(function (v) { root.style.removeProperty(v); });
    themed = [];
    root.removeAttribute("data-plugin-theme");
    const p = active().filter(function (x) { return x.theme; }).slice(-1)[0];
    if (!p) return;
    const t = p.theme;
    const set = function (k, v) { if (v) { root.style.setProperty("--" + k, v); themed.push("--" + k); } };
    set("accent-primary", t.accent);
    set("accent-secondary", t.accent2);
    Object.keys(t.vars || {}).forEach(function (k) { if (THEME_VARS.indexOf(k) >= 0) set(k, hex(t.vars[k])); });
    root.setAttribute("data-plugin-theme", p.name);
    /* a light theme on a dark base (or the other way) needs the matching base palette */
    const cur = root.getAttribute("data-theme");
    if (t.base === "light" && cur !== "light") root.setAttribute("data-theme", "light");
    else if (t.base === "dark" && cur === "light") root.setAttribute("data-theme", "lumina-dark");
  }

  /* ---------------- side panels ---------------- */

  const PANEL_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'";

  function cssVar(name) {
    try { return getComputedStyle(document.documentElement).getPropertyValue("--" + name).trim(); } catch (e) { return ""; }
  }

  /* the panel's page: CSP first, Lumina's colours, a tiny API, then the plugin's HTML */
  function panelDoc(p) {
    const vars = ["accent-primary", "bg-primary", "bg-secondary", "bg-elevated", "text-primary", "text-secondary", "text-muted", "border"]
      .map(function (k) { const v = cssVar(k); return v && /^[#a-z0-9(),.%\s-]+$/i.test(v) ? "--" + k + ":" + v + ";" : ""; }).join("");
    const api =
      "(function(){" +
      /* no peer-to-peer connections: they could carry data past the CSP */
      "['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel'].forEach(function(k){try{delete window[k];}catch(e){}try{Object.defineProperty(window,k,{value:undefined,configurable:false,writable:false});}catch(e){}});" +
      "var subs=[];window.lumina={state:null," +
      "onUpdate:function(f){subs.push(f);if(window.lumina.state)f(window.lumina.state);}," +
      "insert:function(t){parent.postMessage({lumina:'insert',text:String(t).slice(0,20000)},'*');}," +
      "toast:function(t){parent.postMessage({lumina:'toast',text:String(t).slice(0,200)},'*');}," +
      "save:function(v){parent.postMessage({lumina:'save',value:String(v)},'*');}};" +
      "addEventListener('message',function(e){if(e.source!==parent||!e.data||e.data.lumina!=='update')return;window.lumina.state=e.data.state;subs.forEach(function(f){try{f(e.data.state);}catch(err){}});});" +
      "parent.postMessage({lumina:'ready'},'*');" +
      /* tell Lumina how tall the panel is, so it needs no scrollbar */
      "var lastH=0;function sz(){var h=Math.ceil(document.documentElement.scrollHeight);if(h!==lastH){lastH=h;parent.postMessage({lumina:'size',h:h},'*');}}" +
      "addEventListener('load',function(){sz();try{new ResizeObserver(sz).observe(document.body);}catch(e){}});})();";
    return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + PANEL_CSP + '">' +
      "<style>:root{" + vars + "color-scheme:dark}html,body{margin:0;background:transparent;color:var(--text-primary,#eee);font:13px/1.45 system-ui,-apple-system,'Segoe UI',sans-serif}" +
      "button{font:inherit;color:inherit;background:var(--bg-elevated,#2a2a30);border:1px solid var(--border,#333);border-radius:8px;padding:5px 10px;cursor:pointer}" +
      "button:hover{border-color:var(--accent-primary,#3b82f6)}textarea,input{font:inherit;color:inherit;background:var(--bg-secondary,#1c1c20);border:1px solid var(--border,#333);border-radius:8px;padding:6px 8px;box-sizing:border-box;width:100%}</style>" +
      "<script>" + api + "</script></head><body>" + String(p.panel.html).replace(/<meta[^>]+http-equiv\s*=\s*["']?refresh[^>]*>/gi, "") + "</body></html>";
  }

  function panelState(p) {
    const st = { plugin: p.name, notes: storeGet(p.name) };
    if (p.panel.readsChat && LM.chat && LM.chat.conversation) {
      const c = LM.chat.conversation;
      st.chat = {
        title: String(c.title || "").slice(0, 200),
        messages: (c.messages || []).slice(-200).map(function (m) { return { role: m.role, text: String(m.content || "").slice(0, 20000) }; })
      };
    }
    return st;
  }

  function storeGet(name) {
    try { return String((JSON.parse(localStorage.getItem(STORE_KEY) || "{}") || {})[name] || ""); } catch (e) { return ""; }
  }
  function storeSet(name, v) {
    v = String(v || "");
    if (v.length > MAX_STORE) return false;
    let st = {};
    try { st = JSON.parse(localStorage.getItem(STORE_KEY) || "{}") || {}; } catch (e) { st = {}; }
    st[name] = v;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(st)); return true; } catch (e) { return false; }
  }

  const frames = {};   /* plugin name -> iframe */
  let msgBound = false;

  function onPanelMessage(e) {
    const d = e.data;
    if (!d || typeof d !== "object" || typeof d.lumina !== "string") return;
    const name = Object.keys(frames).filter(function (k) { return frames[k].contentWindow === e.source; })[0];
    if (!name) return;
    const p = get(name);
    if (!p || p.enabled === false || !p.panel) return;
    if (d.lumina === "ready") postState(name);
    else if (d.lumina === "insert") {
      const input = document.body.dataset.view === "code" ? document.getElementById("code-input") : document.getElementById("composer-input");
      if (!input) return;
      input.value = String(d.text || "").slice(0, 20000);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
    } else if (d.lumina === "toast" && LM.ui) LM.ui.toast((p.displayName || p.name) + ": " + String(d.text || "").slice(0, 200));
    else if (d.lumina === "size") {
      const h = Math.max(40, Math.min(640, Math.round(Number(d.h) || 0)));
      if (h) frames[name].style.height = h + "px";
    } else if (d.lumina === "save") {
      if (!storeSet(name, d.value) && LM.ui) LM.ui.toast((p.displayName || p.name) + " tried to save more than " + (MAX_STORE / 1000) + " KB.", "warn");
    }
  }

  function postState(name) {
    const f = frames[name], p = get(name);
    if (!f || !f.contentWindow || !p || !p.panel) return;
    try { f.contentWindow.postMessage({ lumina: "update", state: panelState(p) }, "*"); } catch (e) { /* frame gone */ }
  }

  /* draws every active panel into host (side pane section), keeping frames that didn't change */
  function renderPanels(host) {
    if (!host) return 0;
    if (!msgBound) { msgBound = true; window.addEventListener("message", onPanelMessage); }
    const want = active().filter(function (p) { return p.panel; });
    Object.keys(frames).forEach(function (k) {
      if (!want.some(function (p) { return p.name === k; })) { const f = frames[k]; if (f.parentNode) f.parentNode.parentNode.removeChild(f.parentNode); delete frames[k]; }
    });
    want.forEach(function (p) {
      const sig = p.name + "@" + (p.updated || 0);
      let f = frames[p.name];
      if (f && f.getAttribute("data-sig") !== sig) { f.parentNode.parentNode.removeChild(f.parentNode); delete frames[p.name]; f = null; }
      if (!f) {
        const box = document.createElement("section");
        box.className = "sp-sec sp-plugin";
        const h = document.createElement("h2");
        h.className = "sp-h";
        h.textContent = p.panel.title;
        h.setAttribute("data-no-i18n", "");
        box.appendChild(h);
        f = document.createElement("iframe");
        f.className = "sp-plugin-frame";
        f.title = p.panel.title + " (plugin panel)";
        f.setAttribute("sandbox", "allow-scripts");
        f.setAttribute("referrerpolicy", "no-referrer");
        f.setAttribute("loading", "eager");
        f.setAttribute("data-sig", sig);
        f.srcdoc = panelDoc(p);
        const wrap = document.createElement("div");
        wrap.className = "sp-plugin-wrap";
        wrap.appendChild(f);
        box.appendChild(wrap);
        host.appendChild(box);
        frames[p.name] = f;
      } else postState(p.name);
    });
    return want.length;
  }

  /* chat changed: panels that read it get the new state */
  function refreshPanels() {
    Object.keys(frames).forEach(function (k) { const p = get(k); if (p && p.panel && p.panel.readsChat) postState(k); });
  }

  /* ---------------- samples ---------------- */

  const SAMPLES = [
    {
      name: "scratchpad", displayName: "Scratchpad", version: "1.0.0", author: "Lumina",
      description: "A notes panel beside the chat. Jot things down and drop them into your message.",
      panel: {
        title: "Scratchpad",
        html: '<textarea id="n" rows="9" placeholder="Notes stay on this computer"></textarea>' +
          '<div style="display:flex;gap:6px;margin-top:6px"><button id="ins">Put in message</button><button id="clr">Clear</button></div>' +
          '<p id="s" style="color:var(--text-muted);margin:6px 0 0;font-size:12px"></p>' +
          "<script>var n=document.getElementById('n'),s=document.getElementById('s'),t=0,first=true;" +
          "lumina.onUpdate(function(st){if(first){n.value=st.notes||'';first=false;}count();});" +
          "function count(){var w=n.value.trim()?n.value.trim().split(/\\s+/).length:0;s.textContent=w+' word'+(w===1?'':'s');}" +
          "n.addEventListener('input',function(){count();clearTimeout(t);t=setTimeout(function(){lumina.save(n.value);},400);});" +
          "document.getElementById('ins').onclick=function(){if(n.value.trim())lumina.insert(n.value.trim());};" +
          "document.getElementById('clr').onclick=function(){n.value='';count();lumina.save('');};</script>"
      }
    },
    {
      name: "chat-stats", displayName: "Chat stats", version: "1.0.0", author: "Lumina",
      description: "A panel that counts the open chat's messages and words, and offers a recap prompt.",
      panel: {
        title: "Chat stats", reads: ["chat"],
        html: '<div id="o" style="display:grid;grid-template-columns:1fr 1fr;gap:6px"></div>' +
          '<button id="r" style="margin-top:8px;width:100%">Ask for a recap</button>' +
          "<script>function box(l,v){return '<div style=\"background:var(--bg-secondary);border:1px solid var(--border);border-radius:10px;padding:8px\"><div style=\"font-size:18px;font-weight:600\">'+v+'</div><div style=\"color:var(--text-muted);font-size:11px\">'+l+'</div></div>';}" +
          "lumina.onUpdate(function(st){var m=(st.chat&&st.chat.messages)||[],you=0,ai=0,w=0;m.forEach(function(x){if(x.role==='user')you++;else ai++;w+=(x.text.trim()?x.text.trim().split(/\\s+/).length:0);});" +
          "document.getElementById('o').innerHTML=box('Your messages',you)+box('Replies',ai)+box('Words',w.toLocaleString())+box('Reading time',Math.max(1,Math.round(w/230))+' min');});" +
          "document.getElementById('r').onclick=function(){lumina.insert('Recap this chat so far in five bullet points, then list any open questions.');};</script>"
      }
    },
    {
      name: "rose", displayName: "Rose", version: "1.0.0", author: "Lumina",
      description: "A warm pink and amber theme.",
      theme: { base: "dark", accent: "#f472b6", accent2: "#fb923c", vars: { "bg-app": "#140d12", "bg-primary": "#1a1117", "bg-secondary": "#22161e" } }
    },
    {
      name: "safe-shell", displayName: "Safe shell", version: "1.0.0", author: "Lumina",
      description: "Lumina Code stops before dangerous commands, even in auto mode.",
      hooks: [
        { tool: "Bash", match: "rm\\s+-[a-z]*r[a-z]*f?\\s+(/|~|\\*|\\$HOME)(\\s|$)", action: "block", reason: "Deleting a whole drive, home folder or everything here." },
        { tool: "Bash", match: "git\\s+push\\b.*(--force|-f)(\\s|$)", action: "block", reason: "Force-pushing rewrites history other people may have." },
        { tool: "Bash", match: "(curl|wget)[^|]*\\|\\s*(sudo\\s+)?(ba|z)?sh", action: "block", reason: "Running a script straight from the internet." },
        { tool: "Bash", match: "\\b(git\\s+push|npm\\s+publish|vercel\\s+--prod|supabase\\s+db\\s+push)\\b", action: "ask", reason: "This reaches other people or production." },
        { tool: "Write|Edit", match: "\\.env(\\.|$|\")", action: "ask", reason: "Changing a file that usually holds secrets." }
      ]
    },
    {
      name: "github-flow", displayName: "GitHub flow", version: "1.0.0", author: "Lumina",
      description: "Review code, write pull request descriptions and commit messages, with GitHub and Linear connectors.",
      skills: [
        { name: "PR reviewer", description: "Reviews a diff like a careful senior engineer",
          prompt: "Review the diff or code the user shares. List correctness bugs first, then security problems, then anything that will be hard to maintain. For each, quote the line, say why it matters and give the fix. Skip style nits unless asked. End with a one-line verdict: ready to merge, or what must change first." }
      ],
      commands: {
        review: { description: "Review a diff or a change", argumentHint: "[paste a diff or describe the change]",
          content: "Review this change as a careful senior engineer. Correctness bugs first, then security, then maintainability. Quote the lines, explain why each matters and give the fix. End with: ready to merge, or what must change.\n\n$ARGUMENTS" },
        "pr-description": { description: "Write a pull request description", argumentHint: "[what changed]",
          content: "Write a pull request description for this change. Use these headings: Before, After, How, Testing. Keep each to a few plain sentences, say what a reviewer should look at closely, and don't invent anything that isn't in what I give you.\n\n$ARGUMENTS" },
        "commit-message": { description: "Write a commit message", argumentHint: "[the diff or a summary]",
          content: "Write a git commit message for this change: a subject line under 60 characters in the imperative mood, a blank line, then a short body that says why. No emoji.\n\n$ARGUMENTS" }
      },
      connectors: ["github", "linear"]
    }
  ];

  function samples() {
    /* the marketplace page adds js/market-plugins.js */
    return SAMPLES.concat(LM.pluginSamples || []).map(function (s) { const p = normalize(s, {}); p.source = "sample"; return p; });
  }

  LM.plugins = {
    available: available, list: list, active: active, get: get,
    install: install, remove: remove, setEnabled: setEnabled, onChange: onChange,
    normalize: normalize, permissions: permissions, fromFile: fromFile, fromUrl: fromUrl, fromZip: fromZip, fromJsonText: fromJsonText,
    skills: skills, commands: commands, expand: expand, check: check,
    applyTheme: applyTheme, renderPanels: renderPanels, refreshPanels: refreshPanels, panelDoc: panelDoc,
    samples: samples, TOOLS: TOOLS, _forceAvailable: false
  };
})();
