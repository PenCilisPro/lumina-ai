/* Lumina AI — skills: SKILL.md instructions the user installs (the format
   Claude Code and Codex use). One API for the website and the desktop app:
     website  skills are kept in this browser (localStorage); only the
              SKILL.md text is stored, since a browser can't run a skill's
              scripts
     desktop  skills are folders on the computer (desktop/lib/skills.js),
              so Lumina Code can also use their scripts and files
   Installed skills fill LM.config.skills, which the chat's Skill pill
   lists and js/ai.js sends as a system prompt.                       */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const K = "lumina.skills.v1";
  const MAX_BODY = 100000;
  const bridge = window.luminaDesktop || null;
  let cache = [];

  /* ---------------- SKILL.md ---------------- */

  /* minimal YAML frontmatter: key: value, quoted values, > and | blocks */
  function parse(text) {
    const src = String(text || "").replace(/^﻿/, "");
    const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(src);
    const meta = {};
    if (!m) return { meta: meta, body: src.trim() };
    const lines = m[1].split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i]);
      if (!kv) continue;
      let v = kv[2].trim();
      if (/^[>|]-?$/.test(v)) {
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

  function safeName(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 64);
  }

  /* ---------------- browser store ---------------- */

  function readLocal() {
    try {
      const a = JSON.parse(localStorage.getItem(K) || "[]");
      return Array.isArray(a) ? a.filter(function (s) { return s && s.name && typeof s.body === "string"; }) : [];
    } catch (e) { return []; }
  }

  function writeLocal(list) {
    try { localStorage.setItem(K, JSON.stringify(list)); }
    catch (e) { throw new Error("This browser's storage is full. Remove a skill or some old chats, then try again."); }
  }

  function saveLocal(text, fallbackName, origin) {
    const p = parse(text);
    const name = safeName(p.meta.name || fallbackName);
    if (!name) throw new Error("The skill needs a name: add “name: my-skill” to the top of SKILL.md.");
    if (!p.body) throw new Error("SKILL.md has no instructions after its header.");
    if (p.body.length > MAX_BODY) throw new Error("This skill is too long for the browser (over 100 KB).");
    const list = readLocal().filter(function (s) { return s.name !== name; });
    const skill = { name: name, description: p.meta.description || "", body: p.body, source: "browser", origin: origin || "", installedAt: Date.now() };
    list.push(skill);
    writeLocal(list);
    return { name: name, description: skill.description, files: 1, origin: origin || "" };
  }

  /* ---------------- GitHub ---------------- */

  /* github.com/o/r, github.com/o/r/tree/ref/path, o/r, o/r/path */
  function parseGithub(src) {
    const s = String(src).trim().replace(/\.git$/, "");
    let m = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)(?:\/(?:tree|blob)\/([^/]+)(?:\/(.*))?)?\/?$/i.exec(s);
    if (!m) m = /^(?:github\.com\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)()(?:\/(.+))?$/.exec(s);
    if (!m) return null;
    return { owner: m[1], repo: m[2], ref: m[3] || "HEAD", sub: (m[4] || "").replace(/\/?SKILL\.md$/i, "").replace(/\/+$/, "") };
  }

  async function installGithub(src, all) {
    const g = parseGithub(src);
    if (!g) throw new Error("Use a GitHub link (github.com/owner/repo/tree/main/path) or owner/repo/path.");
    const api = "https://api.github.com/repos/" + g.owner + "/" + g.repo + "/git/trees/" + encodeURIComponent(g.ref) + "?recursive=1";
    const r = await fetch(api, { headers: { Accept: "application/vnd.github+json" } });
    if (!r.ok) {
      throw new Error(r.status === 404 ? "GitHub can't find " + g.owner + "/" + g.repo + " (it may be private)."
        : r.status === 403 || r.status === 429 ? "GitHub's limit for this network is used up. Try again in an hour, or upload the SKILL.md file instead."
        : "GitHub answered " + r.status + ".");
    }
    const tree = await r.json();
    const pre = g.sub ? g.sub + "/" : "";
    const dirs = (tree.tree || [])
      .filter(function (e) { return e.type === "blob" && /(^|\/)SKILL\.md$/.test(e.path) && (e.path === pre + "SKILL.md" || e.path.indexOf(pre) === 0); })
      .map(function (e) { return e.path.replace(/\/?SKILL\.md$/, ""); });
    if (!dirs.length) throw new Error("No SKILL.md in " + g.owner + "/" + g.repo + (g.sub ? "/" + g.sub : "") + ".");
    if (dirs.length > 1 && !all) {
      return { ok: false, choose: dirs.map(function (d) { return { name: d.split("/").pop() || g.repo, path: g.owner + "/" + g.repo + "/" + d }; }) };
    }
    const installed = [];
    for (const d of dirs.slice(0, 50)) {
      const path = (d ? d + "/" : "") + "SKILL.md";
      const f = await fetch("https://raw.githubusercontent.com/" + g.owner + "/" + g.repo + "/" + encodeURIComponent(g.ref) + "/" + path.split("/").map(encodeURIComponent).join("/"));
      if (!f.ok) throw new Error("Couldn't download " + path + " (" + f.status + ").");
      installed.push(saveLocal(await f.text(), d.split("/").pop() || g.repo, g.owner + "/" + g.repo + (d ? "/" + d : "")));
    }
    return { ok: true, installed: installed };
  }

  /* ---------------- public ---------------- */

  const skills = {
    desktop: !!bridge,
    parse: parse,

    /* [{ name, description, body, source }] */
    list: async function () {
      if (bridge) {
        try { cache = await bridge.skillsList(true); } catch (e) { cache = []; }
      } else {
        cache = readLocal();
      }
      return cache;
    },

    /* src: GitHub link, owner/repo[/path], or (desktop) a folder */
    install: async function (src, all) {
      src = String(src || "").trim();
      if (!src) throw new Error("Paste a GitHub link to a skill.");
      const r = bridge ? await bridge.skillsInstall(src, !!all) : await installGithub(src, all);
      if (r.ok) await skills.apply();
      return r;
    },

    /* the text of a SKILL.md (uploaded or pasted) */
    installText: async function (text, fallbackName) {
      const r = bridge ? await bridge.skillsInstallText(String(text || ""), fallbackName || "") : saveLocal(text, fallbackName, "uploaded");
      await skills.apply();
      return r;
    },

    remove: async function (name) {
      let r;
      if (bridge) r = await bridge.skillsRemove(name);
      else {
        const list = readLocal();
        const left = list.filter(function (s) { return s.name !== name; });
        writeLocal(left);
        r = left.length < list.length ? { ok: true, name: name } : { ok: false, error: "No skill called " + name + "." };
      }
      if (r.ok && LM.storage && LM.storage.getSettings().ai.skill === "skill:" + name) LM.storage.updateSection("ai", { skill: "" });
      await skills.apply();
      return r;
    },

    /* installed skills -> LM.config.skills (the chat's Skill pill) */
    apply: async function () {
      const list = await skills.list();
      const map = {};
      list.forEach(function (s) {
        map["skill:" + s.name] = { label: s.name, desc: String(s.description || "").slice(0, 140), prompt: s.body || "" };
      });
      if (LM.config) LM.config.skills = map;
      if (LM.chat && LM.chat.refreshSkills) LM.chat.refreshSkills();
      return list;
    }
  };

  /* fill the pill before the chat draws it (the browser store is sync) */
  if (LM.config) {
    const map = {};
    if (!bridge) readLocal().forEach(function (s) {
      map["skill:" + s.name] = { label: s.name, desc: String(s.description || "").slice(0, 140), prompt: s.body };
    });
    LM.config.skills = map;
    if (bridge) skills.apply();
  }

  LM.skills = skills;
})();
