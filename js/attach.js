/* Lumina AI — attachments: images and PDFs in the chat composer.

   - Images are decoded and downscaled in the browser (long side ≤ 1536px,
     JPEG) so a phone photo fits the backend's request-size limit. They are
     sent as OpenAI-style image_url parts; the backend routes any request
     carrying an image to a vision model.
   - PDFs are read in the browser with pdf.js (loaded on first use). Only the
     extracted text is sent. A scanned PDF has no text, so its pages go as
     pictures, up to four a message; the chip says which and lets you pick
     others.
   - Word files (.docx) are opened in the browser too, and sent as text.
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
    maxVideoInput: 200 * 1024 * 1024,
    maxAudioInput: 60 * 1024 * 1024,
    /* a whole book fits: how much of it is sent depends on the model's window (js/context.js) */
    maxPdfPages: 1500,
    maxPdfChars: 3500000,
    maxTextInput: 8 * 1024 * 1024,
    maxTextChars: 3500000,
    packs: 0.35,                    /* text is sent packed (js/api.js), so it weighs less than its letters */
    maxWordInput: 30 * 1024 * 1024,
    maxWordXml: 24 * 1024 * 1024,   /* unpacked: a zip can claim to be small */
    pageBytes: 850 * 1024,          /* one scanned page, so that four fit the budget */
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
    item.bytes = Math.round(item.payload.length * LIMITS.packs);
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
    finishImage(item, bmp);
  }

  function finishImage(item, bmp) {
    let full = drawScaled(bmp, LIMITS.imageSide, 0.85);
    if (full.url.length > 1.4 * 1024 * 1024) full = drawScaled(bmp, 1280, 0.75);
    const thumb = drawScaled(bmp, LIMITS.thumbSide, 0.72);
    if (bmp.close) bmp.close();
    item.payload = full.url;
    item.thumb = thumb.url;
    item.w = full.w; item.h = full.h;
    item.bytes = full.url.length;
  }

  /* video → one 2×2 contact sheet of evenly spaced frames, sent as an image.
     ponytail: 4 frames, no audio track; the vision model sees stills only. */
  async function readVideo(item, file) {
    if (file.size > LIMITS.maxVideoInput) {
      throw new Error("This video is over " + fmtBytes(LIMITS.maxVideoInput) + ". Try a shorter clip.");
    }
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.muted = true; v.preload = "metadata"; v.playsInline = true; v.src = url; /* "auto" buffers the whole file */
    try {
      await new Promise(function (ok, no) {
        v.onloadedmetadata = ok;
        v.onerror = function () { no(new Error("Your browser can't play this video format.")); };
      });
      const d = v.duration;
      if (!isFinite(d) || d <= 0) throw new Error("Can't read this video's length. Try an MP4.");
      const k = Math.min(1, 768 / Math.max(v.videoWidth, v.videoHeight));
      const cw = Math.round(v.videoWidth * k), ch = Math.round(v.videoHeight * k);
      const c = document.createElement("canvas");
      c.width = cw * 2; c.height = ch * 2;
      const ctx = c.getContext("2d");
      for (let i = 0; i < 4; i++) {
        /* 4 s cap per seek so a stubborn file can't hang the chip */
        await new Promise(function (ok) { v.onseeked = ok; setTimeout(ok, 4000); v.currentTime = d * (i + 0.5) / 4; });
        item.progress = (i + 1) / 4; if (item.onProgress) item.onProgress();
        ctx.drawImage(v, (i % 2) * cw, Math.floor(i / 2) * ch, cw, ch);
      }
      finishImage(item, c);
    } finally { URL.revokeObjectURL(url); }
  }

  /* audio → transcript via Whisper-tiny on this computer (js/whisper.js; a
     ~40 MB model, downloaded on first use). The transcript is attached as a
     text file, so no server route is needed.
     ponytail: English-biased tiny model; swap the model id for accuracy. */
  async function readAudio(item, file) {
    if (file.size > LIMITS.maxAudioInput) {
      throw new Error("This audio is over " + fmtBytes(LIMITS.maxAudioInput) + ". Try a shorter clip.");
    }
    let pcm;
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
      pcm = (await ac.decodeAudioData(await file.arrayBuffer())).getChannelData(0);
      ac.close();
    } catch (e) { throw new Error("Your browser can't decode this audio. Try MP3 or WAV."); }
    const tick = function (f) { item.progress = f; if (item.onProgress) item.onProgress(); };
    try { await LM.whisper.use("file", tick); }
    catch (e) { throw new Error("Couldn't load the speech model. Check your connection and try again."); }
    finally { item.progress = 0; }
    /* 30 s slices give a live percentage; only the first 15 min are transcribed */
    const SLICE = 30 * 16000, end = Math.min(pcm.length, 15 * 60 * 16000);
    let text = "";
    try {
      for (let o = 0; o < end; o += SLICE) {
        const out = await LM.whisper.hear("file", pcm.slice(o, Math.min(o + SLICE, end)));
        text += " " + out.text;
        tick(Math.min(1, (o + SLICE) / end));
      }
    } finally { LM.whisper.rest("file"); }
    text = text.trim();
    if (!text) throw new Error("No speech found in this audio.");
    item.truncated = text.length > LIMITS.maxTextChars || pcm.length > end;
    item.payload = text.slice(0, LIMITS.maxTextChars);
    item.lines = 1;
    item.bytes = item.payload.length;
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

  /* free(): how many pictures this message still has room for. Without it
     (a project's files, which are kept as text) a scan is refused.       */
  async function readPdf(item, file, free) {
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
    let text = "", seen = 0;
    const empty = [];
    for (let i = 1; i <= readPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      let line = "";
      tc.items.forEach(function (it) { line += it.str + (it.hasEOL ? "\n" : " "); });
      line = line.replace(/[ \t]+/g, " ").trim();
      seen = i;
      if (line.replace(/\s+/g, "").length < 20) empty.push(i);
      text += "\n\n--- Page " + i + " ---\n" + line;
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
    item.pages = pages;
    const letters = text.replace(/--- Page \d+ ---/g, "").replace(/\s+/g, "").length;
    if (letters < 30 * Math.min(readPages, 3) || empty.length > seen / 2) {
      if (!free) { doc.destroy(); throw new Error(tr("This PDF is scanned, so there is no text to keep. Attach it to a message instead: Lumina can look at its pages there.")); }
      const room = Math.min(pages, free());
      if (room < 1) { doc.destroy(); throw new Error(tr("Lumina can look at {n} pictures or scanned pages in one message. Remove one, then add this again.", { n: LIMITS.maxImages })); }
      /* the pages that do have text still go as text, whichever are shown */
      item.scan = { doc: doc, step: room, text: letters >= 30 ? text.slice(0, LIMITS.maxPdfChars).trim() : "" };
      await showPages(item, 1);
      return;
    }

    /* a picture in the middle of a normal PDF: say which pages weren't read */
    const unread = [];
    for (const n of empty.slice(0, 20)) if (await isPicture(pdfjs, doc, n)) unread.push(n);
    unread.forEach(function (n) {
      text = text.replace("--- Page " + n + " ---\n", "--- Page " + n + " ---\n[This page is a picture and could not be read]\n");
    });
    doc.destroy();
    item.unread = unread.length;
    item.truncated = text.length > LIMITS.maxPdfChars || pages > readPages;
    item.payload = text.slice(0, LIMITS.maxPdfChars).trim();
    item.bytes = Math.round(item.payload.length * LIMITS.packs);
  }

  async function isPicture(pdfjs, doc, n) {
    try {
      const ops = (await (await doc.getPage(n)).getOperatorList()).fnArray, O = pdfjs.OPS;
      return ops.some(function (f) { return f === O.paintImageXObject || f === O.paintInlineImageXObject || f === O.paintImageMaskXObject; });
    } catch (e) { return false; }
  }

  /* scanned pages from..from+step-1 become this file's pictures */
  async function showPages(item, from) {
    const s = item.scan, to = Math.min(item.pages, from + s.step - 1), images = [];
    for (let n = from; n <= to; n++) {
      const page = await s.doc.getPage(n), size = page.getViewport({ scale: 1 });
      const c = document.createElement("canvas");
      let url = "";
      for (const pass of [[LIMITS.imageSide, 0.82], [LIMITS.imageSide, 0.6], [1200, 0.55]]) {
        const vp = page.getViewport({ scale: pass[0] / Math.max(size.width, size.height) });
        c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        url = c.toDataURL("image/jpeg", pass[1]);
        if (url.length <= LIMITS.pageBytes) break;
      }
      c.width = c.height = 0;                    /* phones run out of canvas memory */
      images.push(url);
      item.progress = (n - from + 1) / (to - from + 1);
      if (item.onProgress) item.onProgress();
    }
    item.from = from; item.to = to;
    item.payload = { text: s.text, from: from, images: images };
    item.bytes = images.reduce(function (n, u) { return n + u.length; }, s.text.length);
  }
  function letGo(item) { if (item.scan && item.scan.doc) { item.scan.doc.destroy(); item.scan.doc = null; } }

  /* ---------------- Word ---------------- */

  function isWord(file) { return /\.docx?$/i.test(file.name || "") || /wordprocessingml|msword/.test(file.type || ""); }

  async function unpack(buf, e, cap) {
    const v = new DataView(buf);
    const at = e.off + 30 + v.getUint16(e.off + 26, true) + v.getUint16(e.off + 28, true);
    let stream = new Blob([new Uint8Array(buf, at, e.csize)]).stream();
    if (e.method === 8) stream = stream.pipeThrough(new DecompressionStream("deflate-raw"));
    else if (e.method !== 0) throw new Error("zip method " + e.method);
    const reader = stream.getReader(), parts = [];
    let size = 0;
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      size += step.value.length;
      if (size > cap) { reader.cancel(); throw new RangeError("too big"); }
      parts.push(step.value);
    }
    return new Blob(parts).text();
  }

  async function readWord(item, file) {
    if (file.size > LIMITS.maxWordInput) throw new Error(tr("This Word file is over {size}. Try a smaller one.", { size: fmtBytes(LIMITS.maxWordInput) }));
    const buf = await file.arrayBuffer(), sig = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
    /* .doc and password-protected .docx are both another kind of file inside */
    if (sig[0] !== 0x50 || sig[1] !== 0x4b) throw new Error(tr("This is an old .doc file or has a password. Open it in Word, save it as a .docx without one, and attach that."));
    if (typeof DecompressionStream !== "function") throw new Error(tr("This browser can't open Word files. Update it, or save the file as a PDF."));
    let got;
    try {
      const entry = LM.skills.zip.entries(buf).find(function (e) { return e.name === "word/document.xml"; });
      const xml = await unpack(buf, entry, LIMITS.maxWordXml);
      if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("not Word's own");
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      if (doc.getElementsByTagName("parsererror").length) throw new Error("bad xml");
      got = wordText(doc);
    } catch (e) {
      throw new Error(e instanceof RangeError ? tr("This Word file is too long to read here. Split it, or paste the part you need.") : tr("This Word file looks damaged and can't be opened."));
    }
    if (!got.text) throw new Error(tr(got.pictures ? "This Word file only has pictures in it. Save it as a PDF and attach that: Lumina can look at its pages." : "There is no text in this Word file."));
    item.truncated = got.text.length > LIMITS.maxTextChars;
    item.unread = got.pictures;
    item.payload = got.text.slice(0, LIMITS.maxTextChars) + (got.pictures ? "\n\n[This Word file also has " + got.pictures + " picture(s) that were not read]" : "");
    item.lines = got.text.split("\n").filter(function (l) { return l.trim(); }).length;
    item.bytes = item.payload.length;
  }

  /* Word's XML -> plain text: headings, lists, tables and formulas kept
     readable; deleted (tracked) text and the copies Word keeps for old
     versions left out. */
  function wordText(doc) {
    const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main", M = "http://schemas.openxmlformats.org/officeDocument/2006/math";
    let pictures = 0;
    const kids = function (el) { return Array.prototype.slice.call(el.children || []); };
    const child = function (el, name) { return kids(el).find(function (k) { return k.localName === name; }); };
    const val = function (el) { return el ? el.getAttributeNS(W, "val") || el.getAttribute("w:val") || "" : ""; };
    function maths(el) {
      const part = function (n) { const c = child(el, n); return c ? all(c) : ""; };
      const all = function (x) { return kids(x).map(maths).join(""); };
      const wrap = function (s) { return /^[\wก-๙.]*$/.test(s) ? s : "(" + s + ")"; };
      switch (el.localName) {
        case "t": return el.textContent;
        case "f": return wrap(part("num")) + "/" + wrap(part("den"));
        case "sSup": return wrap(part("e")) + "^" + wrap(part("sup"));
        case "sSub": return wrap(part("e")) + "_" + wrap(part("sub"));
        case "sSubSup": return wrap(part("e")) + "_" + wrap(part("sub")) + "^" + wrap(part("sup"));
        case "rad": return (part("deg") ? "root" + part("deg") : "sqrt") + "(" + part("e") + ")";
        case "d": return "(" + kids(el).filter(function (k) { return k.localName === "e"; }).map(all).join(", ") + ")";
        case "nary": return "sum/integral from " + part("sub") + " to " + part("sup") + " of " + part("e");
        default: return /Pr$/.test(el.localName) ? "" : all(el);
      }
    }
    function run(el) {
      if (el.namespaceURI === M) return maths(el);
      switch (el.localName) {
        case "t": return el.textContent;
        case "tab": return el.parentNode.localName === "r" ? "\t" : "";
        case "br": case "cr": return "\n";
        case "noBreakHyphen": return "-";
        case "drawing": case "pict": case "object": {
          if (/<(?:\w+:)?(?:blip|imagedata)\b/.test(new XMLSerializer().serializeToString(el))) pictures++;
          return kids(el).map(run).join("");
        }
        case "del": case "moveFrom": case "Fallback": case "pPr": case "rPr": case "instrText": return "";
        case "txbxContent": return "\n" + blocks(el) + "\n";
        case "p": return block(el);
        default: return kids(el).map(run).join("");
      }
    }
    function block(p) {
      const pr = child(p, "pPr"), h = /^(?:Heading|heading )([1-6])$/.exec(val(pr && child(pr, "pStyle")));
      const text = kids(p).map(run).join("").replace(/[ \u00a0]+/g, " ").trim();
      if (!text) return "";
      return (h ? "#".repeat(+h[1]) + " " : pr && child(pr, "numPr") ? "- " : "") + text;
    }
    function table(tbl) {
      return kids(tbl).filter(function (r) { return r.localName === "tr"; }).map(function (r) {
        return "| " + kids(r).filter(function (c) { return c.localName === "tc"; }).map(function (c) { return blocks(c).replace(/\s*\n\s*/g, " / "); }).join(" | ") + " |";
      }).join("\n");
    }
    function blocks(el) {
      return kids(el).map(function (k) {
        if (k.localName === "p") return block(k);
        if (k.localName === "tbl") return table(k);
        if (/^(?:sdt|sdtContent|ins|moveTo|customXml|smartTag|AlternateContent|Choice)$/.test(k.localName)) return blocks(k);
        return "";
      }).filter(Boolean).join("\n");
    }
    const body = doc.getElementsByTagNameNS(W, "body")[0];
    return { text: body ? blocks(body).trim() : "", pictures: pictures };
  }

  /* Read a text file or PDF for a chat project (js/projects.js): same
     readers and limits as the composer, without the tray.             */
  async function readDocument(file) {
    const item = { name: file.name };
    if (isPdf(file)) { item.kind = "pdf"; await readPdf(item, file); }
    else if (isWord(file)) { item.kind = "text"; await readWord(item, file); }
    else if (isText(file)) { item.kind = "text"; await readText(item, file); }
    else throw new Error(tr("Projects take text, code, Word and PDF files."));
    return item;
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

  function tr(s, vars) {
    if (LM.i18n) return LM.i18n.t(s, vars);
    return s.replace(/\{(\w+)\}/g, function (m, k) { return vars && k in vars ? vars[k] : m; });
  }
  function esc(s) { return LM.ui ? LM.ui.escapeHtml(s) : String(s); }

  const KIND_LABEL = { image: "Image", pdf: "PDF", text: "File" };

  function kindLabel(it) { return it.kind === "text" && /\.docx$/i.test(it.name || "") ? "Word" : KIND_LABEL[it.kind]; }
  function pageRange(it) {
    return it.from === it.to ? tr("page {a} of {n}", { a: it.from, n: it.pages }) : tr("pages {a}–{b} of {n}", { a: it.from, b: it.to, n: it.pages });
  }

  function metaLine(it) {
    const missed = it.unread ? " · " + tr(it.kind === "pdf" ? "Picture pages not read: {n}" : "Pictures not read: {n}", { n: it.unread }) : "";
    if (it.kind === "pdf" && it.from) return pageRange(it);
    if (it.kind === "pdf") return it.pages + (it.pages === 1 ? " page" : " pages") + (it.truncated ? " · first part" : "") + missed;
    if (missed) return tr("Pictures not read: {n}", { n: it.unread }) + (it.truncated ? " · first part" : "");
    if (it.kind === "text") return (it.lines || 0) + (it.lines === 1 ? " line" : " lines") + (it.truncated ? " · first part" : "");
    return it.w + "×" + it.h;
  }

  function chunks(it) {
    const out = [];
    for (let a = 1; a <= it.pages; a += it.scan.step) out.push([a, Math.min(it.pages, a + it.scan.step - 1)]);
    return out;
  }

  function chipHtml(it) {
    let sub;
    if (it.status === "reading") {
      sub = (it.kind === "pdf" ? "Reading" : "Preparing") + (it.progress ? " " + Math.round(it.progress * 100) + "%" : "…");
    } else if (it.status === "error") {
      sub = it.error;
    } else {
      sub = metaLine(it);
    }
    /* a scan with more pages than fit in a message: pick which ones go */
    const pick = it.status === "ready" && it.scan && it.pages > it.scan.step
      ? '<span class="att-pages">' + esc(pageRange(it)) + '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>' +
        '<select data-att-pages="' + it.id + '" aria-label="' + esc(tr("Pages Lumina looks at")) + '">' + chunks(it).map(function (c) {
          return '<option value="' + c[0] + '"' + (c[0] === it.from ? " selected" : "") + ">" + (c[0] === c[1] ? c[0] : c[0] + "–" + c[1]) + "</option>";
        }).join("") + "</select></span>" : "";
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
          (pick || '<span class="att-sub">' + (it.status === "error" ? "" : kindLabel(it) + " · ") + esc(sub) + "</span>") +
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
          '<span class="att-sub">' + kindLabel(a) + " · " + esc(metaLine(a)) + "</span></span>" +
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
  /* room: how many tokens the files' text may take together (js/context.js) */
  async function buildMessages(history, room) {
    let lastImageMsg = null;
    for (let i = history.length - 1; i >= 0; i--) {
      const a = history[i].attachments;
      if (history[i].role === "user" && a && a.some(hasPictures)) {
        lastImageMsg = history[i];
        break;
      }
    }

    let budget = room > 0 ? room : 15000;
    const docText = {};
    for (let i = history.length - 1; i >= 0; i--) {
      for (const a of history[i].attachments || []) {
        if (a.kind === "image" || budget <= 0) continue;
        const p = await getPayload(a.id);
        const t = p && typeof p === "object" ? p.text : p;
        if (!t) continue;
        const n = LM.context ? LM.context.tokensOf(t) : t.length / 4;
        docText[a.id] = n <= budget ? t : t.slice(0, Math.floor(t.length * budget / n)) + "\n[The rest of this file doesn't fit and was left out.]";
        budget -= n;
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
        if (a.kind === "pdf" && a.from) {
          const p = m === lastImageMsg ? await getPayload(a.id) : null;
          const left = a.pages - (a.to - a.from + 1);
          if (p && p.images) {
            p.images.forEach(function (u) { images.push({ type: "image_url", image_url: { url: u } }); });
            notes.push("[Scanned PDF: " + a.name + ", " + a.pages + (a.pages === 1 ? " page" : " pages") + ". The next " + (p.images.length === 1 ? "picture is page " + a.from : p.images.length + " pictures are pages " + a.from + " to " + a.to + ", in order") +
              ". Read them carefully, handwriting too, and say so when something can't be made out." +
              (left ? " You can't see the other " + left + (left === 1 ? " page" : " pages") + ": if the answer may be there, say that they can be picked on the file before sending." : "") + "]" +
              (docText[a.id] ? "\n[Text found on some of its pages:]\n" + docText[a.id] : ""));
          } else {
            notes.push(m === lastImageMsg ? "[Scanned PDF " + a.name + " is no longer available in this browser]" : "[Earlier scanned PDF: " + a.name + "]");
          }
        } else if (a.kind === "pdf") {
          notes.push(docText[a.id]
            ? "[Attached PDF: " + a.name + ", " + metaLine(a) + "]\n" + docText[a.id]
            : "[Attached PDF: " + a.name + " — its text is no longer available in this browser]");
        } else if (a.kind === "text") {
          notes.push(docText[a.id]
            ? "[Attached " + (/\.docx$/i.test(a.name) ? "Word file: " : "file: ") + a.name + (a.truncated ? " (truncated)" : "") + "]\n```" + langOf(a.name).replace(/^docx$/, "") + "\n" + docText[a.id] + "\n```"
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
    const scans = atts.filter(function (a) { return a.kind === "pdf" && a.from; });
    const photos = sentImages - scans.reduce(function (n, a) { return n + a.to - a.from + 1; }, 0);
    if (photos > 0) bits.push("Read " + photos + (photos === 1 ? " image" : " images") + " with Lumina Vision");
    if (sentImages) scans.forEach(function (a) { bits.push(tr("Looked at {pages} in {name}", { pages: pageRange(a), name: a.name })); });
    atts.filter(function (a) { return a.kind !== "image" && !a.from; }).forEach(function (a) {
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

  function hasPictures(a) { return a.kind === "image" || !!a.from; }

  const ACCEPT = ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/*,audio/mpeg,.mp3,video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,application/pdf,.pdf,text/*,.md,.csv,.json,.xml,.yml,.yaml,.toml,.log,.html,.css,.js,.mjs,.jsx,.ts,.tsx,.vue,.svelte,.py,.rb,.php,.java,.kt,.swift,.go,.rs,.c,.h,.cpp,.hpp,.cs,.sh,.sql,.lua,.dart,.r";
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");
  const touch = window.matchMedia && matchMedia("(pointer: coarse)").matches;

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
      '<div class="attach-list" role="list" aria-label="Attached files" aria-live="polite"></div>' +
      '<div class="attach-budget"><span class="attach-meter" aria-hidden="true"></span><span class="attach-meter-text"></span></div>';
    const list = opts.tray.querySelector(".attach-list");
    const meter = opts.tray.querySelector(".attach-meter");
    const meterText = opts.tray.querySelector(".attach-meter-text");

    /* --- "+" button and its menu (ChatGPT-style) --- */
    const fileInput = document.createElement("input");
    fileInput.type = "file"; fileInput.multiple = true; fileInput.accept = ACCEPT; fileInput.hidden = true;
    const camInput = document.createElement("input");
    camInput.type = "file"; camInput.accept = "image/*"; camInput.setAttribute("capture", "environment"); camInput.hidden = true;

    function toolRows(top) {
      const rows = (opts.extras || []).filter(function (x) { return !!x.top === top; });
      const sep = '<div class="attach-menu-sep" role="separator"></div>';
      return rows.length ? (top ? "" : sep) + rows.map(function (x) {
        /* x.toggle: an on/off tool (check mark); x.open: opens a picker (chevron); x.run: just does it */
        return '<button type="button" role="' + (x.toggle ? "menuitemcheckbox" : "menuitem") + '"' + (x.open ? ' aria-haspopup="true"' : x.toggle ? ' aria-checked="false"' : "") +
          ' class="attach-menu-item attach-menu-tool" data-tool="' + x.id + '">' +
          x.icon + '<span class="amt-text"><span>' + x.label + "</span><small></small></span>" +
          (x.run ? "" : x.open
            ? '<svg class="amt-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>'
            : '<svg class="amt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>') +
          "</button>";
      }).join("") + (top ? sep : "") : "";
    }
    const menuId = "attach-menu-" + uid();
    opts.mount.classList.add("attach-menu-wrap");
    opts.mount.innerHTML =
      '<button type="button" class="pill-toggle pill-icon attach-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="' + menuId + '" aria-label="Add photos and files" title="Add photos and files">' + ICON_PLUS + "</button>" +
      '<div class="attach-menu" id="' + menuId + '" role="menu" hidden>' +
        toolRows(true) + /* rows marked `top` go first (Lumina Bot's Model, as on iPhone) */
        '<button type="button" role="menuitem" class="attach-menu-item" data-act="files">' + ICON_CLIP +
          '<span>Add photos &amp; files</span><kbd>' + (isMac ? "⌘U" : "Ctrl+U") + "</kbd></button>" +
        (touch ? '<button type="button" role="menuitem" class="attach-menu-item" data-act="camera">' + ICON_CAMERA + "<span>Take a photo</span></button>" : "") +
        '<button type="button" role="menuitem" class="attach-menu-item" data-act="photos">' + ICON_IMAGE + "<span>Photo library</span></button>" +
        '<p class="attach-menu-note">Images, short videos, mp3s, PDFs, Word, code and text files</p>' +
        /* optional tool toggles (chat: web search, Deep Think), so the
           composer itself stays to "+", the model and send */
        toolRows(false) +
      "</div>";
    opts.mount.appendChild(fileInput);
    opts.mount.appendChild(camInput);
    const btn = opts.mount.querySelector(".attach-btn");
    const menu = opts.mount.querySelector(".attach-menu");
    const imgInput = document.createElement("input");
    imgInput.type = "file"; imgInput.multiple = true; imgInput.accept = "image/*"; imgInput.hidden = true;
    opts.mount.appendChild(imgInput);

    function items() { return Array.prototype.slice.call(menu.querySelectorAll(".attach-menu-item")); }
    function setMenu(open) {
      if (open && t.disabled) return;
      menu.hidden = !open;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      opts.mount.classList.toggle("open", open);
      if (open) {
        /* on a short window it scrolls instead of running off the top */
        const box = opts.mount.closest(".term");
        menu.style.maxHeight = Math.max(160, btn.getBoundingClientRect().top - (box ? box.getBoundingClientRect().top : 0) - 18) + "px";
        menu.querySelectorAll("[data-tool]").forEach(function (b) {
          const x = opts.extras.find(function (e) { return e.id === b.dataset.tool; });
          if (!x) return;
          if (x.toggle) b.setAttribute("aria-checked", x.active() ? "true" : "false");
          const d = typeof x.desc === "function" ? x.desc() : (x.desc || "");
          const small = b.querySelector("small");
          small.textContent = d;
          small.hidden = !d;
        });
        requestAnimationFrame(function () { menu.classList.add("open"); items()[0].focus(); });
        document.addEventListener("pointerdown", onOutside, true);
      } else {
        menu.classList.remove("open");
        document.removeEventListener("pointerdown", onOutside, true);
      }
    }
    function onOutside(e) { if (!opts.mount.contains(e.target)) setMenu(false); }

    btn.addEventListener("click", function () { setMenu(menu.hidden); });
    menu.addEventListener("click", function (e) {
      const tool = e.target.closest("[data-tool]");
      if (tool) {
        setMenu(false);
        const x = opts.extras.find(function (e2) { return e2.id === tool.dataset.tool; });
        if (x && x.open) {
          /* after this click has finished, or its outside-click handler
             would close the picker straight away */
          setTimeout(x.open, 0);
          return;
        }
        if (x && x.run) { x.run(); return; }
        if (x) x.toggle();
        if (opts.input) opts.input.focus();
        return;
      }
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
        if (opts.input) opts.input.focus();
      });
    });

    /* --- state --- */
    function usedBytes() {
      return t.items.reduce(function (n, it) { return n + (it.status === "ready" ? it.bytes || 0 : 0); }, 0);
    }
    function readyItems() { return t.items.filter(function (it) { return it.status === "ready"; }); }

    function render() {
      if (!t.items.length) {
        opts.tray.hidden = true;
        list.innerHTML = "";
        if (t.onChange) t.onChange();
        return;
      }
      opts.tray.hidden = false;
      list.innerHTML = t.items.map(chipHtml).join("");
      const pct = Math.min(100, (usedBytes() / LIMITS.budget) * 100);
      meter.style.setProperty("--used", pct + "%");
      meter.classList.toggle("is-high", pct > 85);
      meterText.textContent = fmtBytes(usedBytes()) + " of " + fmtBytes(LIMITS.budget);
      if (t.onChange) t.onChange();
    }

    list.addEventListener("change", function (e) {
      const sel = e.target.closest("[data-att-pages]");
      const it = sel && t.items.find(function (x) { return x.id === sel.dataset.attPages; });
      if (!it || it.status !== "ready") return;
      work(it, showPages(it, parseInt(sel.value, 10)));
      render();
    });
    list.addEventListener("click", function (e) {
      const rm = e.target.closest("[data-att-remove]");
      if (!rm) return;
      t.items = t.items.filter(function (it) { if (it.id === rm.dataset.attRemove) { letGo(it); return false; } return true; });
      render();
      if (opts.input) opts.input.focus();
    });

    /* pictures in this message: photos, and scanned pages */
    function pictures(but) {
      return t.items.reduce(function (n, i) { return i === but || i.status === "error" ? n : n + (i.kind === "image" ? 1 : i.scan ? i.scan.step : 0); }, 0);
    }

    function work(item, reading) {
      item.status = "reading"; item.progress = 0; item.onProgress = render;
      reading.then(function () {
        if (t.items.indexOf(item) < 0) { letGo(item); return; }      /* removed while it was being read */
        const others = usedBytes();                                   /* this one isn't "ready" yet */
        if (others + item.bytes > LIMITS.budget) throw new Error("Too much to send in one message. Remove a file and try again.");
        item.status = "ready";
      }).catch(function (err) {
        letGo(item);
        item.status = "error";
        item.error = (err && err.message) || "Couldn't read this file.";
        item.payload = null;
      }).then(function () { delete item.onProgress; render(); });
    }

    function addFiles(fileList) {
      const incoming = Array.prototype.slice.call(fileList || []);
      if (!incoming.length || t.disabled) return;
      const rejected = [];
      incoming.forEach(function (file) {
        const video = /^video\//.test(file.type) || /\.(mp4|webm|mov)$/i.test(file.name || "");
        const audio = /^audio\//.test(file.type) || /\.(mp3|wav|m4a)$/i.test(file.name || "");
        const kind = audio ? "text" : video || isImage(file) ? "image" : isPdf(file) ? "pdf" : isWord(file) || isText(file) ? "text" : null;
        if (!kind) { rejected.push(file.name || "file"); return; }
        if (t.items.length >= LIMITS.maxFiles) {
          LM.ui && LM.ui.toast("Up to " + LIMITS.maxFiles + " files per message.", "warn");
          return;
        }
        if (kind === "image" && pictures() >= LIMITS.maxImages) {
          LM.ui && LM.ui.toast(t.items.some(function (i) { return i.scan; })
            ? tr("Lumina can look at {n} pictures or scanned pages in one message. Remove one, then add this again.", { n: LIMITS.maxImages })
            : "Up to " + LIMITS.maxImages + " images per message.", "warn");
          return;
        }
        const item = { id: uid(), kind: kind, name: file.name || (kind === "image" ? "photo.jpg" : "file"), size: file.size, status: "reading" };
        t.items.push(item);
        work(item, kind === "pdf" ? readPdf(item, file, function () { return LIMITS.maxImages - pictures(item); }) : audio ? readAudio(item, file) : video ? readVideo(item, file) : kind === "image" ? readImage(item, file) : isWord(file) ? readWord(item, file) : readText(item, file));
      });
      if (rejected.length) {
        LM.ui && LM.ui.toast("Can't attach " + rejected.slice(0, 2).join(", ") + ". Use images, PDFs, Word (.docx), or code and text files.", "warn");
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
      const meta = [], ready = readyItems();
      t.items = []; /* first: the next message can be sent while these are saved */
      render();
      for (const it of ready) {
        try { await files.put(it.id, it.payload); }
        catch (e) { memory[it.id] = it.payload; }
        const m = { id: it.id, kind: it.kind, name: it.name, thumb: it.thumb || "" };
        if (it.kind === "image") { m.w = it.w; m.h = it.h; }
        else if (it.kind === "pdf") { m.pages = it.pages; m.truncated = !!it.truncated; if (it.from) { m.from = it.from; m.to = it.to; letGo(it); } }
        else { m.lines = it.lines; m.truncated = !!it.truncated; }
        if (it.unread) m.unread = it.unread;
        /* how much of the context window its text takes */
        const words = it.payload && typeof it.payload === "object" ? it.payload.text : it.kind === "image" ? "" : it.payload;
        if (typeof words === "string" && it.kind !== "image") m.tokens = LM.context ? LM.context.tokensOf(words) : 0;
        meta.push(m);
      }
      return meta;
    }

    return {
      addFiles: addFiles,
      take: take,
      open: function () { if (!t.disabled) fileInput.click(); },
      clear: function () { t.items.forEach(letGo); t.items = []; render(); },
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
    readDocument: readDocument,
    _wordText: wordText,
    fmtBytes: fmtBytes
  };
})();
