/* Lumina AI — Lumina Bot: files a companion makes, in the desktop app and on
   the website. The model writes its message, then
     [[file: tokyo-plan.docx]]
     …the whole file, in Markdown…
     [[/file]]
   This takes that out of the reply, js/docs*.js turn it into the real file,
   and a card under the message opens, downloads or prints it. Only the text
   is kept with the message; the file is made again each time it's needed.
   The iPhone app does the same (ios-bot/LuminaBot/Core/FileBlocks.swift,
   MadeFile.swift): what the model is told has to stay word for word equal
   (test/bot-files.test.js checks).                                        */
(function () {
  "use strict";
  window.LM = window.LM || {};
  const tr = function (s, v) { return LM.botCore ? LM.botCore.tr(s, v) : s; };

  const MAX_FILES = 4, MAX_SOURCE = 200000;
  const DOCS = ["docx", "xlsx", "pptx", "pdf"];
  /* asked for by the old name: made as today's kind */
  const NEWER = { doc: "docx", rtf: "docx", odt: "docx", xls: "xlsx", xlsm: "xlsx", ods: "xlsx", ppt: "pptx", odp: "pptx", ppsx: "pptx" };
  const BINARY = ["pages", "numbers", "key", "epub", "zip", "rar", "7z", "png", "jpg", "jpeg", "gif", "webp", "heic", "mp3", "mp4", "mov", "wav", "exe", "dmg", "apk", "ipa", "msi"];
  /* What it writes as plain text. Anything else gets .txt added, so a name a
     model made up never becomes something a computer would install or run. */
  const TEXT = ["txt", "md", "markdown", "csv", "tsv", "html", "htm", "json", "xml", "yaml", "yml", "toml", "ini", "log", "srt", "vtt", "tex", "svg", "css", "js", "jsx", "ts", "tsx",
    "py", "swift", "sql", "java", "kt", "c", "h", "cpp", "cs", "go", "rs", "rb", "php", "lua", "luau", "r", "sh"];

  const OPEN = "\\[\\[\\s*file\\s*:\\s*([^\\[\\]\\n]{1,200}?)\\s*\\]\\]", CLOSE = "\\[\\[\\s*(?:\\/\\s*file|end\\s?_?file)\\s*\\]\\]";

  /* ================= reading a reply ================= */

  /* without the blank lines around it, or a code fence around all of it */
  function unfenced(s) {
    const t = s.trim(), l = t.split("\n");
    if (l.length <= 2 || !/^```/.test(l[0]) || /^```chart/i.test(l[0]) || l[l.length - 1].trim() !== "```") return t;
    const inside = l.slice(1, -1), marks = inside.filter(function (x) { return /^```/.test(x); }).length;
    /* a chart inside a fenced document is fine: its fences come in pairs */
    return marks % 2 ? t : inside.join("\n");
  }

  /* -> { rest: the reply without its files, blocks: [{ name, content, closed }] }.
     Everything after an open [[file: …]] belongs to the file, so half of one
     never shows as text. */
  function split(raw) {
    raw = String(raw || "");
    if (raw.indexOf("[[") < 0) return { rest: raw, blocks: [] };
    const open = new RegExp(OPEN, "gi"), blocks = [];
    let rest = "", at = 0, head, ended = true;
    while ((open.lastIndex = at, head = open.exec(raw))) {
      rest += raw.slice(at, head.index);
      const from = head.index + head[0].length, close = new RegExp(CLOSE, "gi"), again = new RegExp(OPEN, "gi");
      close.lastIndex = again.lastIndex = from;
      const end = close.exec(raw), next = again.exec(raw), name = head[1].split("|")[0].trim();
      let stop = raw.length, closed = false, last = false;
      at = raw.length;
      if (end && (!next || end.index < next.index)) { stop = end.index; at = end.index + end[0].length; closed = last = true; }
      else if (next) { stop = at = next.index; closed = true; }
      const content = unfenced(raw.slice(from, stop)), before = blocks[blocks.length - 1];
      if (before && before.name === name && !ended) {
        /* the same file again without an end between them: a reply that was
           carried on. Started over, or went on where it stopped. */
        blocks.pop();
        blocks.push({ name: name, content: content.indexOf(before.content.slice(0, 40)) === 0 ? content : before.content + "\n" + content, closed: closed });
      } else blocks.push({ name: name, content: content, closed: closed });
      ended = last;
    }
    rest = (rest + raw.slice(at)).replace(new RegExp(CLOSE, "gi"), "");
    if (blocks.length) rest = rest.replace(/```[a-z]*\s*```/gi, "");
    return { rest: rest, blocks: blocks };
  }

  /* a plain file name: no folders, nothing hidden, always an ending */
  function clean(raw) {
    let n = String(raw || "").split(/[\\/]/).pop().replace(/[:?%*|"<>\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").trim().replace(/^\.+/, "");
    const m = /\.([a-z0-9]{1,10})$/i.exec(n), ext = m ? m[1].toLowerCase() : "txt";
    const base = Array.from(m ? n.slice(0, m.index) : n).slice(0, 60).join("").trim();
    return (base || "file") + "." + (NEWER[ext] || ext);
  }
  function extOf(name) { return (/\.([a-z0-9]+)$/i.exec(name) || ["", ""])[1].toLowerCase(); }

  /* the file being written right now, for "Writing tokyo-plan.docx" */
  function writing(raw) {
    const s = String(raw || ""), i = s.toLowerCase().lastIndexOf("[[file:");
    if (i < 0) return "";
    const end = s.indexOf("]]", i);
    return end < 0 || new RegExp(CLOSE, "i").test(s.slice(end)) ? "" : clean(s.slice(i + 7, end));
  }

  /* ================= the end of a reply ================= */

  const isThai = function (s) { return /[\u0e01-\u0e5b]/.test(s || ""); };
  const WHY = {
    empty: ["It came out empty, ask me again.", "ไฟล์ออกมาว่างเปล่า ลองบอกอีกทีนะ"],
    long: ["It's too long for one file.", "ยาวเกินไปสำหรับไฟล์เดียว"],
    drawing: ["It wouldn't come together. Ask me again.", "ทำออกมาไม่สำเร็จ ลองบอกอีกทีนะ"],
    cut: ["It got cut off before the end, so try asking for a shorter one.", "เขียนยังไม่ทันจบก็โดนตัด ลองขอแบบสั้นลงนะ"],
    stopped: ["You stopped me before it was finished.", "หยุดไว้ก่อนเขียนเสร็จ"]
  };

  /* one block -> { file } or { why }
     o: { said, past } what they asked, and the chat's files so far, oldest
     first: a document keeps the look it had, and gets the one they ask for */
  function make(name, content, o) {
    name = clean(name);
    let ext = extOf(name);
    if (BINARY.indexOf(ext) >= 0) return { why: [("I can't make .{e} files. Word, Excel, PowerPoint and PDF all work.").replace("{e}", ext), ("ยังทำไฟล์ .{e} ไม่ได้ แต่ Word, Excel, PowerPoint กับ PDF ได้หมดเลย").replace("{e}", ext)] };
    if (!content.trim()) return { why: WHY.empty };
    if (content.length > MAX_SOURCE) return { why: WHY.long };
    if (DOCS.indexOf(ext) < 0 && TEXT.indexOf(ext) < 0) { name += ".txt"; ext = "txt"; }
    if (DOCS.indexOf(ext) >= 0 && LM.docs.style) {
      const past = (o && o.past || []).filter(function (f) { return f && f.source; }), same = past.filter(function (f) { return f.name === name; }).pop();
      content = LM.docs.style.settle(content, { name: name, kind: ext, said: o && o.said, before: same && same.source,
        others: past.filter(function (f) { return f !== same && /\.pdf$/i.test(f.name); }).slice(-3).map(function (f) { return f.source; }) });
    }
    const file = { id: "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), name: name, kind: ext, source: content };
    try { file.info = facts(file); }
    catch (e) { return { why: WHY.drawing }; }
    return { file: file };
  }

  /* "make it green" needs no model: the newest document, in its new look.
     Used when the reply came back without the file. `near`: the files of the
     last few messages. -> { file } or null */
  function restyled(said, near) {
    const S = LM.docs.style, want = S ? S.asked(said) : {}, f = (near || []).filter(function (x) { return x && x.source && DOCS.indexOf(extOf(x.name)) >= 0; }).pop();
    if (!f || !S.any(want) || String(said).length > 160 || /\babout\b|\bnew (?:file|pdf|document|one)\b|เกี่ยวกับ|เพิ่ม|\badd\b/i.test(said)) return null;
    const kind = extOf(f.name);
    /* what Word, PowerPoint and Excel take from it */
    if (kind !== "pdf" && !want.color && !(want.font && kind !== "xlsx")) return null;
    const got = make(f.name, f.source, { said: said, past: [f] });
    return got.file && got.file.source !== f.source ? got : null;
  }

  /* what the card says about it; an Office file is really built once here, so
     one that can't be made says so now and not when you open it */
  function facts(f) {
    if (LM.docs.kinds.indexOf(f.kind) >= 0) { const r = LM.docs.make(f.kind, f.source, { name: f.name }); return Object.assign({}, r.info, r.problems.length ? { problems: r.problems.slice(0, 5) } : {}); }
    if (f.kind === "pdf") return LM.docs.info("pdf", f.source);
    if (f.kind === "csv" || f.kind === "tsv") return { rows: Math.max(0, LM.docs.csv(f.source).length - 1) };
    return { lines: f.source.replace(/\n+$/, "").split("\n").length };
  }

  /* "here's your PDF", "made you a file", "ทำไฟล์ให้แล้ว", or a file's name */
  const KINDS = "(?:files?|pdfs?|csv|spreadsheet|docx?|xlsx?|pptx?|word doc(?:ument)?|excel|powerpoint|slides|slide deck|presentation)";
  const CLAIMS = [
    new RegExp("\\b(?:here['’]?s|here (?:is|are)|attached|i['’]?ve (?:made|created|saved|updated)|(?:i|just) (?:made|updated))(?: you)?(?: (?:the|your|a|an))? (?:[^\\s.!?]+ ){0,4}" + KINDS + "\\b", "i"),
    /(?:ทำ|สร้าง|แนบ|เขียน|เซฟ|แก้)[^\n]{0,40}(?:ไฟล์|pdf|csv|word|excel|สไลด์)[^\n]{0,20}แล้ว/i, /(?:นี่|อันนี้)[^\n]{0,10}(?:ไฟล์|pdf|csv|สไลด์)/i,
    /[\w\u0E00-\u0E7F-]+\.(?:pdf|csv|txt|md|html|json|docx|xlsx|pptx)\b/i];
  function claims(text) { return !/\?$/.test(text) && CLAIMS.some(function (re) { return re.test(text); }); }

  /* does this ask for a file? */
  const NAMES = "(?:files?|pdfs?|csv|txt|html|json|markdown|spreadsheet|excel|word doc|word file|docx?|xlsx?|pptx?|document|powerpoint|power point|slides?|slide deck|presentation)";
  const WANTS = [
    new RegExp("\\b(?:make|create|write|generate|export|save|give|send|turn|put|convert|build|draft|need|want|get|do)\\b[\\s\\S]{0,80}\\b" + NAMES + "\\b", "i"),
    /\b(?:slides|slide deck|powerpoint|presentation|spreadsheet|report|pdf|word doc) (?:about|on|for|with)\b/i,
    new RegExp("\\b(?:as|into) an? " + NAMES + "\\b", "i"),
    /(?:ทำ|สร้าง|เขียน|ขอ|ส่ง|เซฟ|บันทึก|แปลง|เอา|อยากได้|เป็น)[\s\S]{0,80}(?:ไฟล์|เอกสาร|สไลด์|พรีเซนต์|รายงาน|pdf|csv|html|excel|word|powerpoint|เอ็กเซล|เวิร์ด)/i];
  function wanted(text) { return WANTS.some(function (re) { return re.test(text || ""); }); }

  /* The files of a finished reply. What the message says always matches what
     came of it: a file that couldn't be made is named, with why, and "here's
     your PDF" with no file in the reply is put right.
     o: { ending: finished · unsure · stopped · failed, thai, asked, said,
          past: the chat's files, near: those of the last few messages }
     -> { text, files } */
  function finish(raw, o) {
    const s = split(raw), L = o.thai ? 1 : 0, cut = s.rest.indexOf("[[") < 0 ? s.rest.length : s.rest.indexOf("[[");
    let words = s.rest.slice(0, cut).trim();
    const markers = s.rest.slice(cut).trim(), all = function (l) { return l.filter(Boolean).join("\n"); };
    if (!s.blocks.length) {
      const got = o.ending === "finished" || o.ending === "unsure" ? restyled(o.said, o.near) : null;
      if (got) return { text: all([claims(words) ? words : o.thai ? "ได้แล้ว " + got.file.name + " แบบใหม่" : "Here's " + got.file.name + " with its new look.", markers]), files: [got.file] };
      if (!o.asked || (o.ending !== "finished" && o.ending !== "unsure") || !claims(words)) return { text: raw, files: [] };
      return { text: all([words, o.thai ? "เดี๋ยวนะ ไฟล์ยังไม่ได้ถูกสร้างจริง บอกอีกทีเดี๋ยวทำให้เลย" : "Hold on, no file actually came through. Ask me once more and I'll make it.", markers]), files: [] };
    }
    const files = [];
    let missed = [];
    s.blocks.slice(0, MAX_FILES).forEach(function (b) {
      const got = !b.closed && o.ending !== "finished" ? { why: o.ending === "stopped" ? WHY.stopped : WHY.cut } : make(b.name, b.content, { said: o.said, past: (o.past || []).concat(files) });
      if (got.file) files.push(got.file);
      else missed.push(o.thai ? "ทำไฟล์ " + clean(b.name) + " ไม่สำเร็จ " + got.why[1] : "I couldn't make " + clean(b.name) + ". " + got.why[0]);
    });
    /* the reply failed as a whole: its error says so, and Try again is there */
    if (o.ending === "failed") missed = [];
    if (!files.length && missed.length) words = "";
    if (!words && files.length) {
      const names = files.map(function (f) { return f.name; }).join(", ");
      words = o.thai ? "ได้แล้ว " + names : "Here's " + names + ".";
    }
    return { text: all([words].concat(missed, markers)), files: files };
  }

  /* ================= what the model is told ================= */

  /* the same text as FileBlocks.prompt in the iPhone app */
  const PROMPT = `When they ask for a file (a document, a report, slides, a spreadsheet, a PDF, a list to print or send), make it. Write your message first, one short line in your usual voice, then the whole file, exactly like this:
[[file: short-name.docx]]
the whole finished file
[[/file]]
The app turns that into a real file under your message, which they can open, save and share. Use the type they name, or the one that fits:
.docx for a Word document, .pdf for something to print or read: Markdown with one "# Title", "## " sections, real paragraphs, lists and tables.
.pptx for slides: "# Title" with a short subtitle line under it, then one "## " heading per slide with 3 to 5 short points under each. Points that have a name go like "- **Name:** one short sentence". What to say out loud goes on a line that starts with "Notes:".
.xlsx for a spreadsheet: one Markdown table for each sheet, with "## Sheet name" above it and plain numbers in the cells. Never work totals out yourself, write formulas: =[Price]*[Qty] uses those columns in the same row, =SUM(above) adds up everything above it.
.csv, .txt, .md, .html, .json or a code file: just what goes in it.
A document can say how it looks on its first line, before the title:
Style: look=magazine, font=handwritten, color=teal+coral
look: clean, bold, report, magazine, playful, elegant, minimal or notes. font: official, easy, modern, geometric, bold, rounded, tech, serif, slab, luxury, handwritten or calligraphy (add title=… for a different one on the headings). color: up to three colors by name or #hex, or rainbow. size: small or large. All of them write Thai. Add that line only when they ask for a look, a font or a color; without it the app picks one that suits the document. There are no other fonts: use the closest and say which. The look goes on that line and nowhere else: the file itself never talks about its fonts or colors. Leave the line as it is when you change a file, unless the look is what they want changed.
When numbers are worth seeing, add a chart to a .docx, .pdf, .pptx or .xlsx (type is bar, line or pie):
\`\`\`chart
type: bar
title: Sales by month
| Month | Sales |
|---|---|
| Jan | 120 |
| Feb | 150 |
\`\`\`
The texting style is for your message only. The file itself is complete and properly written, with no placeholders, in the language they want, up to about 1,200 words; if it needs more, make the most useful part and say so. Don't make up facts, names or figures and pass them off as real. Always end it with [[/file]]. Don't repeat in your message what's in it.
To change a file you made, write the whole new version under the same name: keep everything they didn't ask to change.
You can't make pictures, videos or zip files: say so. Never say you made, sent, changed or attached a file unless its block is in that same reply. Only make a file when they ask for one.`;

  /* How many characters of earlier files go back to the model in full, so
     "add a row for lunch" works. Older ones are only named. */
  const HISTORY_ROOM = 20000;
  function shown(messages) {
    const ids = {};
    let room = HISTORY_ROOM;
    messages.slice().reverse().every(function (m) {
      return (m.files || []).slice().reverse().every(function (f) {
        if (f.source.length > room) return false;
        room -= f.source.length;
        ids[f.id] = true;
        return true;
      });
    });
    return ids;
  }
  function history(files, ids) {
    return (files || []).map(function (f) {
      if (!ids[f.id]) return "(" + f.name + " was made here; its text isn't shown.)";
      return "[[file: " + f.name + "]]\n" + f.source + "\n[[/file]]" + (f.info && f.info.problems ? "\n(The app found mistakes in it: " + f.info.problems.join("; ") + ")" : "");
    }).join("\n");
  }

  /* ================= the card, the preview and the file itself ================= */

  const LABEL = { docx: "Word", xlsx: "Excel", pptx: "PowerPoint", pdf: "PDF", csv: "CSV", tsv: "TSV", txt: "Text", md: "Markdown", markdown: "Markdown", html: "Web page", htm: "Web page" };
  const MIME = { docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    pdf: "application/pdf", csv: "text/csv", html: "text/html", htm: "text/html", json: "application/json" };
  const COLOR = { docx: "#2b6cb0", xlsx: "#1d7f4e", csv: "#1d7f4e", tsv: "#1d7f4e", pptx: "#c2571a", pdf: "#c53030" };

  function meta(f) {
    const i = f.info || {}, n = function (v, one, many) { return tr(v === 1 ? one : many, { n: v }); };
    const what = i.slides !== undefined ? n(i.slides, "{n} slide", "{n} slides") : i.sheets > 1 ? n(i.sheets, "{n} sheet", "{n} sheets") : i.rows !== undefined ? n(i.rows, "{n} row", "{n} rows")
      : i.words ? n(i.words, "{n} word", "{n} words") : i.lines ? n(i.lines, "{n} line", "{n} lines") : "";
    return [tr(LABEL[f.kind] || f.kind.toUpperCase()), what].filter(Boolean).join(" · ");
  }

  function sheetIcon(f) {
    const inner = f.kind === "xlsx" || f.kind === "csv" || f.kind === "tsv" ? '<path d="M8 12h8M8 16h8M12 12v6"/>' : f.kind === "pptx" ? '<rect x="8" y="11.500" width="8" height="5.500" rx="1"/>' : DOCS.indexOf(f.kind) >= 0 || /^(txt|md|markdown)$/.test(f.kind) ? '<path d="M8 12h8M8 15h8M8 18h5"/>' : '<path d="m10 12-2 2.500 2 2.500M14 12l2 2.500-2 2.500"/>';
    return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.500 2.500H7a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M13.500 2.500V8H19"/>' + inner + "</svg>";
  }
  const DOWN = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7.500 10.500 12 15l4.500-4.500M5 19.500h14"/></svg>';

  /* again: the same name was made earlier in this chat */
  function card(f, again) {
    const esc = LM.ui.escapeHtml, bad = f.info && f.info.problems;
    return '<div class="bf-card" data-file="' + esc(f.id) + '"><button type="button" class="bf-open" aria-label="' + esc(tr("Open {name}", { name: f.name })) + '"><span class="bf-ic" style="--c:' + (COLOR[f.kind] || "#64748b") + '">' + sheetIcon(f) + "</span><span class=\"bf-text\"><strong>" + esc(f.name) + "</strong><small>" + esc((again ? tr("Updated") + " · " : "") + meta(f)) + "</small>" +
      (bad ? '<small class="bf-bad">' + esc(tr(bad.length === 1 ? "1 formula to check" : "{n} formulas to check", { n: bad.length })) + "</small>" : "") + '</span></button><button type="button" class="bf-save" aria-label="' + esc(tr("Download {name}", { name: f.name })) + '" title="' + esc(tr("Download")) + '">' + DOWN + "</button></div>";
  }

  /* the file's own bytes. A CSV or text file starts with the mark that says
     UTF-8: without it Excel can show Thai as nonsense. */
  async function bytes(f) {
    if (f.kind === "pdf") await LM.docs.loadFonts(f.source);
    if (LM.docs.kinds.indexOf(f.kind) >= 0) return LM.docs.make(f.kind, f.source, { name: f.name }).data;
    if (f.kind === "pdf") return new Uint8Array(await window.luminaDesktop.files.pdf(LM.docs.html("pdf", f.source, { name: f.name })));
    const text = f.kind === "csv" || f.kind === "tsv" ? LM.docs.safeCsv(f.source) : f.source;
    return LM.docs.utf8((/^(csv|tsv|txt)$/.test(f.kind) && text[0] !== "\ufeff" ? "\ufeff" : "") + text);
  }
  const canPdf = function () { return !!(window.luminaDesktop && window.luminaDesktop.files && window.luminaDesktop.files.pdf); };

  async function save(f) {
    /* a browser makes a PDF by printing; the desktop app writes one itself */
    if (f.kind === "pdf" && !canPdf()) { await LM.docs.loadFonts(f.source); print(f); return; }
    try {
      const url = URL.createObjectURL(new Blob([await bytes(f)], { type: MIME[f.kind] || "text/plain;charset=utf-8" })), a = document.createElement("a");
      a.href = url;
      a.download = f.name;
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
    } catch (e) { LM.ui.toast(tr("Couldn't save {name}.", { name: f.name }), "error"); }
  }

  /* Print, or "Save as PDF" in the same window. The page holds no scripts
     (js/docs-files.js), and the frame wouldn't run any. */
  function print(f) {
    const html = LM.docs.html(f.kind, f.source, { name: f.name });
    /* a phone prints from a page of its own */
    if (window.matchMedia("(hover: none)").matches) {
      const url = URL.createObjectURL(new Blob([html], { type: "text/html" })), w = window.open(url, "_blank");
      if (!w) LM.ui.toast(tr("Allow pop-ups to open the PDF."), "warn");
      else setTimeout(function () { try { w.print(); } catch (e) { /* it's open; Share has Print */ } }, 700);
      setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
      return;
    }
    const old = document.getElementById("bf-print");
    if (old) old.remove();
    const frame = document.createElement("iframe");
    frame.id = "bf-print";
    frame.setAttribute("sandbox", "allow-same-origin allow-modals");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:794px;height:1123px;border:0;visibility:hidden;pointer-events:none";
    frame.onload = function () {
      /* the name of the PDF the browser suggests comes from the page on screen */
      const was = document.title;
      document.title = f.name.replace(/\.[a-z0-9]+$/i, "");
      const d = frame.contentDocument, fonts = d && d.fonts ? d.fonts.ready : Promise.resolve();
      Promise.race([fonts, new Promise(function (r) { setTimeout(r, 3000); })]).then(function () { setTimeout(function () { frame.contentWindow.focus(); frame.contentWindow.print(); document.title = was; }, 60); });
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
  }

  /* a page a model wrote may move and style itself, and reach nothing */
  const SHUT = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; img-src data: blob:; font-src data:; media-src data:">';

  /* A PDF's look, by hand: every font and color is one tap away, whatever
     the model made of the request. */
  const LOOK_NAMES = { clean: "Clean", bold: "Bold", report: "Formal", magazine: "Magazine", playful: "Playful", elegant: "Elegant", minimal: "Minimal", notes: "Study notes" };
  const FONT_NAMES = { official: "Official", easy: "Easy to read", modern: "Modern", geometric: "Geometric", bold: "Bold", rounded: "Rounded", tech: "Tech", serif: "Serif", slab: "Storybook", luxury: "Fashion", handwritten: "Handwritten", calligraphy: "Calligraphy" };
  function menu() {
    const S = LM.docs.style, rows = function (o) { return Object.keys(o).map(function (k) { return [k, o[k]]; }); };
    return { looks: rows(LOOK_NAMES), fonts: rows(FONT_NAMES), colors: S.MENU.colors.map(function (c) { return [c, c[0].toUpperCase() + c.slice(1), S.colorsOf(c)[0]]; }) };
  }
  function dress(f) { return LM.docs.style.split(f.source).spec || { look: "clean", font: "modern", color: "blue" }; }
  function styleBar(f) {
    const S = LM.docs.style, esc = LM.ui.escapeHtml, now = dress(f);
    const pick = function (key, label, names) { return '<label class="bf-pick"><span>' + esc(tr(label)) + '</span><select data-style="' + key + '">' + Object.keys(names).map(function (k) { return '<option value="' + k + '"' + ((key === "font" ? now.font : now.look) === k ? " selected" : "") + ">" + esc(tr(names[k])) + "</option>"; }).join("") + "</select></label>"; };
    return '<div class="bf-style">' + pick("look", "Look", LOOK_NAMES) + pick("font", "Font", FONT_NAMES) + '<div class="bf-dots" role="group" aria-label="' + esc(tr("Color")) + '">' + S.MENU.colors.map(function (c) {
      const l = S.colorsOf(c), bg = l.length > 1 ? "conic-gradient(" + l.concat(l[0]).map(function (h) { return "#" + h; }).join(",") + ")" : "#" + l[0];
      return '<button type="button" data-color="' + c + '" aria-pressed="' + (now.color === c) + '" aria-label="' + esc(tr(c[0].toUpperCase() + c.slice(1))) + '" title="' + esc(tr(c[0].toUpperCase() + c.slice(1))) + '" style="background:' + bg + '"></button>';
    }).join("") + "</div></div>";
  }
  function restyle(f, key, value) {
    const S = LM.docs.style, s = S.split(f.source), now = Object.assign({}, dress(f));
    now[key] = value;
    if (key === "font") now.title = value;
    f.source = S.line(now) + "\n\n" + s.rest;
  }

  /* changed: called after the look was changed here, to keep it */
  function open(f, changed) {
    const U = LM.botUI, esc = LM.ui.escapeHtml, drawn = DOCS.indexOf(f.kind) >= 0 || f.kind === "csv", web = f.kind === "html" || f.kind === "htm";
    const bad = f.info && f.info.problems;
    const p = U.panel({ title: f.name, cls: "bf-view", label: f.name, html:
      '<div class="bf-bar"><button type="button" class="bot-primary" data-save>' + DOWN + esc(tr("Download")) + "</button>" + (drawn && f.kind !== "pdf" || (f.kind === "pdf" && canPdf()) ? '<button type="button" class="bot-ghost" data-print>' + esc(tr("Print")) + "</button>" : "") + (drawn || web ? "" : '<button type="button" class="bot-ghost" data-copy>' + esc(tr("Copy")) + "</button>") + "</div>" +
      (f.kind === "pdf" && changed ? styleBar(f) : "") +
      (bad ? '<ul class="bf-problems">' + bad.map(function (b) { return "<li>" + esc(b) + "</li>"; }).join("") + "</ul>" : "") +
      (drawn || web ? '<iframe class="bf-frame" title="' + esc(f.name) + '" sandbox="' + (web ? "allow-scripts" : "allow-popups allow-popups-to-escape-sandbox") + '"></iframe>' : '<pre class="bf-code"></pre>') });
    const show = function () { const frame = p.body.querySelector("iframe"), was = f.source; LM.docs.loadFonts(f.kind === "pdf" ? was : "").then(function () { if (was === f.source) frame.srcdoc = LM.docs.html(f.kind, was, { name: f.name }); }); };
    if (drawn) show();
    else if (web) p.body.querySelector("iframe").srcdoc = SHUT + f.source;
    else p.body.querySelector("pre").textContent = f.source;
    p.body.addEventListener("change", function (e) {
      const k = e.target.dataset.style;
      if (k) { restyle(f, k, e.target.value); show(); changed(); }
    });
    p.body.addEventListener("click", function (e) {
      const dot = e.target.closest("[data-color]");
      if (dot) {
        restyle(f, "color", dot.dataset.color);
        p.body.querySelectorAll("[data-color]").forEach(function (b) { b.setAttribute("aria-pressed", String(b === dot)); });
        show(); changed();
      } else if (e.target.closest("[data-save]")) save(f);
      else if (e.target.closest("[data-print]")) print(f);
      else if (e.target.closest("[data-copy]")) LM.ui.copyText(f.source).then(function (ok) { LM.ui.toast(tr(ok ? "Copied" : "Couldn't copy"), ok ? "ok" : "error"); });
    });
  }

  LM.botFiles = { split: split, clean: clean, writing: writing, make: make, finish: finish, restyled: restyled, restyle: restyle, menu: menu, dress: dress, claims: claims, wanted: wanted, isThai: isThai, PROMPT: PROMPT, shown: shown, history: history,
    meta: meta, card: card, bytes: bytes, save: save, print: print, open: open, icon: sheetIcon, color: function (f) { return COLOR[f.kind] || "#64748b"; } };
})();
