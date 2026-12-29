/* Lumina AI — the Marketplace (marketplace.html).
   Two tabs:
   - Discover: everything you can add. Lumina's own list (connectors from
     js/connectors.js, skills from js/market.js, plugins from js/plugins.js)
     and, kept apart below it, the public list: servers from the official
     MCP registry that nobody at Lumina has checked (assets/registry/, made
     by tools/registry-snapshot.js, loaded only when you scroll or search).
   - Installed: what you have, how to remove or change it, and adding your
     own from a file or a link.

   Links into the page:
     ?show=connectors|skills|plugins|<topic>   Discover, filtered
     ?tab=installed&type=connectors|skills|plugins
     ?q=words                                  a search
   settings.html sends its old #sec-marketplace, #sec-skills and
   #sec-connectors links here (js/settings.js).

   Names and descriptions in the public list were written by strangers:
   they go into the page as plain text only (esc) and are never translated
   or treated as anything but text.                                        */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const K_PAUSE = "lumina.market.paused";
  const REG = "assets/registry/";
  const DOWNLOAD = "https://github.com/PenCilisPro/lumina-ai/releases/latest";
  const GROUP = 9;      /* items per group before "See all" */
  const PAGE = 60;      /* public items per page */
  const $ = function (id) { return document.getElementById(id); };
  const esc = function (s) { return LM.ui.escapeHtml(String(s == null ? "" : s)); };
  const t = function (s, v) { return LM.i18n && LM.i18n.t ? LM.i18n.t(s, v) : String(s).replace(/\{(\w+)\}/g, function (_, k) { return v && v[k]; }); };
  const ico = function (id) { return '<svg class="icon" aria-hidden="true"><use href="#i-' + id + '"/></svg>'; };
  const num = function (n) { return Number(n).toLocaleString("en-US"); };

  /* what things are for. Connector and skill categories map onto these. */
  const TOPICS = [
    ["write", "Writing"], ["learn", "Studying"], ["code", "Code"], ["design", "Design & media"], ["files", "Files & notes"],
    ["pm", "Tasks & projects"], ["comms", "Messages & meetings"], ["think", "Thinking & planning"], ["search", "Search & research"],
    ["data", "Data & forms"], ["business", "Business"], ["look", "Look & feel"], ["safety", "Safety"]
  ];
  const TYPES = [["connectors", "Connectors"], ["skills", "Skills"], ["plugins", "Plugins"]];
  const FROM_CONN = { dev: "code", productivity: "files" };
  /* where each of Lumina's plugins belongs, and its icon */
  const PLUGIN = {
    "scratchpad": ["write"], "chat-stats": ["data"], "rose": ["look"], "safe-shell": ["safety"], "github-flow": ["code"],
    "study-desk": ["learn"], "focus-timer": ["learn", "timer"], "word-goal": ["write"], "creator-kit": ["design", "video"], "writers-desk": ["write"],
    "meeting-kit": ["comms", "users"], "data-desk": ["data"], "launch-kit": ["code", "rocket"], "secret-guard": ["safety"], "ask-first": ["safety"],
    "homework-desk": ["learn"], "homework-list": ["learn", "check"], "exam-countdown": ["learn", "timer"], "card-deck": ["learn", "shuffle"],
    "research-desk": ["search", "search"], "video-studio": ["design", "video"], "language-desk": ["learn", "comms"], "roblox-kit": ["code"],
    "forest": ["look"], "ocean": ["look"], "paper": ["look"], "midnight": ["look"], "sakura": ["look"], "mint": ["look"]
  };
  const START = ["connector:classroom", "connector:google", "plugin:study-desk", "skill:translate", "connector:notion", "skill:quiz", "connector:canva", "connector:github"];

  let tab = "discover", show = "all", query = "", inType = "all";
  let pubShown = PAGE, pUrl = "", pBusy = false;
  const busy = {};
  const desktopPlugins = function () { return !!(LM.plugins && LM.plugins.available()); };

  /* ---------------- Lumina's own list ---------------- */

  function skillInstalled(sk) {
    const src = sk.url ? sk.url : "market:" + sk.id;
    return LM.skills.list().filter(function (x) { return x.source === src; })[0] || null;
  }
  function plural(n, one, many) { return t(n === 1 ? one : many, { n: n }); }
  function pluginKinds(p) {
    const k = [];
    if (p.skills.length) k.push(plural(p.skills.length, "{n} skill", "{n} skills"));
    if (p.commands.length) k.push(plural(p.commands.length, "{n} command", "{n} commands"));
    if (p.theme) k.push(t("Theme"));
    if (p.panel) k.push(t("Side panel"));
    if (p.rules.length) k.push(plural(p.rules.length, "{n} safety rule", "{n} safety rules"));
    return k.join(" · ");
  }
  function glyph(id) { return '<span class="cn-ico mk-glyph">' + ico(id) + "</span>"; }
  function pluginIcon(p) {
    if (p.theme && p.theme.accent) return '<span class="cn-ico mk-swatch" style="--a:' + esc(p.theme.accent) + ";--b:" + esc(p.theme.accent2 || p.theme.accent) + ";--g:" + esc((p.theme.vars || {})["bg-primary"] || "#212121") + '"><i></i></span>';
    const m = PLUGIN[p.name];
    return glyph(m ? m[1] || m[0] : "plugin");
  }

  let cache = null;
  /* [{ key, type, topic, name, desc, icon, state, raw }] */
  function items() {
    if (cache) return cache;
    const out = LM.connectors.directory().map(function (c) {
      return { key: "connector:" + c.key, type: "connectors", topic: FROM_CONN[c.cat] || c.cat, name: c.label, desc: c.desc, icon: LM.connectors.itemIcon(c), on: c.connected, raw: c };
    });
    LM.market.SKILLS.forEach(function (s) {
      out.push({ key: "skill:" + s.id, type: "skills", topic: s.cat, name: s.label, desc: s.desc, icon: glyph(s.cat), on: !!skillInstalled(s), raw: s });
    });
    LM.plugins.samples().forEach(function (p) {
      out.push({ key: "plugin:" + p.name, type: "plugins", topic: (PLUGIN[p.name] || ["code"])[0], name: p.displayName, desc: p.description, icon: pluginIcon(p), on: desktopPlugins() && !!LM.plugins.get(p.name), raw: p });
    });
    out.forEach(function (x) { x.hay = (x.name + " " + x.desc + " " + t(x.name) + " " + t(x.desc)).toLowerCase(); });
    cache = out;
    return out;
  }
  function item(key) { return items().filter(function (x) { return x.key === key; })[0] || null; }

  /* best match first: the name's start, a word's start, the name, the rest */
  function score(name, hay, words) {
    let s = 0;
    name = name.toLowerCase();
    for (let i = 0; i < words.length; i++) {
      const w = words[i], at = name.indexOf(w);
      if (at === 0) s += 8;
      else if (at > 0 && /[^\p{L}\p{N}]/u.test(name.charAt(at - 1))) s += 5;
      else if (at > 0) s += 3;
      else if (hay.indexOf(w) >= 0) s += 1;
      else return 0;
    }
    return name === words.join(" ") ? s + 10 : s;
  }
  function wordsOf(q) { return q.toLowerCase().trim().split(/\s+/).filter(Boolean); }

  /* ---------------- the public list ---------------- */

  const pub = { info: null, rows: [], loaded: 0, loading: false, failed: false };

  async function pubInfo() {
    try {
      const r = await fetch(REG + "index.json");
      if (!r.ok) throw new Error(r.status);
      pub.info = await r.json();
    } catch (e) { pub.failed = true; }
    paintCount();
  }
  function addRows(list, part) {
    list.forEach(function (r, i) {
      if (!Array.isArray(r) || !/^https:\/\//.test(r[3])) return;
      pub.rows.push({ i: part * 10000 + i, by: String(r[0]), name: String(r[1]), desc: String(r[2]), url: String(r[3]), hay: (r[1] + " " + r[2] + " " + r[0]).toLowerCase() });
    });
  }
  const partDone = {};
  function loadPart(n) {
    if (!partDone[n]) partDone[n] = fetch(REG + "part-" + n + ".json").then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(function (list) { addRows(list, n); pub.loaded++; }).catch(function () { partDone[n] = null; pub.failed = true; });
    return partDone[n];
  }
  /* browsing needs one part; a search needs them all (about 1.8 MB, once) */
  async function loadPub(all) {
    if (!pub.info) { pub.failed = false; await pubInfo(); if (!pub.info) return paintSoon(); }
    const want = all ? pub.info.parts : Math.min(pub.info.parts, Math.ceil(pubShown / (pub.info.count / pub.info.parts)));
    if (pub.loaded >= want || pub.loading) return;
    pub.loading = true;
    pub.failed = false;
    let next = 0;
    paintSoon();
    await Promise.all([0, 1, 2, 3].map(async function () {
      while (next < want) { const n = next++; await loadPart(n); if (all) paintSoon(); }
    }));
    pub.loading = false;
    paintSoon();
    if (!all && query.trim().length > 1) loadPub(true);
  }
  let soon = 0;
  function paintSoon() { clearTimeout(soon); soon = setTimeout(paintList, 60); }

  function pubMatches(words) {
    if (!words.length) return pub.rows.slice().sort(function (a, b) { return a.i - b.i; });
    const hit = [];
    pub.rows.forEach(function (r) { const s = score(r.name, r.hay, words); if (s) hit.push([s, r]); });
    return hit.sort(function (a, b) { return b[0] - a[0] || a[1].i - b[1].i; }).map(function (x) { return x[1]; });
  }

  /* ---------------- drawing ---------------- */

  function button(x) {
    const label = function (verb) { return ' aria-label="' + esc(t(verb) + " " + t(x.name)) + '"'; };
    const act = function (verb, cls) { return '<button type="button" class="mk-act' + (cls || "") + '" data-act="' + esc(x.key) + '"' + label(verb) + (busy[x.key] ? " disabled" : "") + ">" + esc(t(busy[x.key] ? "Adding…" : verb)) + "</button>"; };
    if (x.on) return '<button type="button" class="mk-act mk-on" data-open-item="' + esc(x.key) + '"' + label(x.type === "connectors" ? "Connected" : "Added") + ">" + ico("check") + "<span>" + esc(t(x.type === "connectors" ? "Connected" : "Added")) + "</span></button>";
    if (x.type === "connectors") return act(x.raw.app ? "Set up" : "Connect");
    if (x.type === "plugins" && !desktopPlugins()) return act("View");
    return act("Add");
  }
  function meta(x) {
    if (x.type === "plugins") {
      const minis = x.raw.connectors.map(function (c) {
        const m = LM.brandIcons.mark(c.id);
        return m ? '<span class="mk-mini">' + m + "</span>" : "";
      }).join("");
      return '<span class="mk-meta mk-meta-row"><span>' + esc(t("Plugin")) + " · " + esc(pluginKinds(x.raw)) + (desktopPlugins() ? "" : " · " + esc(t("Desktop app"))) + "</span>" + (minis ? '<span class="mk-minis">' + minis + "</span>" : "") + "</span>";
    }
    if (x.type === "skills") return '<span class="mk-meta">' + esc(t(x.raw.by === "Lumina" ? "Skill by Lumina" : "Skill by Anthropic")) + "</span>";
    return "";
  }
  function rowHtml(x) {
    return '<li class="mk-item">' + x.icon +
      '<div class="mk-line"><button type="button" class="mk-text" data-open-item="' + esc(x.key) + '"><strong' + (x.type === "connectors" ? " data-no-i18n" : "") + ">" + esc(x.name) + "</strong><span>" + esc(x.desc) + "</span>" + meta(x) + "</button>" + button(x) + "</div></li>";
  }
  function pubIcon(r) { return '<span class="cn-ico mk-glyph mk-letter" data-no-i18n>' + esc((r.name.match(/[\p{L}\p{N}]/u) || ["?"])[0].toUpperCase()) + "</span>"; }
  function pubHtml(r) {
    const on = LM.connectors.isConnected(r.url);
    return '<li class="mk-item">' + pubIcon(r) +
      '<div class="mk-line"><button type="button" class="mk-text" data-open-pub="' + r.i + '"><strong data-no-i18n>' + esc(r.name) + "</strong><span data-no-i18n>" + esc(r.desc) + '</span><span class="mk-meta"><span data-no-i18n>' + esc(r.by) + "</span> · " + esc(t("Not checked")) + "</span></button>" +
      '<button type="button" class="mk-act' + (on ? " mk-on" : "") + '" data-open-pub="' + r.i + '" aria-label="' + esc(t(on ? "Connected" : "Review") + " " + r.name) + '">' + (on ? ico("check") : "") + "<span>" + esc(t(on ? "Connected" : "Review")) + "</span></button></div></li>";
  }
  /* a short list shows one of each topic in turn, not nine of the first */
  function mixed(list) {
    const piles = TOPICS.map(function (tp) { return list.filter(function (x) { return x.topic === tp[0]; }); }), out = [];
    for (let i = 0; out.length < Math.min(GROUP, list.length); i++) piles.forEach(function (p) { if (p[i] && out.length < GROUP) out.push(p[i]); });
    return out;
  }
  function group(title, list, more, note) {
    if (!list.length) return "";
    const cut = more ? mixed(list) : list;
    const h = more && list.length > cut.length
      ? '<button type="button" class="mk-see" data-show="' + more + '"><span>' + esc(t(title)) + '</span><span class="mk-n" data-no-i18n>' + num(list.length) + "</span>" + ico("chev") + "</button>"
      : "<span>" + esc(t(title)) + '</span><span class="mk-n" data-no-i18n>' + num(list.length) + "</span>";
    return '<section class="mk-group"><h2>' + h + '</h2><ul class="mk-grid">' + cut.map(rowHtml).join("") + "</ul>" + (note ? '<p class="mk-note">' + esc(t(note)) + "</p>" : "") + "</section>";
  }

  function pubSection(words) {
    if (pub.failed && !pub.rows.length) {
      return '<section class="mk-group mk-pub"><h2><span>' + esc(t("Public list")) + '</span></h2><p class="mk-note">' + esc(t("The public list couldn't be loaded.")) + ' <button type="button" class="mk-link" data-retry>' + esc(t("Try again")) + "</button></p></section>";
    }
    const total = pub.info ? pub.info.count : 0;
    const hits = pub.rows.length ? pubMatches(words) : [];
    const n = words.length ? hits.length : total;
    if (words.length && !hits.length && !pub.loading && pub.info && pub.loaded >= pub.info.parts) return "";
    const list = hits.slice(0, pubShown);
    const waiting = pub.loading || !pub.info || (!pub.rows.length && !pub.failed);
    return '<section class="mk-group mk-pub" id="mk-pub"><h2><span>' + esc(t("Public list")) + "</span>" + (n ? '<span class="mk-n" data-no-i18n>' + num(n) + "</span>" : "") + '<span class="mk-flag">' + ico("warn") + "<span>" + esc(t("Not checked by Lumina")) + "</span></span></h2>" +
      '<p class="mk-note mk-note-top">' + esc(t("These servers are run by other people and come from the official MCP registry. Lumina hasn't tried them, so look at who runs one before you connect.")) + "</p>" +
      (list.length ? '<ul class="mk-grid">' + list.map(pubHtml).join("") + "</ul>" : "") +
      (waiting ? '<p class="mk-note" aria-busy="true">' + esc(t(words.length ? "Searching the public list…" : "Loading…")) + "</p>" : "") +
      (!waiting && (words.length ? n : total) > list.length ? '<button type="button" class="btn mk-more" data-more>' + esc(t("Show more")) + "</button>" : "") + "</section>";
  }

  function paintList() {
    const box = $("mk-list");
    if (!box || tab !== "discover") return;
    const words = wordsOf(query);
    const topic = TOPICS.some(function (x) { return x[0] === show; }) ? show : "";
    const type = TYPES.some(function (x) { return x[0] === show; }) ? show : "";
    const list = items().filter(function (x) { return (!topic || x.topic === topic) && (!type || x.type === type); });
    const withPub = !topic && (!type || type === "connectors");
    let html = "";
    if (words.length) {
      const hits = list.map(function (x) { return [score(x.name + " " + t(x.name), x.hay, words), x]; }).filter(function (x) { return x[0]; })
        .sort(function (a, b) { return b[0] - a[0]; }).map(function (x) { return x[1]; });
      html += group("In Lumina's list", hits);
      const p = withPub && words.join("").length > 1 ? pubSection(words) : "";
      if (!html && !p) {
        html = '<div class="mk-none"><h2>' + esc(t("Nothing found")) + "</h2><p>" + esc(t("Try another word, or add your own from a link or a file.")) + '</p><button type="button" class="btn" data-own>' + esc(t("Add your own")) + "</button></div>";
      }
      html += p;
      say(plural(hits.length, "{n} result", "{n} results"));
    } else if (topic || type) {
      html += type ? TOPICS.map(function (tp) { return group(tp[1], list.filter(function (x) { return x.topic === tp[0]; })); }).join("") + (withPub ? pubSection(words) : "")
        : TYPES.map(function (ty) { return group(ty[1], list.filter(function (x) { return x.type === ty[0]; })); }).join("");
    } else {
      const start = START.map(item).filter(function (x) { return x && (x.type !== "plugins" || desktopPlugins()); }).slice(0, 6);
      html += '<section class="mk-group"><h2><span>' + esc(t("Start here")) + '</span></h2><ul class="mk-grid">' + start.map(rowHtml).join("") + '</ul><p class="mk-note">' + esc(t("Apps you connect work in every Lumina chat on this account. You can disconnect one at any time.")) + "</p></section>";
      TYPES.forEach(function (ty) { html += group(ty[1], list.filter(function (x) { return x.type === ty[0] && start.indexOf(x) < 0; }), ty[0]); });
      html += pubSection(words);
    }
    swap(box, html);
    watchPub();
  }

  /* replaces the HTML and puts the keyboard focus back where it was */
  function swap(box, html) {
    const a = document.activeElement;
    let sel = "";
    if (a && box.contains(a)) ["data-act", "data-open-item", "data-open-pub", "data-show", "data-more", "data-pl-toggle", "id"].some(function (k) {
      if (!a.hasAttribute(k)) return false;
      sel = "[" + k + '="' + CSS.escape(a.getAttribute(k)) + '"]' + (a.classList.contains("mk-text") ? ".mk-text" : "");
      return true;
    });
    box.innerHTML = html;
    const back = sel && (box.querySelector(sel) || box.querySelector(sel.replace("data-act=", "data-open-item=")));
    if (back) back.focus({ preventScroll: true });
  }

  /* the first public items load when that part of the page is near */
  let seer = null;
  function watchPub() {
    const el = $("mk-pub");
    if (seer) { seer.disconnect(); seer = null; }
    if (!el || pub.rows.length || pub.loading || pub.failed) return;
    if (!window.IntersectionObserver) { loadPub(false); return; }
    seer = new IntersectionObserver(function (list) {
      if (list.some(function (x) { return x.isIntersecting; })) { seer.disconnect(); seer = null; loadPub(false); }
    }, { root: $("mk-scroll"), rootMargin: "600px" });
    seer.observe(el);
  }

  function say(s) { $("mk-live").textContent = s; }

  function chips(box, list, cur, attr) {
    box.innerHTML = list.map(function (c) {
      return c === "|" ? '<span class="mk-sep" aria-hidden="true"></span>'
        : '<button type="button" class="mk-chip" ' + attr + '="' + c[0] + '" aria-pressed="' + (cur === c[0]) + '"><span>' + esc(t(c[1])) + "</span>" + (c[2] === undefined ? "" : '<span class="mk-n" data-no-i18n>' + num(c[2]) + "</span>") + "</button>";
    }).join("");
  }
  function paintChips() {
    chips($("mk-chips"), [["all", "All"]].concat(TYPES, ["|"], TOPICS), show, "data-show");
    const on = $("mk-chips").querySelector('[aria-pressed="true"]');
    if (on && on.scrollIntoView && show !== "all") $("mk-chips").scrollLeft = on.offsetLeft - 40;
    arrows();
  }
  function arrows() {
    const c = $("mk-chips"), max = c.scrollWidth - c.clientWidth;
    $("mk-prev").hidden = !(max > 4 && c.scrollLeft > 4);
    $("mk-next").hidden = !(max > 4 && c.scrollLeft < max - 4);
  }

  /* how many things you can add from here, on this device */
  function paintCount() {
    const own = items().filter(function (x) { return x.type !== "plugins" || desktopPlugins(); }).length;
    $("mk-search").placeholder = t("Search {n} items", { n: num(own + (pub.info ? pub.info.count : 0)) });
    const n = LM.connectors.list().length + LM.skills.list().length + (desktopPlugins() ? LM.plugins.list().length : 0);
    $("mk-installed-n").textContent = n ? num(n) : "";
    /* phones: what you have, as a button in the corner */
    const logos = LM.connectors.list().map(function (c) { return LM.brandIcons.mark(c.catalog_id || c.kind); }).filter(Boolean).slice(0, 3);
    $("mk-mine").innerHTML = (logos.length ? '<span class="mk-minis">' + logos.map(function (m) { return '<span class="mk-mini">' + m + "</span>"; }).join("") + "</span>" : "") +
      "<span>" + esc(t("Installed")) + "</span>" + (n ? '<span class="mk-n" data-no-i18n>' + num(n) + "</span>" : "");
  }

  /* ---------------- the moving rows of shortcuts ---------------- */

  let rails = [];
  function railItems() {
    const all = items();
    const topics = TOPICS.map(function (tp) {
      const minis = all.filter(function (x) { return x.topic === tp[0] && x.type === "connectors" && LM.brandIcons.mark(x.raw.key); }).slice(0, 3);
      return '<button type="button" class="mk-pill" data-show="' + tp[0] + '">' + ico(tp[0] === "search" ? "globe" : tp[0]) + "<span>" + esc(t(tp[1])) + "</span>" +
        (minis.length ? '<span class="mk-minis">' + minis.map(function (x) { return '<span class="mk-mini">' + LM.brandIcons.mark(x.raw.key) + "</span>"; }).join("") + "</span>" : "") + "</button>";
    });
    const things = all.filter(function (x) { return x.type === "connectors" ? LM.brandIcons.mark(x.raw.key) : x.type === "plugins"; }).map(function (x) {
      return '<button type="button" class="mk-pill" data-open-item="' + esc(x.key) + '">' + x.icon + "<span" + (x.type === "connectors" ? " data-no-i18n" : "") + ">" + esc(x.type === "connectors" ? x.name : t(x.name)) + "</span></button>";
    });
    return { topics: topics, things: things };
  }
  function shuffled(a) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const x = a[i]; a[i] = a[j]; a[j] = x; }
    return a;
  }
  /* three rows; a topic sits after every second or third app */
  function dealRails() {
    const p = railItems(), topics = shuffled(p.topics), things = shuffled(p.things).slice(0, 30);
    rails = [[], [], []];
    things.forEach(function (x, i) {
      rails[i % 3].push(x);
      if (i % 5 === 1 || i % 5 === 3) { const c = topics.pop(); if (c) rails[i % 3].push(c); }
    });
    topics.forEach(function (c, i) { rails[i % 3].push(c); });
  }
  function paintRails() {
    movers.forEach(function (m) { m.stop(); });
    /* the second copy fills the gap as a row loops: you can press it, but the
       keyboard and screen readers only meet the first */
    $("mk-rails").innerHTML = rails.map(function (r) {
      return '<div class="mk-rail"><div class="mk-track"><div class="mk-set">' + r.join("") + '</div><div class="mk-set" aria-hidden="true">' + r.join("").replace(/<button /g, '<button tabindex="-1" ') + "</div></div></div>";
    }).join("");
    movers = Array.from($("mk-rails").children).map(function (el, i) { return mover(el, 70 + i * 14, i === 1); });
  }

  /* One row that drifts by itself and follows a finger, a mouse or a
     trackpad. The drift is a browser animation, so it costs no script; a drag
     moves that animation's clock, and a flick runs on until it slows to the
     drift again. */
  let movers = [];
  function still() { return document.documentElement.classList.contains("no-animations") || !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches); }
  function mover(rail, secs, right) {
    const track = rail.firstElementChild, set = track.firstElementChild, D = secs * 1000;
    if (!track.animate) { rail.style.overflowX = "auto"; return { sync: function () {}, stop: function () {} }; }
    const ends = [{ transform: "translate3d(0,0,0)" }, { transform: "translate3d(-50%,0,0)" }];
    const anim = track.animate(right ? ends.slice().reverse() : ends, { duration: D, iterations: Infinity });
    let hover = false, keys = false, down = null, moved = false, v = 0, raf = 0;

    const width = function () { return set.offsetWidth || 1; };
    /* how far along the row is, in pixels from its start */
    const at = function () { const p = ((anim.currentTime || 0) % D) / D; return (right ? 1 - p : p) * width(); };
    function go(x) {
      const w = width(), p = (((x % w) + w) % w) / w;
      anim.currentTime = (right ? 1 - p : p) * D;
    }
    function sync() {
      if (down || raf || hover || keys || still() || $("mk-rails").classList.contains("is-paused")) anim.pause();
      else anim.play();
    }
    function settle() { cancelAnimationFrame(raf); raf = 0; v = 0; }
    /* v is in pixels a millisecond; it dies away the way a flicked list does */
    function fling() {
      let last = performance.now();
      const step = function (now) {
        const dt = Math.min(40, Math.max(0, now - last));
        last = now;
        go(at() + v * dt);
        v *= Math.exp(-dt / 420);
        if (Math.abs(v) < 0.03) { settle(); sync(); return; }
        raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
      sync();
    }

    rail.addEventListener("pointerdown", function (e) {
      if (e.button || !e.isPrimary) return;
      moved = Math.abs(v) > 0.15;              /* a touch that stops a flick isn't a press */
      settle();
      down = { id: e.pointerId, x: e.clientX, from: at(), trail: [[e.timeStamp, e.clientX]] };
      sync();
    });
    rail.addEventListener("pointermove", function (e) {
      if (!down || e.pointerId !== down.id) return;
      const dx = e.clientX - down.x;
      if (!down.drag) {
        if (Math.abs(dx) < 6) return;
        down.drag = moved = true;
        rail.classList.add("is-dragging");
        try { rail.setPointerCapture(e.pointerId); } catch (err) { /* the pointer is already gone */ }
      }
      go(down.from - dx);
      down.trail.push([e.timeStamp, e.clientX]);
      while (down.trail.length > 2 && e.timeStamp - down.trail[0][0] > 90) down.trail.shift();
    });
    function up(e) {
      if (!down || e.pointerId !== down.id) return;
      const d = down, a = d.trail[0], b = d.trail[d.trail.length - 1], held = e.timeStamp - b[0] > 80;
      down = null;
      rail.classList.remove("is-dragging");
      v = d.drag && !held && b[0] > a[0] ? Math.max(-4, Math.min(4, (a[1] - b[1]) / (b[0] - a[0]))) : 0;
      if (v && !still()) fling(); else { v = 0; sync(); }
    }
    ["pointerup", "pointercancel"].forEach(function (n) { rail.addEventListener(n, up); });
    /* letting go after a drag must not open what is under the finger */
    rail.addEventListener("click", function (e) { if (moved && e.detail) { e.stopPropagation(); e.preventDefault(); } moved = false; }, true);
    rail.addEventListener("dragstart", function (e) { e.preventDefault(); });
    rail.addEventListener("wheel", function (e) {
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      if (Math.abs(dx) <= Math.abs(e.shiftKey ? 0 : e.deltaY)) return;
      e.preventDefault();
      settle();
      go(at() + dx);
      sync();
    }, { passive: false });
    rail.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") { hover = true; sync(); } });
    rail.addEventListener("pointerleave", function () { hover = false; sync(); });
    /* the keyboard: stand still and bring the item into view */
    rail.addEventListener("focusin", function (e) {
      rail.scrollLeft = 0;
      if (!e.target.matches(":focus-visible")) return;
      keys = true;
      settle();
      const x = e.target.offsetLeft - set.offsetLeft, room = 64, view = rail.clientWidth, w = e.target.offsetWidth;
      const seen = at();
      if (x < seen + room || x + w > seen + view - room) go(Math.max(0, x - room));
      sync();
    });
    rail.addEventListener("focusout", function () { keys = false; sync(); });

    sync();
    return { sync: sync, stop: function () { settle(); anim.cancel(); } };
  }
  function setPaused(on) {
    $("mk-rails").classList.toggle("is-paused", on);
    movers.forEach(function (m) { m.sync(); });
    const b = $("mk-pause"), l = t(on ? "Play the moving rows" : "Pause the moving rows");
    b.setAttribute("aria-label", l); b.title = l;
    b.innerHTML = ico(on ? "play" : "pause");
    try { localStorage.setItem(K_PAUSE, on ? "1" : ""); } catch (e) { /* ignore */ }
  }

  /* ---------------- one item, opened ---------------- */

  let back = null;     /* what had the focus */
  function openDialog(html, form) {
    const over = $("mk-over");
    if (over.hidden) back = document.activeElement;
    $("mk-dialog-body").hidden = !!form;
    $("mk-dialog-form").hidden = !form;
    if (!form) $("mk-dialog-body").innerHTML = html;
    over.hidden = false;
    document.querySelector(".mk-panel").inert = true;
    const first = form ? $("mk-dialog-form").querySelector("input") : null;
    (first || $("mk-dialog")).focus();
    $("mk-dialog").scrollTop = 0;
  }
  function closeDialog() {
    const over = $("mk-over");
    if (over.hidden) return;
    over.hidden = true;
    document.querySelector(".mk-panel").inert = false;
    LM.connectors.closed();
    pending = null;
    /* pressed in a moving row's second copy: the first one is the real one */
    if (back && back.isConnected && back.closest('.mk-set[aria-hidden]')) back = back.closest(".mk-track").querySelectorAll(".mk-set:first-child > *")[Array.from(back.parentNode.children).indexOf(back)];
    if (back && back.isConnected) back.focus({ preventScroll: true });
    else if (back) { const k = back.getAttribute && (back.getAttribute("data-act") || back.getAttribute("data-open-item")); const n = k && document.querySelector('#mk-list [data-open-item="' + CSS.escape(k) + '"]'); if (n) n.focus({ preventScroll: true }); }
    back = null;
  }
  function dialogHtml(o) {
    return '<div class="mk-dh">' + o.icon + '<div><h2 id="mk-dialog-title"' + (o.raw ? " data-no-i18n" : "") + ">" + esc(o.title) + '</h2><p class="mk-meta">' + o.meta + "</p></div></div>" +
      (o.desc ? '<p class="mk-dd"' + (o.raw ? " data-no-i18n" : "") + ">" + esc(o.desc) + "</p>" : "") + (o.body || "") +
      '<div class="mk-da">' + o.actions + "</div>";
  }
  function facts(list) { return '<ul class="mk-facts">' + list.map(function (f) { return '<li class="' + (f[1] || "") + '">' + ico(f[1] === "is-warn" ? "warn" : "check") + "<span>" + f[0] + "</span></li>"; }).join("") + "</ul>"; }
  const btn = function (label, attr, cls) { return '<button type="button" class="btn ' + (cls || "") + '" ' + attr + ">" + esc(t(label)) + "</button>"; };

  function hostOf(url) { try { return new URL(url).hostname; } catch (e) { return ""; } }

  function openItem(key) {
    const x = item(key);
    if (!x) return;
    if (x.type === "connectors") {
      const c = x.raw, f = [];
      if (c.open) f.push([esc(t("Works right away, with no sign-in."))]);
      else if (c.app) f.push([esc(t("Needs an app of your own on their site first. Lumina opens the page and walks you through it."))]);
      else f.push([esc(t("You sign in on the service's own page. Lumina never sees your password."))]);
      f.push([esc(t(c.kind === "mcp" && !c.readOnly ? "Lumina only reads until you turn on “Allow actions”." : "Lumina can only read here, never change anything."))]);
      if (c.key === "classroom") f.push([esc(t("On a school account, your school decides which apps may connect. If Google says it's blocked, only the school's admin can allow it."))]);
      f.push([esc(t("Included with Pro and above."))]);
      openDialog(dialogHtml({
        icon: x.icon, title: x.name, raw: false, meta: esc(t("Connector")) + (c.url ? ' · <span data-no-i18n>' + esc(hostOf(c.url)) + "</span>" : ""),
        desc: x.desc, body: facts(f),
        actions: x.on ? btn("Manage", 'data-go-installed="connectors"', "btn-primary") : btn(c.app ? "Set up" : "Connect", 'data-act="' + esc(key) + '"', "btn-primary")
      }));
    } else if (x.type === "skills") {
      const s = x.raw, have = skillInstalled(s);
      openDialog(dialogHtml({
        icon: x.icon, title: x.name, meta: esc(t(s.by === "Lumina" ? "Skill by Lumina" : "Skill by Anthropic")), desc: x.desc,
        body: facts([[esc(t("Turn it on from the “+” menu in the message box, or type / and its name."))], [esc(t("Its instructions go to the model with each message while it's on. Nothing runs on your computer."))]]) +
          (s.prompt ? '<details class="mk-read"><summary>' + esc(t("Read the instructions")) + '</summary><p data-no-i18n>' + esc(s.prompt) + "</p></details>"
            : '<p class="mk-note"><a href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(t("Read the instructions on GitHub")) + "</a></p>"),
        actions: have ? btn("Remove", 'data-sk-remove="' + esc(have.id) + '"') : btn("Add", 'data-act="' + esc(key) + '"', "btn-primary")
      }));
    } else openPlugin(LM.plugins.get(x.raw.name) || x.raw, true);
  }

  /* ---- plugins: what it will do comes first, always ---- */

  let pending = null;   /* the plugin the open dialog would install */
  function openPlugin(p, listed) {
    const have = desktopPlugins() ? LM.plugins.get(p.name) : null;
    const fresh = have && !listed;          /* a file or link for one you already have: an update */
    pending = p;
    const perms = LM.plugins.permissions(p);
    const rules = p.rules.length ? '<details class="mk-read"><summary>' + esc(t("Safety rules")) + '</summary><ul class="mk-rules">' + p.rules.map(function (r) {
      return "<li><b>" + esc(t(r.action === "block" ? "Block" : "Ask first")) + '</b> <span data-no-i18n>' + esc(r.tool === "*" ? "any tool" : r.tool) + (r.match ? " <code>" + esc(r.match) + "</code>" : "") + (r.reason ? " · " + esc(r.reason) : "") + "</span></li>";
    }).join("") + "</ul></details>" : "";
    const from = [p.author ? t("By {name}", { name: p.author }) : "", p.version ? "v" + p.version : "", p.source && p.source !== "sample" ? p.source : ""].filter(Boolean).join(" · ");
    openDialog(dialogHtml({
      icon: pluginIcon(p), title: p.displayName || p.name, raw: p.source !== "sample", meta: esc(t("Plugin")) + ' · <span data-no-i18n>' + esc(from) + "</span>", desc: p.description,
      body: '<h3 class="mk-dsub">' + esc(t(have && !fresh ? "This plugin:" : "This plugin will:")) + '</h3><ul class="mk-facts">' + perms.map(function (x) {
        return '<li class="' + (x.level === "warn" ? "is-warn" : x.level === "muted" ? "is-muted" : "") + '">' + ico(x.level === "warn" ? "warn" : x.level === "muted" ? "close" : "check") + "<span>" + esc(x.text) + "</span></li>";
      }).join("") + "</ul>" + rules + (desktopPlugins() ? "" : '<p class="mk-note">' + esc(t("Plugins work in the Lumina desktop app.")) + "</p>"),
      actions: !desktopPlugins() ? '<a class="btn btn-primary" href="' + DOWNLOAD + '" target="_blank" rel="noopener">' + esc(t("Get the desktop app")) + "</a>"
        : have && !fresh ? btn("Remove", 'data-pl-remove="' + esc(p.name) + '"') + btn("Done", "data-dialog-close", "btn-primary")
        : btn("Cancel", "data-dialog-close", "btn-ghost") + btn(fresh ? "Update" : "Add", "data-pl-install", "btn-primary")
    }));
  }
  function installPending() {
    const p = pending;
    if (!p) return;
    try {
      LM.plugins.install(p);
      const name = p.displayName || p.name;
      LM.ui.toast(p.commands.length ? t("{name} added. Type /{cmd}: to use its commands.", { name: name, cmd: p.name })
        : p.panel ? t("{name} added. Its panel is beside your chat.", { name: name }) : t("{name} added.", { name: name }), "ok");
    } catch (err) { LM.ui.toast(err.message || "Couldn't install that.", "error"); return; }
    closeDialog();
  }

  /* ---- the public list: who runs it, before anything else ---- */

  function openPub(i) {
    const r = pub.rows.filter(function (x) { return x.i === i; })[0];
    if (!r) return;
    const on = LM.connectors.isConnected(r.url);
    openDialog(dialogHtml({
      icon: pubIcon(r), title: r.name, raw: true, meta: esc(t("Connector from the public list")), desc: r.desc,
      body: '<dl class="mk-who"><dt>' + esc(t("Run by")) + "</dt><dd data-no-i18n>" + esc(r.by) + "</dd><dt>" + esc(t("Address")) + "</dt><dd data-no-i18n>" + esc(r.url) + "</dd></dl>" +
        facts([
          [esc(t("Lumina hasn't checked this server. The registry only confirmed that its publisher owns {site}.", { site: r.by })), "is-warn"],
          [esc(t("What Lumina asks it can include words from your chat, and its answers can be wrong or try to mislead Lumina.")), "is-warn"],
          [esc(t("If a sign-in page opens, check its address before you type anything. Only connect an account you'd trust them with.")), "is-warn"],
          [esc(t("Lumina only uses the tools it calls read-only until you turn on “Allow actions”. You can disconnect it at any time."))]
        ]),
      actions: on ? btn("Manage", 'data-go-installed="connectors"', "btn-primary") : btn("Cancel", "data-dialog-close", "btn-ghost") + btn("Connect anyway", 'data-pub-connect="' + i + '"', "btn-primary")
    }));
  }

  /* ---------------- adding ---------------- */

  function act(key, b) {
    const x = item(key);
    if (!x) return;
    if (x.type === "connectors") { closeDialog(); LM.connectors.connect(x.raw.key, b); }
    else if (x.type === "skills") addSkill(x);
    else openItem(key);
  }
  async function addSkill(x) {
    const s = x.raw;
    if (busy[x.key]) return;
    busy[x.key] = true;
    paintList();
    try {
      const draft = s.url ? await LM.skills.fromUrl(s.url) : { name: s.label, description: s.desc, prompt: s.prompt };
      draft.source = s.url || "market:" + s.id;
      const made = LM.skills.add(draft);
      LM.ui.toast(t("{name} added. Type /{cmd} to use it.", { name: t(s.label), cmd: made.id }), "ok");
    } catch (err) { LM.ui.toast(err.message || "Couldn't install that.", "error"); }
    delete busy[x.key];
    closeDialog();
    changed();
  }

  /* ---------------- Installed ---------------- */

  function paintInstalled() {
    if (tab !== "installed") return;
    const st = LM.connectors.status(), conns = LM.connectors.list(), plugs = desktopPlugins() ? LM.plugins.list() : [], skills = LM.skills.list();
    chips($("mk-in-chips"), [["all", "All"], ["connectors", "Connectors", conns.length], ["plugins", "Plugins", plugs.length], ["skills", "Skills", skills.length]], inType, "data-in");
    ["connectors", "plugins", "skills"].forEach(function (k) { $("in-" + k).hidden = inType !== "all" && inType !== k; });

    const empty = function (title, text, action) { return '<div class="set-group mk-empty"><div class="info"><h3>' + esc(t(title)) + "</h3><p>" + esc(t(text)) + "</p></div>" + action + "</div>"; };
    let html = "<h2>" + esc(t("Connectors")) + "</h2>";
    if (st.loading) html += '<p class="section-desc" aria-busy="true">' + esc(t("Loading…")) + "</p>";
    else if (!st.enabled && LM.connectors.signedOut()) html += empty("Sign in to connect apps", "Connected apps belong to your Lumina account.", '<a class="btn btn-primary" href="login.html">' + esc(t("Sign in")) + "</a>");
    else if (!st.enabled) html += empty("Connectors aren't available", st.reason || "Connectors aren't turned on for this server yet.", "");
    else if (!conns.length) html += empty("Nothing connected yet", "Connect Google Workspace, Notion, GitHub and more, and Lumina can use them in chat.", btn("Find connectors", 'data-find="connectors"', "btn-primary"));
    else html += LM.connectors.connectedHtml();
    if (st.enabled) {
      html += '<h3 class="cn-sub">' + esc(t("Add your own")) + '</h3><div class="set-group"><div class="setting-row"><div class="info"><h3>' + esc(t("Any MCP server")) + "</h3><p>" + esc(t("Paste the address of a remote MCP server.")) + "</p></div>" +
        '<div class="setting-control">' + btn("Add", "data-custom") + "</div></div></div>" +
        '<p class="section-desc cn-note">' + esc(t("Lumina uses a connected app only when a question needs it, and tells you which one it used. GitHub and Google are read-only. Other apps only offer the tools they mark read-only until you turn on “Allow actions”; then Lumina can make changes there without asking each time.")) + "</p>";
    }
    swap($("in-connectors"), html);

    html = "<h2>" + esc(t("Plugins")) + "</h2>";
    if (!desktopPlugins()) html += empty("Plugins work in the Lumina desktop app", "They add commands, side panels, themes and safety rules.", '<a class="btn" href="' + DOWNLOAD + '" target="_blank" rel="noopener">' + esc(t("Get the desktop app")) + "</a>");
    else {
      html += plugs.length ? '<div class="set-group">' + plugs.map(pluginRow).join("") + "</div>" : empty("No plugins yet", "A plugin adds commands, side panels, themes or safety rules in one go.", btn("Find plugins", 'data-find="plugins"', "btn-primary"));
      html += '<h3 class="cn-sub">' + esc(t("Add your own")) + '</h3><div class="set-group"><div class="setting-row"><div class="info"><h3>' + esc(t("From a file")) + "</h3><p>" + esc(t("A Lumina plugin .json, or a Claude Code plugin .zip.")) + "</p></div>" +
        '<div class="setting-control"><button type="button" class="btn" data-pl-file' + (pBusy ? " disabled" : "") + ">" + esc(t("Choose file…")) + '</button><input type="file" id="pl-file" accept=".json,.zip,application/json,application/zip" hidden></div></div>' +
        '<div class="setting-row column"><div class="info"><h3>' + esc(t("From a link")) + '</h3></div><div class="sk-url"><input type="text" inputmode="url" id="pl-url" spellcheck="false" placeholder="https://" aria-label="' + esc(t("Link to a plugin")) + '" value="' + esc(pUrl) + '" autocomplete="off">' +
        '<button type="button" class="btn" data-pl-link' + (pBusy ? " disabled" : "") + ">" + esc(t(pBusy ? "Reading…" : "Fetch")) + "</button></div></div></div>" +
        '<p class="section-desc cn-note">' + esc(t("You see what a plugin can do before it's added. Its code never touches your files or your account; shell hooks, local servers and scripts in it are never run.")) + "</p>";
    }
    swap($("in-plugins"), html);
  }

  function pluginRow(p) {
    const on = p.enabled !== false, name = p.displayName || p.name;
    const cmds = on && p.commands.length ? '<p class="pl-cmds" data-no-i18n>' + p.commands.map(function (c) { return "<code>/" + esc(p.name) + ":" + esc(c.name) + "</code>"; }).join(" ") + "</p>" : "";
    const conns = p.connectors.length ? '<div class="pl-conns">' + p.connectors.map(function (c) {
      const id = c.id || c.url, done = LM.connectors.isConnected(id);
      return '<button type="button" class="mk-chip pl-conn' + (done ? " on" : "") + '" data-pl-connect="' + esc(id) + '" data-label="' + esc(c.label) + '"' + (done ? " disabled" : "") + ">" + (done ? ico("check") : "") + "<span>" + esc(t(done ? "{name} connected" : "Connect {name}", { name: c.label })) + "</span></button>";
    }).join("") + "</div>" : "";
    return '<div class="setting-row cn-row' + (on ? "" : " pl-off") + '">' + pluginIcon(p) + '<div class="info"><h3>' + esc(name) + "</h3><p>" + esc(p.description || "") + "</p>" + cmds + conns + "</div>" +
      '<div class="setting-control cn-ctl"><label class="switch"><input type="checkbox" data-pl-toggle="' + esc(p.name) + '"' + (on ? " checked" : "") + ' aria-label="' + esc(t("Use {name}", { name: name })) + '"><span class="track"></span></label>' +
      '<button type="button" class="btn btn-ghost" data-pl-info="' + esc(p.name) + '">' + esc(t("Details")) + '</button><button type="button" class="btn" data-pl-remove="' + esc(p.name) + '">' + esc(t("Remove")) + "</button></div></div>";
  }

  async function readPlugin(fn) {
    if (pBusy) return;
    pBusy = true;
    paintInstalled();
    let p = null;
    try { p = await fn(); } catch (err) { LM.ui.toast(err.message || "Couldn't read that plugin.", "error"); }
    pBusy = false;
    paintInstalled();
    if (p) openPlugin(p, false);
  }

  /* ---------------- tabs, filters, events ---------------- */

  function address() {
    const p = new URLSearchParams();
    if (tab === "installed") { p.set("tab", "installed"); if (inType !== "all") p.set("type", inType); }
    else { if (show !== "all") p.set("show", show); if (query.trim()) p.set("q", query.trim()); }
    const s = p.toString();
    history.replaceState(null, "", location.pathname + (s ? "?" + s : ""));
  }
  function setTab(name, focus) {
    tab = name === "installed" ? "installed" : "discover";
    ["discover", "installed"].forEach(function (k) {
      const b = $("mk-tab-" + k), on = k === tab;
      b.setAttribute("aria-selected", on ? "true" : "false");
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
      $("mk-" + k).hidden = !on;
    });
    document.querySelector(".mk-panel").classList.toggle("is-installed", tab === "installed");
    $("mk-scroll").scrollTop = 0;
    if (tab === "discover") { paintList(); arrows(); } else paintInstalled();
    address();
  }
  function setShow(id) {
    show = id;
    pubShown = PAGE;
    paintChips();
    if (tab !== "discover") setTab("discover");
    else paintList();
    const top = $("mk-list").offsetTop - 120;
    if ($("mk-scroll").scrollTop > top) $("mk-scroll").scrollTop = Math.max(0, document.querySelector(".mk-bar").offsetTop);
    address();
  }
  function changed() { cache = null; paintCount(); if (tab === "discover") paintList(); else paintInstalled(); }

  function onClick(e) {
    const q = function (a) { return e.target.closest("[" + a + "]"); };
    let b;
    if ((b = q("data-tab"))) return setTab(b.getAttribute("data-tab"));
    if ((b = q("data-show"))) return setShow(b.getAttribute("data-show"));
    if ((b = q("data-in"))) { inType = b.getAttribute("data-in"); paintInstalled(); const n = document.querySelector('[data-in="' + inType + '"]'); if (n) n.focus(); return address(); }
    if ((b = q("data-find"))) return setShow(b.getAttribute("data-find"));
    if (q("data-own")) { query = ""; $("mk-search").value = ""; return setTab("installed"); }
    if (q("data-more")) { pubShown += PAGE; loadPub(!!query.trim()); return paintList(); }
    if (q("data-retry")) { pub.failed = false; loadPub(!!query.trim()); return paintList(); }
    if (q("data-dialog-close")) return closeDialog();
    if ((b = q("data-act"))) return act(b.getAttribute("data-act"), b);
    if ((b = q("data-open-item"))) return openItem(b.getAttribute("data-open-item"));
    if ((b = q("data-open-pub"))) return openPub(+b.getAttribute("data-open-pub"));
    if ((b = q("data-pub-connect"))) {
      const r = pub.rows.filter(function (x) { return x.i === +b.getAttribute("data-pub-connect"); })[0];
      closeDialog();
      if (r) LM.connectors.connectUrl(r.url, r.name.slice(0, 60));
      return;
    }
    if ((b = q("data-go-installed"))) { closeDialog(); inType = b.getAttribute("data-go-installed"); return setTab("installed", true); }
    if (q("data-custom")) return LM.connectors.openForm("custom");
    if ((b = q("data-sk-remove"))) {
      const id = b.getAttribute("data-sk-remove");
      if (LM.storage.getSettings().ai.skill === id) LM.storage.updateSection("ai", { skill: "" });
      LM.skills.remove(id);
      LM.ui.toast("Skill removed.", "ok");
      return closeDialog();
    }
    if (q("data-pl-install")) return installPending();
    if ((b = q("data-pl-info"))) { const p = LM.plugins.get(b.getAttribute("data-pl-info")); return p && openPlugin(p, true); }
    if ((b = q("data-pl-remove"))) {
      const name = b.getAttribute("data-pl-remove"), p = LM.plugins.get(name);
      closeDialog();
      return LM.ui.modal.confirm({ title: t("Remove {name}?", { name: p ? p.displayName || p.name : name }), body: "Its skills, commands, theme, panel and notes go with it. Connectors you signed in to stay connected.", confirmLabel: "Remove", danger: true })
        .then(function (ok) { if (ok) LM.plugins.remove(name); });
    }
    if ((b = q("data-pl-connect"))) {
      const id = b.getAttribute("data-pl-connect");
      return /^https:/.test(id) ? LM.connectors.connectUrl(id, b.getAttribute("data-label"), b) : LM.connectors.connect(id, b);
    }
    if (q("data-pl-file")) return $("pl-file").click();
    if (q("data-pl-link")) {
      if (!pUrl.trim()) return LM.ui.toast("Paste a link first.", "warn");
      return readPlugin(function () { return LM.plugins.fromUrl(pUrl); });
    }
  }

  function onKey(e) {
    const over = $("mk-over");
    if (!over.hidden) {
      const modal = document.querySelector("#lumina-modal-root .modal-backdrop");
      if (modal && !modal.hidden) return;                  /* a question on top closes first */
      if (e.key === "Escape") { e.preventDefault(); closeDialog(); }
      if (e.key === "Tab") {
        const f = Array.from($("mk-dialog").querySelectorAll("a[href],button:not([disabled]),input,textarea,summary")).filter(function (x) { return x.offsetParent; });
        if (!f.length) return;
        const a = document.activeElement, last = f[f.length - 1];
        if (e.shiftKey && (a === f[0] || a === $("mk-dialog"))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && a === last) { e.preventDefault(); f[0].focus(); }
      }
      return;
    }
    if (e.target.getAttribute && e.target.getAttribute("role") === "tab" && /^Arrow(Left|Right)$/.test(e.key)) { e.preventDefault(); setTab(tab === "discover" ? "installed" : "discover", true); }
    else if ((e.key === "/" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")) && !/^(INPUT|TEXTAREA)$/.test(e.target.nodeName)) { e.preventDefault(); $("mk-search").focus(); $("mk-search").select(); }
    else if (e.key === "Escape" && e.target === $("mk-search") && query) { e.preventDefault(); $("mk-search").value = ""; onSearch(); }
  }

  let typing = 0;
  function onSearch() {
    /* a new search looks through everything; filters can narrow it after */
    if (!query.trim() && $("mk-search").value.trim() && show !== "all") { show = "all"; paintChips(); }
    query = $("mk-search").value;
    pubShown = PAGE;
    if (tab !== "discover") setTab("discover");
    document.querySelector(".mk-panel").classList.toggle("is-searching", !!query.trim());
    if (!query.trim()) say("");
    clearTimeout(typing);
    typing = setTimeout(function () {
      paintList();
      address();
      if (query.trim().length > 1) loadPub(true);
    }, 90);
  }

  function init() {
    const p = new URLSearchParams(location.search);
    const valid = function (id) { return id && (TYPES.concat(TOPICS)).some(function (x) { return x[0] === id; }) ? id : "all"; };
    show = valid(p.get("show"));
    inType = /^(connectors|skills|plugins)$/.test(p.get("type") || "") ? p.get("type") : "all";
    query = (p.get("q") || "").slice(0, 100);
    $("mk-search").value = query;

    /* Close goes back to where you came from inside Lumina */
    try { const r = new URL(document.referrer); if (r.origin === location.origin && /settings\.html$/.test(r.pathname)) $("mk-close").href = "settings.html"; } catch (e) { /* opened directly */ }

    LM.connectors.mount({ el: $("mk-dialog-form"), show: function () { openDialog("", true); }, hide: closeDialog });
    LM.connectors.bind($("in-connectors"));
    LM.skillsSettings.init($("skills-root"));
    LM.connectors.onChange(changed);
    LM.skills.onChange(changed);
    LM.plugins.onChange(changed);

    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    $("mk-over").addEventListener("mousedown", function (e) { if (e.target === $("mk-over")) closeDialog(); });
    $("mk-search").addEventListener("input", onSearch);
    document.addEventListener("input", function (e) { if (e.target.id === "pl-url") pUrl = e.target.value; });
    document.addEventListener("change", function (e) {
      const tg = e.target.closest("[data-pl-toggle]");
      if (tg) return LM.plugins.setEnabled(tg.getAttribute("data-pl-toggle"), tg.checked);
      if (e.target.id === "pl-file" && e.target.files && e.target.files[0]) {
        const f = e.target.files[0];
        e.target.value = "";
        readPlugin(function () { return LM.plugins.fromFile(f); });
      }
    });

    const c = $("mk-chips");
    c.addEventListener("scroll", arrows, { passive: true });
    window.addEventListener("resize", arrows);
    $("mk-prev").addEventListener("click", function () { c.scrollBy({ left: -c.clientWidth * 0.7, behavior: "smooth" }); });
    $("mk-next").addEventListener("click", function () { c.scrollBy({ left: c.clientWidth * 0.7, behavior: "smooth" }); });
    $("mk-pause").addEventListener("click", function () { setPaused(!$("mk-rails").classList.contains("is-paused")); });
    $("mk-shuffle").addEventListener("click", function () { dealRails(); paintRails(); });

    if (window.matchMedia) {
      matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", function () { movers.forEach(function (m) { m.sync(); }); });
      /* phones have a title of their own, with the rows' two buttons beside it */
      const phone = matchMedia("(max-width: 640px)");
      const lay = function () { (phone.matches ? $("mk-title") : document.querySelector(".mk-bar")).appendChild($("mk-ctl")); arrows(); };
      phone.addEventListener("change", lay);
      lay();
    }
    /* phones have the search at the bottom: while the keyboard is up, the page
       is just the part of the screen above it (iOS pans the page instead of
       shrinking it, which would push the first results out of sight) */
    const vv = window.visualViewport;
    if (vv) {
      const fit = function () {
        const el = document.querySelector(".mk-panel"), up = document.activeElement === $("mk-search") && window.innerWidth <= 640 && Math.abs(vv.scale - 1) < 0.01 && window.innerHeight - vv.height > 120;
        el.classList.toggle("has-keyboard", up);
        el.style.height = up ? Math.round(vv.height) + "px" : "";
        el.style.top = up ? Math.round(vv.offsetTop) + "px" : "";
      };
      vv.addEventListener("resize", fit);
      vv.addEventListener("scroll", fit);
      $("mk-search").addEventListener("blur", fit);
    }

    function start() {
      cache = null;
      dealRails(); paintRails();
      let paused = false;
      try { paused = localStorage.getItem(K_PAUSE) === "1"; } catch (e) { /* ignore */ }
      setPaused(paused);
      paintChips();
      paintCount();
      document.querySelector(".mk-panel").classList.toggle("is-searching", !!query.trim());
      setTab(p.get("tab") === "installed" ? "installed" : "discover");
    }
    start();
    /* the language pack arrives a moment later */
    document.addEventListener("lumina:i18n", function () { cache = null; dealRails(); paintRails(); paintChips(); changed(); });
    pubInfo().then(function () { if (query.trim().length > 1) loadPub(true); else if (tab === "discover") watchPub(); });
  }

  LM.marketPage = { init: init, setTab: setTab, setShow: setShow, TOPICS: TOPICS, _score: score, _pubHtml: pubHtml };
})();
