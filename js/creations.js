/* Lumina AI — Creations (desktop app only): everything Lumina made for
   you in one place, like artifacts. Nothing new is stored for it, the
   same as the iOS app: pages, code and documents are read out of
   Lumina's replies in your chats and Lumina Code sessions, and images come
   from the Images library on this computer (js/images.js, shown here under
   the Images chip). Delete the chat and its creations go too.
   The rules for what counts match ios/Lumina/Core/Creations.swift. */
(function () {
  "use strict";
  const LM = (window.LM = window.LM || {});
  const ui = LM.ui;
  const DESKTOP = !!(window.luminaDesktop && window.__TAURI_INTERNALS__);

  const MIN_CODE_LINES = 6;    /* shorter code is an example in an answer */
  const MIN_DOC_WORDS = 180;   /* a long reply with headings reads as a document */

  const FILTERS = [
    { id: "all", label: "All" },
    { id: "page", label: "Pages" },
    { id: "code", label: "Code" },
    { id: "document", label: "Documents" },
    { id: "image", label: "Images" }
  ];
  const ICON = { page: "i-globe", code: "i-terminal", document: "i-file", image: "i-image" };
  const LANGS = { js: "JavaScript", javascript: "JavaScript", jsx: "JSX", ts: "TypeScript", typescript: "TypeScript",
    tsx: "TSX", py: "Python", python: "Python", swift: "Swift", rust: "Rust", rs: "Rust", go: "Go", java: "Java",
    kotlin: "Kotlin", c: "C", cpp: "C++", "c++": "C++", cs: "C#", csharp: "C#", rb: "Ruby", ruby: "Ruby",
    php: "PHP", css: "CSS", scss: "SCSS", sql: "SQL", sh: "Shell", bash: "Bash", zsh: "Shell", json: "JSON",
    yaml: "YAML", yml: "YAML", lua: "Lua", luau: "Luau", md: "Markdown", markdown: "Markdown", xml: "XML", dart: "Dart" };
  const EXT = { javascript: "js", typescript: "ts", python: "py", rust: "rs", ruby: "rb", csharp: "cs", "c++": "cpp",
    bash: "sh", shell: "sh", zsh: "sh", markdown: "md", yaml: "yml", kotlin: "kt" };

  let root = null;
  let filter = "all";
  let items = [];
  let imagesEl = null;

  /* ---------------- reading creations out of replies ---------------- */

  function esc(s) { return ui.escapeHtml(String(s == null ? "" : s)); }

  /* split a reply into fenced code blocks and the prose between them */
  function blocks(md) {
    const out = [];
    const re = /(^|\n)(```|~~~)([^\n`]*)\n([\s\S]*?)\n\2[ \t]*(?=\n|$)/g;
    let last = 0, m;
    while ((m = re.exec(md))) {
      const start = m.index + m[1].length;
      if (start > last) out.push({ type: "text", text: md.slice(last, start) });
      out.push({ type: "code", lang: (m[3] || "").trim().split(/\s+/)[0], code: m[4] });
      last = re.lastIndex;
    }
    if (last < md.length) out.push({ type: "text", text: md.slice(last) });
    return out;
  }

  function isPage(lang, code) {
    const l = (lang || "").toLowerCase();
    if (l === "html" || l === "htm" || l === "svg") return true;
    const head = code.slice(0, 400).toLowerCase();
    return head.indexOf("<!doctype html") >= 0 || head.indexOf("<html") >= 0;
  }

  function htmlTitle(html) {
    const m = /<title>([\s\S]*?)<\/title>/i.exec(html);
    const t = m ? m[1].trim() : "";
    return t || null;
  }

  function langName(l) {
    const k = (l || "").toLowerCase();
    if (LANGS[k]) return LANGS[k];
    return k ? k.charAt(0).toUpperCase() + k.slice(1) : "Code";
  }

  function convTitle(c) { return (c.title || "").trim() || "Untitled"; }

  function collect(conv, source, out) {
    (conv.messages || []).forEach(function (m) {
      if (m.role !== "assistant" || m.hidden || m.streaming || !m.content) return;
      const date = m.createdAt || conv.updatedAt || 0;
      const prose = [];
      let n = 0;
      blocks(m.content).forEach(function (b) {
        if (b.type === "text") { prose.push(b.text); return; }
        n += 1;
        const text = b.code.replace(/^\n+|\n+$/g, "");
        const lines = text.split("\n").length;
        const base = { id: (m.id || conv.id + "-" + date) + "-" + n, date: date, source: source, body: text };
        if (isPage(b.lang, text)) {
          if (lines < 3) return;
          out.push(Object.assign(base, { kind: "page", title: htmlTitle(text) || convTitle(conv),
            detail: "Page · " + lines + " lines", lang: b.lang || "html" }));
        } else if (lines >= MIN_CODE_LINES) {
          out.push(Object.assign(base, { kind: "code", title: convTitle(conv),
            detail: langName(b.lang) + " · " + lines + " lines", lang: b.lang }));
        }
      });
      const text = prose.join("\n");
      const heads = text.split("\n").filter(function (l) { return /^\s{0,3}#{1,4}\s+\S/.test(l); });
      if (heads.length < 2) return;
      const words = text.split(/[ \n]+/).filter(Boolean).length;
      if (words < MIN_DOC_WORDS) return;
      const first = heads[0].replace(/^\s*#+\s*/, "").replace(/\*/g, "").trim();
      out.push({ id: (m.id || conv.id + "-" + date) + "-doc", kind: "document", title: first || convTitle(conv),
        detail: "Document · " + words + " words", date: date, source: source, body: m.content });
    });
  }

  async function build() {
    const out = [];
    (LM.storage.listConversations() || []).forEach(function (c) {
      const full = LM.storage.getConversation(c.id) || c;
      collect(full, { type: "chat", id: c.id }, out);
    });
    if (LM.code && LM.code.sessions) {
      LM.code.sessions.list().forEach(function (s) { collect(s, { type: "code", id: s.id }, out); });
    }
    const imgs = LM.images && LM.images.list ? await LM.images.list() : [];
    imgs.forEach(function (i) {
      out.push({ id: "img-" + i.id, kind: "image", imageId: i.id, blob: i.blob, title: i.prompt || "Image",
        detail: i.aspect || "", date: i.created || 0, source: { type: "images" } });
    });
    return out.sort(function (a, b) { return b.date - a.date; });
  }

  /* ---------------- rendering ---------------- */

  const urls = [];
  function blobUrl(blob) { const u = URL.createObjectURL(blob); urls.push(u); return u; }
  function dropUrls() { while (urls.length) URL.revokeObjectURL(urls.pop()); }

  /* the page's first colour that isn't near white or near black, as its accent */
  function firstColor(html) {
    const re = /#([0-9a-fA-F]{6})\b/g;
    let m, n = 0;
    while ((m = re.exec(html)) && n++ < 40) {
      const v = parseInt(m[1], 16), r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
      const lum = (r * 299 + g * 587 + b * 114) / 1000;
      if (lum >= 60 && lum <= 235) return "#" + m[1];
    }
    return null;
  }
  function headline(html) {
    const m = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
    const t = m ? m[1].replace(/<[^>]+>/g, "").trim() : "";
    return t || null;
  }
  function plain(md) {
    return md.replace(/```[\s\S]*?```/g, "").replace(/[#*_`>]+/g, "").replace(/\n{2,}/g, "\n").trim();
  }

  function preview(it) {
    if (it.kind === "image") return '<img class="cr-img" alt="" src="' + blobUrl(it.blob) + '">';
    if (it.kind === "page") {
      const c = firstColor(it.body);
      const style = c ? ' style="--cr-accent:' + c + '"' : "";
      return '<div class="cr-page"' + style + '><div class="cr-dots"><i></i><i></i><i></i></div>' +
        '<div class="cr-page-body"><span class="cr-bar"></span><b>' + esc(headline(it.body) || it.title) + "</b>" +
        '<span class="cr-line"></span><span class="cr-line short"></span><span class="cr-btn"></span></div></div>';
    }
    if (it.kind === "code") return '<pre class="cr-code">' + esc(it.body.split("\n").slice(0, 9).join("\n")) + "</pre>";
    return '<div class="cr-doc">' + esc(plain(it.body).slice(0, 600)) + "</div>";
  }

  function card(it) {
    return '<button type="button" class="cr-card" data-id="' + esc(it.id) + '">' +
      '<div class="cr-preview">' + preview(it) + "</div>" +
      '<div class="cr-meta"><div class="cr-title">' + esc(it.title) + "</div>" +
      '<div class="cr-detail"><svg class="icon"><use href="#' + ICON[it.kind] + '"/></svg>' +
      esc(it.kind === "image" ? ui.timeAgo(it.date) : it.detail) +
      "</div></div></button>";
  }

  function chips() {
    const imagesLocked = LM.account && !LM.account.canSpace("images");
    return FILTERS.map(function (f) {
      const badge = f.id === "image" && imagesLocked
        ? ' <span class="cr-chip-badge">' + esc(LM.plans.PLANS[LM.plans.cheapestFor("space", "images")].label) + "</span>" : "";
      return '<button type="button" class="cr-chip' + (f.id === filter ? " on" : "") + '" data-f="' + f.id +
        '" aria-pressed="' + (f.id === filter) + '">' + f.label + badge + "</button>";
    }).join("");
  }

  const EMPTY = { all: "Nothing here yet", page: "No pages yet", code: "No code yet", document: "No documents yet" };

  function render() {
    if (!root) return;
    root.querySelector(".cr-chips").innerHTML = chips();
    const grid = root.querySelector(".cr-body");
    const showImages = filter === "image";
    grid.hidden = showImages;
    if (imagesEl) imagesEl.hidden = !showImages;
    if (showImages) return;
    dropUrls();
    const shown = filter === "all" ? items : items.filter(function (i) { return i.kind === filter; });
    if (!shown.length) {
      grid.innerHTML = '<div class="cr-empty"><svg class="icon"><use href="#i-layers"/></svg><h2>' + EMPTY[filter] +
        "</h2><p>Ask Lumina for a web page, a script or a write-up, and it shows up here, ready to open, copy or save.</p>" +
        '<button type="button" class="btn btn-primary" data-act="chat">Start a chat</button></div>';
      return;
    }
    grid.innerHTML = '<div class="cr-grid">' + shown.map(card).join("") + "</div>" +
      '<p class="cr-foot">Pages, code and documents come from Lumina\'s replies in your chats. Delete the chat and they go too.</p>';
  }

  async function refresh() {
    try { items = await build(); } catch (e) { items = []; }
    render();
  }

  /* ---------------- detail ---------------- */

  let dlg = null, current = null;

  function fileName(it) {
    const slug = (it.title || "creation").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "creation";
    if (it.kind === "page") return slug + ".html";
    if (it.kind === "document") return slug + ".md";
    const l = (it.lang || "").toLowerCase();
    return slug + "." + (EXT[l] || l || "txt");
  }

  function openDetail(it) {
    current = it;
    if (!dlg) {
      dlg = document.createElement("dialog");
      dlg.className = "cr-dialog";
      document.body.appendChild(dlg);
      dlg.addEventListener("click", function (e) {
        if (e.target === dlg) { dlg.close(); return; }
        const b = e.target.closest("[data-d]");
        if (b) act(b.dataset.d, b);
      });
      dlg.addEventListener("close", function () { const f = dlg.querySelector("iframe"); if (f) f.remove(); });
    }
    const session = current.source.type === "code";
    dlg.innerHTML =
      '<div class="cr-d-head">' +
        '<button type="button" class="icon-btn" data-d="close" aria-label="Close"><svg class="icon"><use href="#i-close"/></svg></button>' +
        '<div class="cr-d-title">' + esc(it.title) + "</div>" +
        (it.kind === "page" ? '<div class="cr-seg" role="group"><button type="button" class="on" data-d="preview">Preview</button><button type="button" data-d="code">Code</button></div>' : "") +
        '<div class="cr-d-actions">' +
          '<button type="button" class="btn" data-d="copy">Copy</button>' +
          '<button type="button" class="btn" data-d="save">Save as file</button>' +
          '<button type="button" class="btn" data-d="source">' + (session ? "Open session" : "Open chat") + "</button>" +
        "</div>" +
      "</div>" +
      '<div class="cr-d-body"></div>';
    show(it.kind === "page" ? "preview" : "code");
    dlg.showModal();
  }

  function show(mode) {
    const body = dlg.querySelector(".cr-d-body");
    dlg.querySelectorAll(".cr-seg button").forEach(function (b) { b.classList.toggle("on", b.dataset.d === mode); });
    if (current.kind === "page" && mode === "preview") {
      /* sandboxed without allow-same-origin: the page can run its own
         scripts but can't reach Lumina, your chats or your sign-in */
      body.innerHTML = '<iframe class="cr-frame" sandbox="allow-scripts allow-forms allow-modals" referrerpolicy="no-referrer" title="' + esc(current.title) + '"></iframe>';
      body.querySelector("iframe").srcdoc = current.body;
    } else if (current.kind === "document") {
      body.innerHTML = '<div class="cr-md msg-content">' + LM.markdown.render(current.body) + "</div>";
    } else {
      body.innerHTML = '<pre class="cr-d-code"><code>' + LM.markdown.highlight(current.body, current.lang) + "</code></pre>";
    }
  }

  async function act(what, btn) {
    if (what === "close") { dlg.close(); return; }
    if (what === "preview" || what === "code") { show(what); return; }
    if (what === "copy") {
      await ui.copyText(current.body);
      btn.textContent = "Copied";
      setTimeout(function () { btn.textContent = "Copy"; }, 1400);
      return;
    }
    if (what === "save") {
      const type = current.kind === "page" ? "text/html" : current.kind === "document" ? "text/markdown" : "text/plain";
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([current.body], { type: type + ";charset=utf-8" }));
      a.download = fileName(current);
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      return;
    }
    if (what === "source") {
      const src = current.source;
      dlg.close();
      if (src.type === "code" && LM.code && LM.code.sessions) {
        LM.app.switchView("code");
        LM.code.sessions.open(src.id);
      } else if (src.type === "chat") {
        LM.app.switchView("chat");
        LM.chat.openConversation(src.id);
      }
    }
  }

  /* ---------------- view ---------------- */

  function onVisible() {
    refresh();
    if (filter === "image" && LM.images) LM.images.onVisible();
  }
  function onHidden() {
    if (dlg && dlg.open) dlg.close();
    if (LM.images) LM.images.onHidden();
  }

  function init() {
    if (!DESKTOP || !LM.app || !LM.app.registerView) return;
    root = document.createElement("div");
    root.id = "view-creations";
    root.className = "view-creations";
    root.hidden = true;
    root.innerHTML =
      '<div class="cr-top"><div class="cr-head"><h1>Creations</h1>' +
      "<p>Pages, code, documents and images Lumina made for you.</p></div>" +
      '<div class="cr-chips" role="toolbar" aria-label="Show"></div></div>' +
      '<div class="cr-body"></div>';
    document.querySelector("main.main").insertBefore(root, document.getElementById("tabbar"));
    imagesEl = LM.images && LM.images.init ? LM.images.init({ embed: true }) : null;
    if (imagesEl) { imagesEl.hidden = true; root.appendChild(imagesEl); }
    LM.app.registerView("creations", { label: "Creations", hint: "Pages, code, documents and images Lumina made", icon: "i-layers",
      free: true, el: root, onVisible: onVisible, onHidden: onHidden });

    const actions = document.querySelector(".side-actions");
    if (actions && !document.getElementById("creations-btn")) {
      const b = document.createElement("button");
      b.id = "creations-btn";
      b.className = "side-item";
      b.type = "button";
      b.innerHTML = '<svg class="icon"><use href="#i-layers"/></svg> Creations';
      b.addEventListener("click", function () { LM.app.switchView("creations"); LM.app.closeDrawer(); });
      actions.appendChild(b);
    }

    root.addEventListener("click", function (e) {
      const chip = e.target.closest(".cr-chip");
      if (chip) {
        const was = filter;
        filter = chip.dataset.f;
        render();
        if (filter === "image" && was !== "image" && LM.images) LM.images.onVisible();
        if (filter !== "image" && was === "image" && LM.images) LM.images.onHidden();
        return;
      }
      if (e.target.closest('[data-act="chat"]')) { LM.app.switchView("chat"); LM.chat.newChat(); return; }
      const c = e.target.closest(".cr-card");
      if (!c) return;
      const it = items.find(function (i) { return i.id === c.dataset.id; });
      if (!it) return;
      if (it.kind === "image") {
        filter = "image";
        render();
        LM.images.onVisible();
        LM.images.open(it.imageId);
      } else {
        openDetail(it);
      }
    });
    document.addEventListener("lumina:plan", render);
    render();
  }

  LM.creations = { init: init, refresh: refresh, _build: build };
})();
