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

  /* ================= composer tray ================= */

  const tray = {
    items: [],
    els: null,
    onChange: null
  };

  function usedBytes() {
    return tray.items.reduce(function (n, it) { return n + (it.status === "ready" ? it.bytes || 0 : 0); }, 0);
  }

  function busy() {
    return tray.items.some(function (it) { return it.status === "reading"; });
  }

  function readyItems() {
    return tray.items.filter(function (it) { return it.status === "ready"; });
  }

  const ICON_DOC = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6"/><path d="M9 17h4"/></svg>';
  const ICON_X = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="m7 7 10 10"/><path d="M17 7 7 17"/></svg>';
  const ICON_ALERT = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><path d="M12 16.5h.01"/></svg>';

  function esc(s) { return LM.ui ? LM.ui.escapeHtml(s) : String(s); }

  function chipHtml(it) {
    const kind = it.kind === "pdf" ? "PDF" : "Image";
    let sub;
    if (it.status === "reading") {
      sub = it.kind === "pdf" ? "Reading" + (it.progress ? " " + Math.round(it.progress * 100) + "%" : "…") : "Preparing…";
    } else if (it.status === "error") {
      sub = it.error;
    } else if (it.kind === "pdf") {
      sub = it.pages + (it.pages === 1 ? " page" : " pages") + (it.truncated ? " · first part" : "");
    } else {
      sub = it.w + "×" + it.h;
    }
    const media = it.kind === "image" && it.thumb
      ? '<img class="att-thumb" src="' + it.thumb + '" alt="">'
      : '<span class="att-thumb att-doc">' + (it.status === "error" ? ICON_ALERT : ICON_DOC) + "</span>";
    return (
      '<div class="att-chip is-' + it.status + " kind-" + it.kind + '" data-att="' + it.id + '" role="listitem"' +
        (it.status === "error" ? ' title="' + esc(it.error) + '"' : "") + ">" +
        media +
        '<span class="att-meta">' +
          '<span class="att-name">' + esc(it.name) + "</span>" +
          '<span class="att-sub">' + (it.status === "error" ? "" : kind + " · ") + esc(sub) + "</span>" +
        "</span>" +
        (it.status === "reading" ? '<span class="att-spin" aria-hidden="true"></span>' : "") +
        '<button type="button" class="att-remove" data-att-remove="' + it.id + '" aria-label="Remove ' + esc(it.name) + '">' + ICON_X + "</button>" +
      "</div>"
    );
  }

  function renderTray() {
    if (!tray.els) return;
    const list = tray.els.list;
    if (!tray.items.length) {
      tray.els.wrap.hidden = true;
      list.innerHTML = "";
      if (tray.onChange) tray.onChange();
      return;
    }
    tray.els.wrap.hidden = false;
    list.innerHTML = tray.items.map(chipHtml).join("");
    const used = usedBytes();
    const pct = Math.min(100, (used / LIMITS.budget) * 100);
    tray.els.meter.style.setProperty("--used", pct + "%");
    tray.els.meter.classList.toggle("is-high", pct > 85);
    tray.els.meterText.textContent = fmtBytes(used) + " of " + fmtBytes(LIMITS.budget);
    if (tray.onChange) tray.onChange();
  }

  function removeItem(id) {
    tray.items = tray.items.filter(function (it) { return it.id !== id; });
    renderTray();
  }

  function addFiles(fileList) {
    const incoming = Array.prototype.slice.call(fileList || []);
    if (!incoming.length) return;
    const rejected = [];
    incoming.forEach(function (file) {
      const kind = isPdf(file) ? "pdf" : isImage(file) ? "image" : null;
      if (!kind) { rejected.push(file.name || "file"); return; }
      if (tray.items.length >= LIMITS.maxFiles) {
        LM.ui && LM.ui.toast("Up to " + LIMITS.maxFiles + " files per message.", "warn");
        return;
      }
      if (kind === "image" && tray.items.filter(function (i) { return i.kind === "image"; }).length >= LIMITS.maxImages) {
        LM.ui && LM.ui.toast("Up to " + LIMITS.maxImages + " images per message.", "warn");
        return;
      }
      const item = { id: uid(), kind: kind, name: file.name || (kind === "pdf" ? "document.pdf" : "image"), size: file.size, status: "reading" };
      item.onProgress = renderTray;
      tray.items.push(item);
      (kind === "pdf" ? readPdf(item, file) : readImage(item, file))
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
        .then(function () { delete item.onProgress; renderTray(); });
    });
    if (rejected.length) {
      LM.ui && LM.ui.toast("Only images and PDFs can be attached (" + rejected.slice(0, 2).join(", ") + ").", "warn");
    }
    renderTray();
  }

  /* Persist ready items and return message metadata; clears the tray. */
  async function take() {
    const ready = readyItems();
    const meta = [];
    for (const it of ready) {
      try { await files.put(it.id, it.payload); }
      catch (e) { it.memoryOnly = true; memory[it.id] = it.payload; }
      const m = { id: it.id, kind: it.kind, name: it.name, thumb: it.thumb || "" };
      if (it.kind === "image") { m.w = it.w; m.h = it.h; }
      else { m.pages = it.pages; m.truncated = !!it.truncated; }
      meta.push(m);
    }
    tray.items = [];
    renderTray();
    return meta;
  }

  /* payloads kept in memory when IndexedDB is unavailable (private mode) */
  const memory = {};

  function getPayload(id) {
    if (memory[id]) return Promise.resolve(memory[id]);
    return files.get(id);
  }

  function clear() { tray.items = []; renderTray(); }

  /* ================= wiring ================= */

  function init(opts) {
    tray.els = {
      wrap: opts.wrap,
      list: opts.list,
      meter: opts.meter,
      meterText: opts.meterText
    };
    tray.onChange = opts.onChange || null;

    opts.button.addEventListener("click", function () { opts.fileInput.click(); });
    opts.fileInput.addEventListener("change", function () {
      addFiles(opts.fileInput.files);
      opts.fileInput.value = "";
    });

    tray.els.list.addEventListener("click", function (e) {
      const rm = e.target.closest("[data-att-remove]");
      if (rm) removeItem(rm.dataset.attRemove);
    });

    /* paste screenshots / copied images straight into the composer */
    opts.input.addEventListener("paste", function (e) {
      const items = e.clipboardData && e.clipboardData.files;
      if (items && items.length) {
        e.preventDefault();
        addFiles(items);
      }
    });

    /* drag & drop anywhere over the chat view */
    const zone = opts.dropZone;
    let depth = 0;
    function hasFiles(e) {
      return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") >= 0;
    }
    zone.addEventListener("dragenter", function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      zone.classList.add("is-dropping");
    });
    zone.addEventListener("dragover", function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    });
    zone.addEventListener("dragleave", function () {
      depth = Math.max(0, depth - 1);
      if (!depth) zone.classList.remove("is-dropping");
    });
    zone.addEventListener("drop", function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      zone.classList.remove("is-dropping");
      addFiles(e.dataTransfer.files);
      opts.input.focus();
    });
  }

  LM.attach = {
    LIMITS: LIMITS,
    init: init,
    addFiles: addFiles,
    take: take,
    clear: clear,
    busy: busy,
    count: function () { return readyItems().length; },
    hasErrors: function () { return tray.items.some(function (it) { return it.status === "error"; }); },
    getPayload: getPayload,
    removeStored: files.remove,
    fmtBytes: fmtBytes
  };
})();
