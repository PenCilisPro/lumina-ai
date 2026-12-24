/* Lumina AI — real files from what a model writes, part 1 of 3.
   Markdown goes in; Word (.docx), Excel (.xlsx), PowerPoint (.pptx) and a
   page to print as PDF come out. The layout is decided here, so a small
   model only has to get the words right.

     js/docs.js        reading the Markdown, numbers, charts, zip
     js/docs-sheet.js  spreadsheets: cells, formulas, .xlsx
     js/docs-files.js  documents and slides, and LM.docs.make / .html

   Plain JavaScript with no page, no network and no libraries, because four
   places run these same files: the website, the desktop app (its window and
   its main process), the tests in Node, and the iPhone app, which has a copy
   (ios-bot/LuminaBot/Resources, kept equal by test/docs.test.js) and runs it
   with JavaScriptCore. So: no TextEncoder, no DOM, no Blob.              */
(function (root) {
  "use strict";

  /* ================= look =================
     Chart colours in a fixed order that stays apart for colour-blind readers. */
  const SERIES = ["257DE0", "F47230", "00B894", "F2A600", "EE7FAC", "008A17", "6A4CE2", "EC4647"];
  const LOOK = { INK: "1F2933", SOFT: "5F6B7A", BLUE: "1757AC", DEEP: "0F2F57", LINE: "D9DEE5", TINT: "E9F1FC", PALE: "F4F6F9", FONT: "Calibri", THAI: "Leelawadee UI", MONO: "Consolas" };
  const INK = LOOK.INK, SOFT = LOOK.SOFT, FONT = LOOK.FONT, THAI = LOOK.THAI;

  /* ================= bytes and zip ================= */

  /* without what XML can't hold, and halves of an emoji */
  function safe(s) {
    return String(s == null ? "" : s)
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
      .replace(/[\ud800-\udbff](?![\udc00-\udfff])/g, "").replace(/(^|[^\ud800-\udbff])[\udc00-\udfff]/g, "$1");
  }
  function x(s) { return safe(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }

  function utf8(s) {
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) c = 0x10000 + ((c - 0xd800) << 10) + (s.charCodeAt(++i) - 0xdc00);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | c >> 6, 0x80 | c & 63);
      else if (c < 0x10000) out.push(0xe0 | c >> 12, 0x80 | c >> 6 & 63, 0x80 | c & 63);
      else out.push(0xf0 | c >> 18, 0x80 | c >> 12 & 63, 0x80 | c >> 6 & 63, 0x80 | c & 63);
    }
    return Uint8Array.from(out);
  }

  const CRC = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC.push(c >>> 0); }
  function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

  /* files: [[name, text or bytes]]. Stored, not squeezed: every Office app opens that. */
  function zip(files) {
    const parts = [], dir = [];
    let at = 0;
    const le = function (list) { const o = []; list.forEach(function (p) { for (let i = 0; i < p[1]; i++) o.push(Math.floor(p[0] / Math.pow(256, i)) & 255); }); return Uint8Array.from(o); };
    const add = function (b) { parts.push(b); at += b.length; };
    files.forEach(function (f) {
      const name = utf8(f[0]), data = typeof f[1] === "string" ? utf8(f[1]) : f[1], from = at;
      /* dated 2026-01-01, always: the same words give the same file */
      const meta = [[20, 2], [0x800, 2], [0, 2], [0, 2], [0x5c21, 2], [crc32(data), 4], [data.length, 4], [data.length, 4], [name.length, 2], [0, 2]];
      add(le([[0x04034b50, 4]].concat(meta)));
      add(name);
      add(data);
      dir.push(le([[0x02014b50, 4], [20, 2]].concat(meta, [[0, 2], [0, 2], [0, 2], [0, 4], [from, 4]])), name);
    });
    const start = at;
    dir.forEach(add);
    add(le([[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [at - start, 4], [start, 4], [0, 2]]));
    const out = new Uint8Array(at);
    let p = 0;
    parts.forEach(function (b) { out.set(b, p); p += b.length; });
    return out;
  }

  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  function base64(b) {
    const out = [];
    for (let i = 0; i < b.length; i += 3) {
      const n = b[i] << 16 | (b[i + 1] || 0) << 8 | (b[i + 2] || 0);
      out.push(B64[n >> 18] + B64[n >> 12 & 63] + (i + 1 < b.length ? B64[n >> 6 & 63] : "=") + (i + 2 < b.length ? B64[n & 63] : "="));
    }
    return out.join("");
  }

  /* ================= Markdown: words =================
     -> runs [{ t, b, i, s, u, code, href, sup, sub }]; { br: true } is a new line */

  const SIGNS = { alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", theta: "θ", lambda: "λ", mu: "μ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", omega: "ω", eta: "η",
    Delta: "Δ", Sigma: "Σ", Omega: "Ω", Pi: "Π", Phi: "Φ", Gamma: "Γ", Theta: "Θ", Lambda: "Λ",
    times: "×", cdot: "·", div: "÷", pm: "±", mp: "∓", leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠", approx: "≈", equiv: "≡", infty: "∞", sum: "Σ", int: "∫", partial: "∂",
    rightarrow: "→", to: "→", Rightarrow: "⇒", leftarrow: "←", leftrightarrow: "↔", degree: "°", circ: "°", angle: "∠", therefore: "∴", in: "∈", cup: "∪", cap: "∩", subset: "⊂", ldots: "…", dots: "…", cdots: "⋯",
    quad: "  ", qquad: "    ", ",": " ", ";": " ", "!": "" };
  function group(s, i) {            /* {…}, one character or \command -> [inside, next] */
    if (s[i] === "\\") { const m = /^\\[a-zA-Z]+/.exec(s.slice(i)); if (m) return [m[0], i + m[0].length]; }
    if (s[i] !== "{") return [s[i] || "", i + 1];
    let d = 0;
    for (let j = i; j < s.length; j++) {
      if (s[j] === "{") d++;
      else if (s[j] === "}" && --d === 0) return [s.slice(i + 1, j), j + 1];
    }
    return [s.slice(i + 1), s.length];
  }
  /* a formula as text a person can read, with real raised and lowered characters */
  function tex(s, set) {
    const out = [];
    const put = function (t, more) { if (t) out.push(Object.assign({ t: t }, set, more)); };
    const all = function (r) { r.forEach(function (q) { out.push(q); }); };
    const wrap = function (g) { const r = tex(g, set), t = plain(r); if (t.length > 1 && !/^[\w.]+$/.test(t)) { put("("); all(r); put(")"); } else all(r); };
    s = s.replace(/\\(?:left|right|displaystyle)(?![a-zA-Z]) ?/g, "").replace(/\\(?:text|mathrm|mathbf|textbf|operatorname)\s*\{([^{}]*)\}/g, "$1");
    for (let i = 0; i < s.length;) {
      const c = s[i];
      if (c === "\\") {
        const m = /^\\([a-zA-Z]+|.)/.exec(s.slice(i)), n = m ? m[1] : "";
        i += m ? m[0].length : 1;
        if (/^[dt]?frac$/.test(n)) { const a = group(s, i), b = group(s, a[1]); i = b[1]; wrap(a[0]); put("/"); wrap(b[0]); }
        else if (n === "sqrt") {
          let deg = "";
          if (s[i] === "[") { const e = s.indexOf("]", i); deg = s.slice(i + 1, e); i = e + 1; }
          const a = group(s, i); i = a[1];
          put(deg, { sup: true }); put("√"); wrap(a[0]);
        } else put(Object.prototype.hasOwnProperty.call(SIGNS, n) ? SIGNS[n] : n);
      } else if (c === "^" || c === "_") {
        const g = group(s, i + 1); i = g[1];
        if (g[0] === "\\circ") put("°"); else put(plain(tex(g[0], {})), c === "^" ? { sup: true } : { sub: true });
      } else if (c === "{" || c === "}") i++;
      else { const m = /^[^\\^_{}]+/.exec(s.slice(i)); put(m[0]); i += m[0].length; }
    }
    return out;
  }

  const TOKEN = [
    "\\\\([\\\\`*_~\\[\\]|#$>-])",                                      /* 1 escaped */
    "`([^`\\n]+)`",                                                      /* 2 code */
    "\\[([^\\]\\n]+)\\]\\((https?:\\/\\/[^)\\s]+|mailto:[^)\\s]+)\\)",   /* 3 4 link */
    "\\*\\*\\*(?!\\s)([^\\n]+?)\\*\\*\\*",                               /* 5 */
    "\\*\\*(?!\\s)([^\\n]+?)\\*\\*(?!\\*)",                              /* 6 */
    "(?<![\\w_])__(?![\\s_])([^\\n]+?)__(?![\\w_])",                     /* 7 */
    "(?<![\\w*])\\*(?![\\s*])([^*\\n]+?)\\*(?![\\w*])",                  /* 8 */
    "(?<![\\w_])_(?![\\s_])([^_\\n]+?)_(?![\\w_])",                      /* 9 */
    "~~(?!\\s)([^\\n]+?)~~",                                             /* 10 */
    "<(u|sup|sub)>([^<]*)<\\/\\11>",                                     /* 11 12 */
    "\\$\\$([^$]+)\\$\\$",                                               /* 13-16 formula */
    "\\\\\\(([\\s\\S]+?)\\\\\\)",
    "\\\\\\[([\\s\\S]+?)\\\\\\]",
    "\\$(?!\\s)([^$\\n]*[\\\\^_=][^$\\n]*?|[A-Za-z])\\$(?!\\d)",
    "(https?:\\/\\/[^\\s<>()\\[\\]]+[^\\s<>()\\[\\].,;:!?'\"])",         /* 17 bare link */
    "<br\\s*\\/?>|\\n"                                                   /* new line */
  ].join("|");

  function inline(s, set) {
    set = set || {};
    s = safe(s);
    const out = [], re = new RegExp(TOKEN, "g");
    let at = 0, m;
    const put = function (t, more) { if (t) out.push(Object.assign({ t: t }, set, more)); };
    const deep = function (t, more) { inline(t, Object.assign({}, set, more)).forEach(function (r) { out.push(r); }); };
    while ((m = re.exec(s))) {
      put(s.slice(at, m.index));
      at = m.index + m[0].length;
      const f = m[13] || m[14] || m[15] || m[16];
      if (m[1] !== undefined) put(m[1]);
      else if (m[2] !== undefined) put(m[2], { code: true });
      else if (m[3] !== undefined) deep(m[3], { href: m[4] });
      else if (m[5] !== undefined) deep(m[5], { b: true, i: true });
      else if (m[6] !== undefined || m[7] !== undefined) deep(m[6] || m[7], { b: true });
      else if (m[8] !== undefined || m[9] !== undefined) deep(m[8] || m[9], { i: true });
      else if (m[10] !== undefined) deep(m[10], { s: true });
      else if (m[11] !== undefined) deep(m[12], m[11] === "u" ? { u: true } : m[11] === "sup" ? { sup: true } : { sub: true });
      else if (f !== undefined) tex(f, set).forEach(function (r) { out.push(r); });
      else if (m[17] !== undefined) put(m[17], { href: m[17] });
      else out.push({ br: true });
    }
    put(s.slice(at));
    return out;
  }
  function plain(runs) { return runs.map(function (r) { return r.br ? "\n" : r.t; }).join(""); }

  /* ================= Markdown: blocks ================= */

  function cellsOf(line) {
    let t = line.trim();
    if (t[0] === "|") t = t.slice(1);
    if (/(^|[^\\])\|$/.test(t)) t = t.slice(0, -1);
    const out = [""];
    let code = false;
    for (let i = 0; i < t.length; i++) {
      if (t[i] === "\\" && t[i + 1] === "|") { out[out.length - 1] += "|"; i++; }
      else if (t[i] === "|" && !code) out.push("");
      else { if (t[i] === "`") code = !code; out[out.length - 1] += t[i]; }
    }
    return out.map(function (c) { return c.trim(); });
  }
  const RULE_ROW = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  const LIST = /^(\s*)(?:([-*•+])|(\d{1,3})[.)])\s+(.*)$/;

  function csv(text) {
    const s = safe(text).replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").replace(/^\n+|\n+$/g, "");
    const first = s.split("\n")[0], n = function (c) { return first.split(c).length; };
    const sep = n("\t") > n(",") ? "\t" : n(";") > n(",") ? ";" : ",";
    const rows = [[""]];
    let q = false;
    for (let i = 0; i < s.length; i++) {
      const row = rows[rows.length - 1], c = s[i], k = row.length - 1;
      if (q) { if (c !== '"') row[k] += c; else if (s[i + 1] === '"') { row[k] += '"'; i++; } else q = false; }
      else if (c === '"' && !row[k].trim()) { row[k] = ""; q = true; }
      else if (c === sep) row.push("");
      else if (c === "\n") rows.push([""]);
      else row[k] += c;
    }
    return rows.map(function (r) { return r.map(function (c) { return c.trim(); }); }).filter(function (r) { return r.some(Boolean); });
  }

  /* ```chart
     type: bar | hbar | stacked | line | pie
     title: Sales by month
     | Month | Sales |          rows as a table or as CSV,
     …                          or, in a spreadsheet, columns: Month, Sales
     ```                                                                   */
  function chartOf(text, lang) {
    const ch = { type: "chart", kind: "", title: "", labels: [], series: [], columns: null }, rows = [];
    const list = function (v) { return v.split(",").map(function (c) { return c.trim(); }).filter(Boolean); };
    text.split("\n").forEach(function (l) {
      const m = /^\s*(type|chart|kind|title|columns?|x|y|unit)\s*[:=]\s*(.*)$/i.exec(l);
      if (m && l.indexOf("|") < 0) {
        const k = m[1].toLowerCase(), v = m[2].trim().replace(/^["']|["']$/g, "");
        if (k === "title") ch.title = v;
        else if (/^col/.test(k)) ch.columns = list(v);
        else if (k === "x") ch.columns = [v].concat(ch.columns || []);
        else if (k === "y") ch.columns = (ch.columns || []).concat(list(v));
        else if (k !== "unit") ch.kind = v;
      } else if (l.trim() && !RULE_ROW.test(l)) rows.push(l);
    });
    const say = (ch.kind + " " + (lang || "")).toLowerCase();
    ch.kind = /pie|dough|donut/.test(say) ? "pie" : /line|area|trend/.test(say) ? "line" : /stack/.test(say) ? "stacked" : /hbar|horiz/.test(say) ? "hbar" : "bar";
    let table = rows.some(function (l) { return l.indexOf("|") >= 0; }) ? rows.map(cellsOf) : rows.length ? csv(rows.join("\n")) : [];
    /* no names over the columns: the first row is already data */
    if (table.length && table[0].length > 1 && table[0].slice(1).every(function (c) { return typeof value(c).n === "number" && !/^(19|20|25)\d\d$/.test(c); })) table = [["", ch.title || "Value"]].concat(table);
    if (table.length > 1) {
      const head = table[0];
      ch.labels = table.slice(1).map(function (r) { return plain(inline(r[0] || "")); });
      for (let c = 1; c < head.length && ch.series.length < SERIES.length; c++) {
        const vals = table.slice(1).map(function (r) { const v = value(r[c] || ""); return typeof v.n === "number" ? (v.fmt === "pct" ? Math.round(v.n * 1e6) / 1e4 : v.n) : null; });
        if (vals.some(function (v) { return v !== null; })) ch.series.push({ name: plain(inline(head[c])) || "Series " + c, values: vals });
      }
      /* more slices than a circle can show: bars say it better */
      if (ch.kind === "pie" && ch.series.length > 1) ch.kind = "bar";
      if (ch.kind === "pie" && ch.labels.length > 6) ch.kind = "hbar";
    }
    return ch;
  }

  function parse(md) {
    const lines = safe(md).replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n"), out = [];
    let para = [];
    const flush = function () { if (para.length) out.push({ type: "p", runs: inline(para.join("\n")), text: para.join("\n") }); para = []; };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i], t = line.trim();
      let m;
      if (!t) { flush(); continue; }
      if ((m = /^(`{3,}|~{3,})\s*([\w+#.-]*)\s*(.*)$/.exec(t))) {
        flush();
        const body = [], end = new RegExp("^\\" + m[1][0] + "{" + m[1].length + ",}$");
        for (i++; i < lines.length && !end.test(lines[i].trim()); i++) body.push(lines[i]);
        const text = body.join("\n");
        if (/^chart/i.test(m[2])) out.push(chartOf(text, m[2] + " " + m[3]));
        else if (/^(md|markdown|table)$/i.test(m[2])) parse(text).forEach(function (b) { out.push(b); });
        else if (/^csv$/i.test(m[2]) && text.trim()) out.push(tableOf(csv(text), []));
        else out.push({ type: "code", lang: m[2], text: text.replace(/\s+$/, "") });
        continue;
      }
      const under = lines[i + 1] || "";
      if (t.indexOf("|") >= 0 && RULE_ROW.test(under) && under.indexOf("-") >= 0 && (under.indexOf("|") >= 0 || cellsOf(t).length === 1)) {
        flush();
        const align = cellsOf(under).map(function (c) { return /^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : /^:-/.test(c) ? "left" : ""; }), rows = [cellsOf(t)];
        for (i += 2; i < lines.length && lines[i].indexOf("|") >= 0; i++) if (!RULE_ROW.test(lines[i])) rows.push(cellsOf(lines[i]));
        i--;
        out.push(tableOf(rows, align));
        continue;
      }
      if (/^(\\pagebreak|\\newpage|<!--\s*page ?break\s*-->|\[page ?break\])$/i.test(t)) { flush(); out.push({ type: "break" }); continue; }
      if (/^<!--.*-->$/.test(t)) continue;
      if (/^([-*_])(\s*\1){2,}$/.test(t)) { flush(); out.push({ type: "hr" }); continue; }
      if ((m = /^(#{1,6})\s+(.*?)\s*#*$/.exec(t))) { flush(); const r = inline(m[2].replace(/^\*\*(.*)\*\*$/, "$1")); out.push({ type: "heading", level: m[1].length, runs: r, text: plain(r) }); continue; }
      if (t[0] === ">") {
        flush();
        const body = [];
        for (; i < lines.length && lines[i].trim()[0] === ">"; i++) body.push(lines[i].trim().replace(/^>\s?/, ""));
        i--;
        const text = body.join("\n").trim().replace(/^\[!(\w+)\]\s*/, function (all, k) { return "**" + k[0].toUpperCase() + k.slice(1).toLowerCase() + ":** "; });
        out.push({ type: "quote", runs: inline(text), text: text });
        continue;
      }
      if (LIST.test(line)) {
        flush();
        const items = [], steps = [];
        for (; i < lines.length; i++) {
          const l = lines[i], k = LIST.exec(l);
          if (k) {
            const pad = k[1].length;
            while (steps.length && pad < steps[steps.length - 1]) steps.pop();
            if (!steps.length || pad > steps[steps.length - 1] + 1) steps.push(pad);
            const c = /^\[([ xX])\]\s+(.*)$/.exec(k[4]);
            items.push({ level: Math.min(steps.length - 1, 3), ordered: k[3] !== undefined, n: Number(k[3] || 0), check: c ? c[1] !== " " : null, text: c ? c[2] : k[4] });
          } else if (l.trim() && /^\s{2,}/.test(l)) items[items.length - 1].text += "\n" + l.trim();
          else if (!l.trim() && /^ {2,}\S/.test(lines[i + 1] || "")) continue;   /* a second paragraph of the same point */
          else if (!l.trim() && LIST.test(lines[i + 1] || "") && (/^\s/.test(lines[i + 1]) || (LIST.exec(lines[i + 1])[3] !== undefined) === items[0].ordered)) continue;
          else break;
        }
        i--;
        items.forEach(function (it) { it.runs = inline(it.text); });
        out.push({ type: "list", items: items });
        continue;
      }
      para.push(t);
    }
    flush();
    return out;
  }

  function tableOf(rows, align) {
    const n = Math.min(Math.max.apply(null, rows.map(function (r) { return r.length; }).concat(1)), 40);
    const raw = rows.map(function (r) { r = r.slice(0, n); while (r.length < n) r.push(""); return r; }), al = [];
    for (let c = 0; c < n; c++) {
      const body = raw.slice(1).map(function (r) { return r[c]; }).filter(function (v) { return v && !/^[-–—]$/.test(v); });
      const nums = body.filter(function (v) { const q = value(v); return (typeof q.n === "number" && q.fmt !== "date") || /^=/.test(v); });
      al.push(align[c] || (body.length && nums.length >= body.length * 0.7 ? "right" : "left"));
    }
    return { type: "table", raw: raw, align: al };
  }

  /* the last row adds the others up: shown in bold */
  const TOTAL = /^\**\s*(grand total|sub ?total|total|sum|average|avg|mean|net\b|balance|รวม|ยอดรวม|ทั้งหมด|ค่าเฉลี่ย|เฉลี่ย|คงเหลือ|สุทธิ)/i;

  /* ================= values in a table =================
     -> { n, fmt, dec, cur } for a number or a day, {} for words */
  function value(s) {
    let t = String(s == null ? "" : s).trim().replace(/^\*\*(.*)\*\*$/, "$1").trim(), m;
    if (!t || t.length > 40) return {};
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t))) {
      const y = +m[1] >= 2400 && +m[1] < 2700 ? +m[1] - 543 : +m[1], d = Date.UTC(y, +m[2] - 1, +m[3]);
      return new Date(d).getUTCMonth() !== +m[2] - 1 || y < 1900 ? {} : { n: d / 86400000 + 25569, fmt: "date" };
    }
    let neg = false, cur = "", pct = false;
    if (/^\(.*\d.*\)$/.test(t)) { neg = true; t = t.slice(1, -1).trim(); }
    if (/^[-−–]\s*(?=[\d.฿$€£¥₩₹])/.test(t)) { neg = !neg; t = t.replace(/^[-−–]\s*/, ""); }
    if (/^[฿$€£¥₩₹]/.test(t)) { cur = t[0]; t = t.slice(1).trim(); }
    else if ((m = /^(THB|USD|EUR)\s*(?=\d)/.exec(t))) { cur = { THB: "฿", USD: "$", EUR: "€" }[m[1]]; t = t.slice(m[0].length); }
    else if ((m = /\s*(บาท|฿|THB|€)$/.exec(t))) { cur = m[1] === "€" ? "€" : "฿"; t = t.slice(0, m.index); }
    if (/\s*%$/.test(t)) { pct = true; t = t.replace(/\s*%$/, ""); }
    if (!/^(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?$/.test(t) || !/\d/.test(t)) return {};
    /* 0812345678 and 007 are names, not amounts */
    if (/^0\d/.test(t) || t.replace(/\D/g, "").length > 15) return {};
    const dec = (t.split(".")[1] || "").length, n = Number(t.replace(/,/g, "")) * (neg ? -1 : 1);
    if (pct) return { n: Math.round(n * 1e10) / 1e12, fmt: "pct", dec: dec };
    return { n: n, fmt: cur ? "cur" : t.indexOf(",") >= 0 ? "sep" : dec ? "dec" : "int", dec: dec, cur: cur };
  }

  /* ================= how wide words are =================
     Thai vowels and tone marks sit above and below, and take no room. */
  function wide(s) {
    let n = 0;
    for (const c of String(s)) {
      const k = c.codePointAt(0);
      if (k === 0x0e31 || (k >= 0x0e34 && k <= 0x0e3a) || (k >= 0x0e47 && k <= 0x0e4e) || (k >= 0x300 && k < 0x370)) continue;
      n += (k >= 0x2e80 && k < 0xa4cf) || (k >= 0xac00 && k < 0xd7a4) || (k >= 0xff00 && k < 0xff61) || k > 0x1f000 ? 1.9
        : k >= 0x0e01 && k <= 0x0e5b ? 1.1 : /[mwMW@%]/.test(c) ? 1.6 : /[A-Z&]/.test(c) ? 1.2 : /[ilj.,:;'!|()[\] ]/.test(c) ? 0.55 : 1;
    }
    return n;
  }
  /* lines that text takes at `pt` points in `inches` */
  function linesAt(text, pt, inches, bold) {
    const per = Math.max(1, inches * 72 / (pt * 0.51 * (bold ? 1.07 : 1)));
    return String(text).split("\n").reduce(function (n, l) { return n + Math.max(1, Math.ceil(wide(l) / per)); }, 0);
  }

  function round(n) { return Math.round(n * 10) / 10; }
  function grouped(n, dec) {
    const p = (dec === undefined ? String(n) : n.toFixed(dec)).split(".");
    p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return p.join(".");
  }

  /* ================= packages: what Word, Excel and PowerPoint share ================= */

  const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  function rels(list) {
    return HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + list.map(function (r) {
      return '<Relationship Id="' + r[0] + '" Type="' + (r[1].indexOf("http") === 0 ? r[1] : REL + "/" + r[1]) + '" Target="' + x(r[2]) + '"' + (r[3] ? ' TargetMode="External"' : "") + "/>";
    }).join("") + "</Relationships>";
  }
  function types(parts) {
    return HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>' +
      parts.concat([["docProps/core.xml", "package.core-properties"]]).map(function (p) { return '<Override PartName="/' + p[0] + '" ContentType="application/vnd.openxmlformats-' + p[1] + '+xml"/>'; }).join("") + "</Types>";
  }
  /* the parts every one of them starts with */
  function shell(main, parts, title) {
    return [["[Content_Types].xml", types(parts)],
      ["_rels/.rels", rels([["rId1", "officeDocument", main], ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"]])],
      ["docProps/core.xml", HEAD + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + x(title) + "</dc:title><dc:creator>Lumina</dc:creator></cp:coreProperties>"]];
  }

  /* what the file is called, for its title when the text has none */
  function titleFrom(name) { return String(name || "").replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim(); }

  /* ================= charts ================= */

  function col(i) { let s = ""; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; }
  function solid(c) { return '<a:solidFill><a:srgbClr val="' + c + '"/></a:solidFill>'; }

  /* A native chart, which Word, Excel and PowerPoint can restyle.
     refs: { cat, name(i), val(i) } cell addresses · ext: the id of its own little workbook */
  function chartXml(ch, refs, ext) {
    const face = '<a:latin typeface="' + FONT + '"/><a:cs typeface="' + THAI + '"/>';
    const txPr = function (sz, color, b) { return '<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="' + sz + '" b="' + (b ? 1 : 0) + '">' + solid(color) + face + '</a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>'; };
    const pts = function (list, num) { return '<c:ptCount val="' + list.length + '"/>' + list.map(function (v, i) { return v === null || v === undefined ? "" : '<c:pt idx="' + i + '"><c:v>' + (num ? v : x(v)) + "</c:v></c:pt>"; }).join(""); };
    const one = ch.series.length === 1, few = ch.labels.length <= 8, pie = ch.kind === "pie", line = ch.kind === "line", stack = ch.kind === "stacked", flat = ch.kind === "hbar";
    const said = !pie && !line && !stack && one && few;      /* the number on each bar, instead of an axis */
    const labels = function () {
      const flags = '<c:showLegendKey val="0"/><c:showVal val="' + (said ? 1 : 0) + '"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="' + (pie ? 1 : 0) + '"/><c:showBubbleSize val="0"/>';
      return "<c:dLbls>" + (said || pie ? '<c:numFmt formatCode="' + (pie ? "0%" : "#,##0.##") + '" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>' + txPr(1100, pie ? "FFFFFF" : INK, pie) + (said ? '<c:dLblPos val="outEnd"/>' : "") : "") + flags + "</c:dLbls>";
    };
    const ser = ch.series.map(function (s, i) {
      const c = SERIES[i];
      return '<c:ser><c:idx val="' + i + '"/><c:order val="' + i + '"/><c:tx><c:strRef><c:f>' + x(refs.name(i)) + "</c:f><c:strCache>" + pts([s.name]) + "</c:strCache></c:strRef></c:tx>" +
        (pie ? ch.labels.map(function (l, k) { return '<c:dPt><c:idx val="' + k + '"/><c:bubble3D val="0"/><c:spPr>' + solid(SERIES[k % SERIES.length]) + '<a:ln w="19050">' + solid("FFFFFF") + "</a:ln></c:spPr></c:dPt>"; }).join("")
          : line ? '<c:spPr><a:ln w="28575" cap="rnd">' + solid(c) + '<a:round/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="7"/><c:spPr>' + solid(c) + '<a:ln w="12700">' + solid("FFFFFF") + "</a:ln></c:spPr></c:marker>"
            : "<c:spPr>" + solid(c) + '</c:spPr><c:invertIfNegative val="0"/>') + labels() +
        "<c:cat><c:strRef><c:f>" + x(refs.cat) + "</c:f><c:strCache>" + pts(ch.labels) + "</c:strCache></c:strRef></c:cat>" +
        "<c:val><c:numRef><c:f>" + x(refs.val(i)) + "</c:f><c:numCache><c:formatCode>General</c:formatCode>" + pts(s.values, true) + "</c:numCache></c:numRef></c:val>" + (line ? '<c:smooth val="0"/>' : "") + "</c:ser>";
    }).join("");
    const ids = '<c:axId val="111"/><c:axId val="222"/>';
    const plot = pie ? '<c:doughnutChart><c:varyColors val="1"/>' + ser + '<c:firstSliceAng val="0"/><c:holeSize val="52"/></c:doughnutChart>'
      : line ? '<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>' + ser + '<c:marker val="1"/>' + ids + "</c:lineChart>"
        : '<c:barChart><c:barDir val="' + (flat ? "bar" : "col") + '"/><c:grouping val="' + (stack ? "stacked" : "clustered") + '"/><c:varyColors val="0"/>' + ser + '<c:gapWidth val="' + (one ? 60 : 80) + '"/><c:overlap val="' + (stack ? 100 : -6) + '"/>' + ids + "</c:barChart>";
    const ticks = '<c:majorTickMark val="none"/><c:minorTickMark val="none"/>';
    const axes = pie ? "" :
      '<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="' + (flat ? "maxMin" : "minMax") + '"/></c:scaling><c:delete val="0"/><c:axPos val="' + (flat ? "l" : "b") + '"/><c:numFmt formatCode="General" sourceLinked="0"/>' + ticks + '<c:tickLblPos val="low"/><c:spPr><a:ln w="9525">' + solid("BFC6CF") + "</a:ln></c:spPr>" + txPr(1100, SOFT) + '<c:crossAx val="222"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>' +
      '<c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="' + (said ? 1 : 0) + '"/><c:axPos val="' + (flat ? "b" : "l") + '"/>' + (said ? "" : '<c:majorGridlines><c:spPr><a:ln w="6350">' + solid("E6E9EE") + "</a:ln></c:spPr></c:majorGridlines>") +
      '<c:numFmt formatCode="#,##0.##" sourceLinked="0"/>' + ticks + '<c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>' + txPr(1100, SOFT) + '<c:crossAx val="111"/><c:crosses val="' + (flat ? "max" : "autoZero") + '"/><c:crossBetween val="between"/></c:valAx>';
    return HEAD + '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="' + REL + '"><c:roundedCorners val="0"/><c:chart>' +
      (ch.title ? '<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:r><a:rPr lang="en-US" sz="1400" b="1">' + solid(INK) + face + "</a:rPr><a:t>" + x(ch.title) + '</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>' : "") +
      '<c:autoTitleDeleted val="' + (ch.title ? 0 : 1) + '"/><c:plotArea><c:layout/>' + plot + axes + "</c:plotArea>" + (pie || !one ? '<c:legend><c:legendPos val="' + (pie ? "r" : "b") + '"/><c:overlay val="0"/>' + txPr(1100, INK) + "</c:legend>" : "") +
      '<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>' + (ext ? '<c:externalData r:id="' + ext + '"><c:autoUpdate val="0"/></c:externalData>' : "") + "</c:chartSpace>";
  }
  /* The parts of a document's charts, each with a small workbook of its own
     numbers so "Edit data" works in Word and PowerPoint. dir: "word" or "ppt" */
  function chartParts(charts, dir) {
    const out = [];
    charts.forEach(function (ch, i) {
      const n = i + 1, end = ch.labels.length + 1;
      const rows = [[""].concat(ch.series.map(function (s) { return s.name; }))].concat(ch.labels.map(function (l, k) { return [l].concat(ch.series.map(function (s) { return s.values[k] === null ? "" : String(s.values[k]); })); }));
      const refs = { cat: "Data!$A$2:$A$" + end, name: function (k) { return "Data!$" + col(k + 1) + "$1"; }, val: function (k) { return "Data!$" + col(k + 1) + "$2:$" + col(k + 1) + "$" + end; } };
      out.push([dir + "/charts/chart" + n + ".xml", chartXml(ch, refs, "rId1")],
        [dir + "/charts/_rels/chart" + n + ".xml.rels", rels([["rId1", "package", "../embeddings/chart" + n + ".xlsx"]])],
        [dir + "/embeddings/chart" + n + ".xlsx", D.workbook([{ name: "Data", rows: rows, align: [], notes: [], charts: [] }], "Data").data]);
    });
    return out;
  }

  /* the same chart drawn as a picture, for a PDF and for looking at a file */
  function chartSvg(ch, W, H) {
    if (!ch.series.length) return "";
    const text = function (tx, ty, s, o) { o = o || {}; return '<text x="' + round(tx) + '" y="' + round(ty) + '" font-size="' + (o.size || 12) + '" fill="#' + (o.fill || SOFT) + '" text-anchor="' + (o.at || "middle") + '"' + (o.b ? ' font-weight="600"' : "") + ">" + x(s) + "</text>"; };
    const short = function (s, n) { return wide(s) > n ? s.slice(0, Math.max(1, Math.floor(n))) + "…" : s; };
    const tick = function (v) { const a = Math.abs(v); return a >= 1e6 ? round(v / 1e6) + "M" : a >= 1e4 ? round(v / 1e3) + "K" : grouped(Math.round(v * 100) / 100); };
    const rect = function (rx, ry, w, h, r, c) { return '<rect x="' + round(rx) + '" y="' + round(ry) + '" width="' + round(Math.max(0, w)) + '" height="' + round(Math.max(0, h)) + '" rx="' + r + '" fill="#' + c + '"/>'; };
    const rule = function (x1, x2, y1, y2, c) { return '<line x1="' + round(x1) + '" x2="' + round(x2) + '" y1="' + round(y1) + '" y2="' + round(y2) + '" stroke="#' + c + '"/>'; };
    const done = function (body) { return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + x(ch.title || "Chart") + '">' + body + "</svg>"; };
    let out = "", top = 12, foot = H - 8;
    if (ch.title) { out += text(W / 2, 20, ch.title, { size: 15.5, fill: INK, b: true }); top = 42; }
    const one = ch.series.length === 1, n = ch.labels.length;

    if (ch.kind === "pie") {
      const vals = ch.series[0].values.map(function (v) { return Math.max(0, v || 0); }), sum = vals.reduce(function (a, b) { return a + b; }, 0) || 1;
      const R = Math.min((H - top - 14) / 2, W * 0.24), cx = W * 0.32, cy = top + (H - top) / 2 - 2, lx = W * 0.6, ly = cy - (n - 1) * 13;
      let a = -Math.PI / 2;
      ch.labels.forEach(function (l, i) { out += rect(lx, ly + i * 26 - 10, 12, 12, 3, SERIES[i % 8]) + text(lx + 20, ly + i * 26 + 1, short(l, W * 0.36 / 7), { at: "start", fill: INK, size: 13.5 }); });
      vals.forEach(function (v, i) {
        if (!v) return;
        const b = a + Math.min(v / sum, 0.99999) * Math.PI * 2, big = b - a > Math.PI ? 1 : 0, q = R * 0.54, mid = (a + b) / 2;
        const p = function (r, t) { return round(cx + r * Math.cos(t)) + " " + round(cy + r * Math.sin(t)); };
        out += '<path d="M' + p(R, a) + " A" + round(R) + " " + round(R) + " 0 " + big + " 1 " + p(R, b) + " L" + p(q, b) + " A" + round(q) + " " + round(q) + " 0 " + big + " 0 " + p(q, a) + 'Z" fill="#' + SERIES[i % 8] + '" stroke="#fff" stroke-width="2"/>';
        if (v / sum >= 0.06) out += text(cx + R * 0.77 * Math.cos(mid), cy + R * 0.77 * Math.sin(mid) + 5, Math.round(v / sum * 100) + "%", { fill: "FFFFFF", b: true, size: 13 });
        a = b;
      });
      return done(out);
    }

    if (!one) {
      const names = ch.series.map(function (s) { return short(s.name, 24); }), w = names.map(function (q) { return 34 + wide(q) * 6.9; });
      let kx = (W - w.reduce(function (a, b) { return a + b; }, 0)) / 2;
      names.forEach(function (q, i) { out += rect(kx, H - 18, 11, 11, 3, SERIES[i]) + text(kx + 17, H - 8, q, { at: "start", fill: INK, size: 12.5 }); kx += w[i]; });
      foot -= 26;
    }
    const flat = ch.kind === "hbar", stack = ch.kind === "stacked", line = ch.kind === "line";
    const all = stack ? ch.labels.map(function (l, i) { return ch.series.reduce(function (a, s) { return a + Math.max(0, s.values[i] || 0); }, 0); }) : [].concat.apply([], ch.series.map(function (s) { return s.values.filter(function (v) { return v !== null; }); }));
    const hi = Math.max.apply(null, all.concat(0)), lo = Math.min.apply(null, all.concat(0)), raw = (hi - lo) / 4 || 1, pw = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), f = raw / pw;
    const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pw, tight = one && n <= 8 && ch.kind !== "line" && ch.kind !== "stacked", max = tight ? hi || step : Math.max(step, Math.ceil(hi / step - 1e-9) * step), min = Math.floor(lo / step + 1e-9) * step;
    const said = tight, full = function (v) { return Math.abs(v) >= 1e7 ? tick(v) : grouped(Math.round(v * 100) / 100); };
    const left = flat ? Math.min(W * 0.34, 18 + Math.max.apply(null, ch.labels.map(function (l) { return wide(l) * 6.8; }))) : said ? 14 : 50, right = W - (flat ? 58 : 14), base = foot - (flat ? 8 : 22);
    const at = function (v) { return flat ? left + (v - min) / (max - min) * (right - left) : base - (v - min) / (max - min) * (base - top - (said ? 18 : 6)); };
    const zero = at(0);
    if (!said) for (let v = min; v <= max + step / 1e6; v += step) out += flat ? rule(at(v), at(v), top, base, "E6E9EE") + text(at(v), base + 15, tick(v)) : rule(left, right, at(v), at(v), "E6E9EE") + text(left - 8, at(v) + 4, tick(v), { at: "end" });
    const band = (flat ? base - top : right - left) / n, slots = stack || line ? 1 : ch.series.length, thick = Math.min(band * 0.68 / slots, 54), every = flat ? 1 : Math.ceil(n * 46 / (right - left));
    ch.labels.forEach(function (l, i) {
      const mid = (flat ? top : left) + band * (i + 0.5);
      if (flat) out += text(left - 9, mid + 4, short(l, W * 0.34 / 7), { at: "end", fill: INK });
      else if (i % every === 0) out += text(mid, base + 17, short(l, band * every / 7), { size: 12 });
      let up = 0;
      if (!line) ch.series.forEach(function (s, k) {
        const v = s.values[i];
        if (v === null) return;
        const a = stack ? at(up) : zero, b = at(stack ? up + v : v), off = mid - thick * slots / 2 + (stack ? 0 : k * thick), t = thick - (slots > 1 ? 2 : 0);
        up += v;
        out += flat ? rect(Math.min(a, b), off, Math.abs(b - a), t, 3, SERIES[k]) : rect(off, Math.min(a, b), t, Math.abs(b - a) - (stack && k ? 2 : 0), stack ? 0 : 3, SERIES[k]);
        if (said) out += flat ? text(b + 7, off + t / 2 + 4, full(v), { at: "start", fill: INK }) : text(off + t / 2, v < 0 ? b + 16 : b - 7, full(v), { fill: INK, size: 12.5 });
      });
    });
    if (line) ch.series.forEach(function (s, k) {
      const p = [];
      s.values.forEach(function (v, i) { if (v !== null) p.push([round(left + band * (i + 0.5)), round(at(v))]); });
      out += '<polyline fill="none" stroke="#' + SERIES[k] + '" stroke-width="2.5" stroke-linejoin="round" points="' + p.map(function (q) { return q.join(","); }).join(" ") + '"/>' +
        (n <= 24 ? p.map(function (q) { return '<circle cx="' + q[0] + '" cy="' + q[1] + '" r="4" fill="#' + SERIES[k] + '" stroke="#fff" stroke-width="1.5"/>'; }).join("") : "");
    });
    out += flat ? rule(zero, zero, top, base, "BFC6CF") : rule(left, right, zero, zero, "BFC6CF");
    return done(out);
  }

  const D = {
    LOOK: LOOK, SERIES: SERIES, HEAD: HEAD, REL: REL, TOTAL: TOTAL,
    safe: safe, x: x, utf8: utf8, crc32: crc32, zip: zip, base64: base64, inline: inline, plain: plain, parse: parse, tableOf: tableOf, csv: csv, value: value, wide: wide, linesAt: linesAt,
    round: round, grouped: grouped, rels: rels, shell: shell, titleFrom: titleFrom, col: col, solid: solid, chartXml: chartXml, chartParts: chartParts, chartSvg: chartSvg
  };
  if (typeof module !== "undefined" && module.exports) module.exports = D;
  else { root.LM = root.LM || {}; root.LM.docs = D; }
})(typeof window !== "undefined" ? window : this);
