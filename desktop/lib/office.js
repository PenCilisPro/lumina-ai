/* Lumina — Word, Excel and PowerPoint files on this computer: reading them
   as text, and changing words or cells without touching the rest (styles,
   pictures and everything this doesn't know stay byte for byte).
   New ones are made by js/docs-files.js, the same as in the chat.        */
"use strict";

const zlib = require("zlib");
const path = require("path");

/* packaged apps have a copy beside this file (desktop/scripts/prepare-web.js) */
let made = null;
function docs() {
  if (!made) { try { made = require("./docs/docs-files.js"); } catch (e) { if (e.code !== "MODULE_NOT_FOUND") throw e; made = require("../../js/docs-files.js"); } }
  return made;
}
const KINDS = ["docx", "xlsx", "pptx"];
const kindOf = function (file) { return path.extname(String(file)).slice(1).toLowerCase(); };
const isOffice = function (file) { return KINDS.indexOf(kindOf(file)) >= 0; };
const MAX_PART = 40 * 1024 * 1024, MAX_ALL = 150 * 1024 * 1024;
const bad = function (m) { return Object.assign(new Error(m), { plain: true }); };

/* ---------------- the package ---------------- */

function unzip(buf) {
  let end = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66000; i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw bad("This file is damaged or isn't really an Office file.");
  const parts = [];
  let at = buf.readUInt32LE(end + 16), all = 0;
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw bad("This file is damaged.");
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20), full = buf.readUInt32LE(at + 24), nl = buf.readUInt16LE(at + 28), xl = buf.readUInt16LE(at + 30), cl = buf.readUInt16LE(at + 32), local = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nl), from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), raw = buf.subarray(from, from + size);
    all += full;
    if (full > MAX_PART || all > MAX_ALL || (method !== 0 && method !== 8)) throw bad("This file is too big to open here.");
    parts.push({ name: name, data: method ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_PART }) : Buffer.from(raw) });
    at += 46 + nl + xl + cl;
  }
  return parts;
}
function zip(parts) {
  const out = [], dir = [];
  let at = 0;
  parts.forEach(function (p) {
    const name = Buffer.from(p.name, "utf8"), pack = p.data.length > 200 ? zlib.deflateRawSync(p.data) : p.data, method = pack === p.data ? 0 : 8, h = Buffer.alloc(30), d = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(method, 8); h.writeUInt16LE(0x5c21, 12);
    h.writeUInt32LE(docs().crc32(p.data), 14); h.writeUInt32LE(pack.length, 18); h.writeUInt32LE(p.data.length, 22); h.writeUInt16LE(name.length, 26);
    d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(20, 4); h.copy(d, 6, 4, 30); d.writeUInt32LE(at, 42);
    out.push(h, name, pack); dir.push(d, name);
    at += 30 + name.length + pack.length;
  });
  const size = dir.reduce(function (n, b) { return n + b.length; }, 0), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(parts.length, 8); e.writeUInt16LE(parts.length, 10); e.writeUInt32LE(size, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat(out.concat(dir, e));
}
const find = function (parts, name) { return parts.find(function (p) { return p.name === name; }); };
const text = function (p) { return p ? p.data.toString("utf8") : ""; };
const un = function (s) { return s.replace(/&(lt|gt|quot|apos|amp|#x[0-9a-f]+|#\d+);/gi, function (all, k) { const v = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" }[k]; return v || String.fromCodePoint(/^#x/i.test(k) ? parseInt(k.slice(2), 16) : +k.slice(1)); }); };
const en = function (s) { return docs().x(s); };

/* ---------------- words: .docx and .pptx ----------------
   Text sits in runs (<w:t>, <a:t>), and Word splits a sentence into many:
   what a person sees as one line is one paragraph (<w:p>, <a:p>).         */

function wordParts(kind, parts) {
  const num = function (n) { return +(/(\d+)\.xml$/.exec(n) || [0, 0])[1]; };
  const names = parts.map(function (p) { return p.name; });
  return kind === "docx" ? names.filter(function (n) { return /^word\/(document|header\d*|footer\d*|footnotes)\.xml$/.test(n); }).sort(function (a, b) { return (b === "word/document.xml") - (a === "word/document.xml"); })
    : names.filter(function (n) { return /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(n); }).sort(function (a, b) { return /notes/.test(a) - /notes/.test(b) || num(a) - num(b); });
}
const RUN = /<(w|a):t(\s[^>]*)?>([^<]*)<\/\1:t>|<(?:w:tab|w:br|a:br)(?:\s[^>]*)?\/>|<a:br>[\s\S]*?<\/a:br>/g;
function paragraphs(xml, fn) {       /* fn(paragraph xml) -> new xml */
  /* innermost first: a text box is a paragraph inside a paragraph */
  return xml.replace(/<(w|a):p(?=[\s>])(?:(?!<\1:p[\s>])[\s\S])*?<\/\1:p>/g, fn);
}
function wordsIn(p) { return Array.from(p.matchAll(RUN), function (m) { return m[1] ? un(m[3]) : /tab/.test(m[0].slice(0, 7)) ? "\t" : "\n"; }).join(""); }

function readWords(kind, parts) {
  const out = [];
  wordParts(kind, parts).forEach(function (name) {
    const n = (/(\d+)\.xml$/.exec(name) || [])[1];
    if (kind === "pptx") out.push("", (/notes/.test(name) ? "[Notes of slide " : "[Slide ") + n + "]");
    else if (name !== "word/document.xml") { if (!/<w:t[\s>]/.test(text(find(parts, name)))) return; out.push("", "[" + name.slice(5, -4) + "]"); }
    /* a table row on one line */
    const flat = text(find(parts, name)).replace(/<(w|a):tr[\s>][\s\S]*?<\/\1:tr>/g, function (row, k) {
      const cells = row.split(new RegExp("<" + k + ":tc[\\s>]")).slice(1).map(function (c) { const l = []; paragraphs(c, function (p) { l.push(wordsIn(p)); return p; }); return l.join(" / "); });
      return "<" + k + ":p><" + k + ":t>" + en("| " + cells.join(" | ") + " |") + "</" + k + ":t></" + k + ":p>";
    });
    paragraphs(flat, function (p) {
      const head = /<w:pStyle w:val="(?:Heading(\d)|(Title))"/i.exec(p), t = wordsIn(p);
      if (t.trim()) out.push((head ? "#".repeat(head[2] ? 1 : Math.min(+head[1] + 1, 6)) + " " : /<w:numPr>/.test(p) ? "- " : "") + t);
      return p;
    });
  });
  return out.join("\n").trim();
}
/* "| a | b |" and "# Title" are how a file is shown, not what's in it */
function asShown(s) { return s.replace(/^(?:#{1,6} |- )/, "").replace(/^\| (.*) \|$/, "$1"); }

function editWords(kind, parts, from, to, every) {
  from = asShown(from); to = asShown(to);
  if (/\n/.test(from.trim())) throw bad("In a Word or PowerPoint file, change one line at a time.");
  let hits = 0;
  const jobs = [];
  wordParts(kind, parts).forEach(function (name) {
    const part = find(parts, name);
    const next = paragraphs(text(part), function (p) {
      const all = wordsIn(p), n = all.split(from).length - 1;
      if (!n) return p;
      hits += n;
      if (!every && hits > 1) return p;
      return replaceIn(p, from, to);
    });
    jobs.push([part, next]);
  });
  if (!hits) return 0;
  if (hits > 1 && !every) throw bad("That text appears " + hits + " times. Use a longer piece of it, or set replace_all: true.");
  jobs.forEach(function (j) { j[0].data = Buffer.from(j[1], "utf8"); });
  return hits;
}
/* the new words go into the run where the old ones began, so they look the same */
function replaceIn(p, from, to) {
  const runs = Array.from(p.matchAll(RUN), function (m) { return { at: m.index, len: m[0].length, t: m[1] ? un(m[3]) : "\u0001", k: m[1], attrs: m[2] || "" }; });
  const all = runs.map(function (r) { return r.t; }).join("");
  const spots = [];
  for (let i = all.indexOf(from); i >= 0; i = all.indexOf(from, i + from.length)) spots.push(i);
  let pos = 0;
  runs.forEach(function (r) { r.from = pos; pos += r.t.length; r.now = ""; });
  runs.forEach(function (r) {
    if (!r.k) return;
    for (let i = 0; i < r.t.length; i++) {
      const at = r.from + i, s = spots.find(function (q) { return at >= q && at < q + from.length; });
      if (s === undefined) r.now += r.t[i]; else if (at === s) r.now += to;
    }
  });
  let out = "", last = 0;
  runs.forEach(function (r) {
    if (!r.k) return;
    out += p.slice(last, r.at) + "<" + r.k + ":t" + (r.k === "w" && !/xml:space/.test(r.attrs) ? r.attrs + ' xml:space="preserve"' : r.attrs) + ">" + en(r.now.replace(/\n/g, " ")) + "</" + r.k + ":t>";
    last = r.at + r.len;
  });
  return out + p.slice(last);
}

/* ---------------- cells: .xlsx ---------------- */

function sheetsOf(parts) {
  const rels = text(find(parts, "xl/_rels/workbook.xml.rels"));
  return Array.from(text(find(parts, "xl/workbook.xml")).matchAll(/<sheet\s[^>]*>/g), function (m) {
    const id = (/r:id="([^"]+)"/.exec(m[0]) || [])[1], rel = Array.from(rels.matchAll(/<Relationship\s[^>]*>/g), function (r) { return r[0]; }).find(function (r) { return r.indexOf('Id="' + id + '"') >= 0; }) || "";
    const to = (/Target="([^"]+)"/.exec(rel) || [, ""])[1];
    return { name: un((/\sname="([^"]*)"/.exec(m[0]) || [, ""])[1]), part: to[0] === "/" ? to.slice(1) : "xl/" + to.replace(/^\.\//, "") };
  }).filter(function (s) { return find(parts, s.part); });
}
const CELL = /<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
/* which cell styles show a day: the number under it means nothing to a reader */
function dayStyles(parts) {
  const s = text(find(parts, "xl/styles.xml")), own = {};
  for (const m of s.matchAll(/<numFmt\s[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)) own[m[1]] = /[yd]/i.test(m[2].replace(/&quot;.*?&quot;|\[[^\]]*\]/g, ""));
  return Array.from(((/<cellXfs[\s\S]*?<\/cellXfs>/.exec(s) || [""])[0]).matchAll(/<xf\s[^>]*?numFmtId="(\d+)"/g), function (m) { return (+m[1] >= 14 && +m[1] <= 17) || +m[1] === 22 || !!own[m[1]]; });
}
function cellsIn(xml, strings, days) {
  const out = {};
  for (const m of xml.matchAll(CELL)) {
    const ref = (/\br="([A-Z]+\d+)"/.exec(m[1]) || [])[1], t = (/\bt="(\w+)"/.exec(m[1]) || [])[1], body = m[2] || "";
    if (!ref) continue;
    const v = (/<v[^>]*>([^<]*)<\/v>/.exec(body) || [])[1], f = (/<f[^>]*>([^<]*)<\/f>/.exec(body) || [])[1];
    const val = t === "s" ? strings[+v] || "" : t === "inlineStr" ? Array.from(body.matchAll(/<t[^>]*>([^<]*)<\/t>/g), function (x) { return un(x[1]); }).join("") : v === undefined ? "" : t === "b" ? (v === "1" ? "TRUE" : "FALSE") : !t && days[+(/\bs="(\d+)"/.exec(m[1]) || [0, -1])[1]] && +v > 0 && +v < 2958466 ? new Date((+v - 25569) * 86400000).toISOString().slice(0, 10) : un(v);
    if (val !== "" || f) out[ref] = { v: val, f: f ? un(f) : "" };
  }
  return out;
}
function stringsOf(parts) { return Array.from(text(find(parts, "xl/sharedStrings.xml")).matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g), function (m) { return Array.from((m[1] || "").replace(/<rPh[\s\S]*?<\/rPh>/g, "").matchAll(/<t[^>]*>([^<]*)<\/t>/g), function (x) { return un(x[1]); }).join(""); }); }
const split = function (ref) { const m = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/.exec(String(ref || "").trim().toUpperCase()); return m ? { col: docs().colNo(m[1]), row: +m[2], ref: m[1] + m[2] } : null; };

function readSheets(parts) {
  const strings = stringsOf(parts), days = dayStyles(parts);
  return sheetsOf(parts).map(function (s) {
    const cells = cellsIn(text(find(parts, s.part)), strings, days), at = Object.keys(cells).map(split);
    const rows = Array.from(new Set(at.map(function (c) { return c.row; }))).sort(function (a, b) { return a - b; }), wide = Math.min(at.reduce(function (n, c) { return Math.max(n, c.col); }, 0), 40);
    const head = Array.from({ length: wide + 1 }, function (_, i) { return docs().col(i); });
    return "[Sheet " + s.name + "]\nrow | " + head.join(" | ") + "\n" + rows.slice(0, 1500).map(function (r) {
      return r + " | " + head.map(function (c) { const x = cells[c + r]; return !x ? "" : x.f ? x.v + " {=" + x.f + "}" : x.v; }).join(" | ").replace(/\n/g, " ");
    }).join("\n") + (rows.length > 1500 ? "\n… " + (rows.length - 1500) + " more rows" : "");
  }).join("\n\n");
}

/* cells: [{ cell: "B3", value: "12" | "=SUM(B1:B2)" | "" }] */
function setCells(parts, sheet, cells) {
  const list = sheetsOf(parts), s = sheet ? list.find(function (x) { return x.name.toLowerCase() === String(sheet).toLowerCase(); }) : list[0];
  if (!s) throw bad("There is no sheet called “" + sheet + "”. The sheets are: " + list.map(function (x) { return x.name; }).join(", ") + ".");
  const part = find(parts, s.part);
  let xml = text(part).replace(/<sheetData\s*\/>/, "<sheetData></sheetData>");
  cells.forEach(function (q) {
    const at = split(q.cell), v = String(q.value === undefined || q.value === null ? "" : q.value);
    if (!at) throw bad("“" + q.cell + "” isn't a cell. Use names like B3.");
    if (/^=./.test(v) && docs().REACHES.test(v)) throw bad("That formula reaches outside the file, so it wasn't written.");
    const start = xml.indexOf("<sheetData"), from = xml.indexOf(">", start) + 1, to = xml.indexOf("</sheetData>");
    let data = xml.slice(from, to), row = null, before = 0;
    for (const m of data.matchAll(/<row\s([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const n = +(/\br="(\d+)"/.exec(m[1]) || [0, 0])[1];
      if (n === at.row) { row = { at: m.index, len: m[0].length, attrs: m[1], body: m[2] || "" }; break; }
      if (n < at.row) before = m.index + m[0].length;
    }
    if (!row) { data = data.slice(0, before) + '<row r="' + at.row + '"></row>' + data.slice(before); row = { at: before, len: ('<row r="' + at.row + '"></row>').length, attrs: 'r="' + at.row + '"', body: "" }; }
    /* its own look, or that of the cell above it (or before it, in the first row) */
    const look = function (ref) { const m = new RegExp("<c\\s(?=[^>]*\\br=\"" + ref + "\")[^>]*\\bs=\"(\\d+)\"").exec(data); return m ? m[1] : ""; };
    const style = look(at.ref) || (at.row > 2 && look(docs().col(at.col) + (at.row - 1))) || (at.col && look(docs().col(at.col - 1) + at.row)) || "";
    const num = docs().value(v), plain = typeof num.n === "number" && (num.fmt !== "date" || style) ? num.n : null;
    const cell = "<c r=\"" + at.ref + '"' + (style ? ' s="' + style + '"' : "") + (v === "" ? "/>" : /^=./.test(v) ? "><f>" + en(v.slice(1)) + "</f></c>" : plain !== null ? "><v>" + plain + "</v></c>" : ' t="inlineStr"><is><t xml:space="preserve">' + en(v) + "</t></is></c>");
    let body = row.body, put = 0, done = false;
    for (const m of body.matchAll(CELL)) {
      const c = split((/\br="([A-Z]+\d+)"/.exec(m[1]) || [])[1]);
      if (c && c.col === at.col) { body = body.slice(0, m.index) + cell + body.slice(m.index + m[0].length); done = true; break; }
      if (c && c.col < at.col) put = m.index + m[0].length;
    }
    if (!done) body = body.slice(0, put) + cell + body.slice(put);
    data = data.slice(0, row.at) + "<row " + row.attrs.replace(/\s*\bspans="[^"]*"/, "") + ">" + body + "</row>" + data.slice(row.at + row.len);
    xml = xml.slice(0, from) + data + xml.slice(to);
  });
  part.data = Buffer.from(xml.replace(/<dimension\s[^>]*\/>/, ""), "utf8");
  /* Excel works everything out again when it opens */
  const book = find(parts, "xl/workbook.xml");
  let w = text(book);
  w = /<calcPr\s/.test(w) ? w.replace(/<calcPr\s([^>]*?)\/?>(<\/calcPr>)?/, function (m, a) { return "<calcPr " + a.replace(/\s*fullCalcOnLoad="[^"]*"/, "").trim() + ' fullCalcOnLoad="1"/>'; }) : w.replace("</workbook>", '<calcPr fullCalcOnLoad="1"/></workbook>');
  book.data = Buffer.from(w, "utf8");
  const chain = parts.findIndex(function (p) { return p.name === "xl/calcChain.xml"; });
  if (chain >= 0) {
    parts.splice(chain, 1);
    const ct = find(parts, "[Content_Types].xml"), rl = find(parts, "xl/_rels/workbook.xml.rels");
    ct.data = Buffer.from(text(ct).replace(/<Override[^>]*calcChain[^>]*\/>/, ""), "utf8");
    rl.data = Buffer.from(text(rl).replace(/<Relationship\s[^>]*calcChain[^>]*\/>/, ""), "utf8");
  }
  return s.name;
}

/* ---------------- what the tools call ---------------- */

function read(file, buf) { const k = kindOf(file), parts = unzip(buf); return k === "xlsx" ? readSheets(parts) : readWords(k, parts); }
/* -> { data, hits } */
function edit(file, buf, from, to, every) {
  if (kindOf(file) === "xlsx") throw bad("Use set_cells to change a spreadsheet.");
  const parts = unzip(buf), hits = editWords(kindOf(file), parts, from, to, every);
  return { hits: hits, data: hits ? zip(parts) : null };
}
function set(buf, sheet, cells) { const parts = unzip(buf), name = setCells(parts, sheet, cells); return { data: zip(parts), sheet: name }; }

module.exports = { docs: docs, KINDS: KINDS, kindOf: kindOf, isOffice: isOffice, read: read, edit: edit, set: set, unzip: unzip, zip: zip };
