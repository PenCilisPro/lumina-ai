/* Lumina AI — real files from what a model writes, part 2 of 3: spreadsheets.
   Each table in the Markdown is a sheet (named by the heading above it) with
   its headings in row 1. Two ways of writing a formula need no counting of
   rows, which small models get wrong:
     =SUM(above)        the numbers over it, without other totals
     =[Price]*[Qty]     the cells of those columns in the same row
     =SUM([Price])      a column on its own in a SUM: all of it
   A small calculator works the answers out, so totals show in a preview and
   on a phone, and a formula that can't be right is reported.             */
(function (root) {
  "use strict";
  const node = typeof module !== "undefined" && module.exports;
  const D = node ? require("./docs.js") : root.LM.docs;
  const L = D.LOOK, x = D.x, col = D.col, inline = D.inline, plain = D.plain, value = D.value, wide = D.wide, TOTAL = D.TOTAL, HEAD = D.HEAD, REL = D.REL;
  const MAX_ROWS = 5000;

  function colNo(s) { return s.toUpperCase().split("").reduce(function (n, c) { return n * 26 + c.charCodeAt(0) - 64; }, 0) - 1; }

  /* formulas that reach out of the file, or run something: kept as words */
  const REACHES = /\b(WEBSERVICE|HYPERLINK|FILTERXML|IMAGE|RTD|CALL|REGISTER(?:\.ID)?|EXEC|DDE(?:AUTO)?|IMPORT(?:XML|DATA|HTML|FEED|RANGE)|SQL\.REQUEST|EVALUATE|INDIRECT|PY)\s*\(|https?:|file:|\\\\|\||\[[^\]]*\.xl/i;

  /* ================= which sheets, and what goes on each ================= */

  function sheetsOf(source, name) {
    const blocks = D.parse(source), sheets = [];
    if (!blocks.some(function (b) { return b.type === "table"; })) {
      const head = blocks.find(function (b) { return b.type === "heading"; });
      const rows = D.csv(D.safe(source).split("\n").filter(function (l) { return !/^\s*(#|```)/.test(l); }).join("\n"));
      if (rows.length > 1 && rows[0].length > 1) sheets.push({ name: head ? head.text : D.titleFrom(name), rows: D.tableOf(rows, []).raw, align: [], notes: [], charts: [] });
    }
    if (!sheets.length) {
      let label = "", cur = null, early = { notes: [], charts: [] };
      blocks.forEach(function (b) {
        const to = cur || early;
        if (b.type === "heading") { label = b.text; cur = null; }
        else if (b.type === "table") {
          cur = { name: label || (sheets.length ? "Sheet " + (sheets.length + 1) : D.titleFrom(name)), rows: b.raw, align: b.align, notes: early.notes, charts: early.charts };
          early = { notes: [], charts: [] };
          sheets.push(cur);
        } else if (b.type === "chart") to.charts.push(b);
        else if (b.type === "p" || b.type === "quote") to.notes.push(plain(b.runs));
        else if (b.type === "list") b.items.forEach(function (it) { to.notes.push("• " + plain(it.runs)); });
      });
      const last = sheets[sheets.length - 1];
      if (last) { last.notes = last.notes.concat(early.notes); last.charts = last.charts.concat(early.charts); }
      /* no table at all: the words, one to a row */
      else sheets.push({ name: label, rows: [[label || D.titleFrom(name) || "Notes"]].concat(early.notes.map(function (t) { return [t]; })), align: [], notes: [], charts: [] });
    }
    const used = {};
    sheets.forEach(function (s, i) {
      let n = s.name.replace(/[\\/?*[\]:']/g, " ").replace(/\s+/g, " ").trim().slice(0, 28).trim() || "Sheet " + (i + 1);
      while (used[n.toLowerCase()]) n = n.slice(0, 26) + " " + (i + 1);
      used[n.toLowerCase()] = true;
      s.name = n;
      s.rows = s.rows.slice(0, MAX_ROWS + 1);
    });
    return sheets;
  }

  const isF = function (t) { return /^\**`?=/.test(String(t || "").trim()); };

  function sheetFrom(s) {
    const heads = s.rows[0].map(function (h) { return plain(inline(h)).trim(); }), low = heads.map(function (h) { return h.toLowerCase(); }), problems = [];
    const adds = function (r, c) { return isF(s.rows[r][c]) && /\babove\b|ด้านบน/i.test(s.rows[r][c]); };
    /* the last row with data of its own, not a total */
    const lastData = function () { let e = s.rows.length - 1; while (e > 1 && (TOTAL.test(s.rows[e][0]) || s.rows[e].every(function (t, c) { return !t || adds(e, c); }))) e--; return e; };
    const cells = s.rows.map(function (row, r) {
      return row.map(function (raw, c) {
        if (r === 0) return { v: heads[c] };
        const bare = raw.trim().replace(/^\*\*(.*)\*\*$/, "$1").replace(/^`(.*)`$/, "$1").trim(), where = col(c) + (r + 1);
        if (/^=./.test(bare)) {
          if (REACHES.test(bare)) { problems.push(where + ": a formula that reaches outside the file was kept as text"); return { v: bare }; }
          let top = r - 1, bad = "";
          while (top > 1 && (adds(top, c) || TOTAL.test(s.rows[top][0]))) top--;
          const f = bare.slice(1).replace(/\babove\b|ด้านบน/gi, col(c) + "2:" + col(c) + (top + 1))
            .replace(/(\b(?:SUM|AVERAGE|MIN|MAX|COUNT|COUNTA|MEDIAN)\s*\(\s*(?=\[[^\]]*\]\s*\)))?\[@?([^\]]+)\]/gi, function (all, fn, h) {
              const k = low.indexOf(h.trim().toLowerCase());
              if (k < 0) { bad = h; return all; }
              return fn ? fn + col(k) + "2:" + col(k) + (lastData() + 1) : col(k) + (r + 1);
            });
          if (bad) { problems.push(where + ": there is no column called “" + bad + "”"); return { v: bare }; }
          return { f: f };
        }
        const v = value(bare);
        if (typeof v.n === "number") return { v: v.n, fmt: v.fmt, dec: v.dec, cur: v.cur };
        const txt = plain(inline(raw));
        if (/^(true|false)$/i.test(txt)) return { v: /^t/i.test(txt) };
        return { v: /^\[[xX ]\]$/.test(bare) ? (/x/i.test(bare) ? "☑" : "☐") : txt };
      });
    });
    /* where the totals at the bottom begin */
    let end = cells.length;
    while (end > 2 && TOTAL.test(String(cells[end - 1][0].v || ""))) end--;
    return { name: s.name, cells: cells, end: end, cols: heads.length, heads: heads, notes: s.notes, charts: s.charts, align: s.align, problems: problems };
  }

  /* ================= the calculator ================= */

  function oops(m) { return { err: m }; }
  function tidyNumber(n) { return typeof n === "number" && isFinite(n) ? Number(n.toPrecision(14)) : n; }
  function places(n) { return (String(Math.round(n * 1e6) / 1e6).split(".")[1] || "").length; }

  function calc(sheets) {
    const byName = {};
    sheets.forEach(function (s) { byName[s.name.toLowerCase()] = s; });

    function at(s, r, c) {
      const cell = s.cells[r] && s.cells[r][c];
      if (!cell) return null;
      if (cell.f && !cell.done) {
        if (cell.busy) throw oops("goes round in a circle");
        cell.busy = true;
        try {
          const got = evaluate(cell.f, s);
          cell.v = tidyNumber(got && got.list ? got.list[0] : got);
        } catch (e) {
          if (!e.err) throw e;
          cell.v = undefined;
          if (e.err !== "?") s.problems.push(col(c) + (r + 1) + ": this formula " + e.err);
        }
        cell.busy = false;
        cell.done = true;
        dress(s, cell, c);
      }
      if (cell.f && cell.v === undefined) throw oops("?");
      return cell.v === "" || cell.v === undefined ? null : cell.v;
    }
    /* an answer looks like the numbers it came from */
    function dress(s, cell, c) {
      if (typeof cell.v !== "number") return;
      const refs = cell.f.match(/\$?[A-Z]{1,2}\$?\d+/g) || [];
      const srcs = refs.map(function (q) { const m = /([A-Z]+)\$?(\d+)/.exec(q), row = s.cells[+m[2] - 1]; return row && row[colNo(m[1])]; }).filter(function (q) { return q && q.fmt && q.fmt !== "date"; });
      const from = srcs.find(function (q) { return q.fmt === "cur"; }) || srcs[0], dec = places(cell.v);
      if (/^\s*COUNT/i.test(cell.f)) { cell.fmt = "int"; cell.dec = 0; }
      else if (Math.abs(cell.v) <= 1.5 && /%|share|percent|rate|ร้อยละ|เปอร์เซ็น|สัดส่วน/i.test(s.heads[c] || "") && /\//.test(cell.f)) { cell.fmt = "pct"; cell.dec = 1; }
      else if (from && !(from.fmt === "cur" && /^[^(]*\/[^/]*$/.test(cell.f) && srcs.filter(function (q) { return q.fmt === "cur"; }).length > 1)) {
        cell.fmt = from.fmt; cell.cur = from.cur;
        cell.dec = Number.isInteger(cell.v) ? from.dec || 0 : Math.max(from.dec || 0, Math.min(2, dec));
        if (cell.fmt === "cur" && cell.dec) cell.dec = 2;   /* ฿13.30, not ฿13.3 */
        if (cell.fmt === "pct") cell.dec = Math.max(from.dec || 0, Math.min(1, places(cell.v * 100)));
        if (cell.fmt === "int" && cell.dec) cell.fmt = "dec";
      } else { cell.fmt = dec ? "dec" : "int"; cell.dec = Math.min(2, dec); }
    }

    function evaluate(f, home) {
      let i = 0;
      const fail = function (m) { throw oops(m); };
      const ws = function () { while (f[i] === " " || f[i] === "\n") i++; };
      const one = function (v) { return v && v.list ? v.list[0] : v; };
      const num = function (v) {
        if (v && v.list) v = v.list.length === 1 ? v.list[0] : fail("uses a whole range where one number goes");
        if (v === null || v === undefined || v === "") return 0;
        if (typeof v === "boolean") return v ? 1 : 0;
        if (typeof v === "number") return v;
        const q = value(v).n;
        return typeof q === "number" ? q : fail("does maths with words (“" + String(v).slice(0, 20) + "”)");
      };
      function compare() {
        let a = join();
        for (;;) {
          ws();
          const m = /^(<=|>=|<>|=|<|>)/.exec(f.slice(i));
          if (!m) return a;
          i += m[0].length;
          let r = one(join()), l = one(a);
          if (typeof l === "string" || typeof r === "string") { l = String(l === null ? "" : l).toLowerCase(); r = String(r === null ? "" : r).toLowerCase(); } else { l = num(l); r = num(r); }
          a = { "=": l === r, "<>": l !== r, "<": l < r, ">": l > r, "<=": l <= r, ">=": l >= r }[m[0]];
        }
      }
      function join() { let a = sum(); for (ws(); f[i] === "&"; ws()) { i++; const b = one(sum()); a = one(a); a = (a === null ? "" : String(a)) + (b === null ? "" : String(b)); } return a; }
      function sum() { let a = mul(); for (ws(); f[i] === "+" || f[i] === "-"; ws()) { const o = f[i++], b = num(mul()); a = o === "+" ? num(a) + b : num(a) - b; } return a; }
      function mul() { let a = pow(); for (ws(); f[i] === "*" || f[i] === "/"; ws()) { const o = f[i++], b = num(pow()); if (o === "/" && b === 0) fail("divides by zero"); a = o === "*" ? num(a) * b : num(a) / b; } return a; }
      function pow() { let a = unary(); for (ws(); f[i] === "^"; ws()) { i++; a = Math.pow(num(a), num(unary())); } return a; }
      function unary() { ws(); if (f[i] === "-") { i++; return -num(unary()); } if (f[i] === "+") { i++; return unary(); } let a = atom(); for (ws(); f[i] === "%"; ws()) { i++; a = num(a) / 100; } return a; }
      function atom() {
        ws();
        const rest = f.slice(i);
        let m;
        if (f[i] === "(") { i++; const v = compare(); ws(); return f[i++] === ")" ? v : fail("has a bracket that doesn't close"); }
        if ((m = /^"((?:[^"]|"")*)"/.exec(rest))) { i += m[0].length; return m[1].replace(/""/g, '"'); }
        if ((m = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(rest))) { i += m[0].length; return Number(m[0]); }
        if ((m = /^(?:(?:'([^']+)'|([\w\u0E00-\u0E7F]+))!)?\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?(?![\w(])/i.exec(rest))) {
          i += m[0].length;
          const name = m[1] || m[2], s = name ? byName[name.toLowerCase()] : home;
          if (!s) fail("points to a sheet called “" + name + "” that isn't there");
          const c1 = colNo(m[3]), r1 = +m[4] - 1;
          if (r1 >= s.cells.length || c1 >= s.cols) fail("points to an empty cell (" + m[3].toUpperCase() + m[4] + ")");
          if (!m[5]) return at(s, r1, c1);
          const c2 = colNo(m[5]), r2 = Math.min(+m[6] - 1, s.cells.length - 1), list = [], rows = [];
          for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) { const row = []; for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) { const v = at(s, r, c); row.push(v); list.push(v); } rows.push(row); }
          return { list: list, rows: rows };
        }
        if ((m = /^([A-Z][A-Z0-9.]*)\s*\(/i.exec(rest))) {
          i += m[0].length;
          const name = m[1].toUpperCase();
          /* these two only work out the part they need */
          if (name === "IF") { const a = parts(); return one(evaluate(a[0], home)) ? evaluate(a[1] || "TRUE", home) : a[2] === undefined ? false : evaluate(a[2], home); }
          if (name === "IFERROR") { const a = parts(); try { return evaluate(a[0], home); } catch (e) { if (!e.err || e.err === "?") throw e; return evaluate(a[1] || '""', home); } }
          const args = [];
          ws();
          if (f[i] === ")") { i++; return call(name, args); }
          for (;;) { args.push(compare()); ws(); if (f[i] === ",") i++; else if (f[i] === ")") { i++; return call(name, args); } else fail("has a bracket that doesn't close"); }
        }
        if ((m = /^(TRUE|FALSE)\b/i.exec(rest))) { i += m[0].length; return /^t/i.test(m[0]); }
        return fail("can't be read");
      }
      /* the arguments as text */
      function parts() {
        const a = [""];
        let d = 0, q = false;
        for (; i < f.length; i++) {
          const c = f[i];
          if (c === '"') q = !q;
          if (!q) { if (c === "(") d++; if (c === ")" && d-- === 0) { i++; return a; } if (c === "," && d === 0) { a.push(""); continue; } }
          a[a.length - 1] += c;
        }
        return fail("has a bracket that doesn't close");
      }
      function call(n, a) {
        const flat = function (l) { return [].concat.apply([], l.map(function (v) { return v && v.list ? v.list : [v]; })); };
        const onlyN = function (l) { return l.filter(function (v) { return typeof v === "number"; }); };
        const total = function (l) { return l.reduce(function (p, q) { return p + q; }, 0); };
        const rounded = function (how) { const p = Math.pow(10, num(a[1] || 0)), v = num(a[0]); return Math.sign(v) * how(Math.abs(v) * p) / p; };
        const pick = function (range, crit, vals) {
          const s = String(one(crit) === null ? "" : one(crit)), m = /^(<=|>=|<>|=|<|>)(.*)$/.exec(s), op = m ? m[1] : "=", want = m ? m[2] : s, w = value(want).n;
          return flat([vals]).filter(function (v, k) {
            const has = flat([range])[k], both = typeof w === "number" && typeof has === "number", l = both ? has : String(has === null ? "" : has).toLowerCase(), r = both ? w : want.toLowerCase();
            return op === "=" ? l === r : op === "<>" ? l !== r : both && (op === "<" ? l < r : op === ">" ? l > r : op === "<=" ? l <= r : l >= r);
          });
        };
        const N = onlyN(flat(a));
        switch (n) {
          case "SUM": return total(N);
          case "AVERAGE": return N.length ? total(N) / N.length : fail("averages no numbers");
          case "MIN": return N.length ? Math.min.apply(null, N) : 0;
          case "MAX": return N.length ? Math.max.apply(null, N) : 0;
          case "MEDIAN": { const s = N.sort(function (p, q) { return p - q; }), h = s.length >> 1; return s.length ? (s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2) : fail("has no numbers"); }
          case "COUNT": return N.length;
          case "COUNTA": return flat(a).filter(function (v) { return v !== null && v !== ""; }).length;
          case "PRODUCT": return N.reduce(function (p, q) { return p * q; }, 1);
          case "ROUND": return rounded(function (v) { return Math.round(v + 1e-9); });
          case "ROUNDUP": return rounded(function (v) { return Math.ceil(v - 1e-9); });
          case "ROUNDDOWN": return rounded(function (v) { return Math.floor(v + 1e-9); });
          case "ABS": return Math.abs(num(a[0]));
          case "INT": return Math.floor(num(a[0]));
          case "MOD": return num(a[0]) - num(a[1]) * Math.floor(num(a[0]) / num(a[1]));
          case "SQRT": return Math.sqrt(num(a[0]));
          case "POWER": return Math.pow(num(a[0]), num(a[1]));
          case "AND": return flat(a).every(Boolean);
          case "OR": return flat(a).some(Boolean);
          case "NOT": return !one(a[0]);
          case "CONCAT": case "CONCATENATE": return flat(a).map(function (v) { return v === null ? "" : String(v); }).join("");
          case "SUMIF": return total(onlyN(pick(a[0], a[1], a[2] || a[0])));
          case "AVERAGEIF": { const l = onlyN(pick(a[0], a[1], a[2] || a[0])); return l.length ? total(l) / l.length : fail("averages no numbers"); }
          case "COUNTIF": return pick(a[0], a[1], a[0]).length;
          case "SUMPRODUCT": return total(flat([a[0]]).map(function (v, k) { return a.reduce(function (p, l) { return p * num(flat([l])[k]); }, 1); }));
          case "RANK": case "RANK.EQ": { const v = num(a[0]), up = a[2] && num(a[2]); return 1 + onlyN(flat([a[1]])).filter(function (q) { return up ? q < v : q > v; }).length; }
          case "VLOOKUP": {
            const want = one(a[0]), row = ((a[1] && a[1].rows) || []).find(function (r) { return typeof want === "string" ? String(r[0]).toLowerCase() === want.toLowerCase() : r[0] === want; });
            return row ? row[num(a[2]) - 1] : fail("looks up something that isn't in the list");
          }
          default: throw oops("?");   /* Excel knows it; this calculator doesn't */
        }
      }
      const v = compare();
      ws();
      return i < f.length ? fail("can't be read") : v;
    }

    sheets.forEach(function (s) { s.cells.forEach(function (row, r) { row.forEach(function (cell, c) { if (cell.f) { try { at(s, r, c); } catch (e) { if (!e.err) throw e; } } }); }); });
    return sheets;
  }

  /* one column, one way of writing numbers: 3,000 beside 14,000, not 3000 */
  function evenly(sheets) {
    sheets.forEach(function (s) {
      for (let c = 0; c < s.cols; c++) {
        const col = s.cells.map(function (r) { return r[c]; }).filter(function (q) { return q && q.fmt === "int" && typeof q.v === "number"; });
        if (col.some(function (q) { return Math.abs(q.v) >= 10000; })) col.forEach(function (q) { q.fmt = "sep"; });
      }
    });
    return sheets;
  }
  function booked(source, name) { return evenly(calc(sheetsOf(source, name).map(sheetFrom))); }

  /* ================= how a cell reads ================= */

  function numFmt(c) {
    const d = c.dec ? "." + "0".repeat(Math.min(c.dec, 6)) : "";
    switch (c.fmt) {
      case "date": return "yyyy-mm-dd";
      case "pct": return "0" + d + "%";
      case "cur": return '"' + c.cur + '"#,##0' + d;
      case "sep": case "dec": return "#,##0" + d;
      case "int": return Math.abs(c.v) >= 10000 ? "#,##0" : "0";
      default: return "";
    }
  }
  function display(c) {
    if (c.v === undefined || c.v === null) return "";
    if (typeof c.v === "boolean") return c.v ? "TRUE" : "FALSE";
    if (typeof c.v !== "number") return String(c.v);
    if (c.fmt === "date") return new Date((c.v - 25569) * 86400000).toISOString().slice(0, 10);
    const a = Math.abs(c.v), sign = c.v < 0 ? "-" : "", dec = c.dec || 0;
    if (c.fmt === "pct") return sign + D.grouped(a * 100, dec) + "%";
    if (c.fmt === "cur") return sign + c.cur + D.grouped(a, dec);
    return !c.fmt || (c.fmt === "int" && a < 10000) ? String(c.v) : sign + D.grouped(a, dec);
  }
  /* "=SUM(above)" in a document's table: its answer, not the formula */
  function answer(raw, r, k) {
    if (r === 0 || !isF(raw[r][k])) return raw[r][k];
    const c = calc([sheetFrom({ name: "t", rows: raw, align: [], notes: [], charts: [] })])[0].cells[r][k];
    return c.v === undefined ? raw[r][k] : display(c);
  }

  /* ================= .xlsx ================= */

  /* a chart over the sheet's own cells, so it moves when a number does
     -> { ch, refs } or null */
  function sheetChart(ch, s) {
    const low = s.heads.map(function (h) { return h.toLowerCase(); }), data = s.cells.slice(1, s.end);
    let cols = null;
    if (ch.columns) cols = ch.columns.map(function (c) { return low.indexOf(c.toLowerCase()); }).filter(function (i) { return i >= 0; });
    else if (ch.series.length) {
      const names = ch.series.map(function (q) { return low.indexOf(q.name.toLowerCase()); });
      if (names.every(function (i) { return i >= 0; }) && ch.labels.length === data.length) cols = [0].concat(names);
    } else {   /* only "type: bar": the first column against the numbers */
      cols = [0];
      for (let c = 1; c < s.cols && cols.length < 4; c++) if (data.some(function (r) { return typeof r[c].v === "number" && r[c].fmt !== "date"; })) cols.push(c);
    }
    if (!cols || cols.length < 2) {
      if (!ch.series.length) return null;
      /* its numbers aren't on the sheet: written into the chart itself */
      const q = function (t) { return '"' + t.replace(/"/g, '""') + '"'; };
      return { ch: ch, refs: { cat: "{" + ch.labels.map(q).join(",") + "}", name: function (i) { return q(ch.series[i].name); }, val: function (i) { return "{" + ch.series[i].values.map(function (v) { return v === null ? 0 : v; }).join(",") + "}"; } } };
    }
    const more = cols.slice(1, 9), sheet = "'" + s.name + "'!", range = function (c) { return sheet + "$" + col(c) + "$2:$" + col(c) + "$" + s.end; };
    return {
      ch: { type: "chart", title: ch.title, kind: ch.kind === "pie" && more.length > 1 ? "bar" : ch.kind === "pie" && data.length > 6 ? "hbar" : ch.kind,
        labels: data.map(function (r) { return display(r[cols[0]]); }),
        series: more.map(function (c) { return { name: s.heads[c], values: data.map(function (r) { return typeof r[c].v === "number" ? r[c].v : null; }) }; }) },
      refs: { cat: range(cols[0]), name: function (i) { return sheet + "$" + col(more[i]) + "$1"; }, val: function (i) { return range(more[i]); } }
    };
  }

  function workbook(list, title) {
    const sheets = calc(list.map(sheetFrom)), strings = [], sid = new Map(), fmts = [], xfs = [""], xfAt = new Map(), files = [], over = [], charts = [], problems = [];
    const str = function (s) { s = D.safe(s); if (!sid.has(s)) { sid.set(s, strings.length); strings.push(s); } return sid.get(s); };
    /* fonts: 0 plain, 1 heading, 2 bold, 3 note · borders: 1 under a row, 2 under the headings, 3 over the total */
    const style = function (q) {
      let nf = 0;
      if (q.fmt) { let k = fmts.indexOf(q.fmt); if (k < 0) k = fmts.push(q.fmt) - 1; nf = 164 + k; }
      const s = '<xf numFmtId="' + nf + '" fontId="' + (q.font || 0) + '" fillId="' + (q.fill || 0) + '" borderId="' + (q.border || 0) + '" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="' + (q.wrap ? "top" : "center") + '" horizontal="' + (q.align || "left") + '"' + (q.align === "center" ? "" : ' indent="1"') + (q.wrap ? ' wrapText="1"' : "") + "/></xf>";
      if (!xfAt.has(s)) { xfAt.set(s, xfs.length); xfs.push(s); }
      return xfAt.get(s);
    };
    sheets.forEach(function (s, si) {
      const n = s.cells.length, no = si + 1, width = [], wraps = [], side = [];
      s.problems.forEach(function (p) { problems.push(sheets.length > 1 ? s.name + " " + p : p); });
      for (let c = 0; c < s.cols; c++) {
        const need = 2.5 + Math.max.apply(null, s.cells.map(function (row, r) { return Math.max.apply(null, display(row[c]).split("\n").map(wide)) * (r === 0 || r >= s.end ? 1.1 : 1) + (r === 0 ? 3 : 0); }));
        const has = s.cells.slice(1).map(function (r) { return r[c].v; }).filter(function (v) { return v !== "" && v !== undefined; });
        width.push(Math.min(Math.max(need, 9), 52));
        wraps.push(need > 52 || s.cells.some(function (row) { return /\n/.test(String(row[c].v)); }));
        side.push(has.length && has.filter(function (v) { return typeof v === "number"; }).length >= has.length * 0.6 ? "right" : s.align[c] === "center" ? "center" : "left");
      }
      const rows = s.cells.map(function (row, r) {
        const total = r >= s.end;
        const tall = Math.max.apply(null, row.map(function (cell, c) { return wraps[c] ? display(cell).split("\n").reduce(function (k, l) { return k + Math.max(1, Math.ceil(wide(l) / (width[c] - 2))); }, 0) : 1; }));
        return '<row r="' + (r + 1) + '" ht="' + (r === 0 ? 24 : tall > 1 ? tall * 15.5 + 5 : 19) + '" customHeight="1">' + row.map(function (cell, c) {
          const st = style({ fmt: numFmt(cell), font: r === 0 ? 1 : total ? 2 : 0, fill: r === 0 ? 2 : 0, border: r === 0 ? 2 : r === s.end ? 3 : 1, wrap: wraps[c] && r > 0, align: side[c] }), v = cell.v;
          const open = '<c r="' + col(c) + (r + 1) + '" s="' + st + '"', kind = typeof v === "boolean" ? ' t="b"' : typeof v === "string" ? (cell.f ? ' t="str"' : ' t="s"') : "";
          if (v === "" || v === undefined || v === null) return cell.f ? open + "><f>" + x(cell.f) + "</f></c>" : open + "/>";
          return open + kind + ">" + (cell.f ? "<f>" + x(cell.f) + "</f>" : "") + "<v>" + (typeof v === "boolean" ? +v : typeof v === "number" ? v : cell.f ? x(v) : str(v)) + "</v></c>";
        }).join("") + "</row>";
      });
      /* what was said around the table goes under it */
      s.notes.filter(Boolean).slice(0, 40).forEach(function (t, k) { rows.push('<row r="' + (n + 2 + k) + '"><c r="A' + (n + 2 + k) + '" s="' + style({ font: 3 }) + '" t="s"><v>' + str(t) + "</v></c></row>"); });
      /* pick from a list where a column says how far along something is */
      const picks = s.heads.map(function (h, c) {
        if (!/^(status|state|done|progress|priority|สถานะ|ความคืบหน้า|ความสำคัญ)/i.test(h)) return "";
        const set = s.cells.slice(1, s.end).map(function (r) { return String(r[c].v || ""); }).filter(function (v, k, a) { return v && a.indexOf(v) === k; });
        return set.length > 1 && set.length <= 8 && !/[",]/.test(set.join("")) && set.join(",").length < 250 ? '<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="' + col(c) + "2:" + col(c) + s.end + '"><formula1>"' + x(set.join(",")) + '"</formula1></dataValidation>' : "";
      }).filter(Boolean);
      const here = s.charts.map(function (ch) { return sheetChart(ch, s); }).filter(Boolean), path = "xl/worksheets/sheet" + no + ".xml";
      over.push([path, "officedocument.spreadsheetml.worksheet"]);
      files.push([path, HEAD + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="' + REL + '"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:' + col(s.cols - 1) + n + '"/><sheetViews><sheetView showGridLines="0"' + (si ? "" : ' tabSelected="1"') + ' workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="19"/><cols>' +
        width.map(function (v, c) { return '<col min="' + (c + 1) + '" max="' + (c + 1) + '" width="' + D.round(v) + '" customWidth="1"/>'; }).join("") + "</cols><sheetData>" + rows.join("") + "</sheetData>" + (s.end > 5 && s.cols > 1 ? '<autoFilter ref="A1:' + col(s.cols - 1) + s.end + '"/>' : "") +
        (picks.length ? '<dataValidations count="' + picks.length + '">' + picks.join("") + "</dataValidations>" : "") + '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="' + (width.reduce(function (a, b) { return a + b; }, 0) > 90 ? "landscape" : "portrait") + '" fitToWidth="1" fitToHeight="0"/>' + (here.length ? '<drawing r:id="rId1"/>' : "") + "</worksheet>"]);
      if (!here.length) return;
      const draw = "xl/drawings/drawing" + no + ".xml", first = charts.length;
      here.forEach(function (h) { charts.push(h); });
      over.push([draw, "officedocument.drawing"]);
      files.push(["xl/worksheets/_rels/sheet" + no + ".xml.rels", D.rels([["rId1", "drawing", "../drawings/drawing" + no + ".xml"]])],
        ["xl/drawings/_rels/drawing" + no + ".xml.rels", D.rels(here.map(function (h, k) { return ["rId" + (k + 1), "chart", "../charts/chart" + (first + k + 1) + ".xml"]; }))],
        [draw, HEAD + '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="' + REL + '">' + here.map(function (h, k) {
          const corner = function (tag, c, r) { return "<xdr:" + tag + "><xdr:col>" + c + "</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>" + r + "</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:" + tag + ">"; };
          return "<xdr:twoCellAnchor>" + corner("from", s.cols + 1, k * 16) + corner("to", s.cols + 10, k * 16 + 15) + '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="' + (k + 2) + '" name="Chart ' + (k + 1) + '"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId' + (k + 1) + '"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>';
        }).join("") + "</xdr:wsDr>"]);
    });
    charts.forEach(function (c, i) { files.push(["xl/charts/chart" + (i + 1) + ".xml", D.chartXml(c.ch, c.refs)]); over.push(["xl/charts/chart" + (i + 1) + ".xml", "officedocument.drawingml.chart"]); });
    const font = function (more, color) { return "<font>" + more + '<sz val="11"/><color rgb="FF' + color + '"/><name val="' + L.FONT + '"/><family val="2"/></font>'; };
    const edge = function (tag, st, color) { return st ? "<" + tag + ' style="' + st + '"><color rgb="FF' + color + '"/></' + tag + ">" : "<" + tag + "/>"; };
    const border = function (t, tc, b, bc) { return "<border><left/><right/>" + edge("top", t, tc) + edge("bottom", b, bc) + "<diagonal/></border>"; };
    const styles = HEAD + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + (fmts.length ? '<numFmts count="' + fmts.length + '">' + fmts.map(function (f, i) { return '<numFmt numFmtId="' + (164 + i) + '" formatCode="' + x(f) + '"/>'; }).join("") + "</numFmts>" : "") +
      '<fonts count="4">' + font("", L.INK) + font("<b/>", L.DEEP) + font("<b/>", L.INK) + font("<i/>", L.SOFT) + '</fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF' + L.TINT + '"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="4">' +
      border() + border("", "", "thin", "E6E9EE") + border("", "", "medium", L.BLUE) + border("thin", L.SOFT, "thin", "E6E9EE") + '</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="' + xfs.length + '"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' + xfs.join("") + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
    const all = D.shell("xl/workbook.xml", [["xl/workbook.xml", "officedocument.spreadsheetml.sheet.main"], ["xl/styles.xml", "officedocument.spreadsheetml.styles"], ["xl/sharedStrings.xml", "officedocument.spreadsheetml.sharedStrings"]].concat(over), title).concat([
      ["xl/workbook.xml", HEAD + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="' + REL + '"><bookViews><workbookView activeTab="0"/></bookViews><sheets>' + sheets.map(function (s, i) { return '<sheet name="' + x(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join("") + "</sheets><definedNames>" +
        sheets.map(function (s, i) { return s.end > 5 && s.cols > 1 ? '<definedName name="_xlnm._FilterDatabase" localSheetId="' + i + '" hidden="1">\'' + x(s.name) + "'!$A$1:$" + col(s.cols - 1) + "$" + s.end + "</definedName>" : ""; }).join("") +
        sheets.map(function (s, i) { return '<definedName name="_xlnm.Print_Titles" localSheetId="' + i + '">\'' + x(s.name) + "'!$1:$1</definedName>"; }).join("") + '</definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>'],
      ["xl/_rels/workbook.xml.rels", D.rels(sheets.map(function (s, i) { return ["rId" + (i + 1), "worksheet", "worksheets/sheet" + (i + 1) + ".xml"]; }).concat([["rStyles", "styles", "styles.xml"], ["rStr", "sharedStrings", "sharedStrings.xml"]]))],
      ["xl/styles.xml", styles],
      ["xl/sharedStrings.xml", HEAD + '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" uniqueCount="' + strings.length + '">' + strings.map(function (s) { return '<si><t xml:space="preserve">' + x(s) + "</t></si>"; }).join("") + "</sst>"]
    ], files);
    return { data: D.zip(all), sheets: sheets, problems: problems };
  }

  /* CSV as a person's spreadsheet app opens it: nothing in it may run */
  function safeCsv(text) {
    if (!REACHES.test(text) && !/^[\t ]*[@+]/m.test(text)) return text;
    const sep = D.safe(text).split("\n")[0].split("\t").length > 1 ? "\t" : ",";
    return D.csv(text).map(function (r) {
      return r.map(function (c) {
        if (/^[=@]/.test(c) && (c[0] === "@" || REACHES.test(c)) || (/^[+-]/.test(c) && typeof value(c.replace(/^\+/, "")).n !== "number" && REACHES.test(c))) c = "'" + c;
        return /["\n,\t]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c;
      }).join(sep);
    }).join("\n");
  }

  D.sheetsOf = sheetsOf; D.booked = booked; D.display = display; D.answer = answer; D.sheetChart = sheetChart; D.workbook = workbook; D.safeCsv = safeCsv; D.REACHES = REACHES; D.colNo = colNo;
  if (node) module.exports = D;
})(typeof window !== "undefined" ? window : this);
