/* Lumina AI — attachments: images and PDFs in the chat composer.

   - Images are decoded and downscaled in the browser (long side ≤ 1536px,
     JPEG) so a phone photo fits the backend's request-size limit. They are
     sent as OpenAI-style image_url parts; the backend routes any request
     carrying an image to a vision model.
   - PDFs are read in the browser with pdf.js (loaded on first use). Only the
     extracted text is sent. Scanned PDFs with no text layer are rejected
     with a clear message instead of being sent empty.
   - Full-size payloads (image data URLs, PDF text) live in IndexedDB keyed
     by attachment id; conversations in localStorage only keep a small
     thumbnail and metadata, so history doesn't blow the storage quota. */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const LIMITS = {
    maxFiles: 6,
    maxImages: 4,
    imageSide: 1536,
    thumbSide: 320,
    maxImageInput: 25 * 1024 * 1024,
    maxPdfInput: 30 * 1024 * 1024,
    maxPdfPages: 80,
    maxPdfChars: 60000,
    maxTextInput: 2 * 1024 * 1024,
    maxTextChars: 60000,
    /* JSON request budget for attachments; Vercel caps bodies at ~4.5 MB */
    budget: 3.6 * 1024 * 1024
  };

  const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.min.mjs";
  const PDFJS_WORKER = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.mjs";

  /* ================= IndexedDB blob store ================= */

  const DB_NAME = "lumina-files";
  const STORE = "files";
  let dbPromise = null;

  function db() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!("indexedDB" in window)) { reject(new Error("no indexedDB")); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore(STORE); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    dbPromise.catch(function () { dbPromise = null; });
    return dbPromise;
  }

  function idb(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (resolve, reject) {
        const tx = d.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = function () { resolve(req && req.result); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error); };
      });
    });
  }

  const files = {
    put: function (id, value) { return idb("readwrite", function (s) { return s.put(value, id); }); },
    get: function (id) {
      return idb("readonly", function (s) { return s.get(id); }).catch(function () { return null; });
    },
    remove: function (ids) {
      if (!ids || !ids.length) return Promise.resolve();
      return idb("readwrite", function (s) { ids.forEach(function (id) { s.delete(id); }); })
        .catch(function () { /* best effort */ });
    }
  };

  /* ================= helpers ================= */

  function uid() { return LM.ui ? LM.ui.uid() : "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  function fmtBytes(n) {
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return Math.round(n / 1024) + " KB";
    return (n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0) + " MB";
  }

  function isPdf(file) {
    return file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
  }

  function isImage(file) {
    return /^image\//.test(file.type) || /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i.test(file.name || "");
  }

  const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|cfg|conf|env\.example|log|html?|css|scss|less|js|mjs|cjs|jsx|ts|tsx|vue|svelte|py|rb|php|java|kt|kts|swift|go|rs|c|h|cc|cpp|hpp|cs|m|mm|scala|sh|bash|zsh|ps1|bat|sql|graphql|gql|proto|r|lua|pl|dart|ex|exs|erl|hs|clj|gradle|dockerfile|makefile|gitignore|tex|srt|vtt)$/i;

  function isText(file) {
    return /^text\//.test(file.type) || /json|xml|javascript|typescript|x-sh|x-python|yaml|toml/.test(file.type) ||
      TEXT_EXT.test(file.name || "") || /^(dockerfile|makefile|readme|license)$/i.test(file.name || "");
  }

  function langOf(name) {
    const m = /\.([a-z0-9]+)$/i.exec(name || "");
    return m ? m[1].toLowerCase() : "";
  }

  async function readText(item, file) {
    if (file.size > LIMITS.maxTextInput) {
      throw new Error("This file is over " + fmtBytes(LIMITS.maxTextInput) + ". Paste the part you need instead.");
    }
    const text = await file.text();
    if (/\u0000/.test(text.slice(0, 4096))) throw new Error("This looks like a binary file, not text.");
    item.truncated = text.length > LIMITS.maxTextChars;
    item.payload = text.slice(0, LIMITS.maxTextChars);
    item.lines = text.split("\n").length;
    item.bytes = item.payload.length;
  }

  async function decodeImage(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file, { imageOrientation: "from-image" }); }
      catch (e) { /* fall through to <img> (e.g. Safari + HEIC) */ }
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.decoding = "async";
      img.src = url;
      await img.decode();
      return img;
    } finally {
      setTimeout(function () { URL.revokeObjectURL(url); }, 0);
    }
  }

  function drawScaled(src, maxSide, quality) {
    const w0 = src.width || src.naturalWidth;
    const h0 = src.height || src.naturalHeight;
    const scale = Math.min(1, maxSide / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * scale));
    const h = Math.max(1, Math.round(h0 * scale));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; /* transparent PNGs become white, not black, as JPEG */
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(src, 0, 0, w, h);
    return { url: c.toDataURL("image/jpeg", quality), w: w, h: h };
  }

  async function readImage(item, file) {
    if (file.size > LIMITS.maxImageInput) {
      throw new Error("This image is over " + fmtBytes(LIMITS.maxImageInput) + ". Try a smaller one.");
    }
    let bmp;
    try { bmp = await decodeImage(file); }
    catch (e) { throw new Error("Your browser can't open this image format. Try JPG, PNG or WebP."); }
    let full = drawScaled(bmp, LIMITS.imageSide, 0.85);
    if (full.url.length > 1.4 * 1024 * 1024) full = drawScaled(bmp, 1280, 0.75);
    const thumb = drawScaled(bmp, LIMITS.thumbSide, 0.72);
    if (bmp.close) bmp.close();
    item.payload = full.url;
    item.thumb = thumb.url;
    item.w = full.w; item.h = full.h;
    item.bytes = full.url.length;
  }

  let pdfjsPromise = null;
  function loadPdfjs() {
    if (!pdfjsPromise) {
      pdfjsPromise = import(PDFJS).then(function (mod) {
        mod.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
        return mod;
      });
      pdfjsPromise.catch(function () { pdfjsPromise = null; });
    }
    return pdfjsPromise;
  }

  async function readPdf(item, file) {
    if (file.size > LIMITS.maxPdfInput) {
      throw new Error("This PDF is over " + fmtBytes(LIMITS.maxPdfInput) + ". Try a smaller one.");
    }
    let pdfjs;
    try { pdfjs = await loadPdfjs(); }
    catch (e) { throw new Error("Couldn't load the PDF reader. Check your connection and try again."); }

    let doc;
    try { doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise; }
    catch (e) {
      throw new Error(/password/i.test(String(e && e.name)) ? "This PDF is password-protected." : "This PDF looks damaged and can't be opened.");
    }

    const pages = doc.numPages;
    const readPages = Math.min(pages, LIMITS.maxPdfPages);
    let text = "";
    for (let i = 1; i <= readPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      let line = "";
      tc.items.forEach(function (it) { line += it.str + (it.hasEOL ? "\n" : " "); });
      text += "\n\n--- Page " + i + " ---\n" + line.replace(/[ \t]+/g, " ").trim();
      item.progress = i / readPages;
      if (item.onProgress) item.onProgress();
      if (text.length > LIMITS.maxPdfChars) break;
    }

    /* page-one thumbnail */
    try {
      const p1 = await doc.getPage(1);
      const vp0 = p1.getViewport({ scale: 1 });
      const vp = p1.getViewport({ scale: LIMITS.thumbSide / Math.max(vp0.width, vp0.height) });
      const c = document.createElement("canvas");
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      await p1.render({ canvasContext: ctx, viewport: vp }).promise;
      item.thumb = c.toDataURL("image/jpeg", 0.7);
    } catch (e) { item.thumb = ""; }
    doc.destroy();

    const letters = text.replace(/--- Page \d+ ---/g, "").replace(/\s+/g, "").length;
    if (letters < 30 * Math.min(readPages, 3)) {
      throw new Error("No readable text in this PDF — it looks scanned. Take a photo of the page instead and attach that.");
    }
    item.truncated = text.length > LIMITS.maxPdfChars || pages > readPages;
    item.payload = text.slice(0, LIMITS.maxPdfChars).trim();
    item.pages = pages;
    item.bytes = item.payload.length;
  }

  /* ================= shared rendering ================= */

  const ICON_DOC = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6"/><path d="M9 17h4"/></svg>';
  const ICON_CODE = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="m10 13-2 2 2 2"/><path d="m14 13 2 2-2 2"/></svg>';
  const ICON_X = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="m7 7 10 10"/><path d="M17 7 7 17"/></svg>';
  const ICON_ALERT = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><path d="M12 16.5h.01"/></svg>';
  const ICON_PLUS = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>';
  const ICON_CLIP = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.4 11.1-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8"/></svg>';
  const ICON_CAMERA = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3.5"/></svg>';
  const ICON_IMAGE = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/></svg>';

  function esc(s) { return LM.ui ? LM.ui.escapeHtml(s) : String(s); }

  const KIND_LABEL = { image: "Image", pdf: "PDF", text: "File" };

  function metaLine(it) {
    if (it.kind === "pdf") return it.pages + (it.pages === 1 ? " page" : " pages") + (it.truncated ? " · first part" : "");
    if (it.kind === "text") return (it.lines || 0) + (it.lines === 1 ? " line" : " lines") + (it.truncated ? " · first part" : "");
    return it.w + "×" + it.h;
  }

  function chipHtml(it) {
    let sub;
    if (it.status === "reading") {
      sub = it.kind === "pdf" ? "Reading" + (it.progress ? " " + Math.round(it.progress * 100) + "%" : "…") : "Preparing…";
    } else if (it.status === "error") {
      sub = it.error;
    } else {
      sub = metaLine(it);
    }
    const icon = it.status === "error" ? ICON_ALERT : it.kind === "text" ? ICON_CODE : ICON_DOC;
    const media = it.kind === "image" && it.thumb
      ? '<img class="att-thumb" src="' + it.thumb + '" alt="">'
      : '<span class="att-thumb att-doc">' + icon + "</span>";
    return (
      '<div class="att-chip is-' + it.status + " kind-" + it.kind + '" data-att="' + it.id + '" role="listitem"' +
        (it.status === "error" ? ' title="' + esc(it.error) + '"' : "") + ">" +
        media +
        '<span class="att-meta">' +
          '<span class="att-name">' + esc(it.name) + "</span>" +
          '<span class="att-sub">' + (it.status === "error" ? "" : KIND_LABEL[it.kind] + " · ") + esc(sub) + "</span>" +
        "</span>" +
        (it.status === "reading" ? '<span class="att-spin" aria-hidden="true"></span>' : "") +
        '<button type="button" class="att-remove" data-att-remove="' + it.id + '" aria-label="Remove ' + esc(it.name) + '">' + ICON_X + "</button>" +
      "</div>"
    );
  }

  /* attachments shown inside a sent message */
  function renderInMessage(msg) {
    if (!msg.attachments || !msg.attachments.length) return "";
    return '<div class="msg-atts" role="list" aria-label="Attachments">' +
      msg.attachments.map(function (a) {
        const label = esc(a.name);
        if (a.kind === "image") {
          return '<button type="button" class="msg-att-img" role="listitem" data-att-open="' + a.id + '" data-msg="' + msg.id + '" aria-label="Open image ' + label + '">' +
            (a.thumb ? '<img src="' + a.thumb + '" alt="" loading="lazy">' : "") +
          "</button>";
        }
        const media = a.kind === "pdf" && a.thumb
          ? '<img src="' + a.thumb + '" alt="" loading="lazy">'
          : '<span class="msg-att-icon">' + (a.kind === "text" ? ICON_CODE : ICON_DOC) + "</span>";
        return '<div class="msg-att-doc" role="listitem">' + media +
          '<span class="att-meta"><span class="att-name">' + label + "</span>" +
          '<span class="att-sub">' + KIND_LABEL[a.kind] + " · " + esc(metaLine(a)) + "</span></span>" +
        "</div>";
      }).join("") +
    "</div>";
  }

  function openViewer(att) {
    if (!att) return;
    const back = document.createElement("div");
    back.className = "img-viewer";
    back.setAttribute("role", "dialog");
    back.setAttribute("aria-modal", "true");
    back.setAttribute("aria-label", att.name);
    back.innerHTML =
      '<figure><img alt="' + esc(att.name) + '" src="' + att.thumb + '">' +
      "<figcaption>" + esc(att.name) + (att.w ? " · " + att.w + "×" + att.h : "") + "</figcaption></figure>" +
      '<button type="button" class="icon-btn img-viewer-close" aria-label="Close">' + ICON_X + "</button>";
    document.body.appendChild(back);
    const img = back.querySelector("img");
    getPayload(att.id).then(function (url) { if (url) img.src = url; });
    const prev = document.activeElement;
    function close() {
      back.remove();
      document.removeEventListener("keydown", onKey, true);
      if (prev && prev.focus) prev.focus();
    }
    function onKey(e) { if (e.key === "Escape") { e.stopPropagation(); close(); } }
    back.addEventListener("click", function (e) { if (e.target === back || e.target.closest(".img-viewer-close")) close(); });
    document.addEventListener("keydown", onKey, true);
    requestAnimationFrame(function () { back.classList.add("open"); back.querySelector(".img-viewer-close").focus(); });
  }

  /* ================= payload building (shared by chat, code, bots) ================= */

  /* history: [{role, content, attachments?}] already trimmed to the context cap.
     - PDF and text-file contents are included for every message that carries
       them, newest first, until maxPdfChars is spent.
     - Images are sent only from the most recent user message with images
       (keeps the request under the size cap); older ones become a note. */
  async function buildMessages(history) {
    let lastImageMsg = null;
    for (let i = history.length - 1; i >= 0; i--) {
      const a = history[i].attachments;
      if (history[i].role === "user" && a && a.some(function (x) { return x.kind === "image"; })) {
        lastImageMsg = history[i];
        break;
      }
    }

    let budget = LIMITS.maxPdfChars;
    const docText = {};
    for (let i = history.length - 1; i >= 0; i--) {
      for (const a of history[i].attachments || []) {
        if (a.kind === "image" || budget <= 0) continue;
        const t = await getPayload(a.id);
        if (t) { docText[a.id] = t.slice(0, budget); budget -= docText[a.id].length; }
      }
    }

    const out = [];
    for (const m of history) {
      const role = m.role === "assistant" ? "assistant" : "user";
      const atts = m.attachments || [];
      if (role !== "user" || !atts.length) {
        out.push({ role: role, content: m.content });
        continue;
      }
      const notes = [];
      const images = [];
      for (const a of atts) {
        if (a.kind === "pdf") {
          notes.push(docText[a.id]
            ? "[Attached PDF: " + a.name + ", " + metaLine(a) + "]\n" + docText[a.id]
            : "[Attached PDF: " + a.name + " — its text is no longer available in this browser]");
        } else if (a.kind === "text") {
          notes.push(docText[a.id]
            ? "[Attached file: " + a.name + (a.truncated ? " (truncated)" : "") + "]\n```" + langOf(a.name) + "\n" + docText[a.id] + "\n```"
            : "[Attached file: " + a.name + " — its contents are no longer available in this browser]");
        } else if (m === lastImageMsg) {
          const url = await getPayload(a.id);
          if (url) images.push({ type: "image_url", image_url: { url: url } });
          else notes.push("[Image " + a.name + " is no longer available in this browser]");
        } else {
          notes.push("[Earlier image: " + a.name + "]");
        }
      }
      const text = (notes.length ? notes.join("\n\n") + "\n\n" : "") +
        (m.content && m.content.trim() ? m.content : (images.length ? "Take a look at this." : "Take a look at the attached file."));
      out.push({ role: "user", content: images.length ? [{ type: "text", text: text }].concat(images) : text });
    }
    return out;
  }

  /* "Read 1 image with Lumina Vision · Read menu.pdf (3 pages)" */
  function describeReaders(userMsg, payload) {
    const atts = (userMsg && userMsg.attachments) || [];
    if (!atts.length) return "";
    const last = payload[payload.length - 1];
    const sentImages = Array.isArray(last && last.content)
      ? last.content.filter(function (p) { return p.type === "image_url"; }).length : 0;
    const bits = [];
    if (sentImages) bits.push("Read " + sentImages + (sentImages === 1 ? " image" : " images") + " with Lumina Vision");
    atts.filter(function (a) { return a.kind !== "image"; }).forEach(function (a) {
      bits.push("Read " + a.name + " (" + metaLine(a) + ")");
    });
    return bits.join(" · ");
  }

  /* ================= tray factory ================= */

  /* payloads kept in memory when IndexedDB is unavailable (private mode) */
  const memory = {};

  function getPayload(id) {
    if (memory[id]) return Promise.resolve(memory[id]);
    return files.get(id);
  }

  const ACCEPT = "image/*,application/pdf,.pdf,text/*,.md,.csv,.json,.xml,.yml,.yaml,.toml,.log,.html,.css,.js,.mjs,.jsx,.ts,.tsx,.vue,.svelte,.py,.rb,.php,.java,.kt,.swift,.go,.rs,.c,.h,.cpp,.hpp,.cs,.sh,.sql,.lua,.dart,.r";
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");
  const touch = window.matchMedia && matchMedia("(pointer: coarse)").matches;
  function reducedMotion() {
    const d = document.documentElement;
    return d.classList.contains("no-animations") || document.body.classList.contains("no-animations") ||
      (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  /**
   * LM.attach.create({ mount, tray, input, dropZone, onChange, theme })
   *   mount    – element that receives the "+" button and its menu
   *   tray     – element that receives the chips + budget meter
   *   input    – text field (paste target, refocused after picking)
   *   dropZone – element accepting drag & drop (optional)
   */
  function create(opts) {
    const t = { items: [], onChange: opts.onChange || null, disabled: false };

    /* --- tray DOM --- */
    opts.tray.classList.add("attach-tray");
    opts.tray.hidden = true;
    opts.tray.innerHTML =
      '<div class="attach-tray-inner">' +
        '<div class="attach-list" role="list" aria-label="Attached files" aria-live="polite"></div>' +
        '<div class="attach-budget"><span class="attach-meter" aria-hidden="true"></span><span class="attach-meter-text"></span></div>' +
      "</div>";
    const list = opts.tray.querySelector(".attach-list");
    const meter = opts.tray.querySelector(".attach-meter");
    const meterText = opts.tray.querySelector(".attach-meter-text");

    /* --- "+" button and its menu (ChatGPT-style) --- */
    const fileInput = document.createElement("input");
    fileInput.type = "file"; fileInput.multiple = true; fileInput.accept = ACCEPT; fileInput.hidden = true;
    const camInput = document.createElement("input");
    camInput.type = "file"; camInput.accept = "image/*"; camInput.setAttribute("capture", "environment"); camInput.hidden = true;

    const menuId = "attach-menu-" + uid();
    opts.mount.classList.add("attach-menu-wrap");
    opts.mount.innerHTML =
      '<button type="button" class="pill-toggle pill-icon attach-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="' + menuId + '" aria-label="Add photos and files" title="Add photos and files">' + ICON_PLUS + "</button>" +
      '<div class="attach-menu" id="' + menuId + '" role="menu" hidden>' +
        '<button type="button" role="menuitem" class="attach-menu-item" data-act="files">' + ICON_CLIP +
          '<span>Add photos &amp; files</span><kbd>' + (isMac ? "⌘U" : "Ctrl+U") + "</kbd></button>" +
        (touch ? '<button type="button" role="menuitem" class="attach-menu-item" data-act="camera">' + ICON_CAMERA + "<span>Take a photo</span></button>" : "") +
        '<button type="button" role="menuitem" class="attach-menu-item" data-act="photos">' + ICON_IMAGE + "<span>Photo library</span></button>" +
        '<p class="attach-menu-note">Images, PDFs, code and text files</p>' +
      "</div>";
    opts.mount.appendChild(fileInput);
    opts.mount.appendChild(camInput);
    const btn = opts.mount.querySelector(".attach-btn");
    const menu = opts.mount.querySelector(".attach-menu");
    const imgInput = document.createElement("input");
    imgInput.type = "file"; imgInput.multiple = true; imgInput.accept = "image/*"; imgInput.hidden = true;
    opts.mount.appendChild(imgInput);

    function items() { return Array.prototype.slice.call(menu.querySelectorAll(".attach-menu-item")); }
    /* open: unhide in the closed pose, commit it, then transition to .open.
       close: transition out, then hide. Avoids the one-frame flash of the
       fully drawn menu that a keyframe added a frame late produces. */
    let menuTimer = 0;
    function setMenu(open) {
      if (open && t.disabled) return;
      if (open === !menu.hidden && open === menu.classList.contains("open")) return;
      clearTimeout(menuTimer);
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      opts.mount.classList.toggle("open", open);
      if (open) {
        menu.hidden = false;
        void menu.offsetWidth;
        menu.classList.add("open");
        /* no focus jump on touch: it can pull up the keyboard mid-animation */
        if (!touch) items()[0].focus({ preventScroll: true });
        document.addEventListener("pointerdown", onOutside, true);
      } else {
        menu.classList.remove("open");
        document.removeEventListener("pointerdown", onOutside, true);
        menuTimer = setTimeout(function () { if (!menu.classList.contains("open")) menu.hidden = true; }, reducedMotion() ? 0 : 160);
      }
    }
    function onOutside(e) { if (!opts.mount.contains(e.target)) setMenu(false); }

    btn.addEventListener("click", function () { setMenu(!menu.classList.contains("open")); });
    menu.addEventListener("click", function (e) {
      const it = e.target.closest("[data-act]");
      if (!it) return;
      setMenu(false);
      (it.dataset.act === "camera" ? camInput : it.dataset.act === "photos" ? imgInput : fileInput).click();
    });
    menu.addEventListener("keydown", function (e) {
      const all = items();
      const i = all.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); all[(i + 1) % all.length].focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); all[(i - 1 + all.length) % all.length].focus(); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setMenu(false); btn.focus(); }
      else if (e.key === "Tab") setMenu(false);
    });
    [fileInput, camInput, imgInput].forEach(function (inp) {
      inp.addEventListener("change", function () {
        addFiles(inp.files);
        inp.value = "";
        /* on phones, refocusing opens the keyboard and resizes the viewport
           while the chips are animating in: the main source of the jank */
        if (opts.input && !touch) opts.input.focus();
      });
    });

    /* --- state --- */
    function usedBytes() {
      return t.items.reduce(function (n, it) { return n + (it.status === "ready" ? it.bytes || 0 : 0); }, 0);
    }
    function readyItems() { return t.items.filter(function (it) { return it.status === "ready"; }); }

    /* keyed patching: chips are created once and updated in place, so a
       PDF's progress ticks don't rebuild (and re-animate) every chip */
    let trayTimer = 0;
    function setTray(open) {
      clearTimeout(trayTimer);
      if (open) {
        if (!opts.tray.hidden && opts.tray.classList.contains("is-open")) return;
        opts.tray.hidden = false;
        void opts.tray.offsetHeight;
        opts.tray.classList.add("is-open");
      } else if (!opts.tray.hidden) {
        opts.tray.classList.remove("is-open");
        trayTimer = setTimeout(function () {
          if (!t.items.length) { opts.tray.hidden = true; list.textContent = ""; }
        }, reducedMotion() ? 0 : 240);
      }
    }

    function chipKey(it) {
      return it.status + "|" + (it.thumb ? 1 : 0) + "|" + (it.status === "reading" ? Math.round((it.progress || 0) * 100) : "") + "|" + (it.error || "");
    }

    function patchChip(el, it) {
      const fresh = document.createElement("div");
      fresh.innerHTML = chipHtml(it);
      const next = fresh.firstChild;
      const oldThumb = el.querySelector(".att-thumb");
      const newThumb = next.querySelector(".att-thumb");
      /* same image: keep the decoded <img>, just swap the rest */
      if (oldThumb && newThumb && oldThumb.tagName === "IMG" && newThumb.tagName === "IMG" && oldThumb.src === newThumb.src) {
        newThumb.replaceWith(oldThumb);
      }
      el.className = next.className + " no-enter";
      el.title = next.title || "";
      if (!el.title) el.removeAttribute("title");
      while (el.firstChild) el.removeChild(el.firstChild);
      while (next.firstChild) el.appendChild(next.firstChild);
      el._key = chipKey(it);
    }

    function render() {
      const want = {};
      t.items.forEach(function (it) { want[it.id] = it; });

      /* outgoing chips shrink away, then leave the DOM */
      Array.prototype.forEach.call(list.querySelectorAll(".att-chip:not(.is-leaving)"), function (el) {
        if (want[el.dataset.att]) return;
        if (reducedMotion()) { el.remove(); return; }
        if (!t.items.length) return; /* the whole tray is collapsing: leave it in place */
        el.style.width = el.offsetWidth + "px";
        void el.offsetWidth;
        el.classList.add("is-leaving");
        el.addEventListener("transitionend", function done(e) {
          if (e.propertyName !== "width") return;
          el.removeEventListener("transitionend", done);
          el.remove();
        });
        setTimeout(function () { el.remove(); }, 400);
      });

      let prev = null;
      t.items.forEach(function (it) {
        let el = list.querySelector('.att-chip[data-att="' + it.id + '"]:not(.is-leaving)');
        if (!el) {
          const tmp = document.createElement("div");
          tmp.innerHTML = chipHtml(it);
          el = tmp.firstChild;
          el._key = chipKey(it);
        } else if (el._key !== chipKey(it)) {
          if (it.status === "reading" && el.classList.contains("is-reading")) {
            /* progress only: touch one text node */
            const sub = el.querySelector(".att-sub");
            const tmp = document.createElement("div");
            tmp.innerHTML = chipHtml(it);
            sub.textContent = tmp.querySelector(".att-sub").textContent;
            el._key = chipKey(it);
          } else {
            patchChip(el, it);
          }
        }
        const after = prev ? prev.nextSibling : list.firstChild;
        if (el !== after) list.insertBefore(el, after);
        prev = el;
      });

      if (!t.items.length) {
        setTray(false);
        if (t.onChange) t.onChange();
        return;
      }
      setTray(true);
      const pct = Math.min(100, (usedBytes() / LIMITS.budget) * 100);
      meter.style.setProperty("--used", pct + "%");
      meter.classList.toggle("is-high", pct > 85);
      meterText.textContent = fmtBytes(usedBytes()) + " of " + fmtBytes(LIMITS.budget);
      if (t.onChange) t.onChange();
    }

    list.addEventListener("click", function (e) {
      const rm = e.target.closest("[data-att-remove]");
      if (!rm) return;
      t.items = t.items.filter(function (it) { return it.id !== rm.dataset.attRemove; });
      render();
      if (opts.input && !touch) opts.input.focus();
    });

    function addFiles(fileList) {
      const incoming = Array.prototype.slice.call(fileList || []);
      if (!incoming.length || t.disabled) return;
      const rejected = [];
      incoming.forEach(function (file) {
        const kind = isPdf(file) ? "pdf" : isImage(file) ? "image" : isText(file) ? "text" : null;
        if (!kind) { rejected.push(file.name || "file"); return; }
        if (t.items.length >= LIMITS.maxFiles) {
          LM.ui && LM.ui.toast("Up to " + LIMITS.maxFiles + " files per message.", "warn");
          return;
        }
        if (kind === "image" && t.items.filter(function (i) { return i.kind === "image"; }).length >= LIMITS.maxImages) {
          LM.ui && LM.ui.toast("Up to " + LIMITS.maxImages + " images per message.", "warn");
          return;
        }
        const item = { id: uid(), kind: kind, name: file.name || (kind === "image" ? "photo.jpg" : "file"), size: file.size, status: "reading" };
        item.onProgress = render;
        t.items.push(item);
        (kind === "pdf" ? readPdf(item, file) : kind === "image" ? readImage(item, file) : readText(item, file))
          .then(function () {
            if (usedBytes() + item.bytes > LIMITS.budget) {
              throw new Error("Too much to send in one message. Remove a file and try again.");
            }
            item.status = "ready";
          })
          .catch(function (err) {
            item.status = "error";
            item.error = (err && err.message) || "Couldn't read this file.";
            item.payload = null;
          })
          .then(function () { delete item.onProgress; render(); });
      });
      if (rejected.length) {
        LM.ui && LM.ui.toast("Can't attach " + rejected.slice(0, 2).join(", ") + ". Use images, PDFs, or code and text files.", "warn");
      }
      render();
    }

    /* paste screenshots / copied files */
    if (opts.input) {
      opts.input.addEventListener("paste", function (e) {
        const f = e.clipboardData && e.clipboardData.files;
        if (f && f.length) { e.preventDefault(); addFiles(f); }
      });
    }

    /* drag & drop */
    const zone = opts.dropZone;
    if (zone) {
      let depth = 0;
      const hasFiles = function (e) {
        return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") >= 0;
      };
      zone.addEventListener("dragenter", function (e) {
        if (!hasFiles(e) || t.disabled) return;
        e.preventDefault(); depth++; zone.classList.add("is-dropping");
      });
      zone.addEventListener("dragover", function (e) {
        if (!hasFiles(e)) return;
        e.preventDefault(); e.dataTransfer.dropEffect = "copy";
      });
      zone.addEventListener("dragleave", function () {
        depth = Math.max(0, depth - 1);
        if (!depth) zone.classList.remove("is-dropping");
      });
      zone.addEventListener("drop", function (e) {
        if (!hasFiles(e)) return;
        e.preventDefault(); depth = 0; zone.classList.remove("is-dropping");
        addFiles(e.dataTransfer.files);
        if (opts.input) opts.input.focus();
      });
    }

    /* persist ready items and return message metadata; clears the tray */
    async function take() {
      const meta = [];
      for (const it of readyItems()) {
        try { await files.put(it.id, it.payload); }
        catch (e) { memory[it.id] = it.payload; }
        const m = { id: it.id, kind: it.kind, name: it.name, thumb: it.thumb || "" };
        if (it.kind === "image") { m.w = it.w; m.h = it.h; }
        else if (it.kind === "pdf") { m.pages = it.pages; m.truncated = !!it.truncated; }
        else { m.lines = it.lines; m.truncated = !!it.truncated; }
        meta.push(m);
      }
      t.items = [];
      render();
      return meta;
    }

    return {
      addFiles: addFiles,
      take: take,
      open: function () { if (!t.disabled) fileInput.click(); },
      clear: function () { t.items = []; render(); },
      busy: function () { return t.items.some(function (it) { return it.status === "reading"; }); },
      count: function () { return readyItems().length; },
      disable: function (on) {
        t.disabled = !!on;
        btn.disabled = !!on;
        if (on) setMenu(false);
      }
    };
  }

  LM.attach = {
    LIMITS: LIMITS,
    create: create,
    getPayload: getPayload,
    removeStored: files.remove,
    renderInMessage: renderInMessage,
    openViewer: openViewer,
    buildMessages: buildMessages,
    describeReaders: describeReaders,
    fmtBytes: fmtBytes
  };
})();
