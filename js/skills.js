/* Lumina AI — Skills.
   A skill is a saved set of instructions (a SKILL.md, the format Claude
   skills use: optional "---" front matter with name and description, then
   the instructions). One skill at a time can be on; while it is, its
   instructions go to the model as part of the system prompt (js/ai.js).

   Skills come from you: a file (SKILL.md, or a .zip / .skill package with a
   SKILL.md in it), a link (GitHub folder or file, or any direct link to a
   SKILL.md), or typed/pasted in Settings → Skills. Lumina uses the
   instructions only; scripts and other files in a package are not run.

   They are kept in this browser (localStorage "lumina.skills.v1"); the
   active one is settings.ai.skill (the skill's id, which is also what you
   type after "/" in the message box).                                   */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const KEY = "lumina.skills.v1";
  const MAX_SKILLS = 50;
  const MAX_PROMPT = 40000;      /* characters of instructions */
  const MAX_FETCH = 400000;      /* bytes we are willing to download */
  const listeners = [];

  function load() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || "[]");
      return Array.isArray(v) ? v.filter(function (s) { return s && typeof s.id === "string" && typeof s.prompt === "string"; }) : [];
    } catch (e) { return []; }
  }
  function save(list) {
    localStorage.setItem(KEY, JSON.stringify(list));
    listeners.forEach(function (fn) { try { fn(); } catch (e) { /* a listener must not break saving */ } });
  }

  function slug(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "skill";
  }

  /* SKILL.md text -> { name, description, prompt } */
  function parse(text, fallbackName) {
    text = String(text || "").replace(/^﻿/, "").replace(/\r\n?/g, "\n");
    const meta = {};
    let body = text;
    const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
    if (m) {
      body = text.slice(m[0].length);
      const lines = m[1].split("\n");
      for (let i = 0; i < lines.length; i++) {
        const kv = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(lines[i]);
        if (!kv) continue;
        let val = kv[2].trim();
        if (/^[|>][+-]?$/.test(val)) {                 /* block scalar: indented lines follow */
          const parts = [];
          while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]) || lines[i + 1] === "")) parts.push(lines[++i].trim());
          val = parts.join(val.charAt(0) === ">" ? " " : "\n").trim();
        } else if ((val.charAt(0) === '"' && val.slice(-1) === '"' && val.length > 1) || (val.charAt(0) === "'" && val.slice(-1) === "'" && val.length > 1)) {
          val = val.slice(1, -1);
        } else {
          while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) val += " " + lines[++i].trim();
        }
        meta[kv[1].toLowerCase()] = val;
      }
    }
    body = body.trim();
    let name = meta.name || "";
    if (!name) { const h = /^#[ \t]+(.+)$/m.exec(body); name = h ? h[1].trim() : (fallbackName || ""); }
    let desc = meta.description || "";
    if (!desc) {
      const para = body.split(/\n\s*\n/).filter(function (p) { return p.trim() && !/^#/.test(p.trim()); })[0];
      desc = para ? para.trim().replace(/\s+/g, " ") : "";
    }
    return { name: name.slice(0, 60), description: desc.slice(0, 200), prompt: body };
  }

  /* ---------------- zip (just enough to find SKILL.md) ---------------- */

  function zipEntries(buf) {
    const v = new DataView(buf), u8 = new Uint8Array(buf);
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
      if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("That doesn't look like a zip file.");
    const count = v.getUint16(eocd + 10, true);
    let p = v.getUint32(eocd + 16, true);
    const out = [];
    for (let n = 0; n < count; n++) {
      if (p + 46 > buf.byteLength || v.getUint32(p, true) !== 0x02014b50) break;
      const nl = v.getUint16(p + 28, true), el = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true);
      out.push({
        name: new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl)),
        method: v.getUint16(p + 10, true), csize: v.getUint32(p + 20, true),
        usize: v.getUint32(p + 24, true), off: v.getUint32(p + 42, true)
      });
      p += 46 + nl + el + cl;
    }
    return out;
  }
  async function zipText(buf, e) {
    if (e.usize > MAX_FETCH) throw new Error("That SKILL.md is too large.");
    const v = new DataView(buf);
    const start = e.off + 30 + v.getUint16(e.off + 26, true) + v.getUint16(e.off + 28, true);
    const data = new Uint8Array(buf, start, e.csize);
    if (e.method === 0) return new TextDecoder().decode(data);
    if (e.method === 8 && typeof DecompressionStream === "function") {
      return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    }
    throw new Error("This browser can't open that zip. Unzip it and choose the SKILL.md inside.");
  }
  async function fromZip(buf) {
    const hits = zipEntries(buf).filter(function (e) {
      return /(^|\/)SKILL\.md$/i.test(e.name) && !/(^|\/)__MACOSX\//.test(e.name);
    }).sort(function (a, b) { return a.name.length - b.name.length; });
    if (!hits.length) throw new Error("No SKILL.md found in that zip.");
    const folder = hits[0].name.replace(/\/?SKILL\.md$/i, "").split("/").pop();
    return parse(await zipText(buf, hits[0]), folder);
  }

  /* a File (SKILL.md, .md/.txt, or a zip) -> draft */
  async function fromFile(file) {
    if (!file) throw new Error("No file chosen.");
    if (file.size > 20 * 1024 * 1024) throw new Error("That file is too large.");
    const buf = await file.arrayBuffer();
    const u8 = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
    const base = String(file.name || "").replace(/\.[^.]+$/, "");
    if (u8[0] === 0x50 && u8[1] === 0x4b) return Object.assign(await fromZip(buf), { source: "file: " + file.name });
    if (buf.byteLength > MAX_FETCH) throw new Error("That file is too large to be a skill.");
    return Object.assign(parse(new TextDecoder().decode(buf), /^skill$/i.test(base) ? "" : base), { source: "file: " + file.name });
  }

  /* ---------------- links ---------------- */

  /* the address that really serves the SKILL.md, or throws */
  function resolveUrl(raw) {
    let u;
    try { u = new URL(String(raw || "").trim()); } catch (e) { throw new Error("That isn't a valid link."); }
    if (u.protocol !== "https:") throw new Error("The link must start with https://.");
    if (u.hostname === "github.com" || u.hostname === "www.github.com") {
      const p = u.pathname.split("/").filter(Boolean);
      if (p.length < 2) throw new Error("Paste a link to a repository, folder or SKILL.md on GitHub.");
      const owner = p[0], repo = p[1].replace(/\.git$/, "");
      let ref = "HEAD", rest = [];
      if ((p[2] === "blob" || p[2] === "tree" || p[2] === "raw") && p.length >= 4) { ref = p[3]; rest = p.slice(4); }
      else if (p.length > 2) throw new Error("Paste a link to a repository, folder or SKILL.md on GitHub.");
      if (!rest.length || !/\.(md|markdown|txt)$/i.test(rest[rest.length - 1])) rest.push("SKILL.md");
      return "https://raw.githubusercontent.com/" + owner + "/" + repo + "/" + ref + "/" + rest.map(encodeURIComponent).join("/");
    }
    return u.toString();
  }

  async function fromUrl(raw) {
    const url = resolveUrl(raw);
    let r;
    try { r = await fetch(url, { redirect: "follow" }); }
    catch (e) { throw new Error("Couldn't download that. Some sites block it; try a GitHub link, or download the file and choose it instead."); }
    if (r.status === 404) throw new Error("No SKILL.md found at that link.");
    if (!r.ok) throw new Error("The server answered " + r.status + ".");
    const buf = await r.arrayBuffer();
    if (buf.byteLength > MAX_FETCH) throw new Error("That file is too large to be a skill.");
    const text = new TextDecoder().decode(buf);
    if (/^\s*<(!doctype|html)/i.test(text)) throw new Error("That link is a web page, not a SKILL.md. Use the file's raw link or a GitHub link.");
    const seg = new URL(url).pathname.split("/").filter(Boolean);
    const folder = seg.length > 1 && /^SKILL\.md$/i.test(seg[seg.length - 1]) ? seg[seg.length - 2] : (seg[seg.length - 1] || "").replace(/\.[^.]+$/, "");
    return Object.assign(parse(text, folder === "HEAD" ? seg[1] : folder), { source: String(raw).trim() });
  }

  /* ---------------- store ---------------- */

  /* built in, plus the skills of plugins that are on (desktop app, js/plugins.js);
     both are read-only here */
  function builtins() { return (LM.skillsBuiltin || []).concat(LM.plugins && LM.plugins.skills ? LM.plugins.skills() : []); }
  function list() { return builtins().concat(load()); }
  function get(id) {
    if (!id) return null;
    return list().filter(function (s) { return s.id === id; })[0] || null;
  }

  /* draft { name, description, prompt, source } -> the saved skill */
  function add(d) {
    const name = String(d.name || "").trim().slice(0, 60);
    const prompt = String(d.prompt || "").trim();
    if (!name) throw new Error("Give the skill a name.");
    if (!prompt) throw new Error("The skill has no instructions.");
    if (prompt.length > MAX_PROMPT) throw new Error("Instructions are " + prompt.length.toLocaleString() + " characters; the limit is " + MAX_PROMPT.toLocaleString() + ". Trim it or split it into two skills.");
    const all = load();
    const source = String(d.source || "").slice(0, 300);
    const same = source && /^https:/.test(source) ? all.filter(function (s) { return s.source === source; })[0] : null;
    let id;
    if (same) id = same.id;                 /* installing the same link again updates it */
    else {
      if (all.length >= MAX_SKILLS) throw new Error("You can install up to " + MAX_SKILLS + " skills.");
      const base = slug(name);
      id = base;
      for (let n = 2; all.concat(builtins()).some(function (s) { return s.id === id; }); n++) id = base + "-" + n;
    }
    const skill = { id: id, name: name, description: String(d.description || "").trim().slice(0, 200), prompt: prompt, source: source, added: same ? same.added : Date.now() };
    save(same ? all.map(function (s) { return s.id === id ? skill : s; }) : all.concat([skill]));
    return skill;
  }

  function remove(id) { if (builtins().some(function (s) { return s.id === id; })) return; save(load().filter(function (s) { return s.id !== id; })); }

  /* what goes into the system prompt for a skill */
  function promptFor(s) {
    return 'The user turned on the skill "' + s.name + '". While it is on, follow its instructions:\n\n' + s.prompt;
  }

  function onChange(fn) { listeners.push(fn); }
  window.addEventListener("storage", function (e) {
    if (e.key === KEY) listeners.forEach(function (fn) { try { fn(); } catch (err) { /* ignore */ } });
  });

  LM.skills = {
    list: list, get: get, add: add, remove: remove, parse: parse, slug: slug,
    fromFile: fromFile, fromUrl: fromUrl, fromZip: fromZip, resolveUrl: resolveUrl,
    promptFor: promptFor, onChange: onChange,
    /* plugins changed: tell whoever lists skills */
    notify: function () { listeners.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } }); },
    /* js/plugins.js reads Claude plugin zips with these */
    zip: { entries: zipEntries, text: zipText },
    MAX_PROMPT: MAX_PROMPT
  };
})();
