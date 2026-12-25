/* Lumina AI — real files from what a model writes, part 3 of 3:
   Word documents, PowerPoint slides, and pages to look at or print.

     LM.docs.make("docx" | "xlsx" | "pptx", markdown, { name })
       -> { data: Uint8Array, info, problems }
     LM.docs.html("docx" | "pdf" | "xlsx" | "csv" | "pptx", markdown, { name })
       -> a whole page, safe to show: no scripts, nothing loaded from outside

   Slides are laid out once, in inches, and drawn twice: as PowerPoint shapes
   and as HTML. What the preview shows is what the file holds.             */
(function (root) {
  "use strict";
  const node = typeof module !== "undefined" && module.exports;
  const D = node ? require("./docs-sheet.js") : root.LM.docs;
  if (node) require("./docs-style.js");
  const L = D.LOOK, x = D.x, plain = D.plain, inline = D.inline, wide = D.wide, linesAt = D.linesAt, TOTAL = D.TOTAL, HEAD = D.HEAD, REL = D.REL, solid = D.solid, round = D.round;
  const INK = L.INK, SOFT = L.SOFT, LINE = L.LINE, PALE = L.PALE, S = D.style;
  let BLUE = L.BLUE, DEEP = L.DEEP, TINT = L.TINT, ONDEEP = "C9D8EA", face = "";
  /* The colors and fonts for the file being made (js/docs-style.js). Set
     before anything is drawn, and drawing one file never waits, so two files
     can't mix. */
  const OFFICE = { serif: "Cambria", slab: "Cambria", luxury: "Georgia", handwritten: "Comic Sans MS", calligraphy: "Segoe Script", bold: "Arial", tech: "Bahnschrift" };
  function wear(spec) {
    const t = S.theme(spec);
    BLUE = L.BLUE = t.BLUE; DEEP = L.DEEP = t.DEEP; TINT = L.TINT = t.TINT; ONDEEP = t.ONDEEP;
    L.FONT = (spec && OFFICE[spec.font]) || "Calibri";
    D.SERIES.splice.apply(D.SERIES, [0, D.SERIES.length].concat(t.SERIES));
    face = '<a:latin typeface="' + L.FONT + '"/><a:cs typeface="' + L.THAI + '"/>';
    return t;
  }
  const MAX_SLIDES = 60;
  const THAI = /[\u0e00-\u0e7f]/;

  /* ================= shared by documents and slides ================= */

  /* how a table's width is shared out: by what's in the columns, but no
     column narrower than its longest word. roomy: a page with fonts of its
     own, some wider, and more air in each cell */
  function shares(raw, inches, pt, roomy) {
    const per = inches * 72 / (pt * (roomy ? 0.58 : 0.51)), pad = roomy ? 3.4 : 2.6, n = raw[0].length, min = [], want = [];
    for (let c = 0; c < n; c++) {
      let a = 3, b = 3;
      raw.forEach(function (r, i) {
        const t = plain(inline(r[c]));
        t.split(/\s+/).forEach(function (w) { a = Math.max(a, Math.min(wide(w) * (i ? 1 : 1.12), 18)); });
        b = Math.max(b, Math.min(wide(t) * (i ? 1 : 1.12), 60));
      });
      min.push(a + pad); want.push(b + pad);
    }
    const sum = function (l) { return l.reduce(function (p, q) { return p + q; }, 0); };
    let out;
    if (sum(min) >= per) out = min;
    /* room to spare goes to every column alike, so short words aren't cut */
    else if (sum(want) <= per) out = roomy ? want.map(function (w) { return w + (per - sum(want)) / n; }) : want;
    else { const room = per - sum(min), ask = sum(want) - sum(min); out = min.map(function (m, c) { return m + (want[c] - m) * room / ask; }); }
    const all = sum(out);
    return out.map(function (v) { return v / all; });
  }
  /* a table's cells as words: answers in place of formulas, bullets after <br> */
  function shown(t) { return t.raw.map(function (row, r) { return row.map(function (c, k) { return D.answer(t.raw, r, k).replace(/(^|<br\s*\/?>)\s*[-*]\s+/gi, "$1• "); }); }); }
  /* words right after a column of numbers need a gap, or the two run together */
  function after(align, k) { return k > 0 && align[k] === "left" && align[k - 1] === "right"; }
  function isTotal(raw, r) { return r > 1 && r === raw.length - 1 && TOTAL.test(raw[r][0]); }

  /* Which heading is the title, and how deep the others really are:
     models skip levels and use "#" for everything. */
  function outline(blocks) {
    blocks = blocks.slice();
    const out = { title: null, subtitle: null, blocks: blocks };
    const heads = blocks.filter(function (b) { return b.type === "heading"; }), first = blocks[0];
    if (first && first.type === "heading") {
      const same = heads.filter(function (h) { return h.level <= first.level; }).length, next = blocks[1];
      const sub = next && next.type === "p" && wide(next.text) <= 80 && !/[.!?:。]\s*\**$/.test(next.text) && blocks.length > 2;
      if (same === 1 || (next && next.type === "heading" && next.level === first.level) || (first.level === 1 && sub)) {
        out.title = first;
        blocks.shift();
        if (sub && blocks.length > 1) out.subtitle = blocks.shift();
        while (blocks.length && blocks[0].type === "hr") blocks.shift();
      }
    }
    const top = Math.min.apply(null, blocks.filter(function (b) { return b.type === "heading"; }).map(function (b) { return b.level; }).concat(6));
    out.blocks = blocks.map(function (b) { return b.type === "heading" ? Object.assign({}, b, { level: Math.min(b.level - top + 1, 4) }) : b; });
    return out;
  }

  /* ================= Word ================= */

  const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="' + REL + '"';

  function docx(source, name) {
    const o = outline(D.parse(source)), links = [], charts = [], lists = [], body = [];
    const wideTable = o.blocks.some(function (b) { return b.type === "table" && b.raw[0].length >= 9; });
    const page = wideTable ? { w: 16838, h: 11906 } : { w: 11906, h: 16838 }, room = page.w - 2880, inches = room / 1440;
    let lines = 0;

    const run = function (r, set) {
      if (r.br) return "<w:r><w:br/></w:r>";
      const p = (r.href ? '<w:rStyle w:val="Hyperlink"/>' : "") + (r.code ? '<w:rFonts w:ascii="' + L.MONO + '" w:hAnsi="' + L.MONO + '"/>' : "") + (r.b ? "<w:b/><w:bCs/>" : "") + (r.i ? "<w:i/><w:iCs/>" : "") + (r.s ? "<w:strike/>" : "") +
        (r.u ? '<w:u w:val="single"/>' : "") + (r.code ? '<w:shd w:val="clear" w:color="auto" w:fill="' + PALE + '"/>' : "") + (r.sup || r.sub ? '<w:vertAlign w:val="' + (r.sup ? "superscript" : "subscript") + '"/>' : "") + (set || "");
      return "<w:r>" + (p ? "<w:rPr>" + p + "</w:rPr>" : "") + '<w:t xml:space="preserve">' + x(r.t) + "</w:t></w:r>";
    };
    const words = function (runs) {
      return runs.map(function (r) {
        if (!r.href) return run(r);
        let k = links.indexOf(r.href);
        if (k < 0) k = links.push(r.href) - 1;
        return '<w:hyperlink r:id="rLink' + k + '" w:history="1">' + run(r) + "</w:hyperlink>";
      }).join("");
    };
    const para = function (style, inner, more) { return "<w:p><w:pPr>" + (style ? '<w:pStyle w:val="' + style + '"/>' : "") + (more || "") + "</w:pPr>" + inner + "</w:p>"; };

    if (o.title) { body.push(para("Title", words(o.title.runs))); lines += 3; }
    if (o.subtitle) { body.push(para("Subtitle", words(o.subtitle.runs))); lines += 2; }
    let gap = false;            /* a page break waiting for the next paragraph */
    o.blocks.forEach(function (b, at) {
      const pb = gap ? "<w:pageBreakBefore/>" : "";
      if (b.type === "break") { gap = true; return; }
      gap = false;
      if (b.type === "heading") { body.push(para("Heading" + b.level, words(b.runs), pb)); lines += 2.4; }
      else if (b.type === "p") { const next = o.blocks[at + 1]; body.push(para("", words(b.runs), (next && /list|table|chart/.test(next.type) && wide(b.text) < 160 ? "<w:keepNext/>" : "") + pb)); lines += linesAt(plain(b.runs), 11, inches) + 0.6; }
      else if (b.type === "quote") { body.push(para("Quote", words(b.runs), pb)); lines += linesAt(plain(b.runs), 11, inches - 0.4) + 1.2; }
      else if (b.type === "code") { body.push(para("Code", b.text.split("\n").map(function (l, i) { return (i ? "<w:r><w:br/></w:r>" : "") + run({ t: l }); }).join(""), pb)); lines += b.text.split("\n").length + 1; }
      else if (b.type === "hr") body.push(para("", "", pb + '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="' + LINE + '"/></w:pBdr>'));
      else if (b.type === "list") {
        let num = 0;
        b.items.forEach(function (it, i) {
          if (it.ordered && !num) { lists.push(b.items.find(function (q) { return q.ordered; }).n || 1); num = 10 + lists.length; }
          const id = it.check !== null ? (it.check ? 3 : 2) : it.ordered ? num : 1, last = i === b.items.length - 1;
          body.push(para("ListParagraph", words(it.runs), (i === 0 ? pb : "") + '<w:numPr><w:ilvl w:val="' + it.level + '"/><w:numId w:val="' + id + '"/></w:numPr>' + (last ? '<w:spacing w:after="160"/>' : "")));
          lines += linesAt(plain(it.runs), 11, inches - 0.3) + 0.25;
        });
      } else if (b.type === "table") {
        const raw = shown(b), n = raw[0].length, small = n > 6 ? 9 : 10, part = shares(raw, inches, small).map(function (f) { return Math.round(f * room); });
        const rows = raw.map(function (row, r) {
          const total = isTotal(raw, r), flat = row.every(function (c, k) { return linesAt(plain(inline(c)), small, part[k] / 1440 - 0.16) === 1; });
          return "<w:tr><w:trPr><w:cantSplit/>" + (r ? "" : "<w:tblHeader/>") + "</w:trPr>" + row.map(function (c, k) {
            const runs = inline(c).map(function (q) { return total && !q.br ? Object.assign({}, q, { b: true }) : q; });
            return '<w:tc><w:tcPr><w:tcW w:w="' + part[k] + '" w:type="dxa"/>' + (total ? '<w:tcBorders><w:top w:val="single" w:sz="8" w:space="0" w:color="' + SOFT + '"/></w:tcBorders>' : "") + (flat && r ? '<w:vAlign w:val="center"/>' : "") + "</w:tcPr>" +
              para("TableText", words(runs).replace(/<w:rPr>|<w:r>(?=<w:t)/g, function (m) { return small === 9 ? (m === "<w:r>" ? '<w:r><w:rPr><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr>' : m) : m; }), (r < raw.length - 1 && r < 2 ? "<w:keepNext/>" : "") + (b.align[k] !== "left" ? '<w:jc w:val="' + b.align[k] + '"/>' : after(b.align, k) ? '<w:ind w:left="170"/>' : "")) + "</w:tc>";
          }).join("") + "</w:tr>";
        }).join("");
        if (pb) body.push(para("AfterTable", "", pb));
        body.push('<w:tbl><w:tblPr><w:tblStyle w:val="LuminaTable"/><w:tblW w:w="' + room + '" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblLook w:val="0420" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid>' + part.map(function (w) { return '<w:gridCol w:w="' + w + '"/>'; }).join("") + "</w:tblGrid>" + rows + "</w:tbl>", para("AfterTable", ""));
        lines += raw.length * 1.5 + 1;
      } else if (b.type === "chart" && b.series.length) {
        charts.push(b);
        const id = charts.length, cx = Math.round(Math.min(inches, 6.27) * 914400), cy = Math.round((b.kind === "hbar" ? Math.max(2.4, Math.min(5, 1 + b.labels.length * 0.36)) : 3.1) * 914400);
        body.push(para("", '<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:docPr id="' + id + '" name="Chart ' + id + '" descr="' + x(b.title || "Chart") + '"/><wp:cNvGraphicFramePr/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rChart' + id + '"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>', pb));
        lines += 16;
      }
    });
    /* "1 / 1" under a one-page letter looks like a form */
    const long = lines > 40;
    const sect = '<w:sectPr>' + (long ? '<w:footerReference w:type="default" r:id="rFoot"/>' : "") + '<w:pgSz w:w="' + page.w + '" w:h="' + page.h + '"' + (wideTable ? ' w:orient="landscape"' : "") + '/><w:pgMar w:top="1304" w:right="1440" w:bottom="1304" w:left="1440" w:header="708" w:footer="624" w:gutter="0"/></w:sectPr>';

    const fonts = '<w:rFonts w:ascii="' + L.FONT + '" w:hAnsi="' + L.FONT + '" w:eastAsia="' + L.FONT + '" w:cs="' + L.THAI + '"/>';
    const size = function (pt) { return '<w:sz w:val="' + pt * 2 + '"/><w:szCs w:val="' + pt * 2 + '"/>'; };
    const style = function (id, label, ppr, rpr, more) { return '<w:style w:type="paragraph" w:styleId="' + id + '"><w:name w:val="' + label + '"/><w:basedOn w:val="Normal"/>' + (more || "") + '<w:qFormat/><w:pPr>' + ppr + "</w:pPr><w:rPr>" + rpr + "</w:rPr></w:style>"; };
    const head = function (n, pt, before, after, color) { return style("Heading" + n, "heading " + n, '<w:keepNext/><w:keepLines/><w:spacing w:before="' + before + '" w:after="' + after + '" w:line="252" w:lineRule="auto"/><w:outlineLvl w:val="' + (n - 1) + '"/>', "<w:b/><w:bCs/><w:color w:val=\"" + color + '"/>' + size(pt), '<w:next w:val="Normal"/>'); };
    const styles = HEAD + "<w:styles " + W_NS + "><w:docDefaults><w:rPrDefault><w:rPr>" + fonts + '<w:color w:val="' + INK + '"/>' + size(11) + '<w:lang w:val="en-US" w:eastAsia="en-US" w:bidi="th-TH"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
      style("Title", "Title", '<w:keepNext/><w:spacing w:before="0" w:after="80" w:line="240" w:lineRule="auto"/>', "<w:b/><w:bCs/><w:color w:val=\"" + DEEP + '"/>' + size(25), '<w:next w:val="Normal"/>') +
      style("Subtitle", "Subtitle", '<w:spacing w:before="0" w:after="280"/>', '<w:color w:val="' + SOFT + '"/>' + size(13), '<w:next w:val="Normal"/>') +
      head(1, 16, 340, 100, BLUE) + head(2, 13, 260, 80, DEEP) + head(3, 11.5, 200, 60, INK) + head(4, 11, 160, 40, SOFT) +
      style("ListParagraph", "List Paragraph", '<w:spacing w:after="60"/>', "") +
      style("Quote", "Quote", '<w:keepLines/><w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="' + TINT + '"/><w:left w:val="single" w:sz="4" w:space="9" w:color="' + TINT + '"/><w:bottom w:val="single" w:sz="4" w:space="6" w:color="' + TINT + '"/><w:right w:val="single" w:sz="4" w:space="9" w:color="' + TINT + '"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="' + TINT + '"/><w:spacing w:before="200" w:after="260"/><w:ind w:left="200" w:right="200"/>', "") +
      style("Code", "Code", '<w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="' + LINE + '"/><w:left w:val="single" w:sz="4" w:space="8" w:color="' + LINE + '"/><w:bottom w:val="single" w:sz="4" w:space="6" w:color="' + LINE + '"/><w:right w:val="single" w:sz="4" w:space="8" w:color="' + LINE + '"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="' + PALE + '"/><w:spacing w:before="160" w:after="240" w:line="252" w:lineRule="auto"/><w:ind w:left="180" w:right="180"/>', '<w:rFonts w:ascii="' + L.MONO + '" w:hAnsi="' + L.MONO + '"/><w:noProof/>' + size(9.5)) +
      style("TableText", "Table Text", '<w:spacing w:before="50" w:after="50" w:line="252" w:lineRule="auto"/>', size(10)) + style("AfterTable", "After Table", '<w:spacing w:before="0" w:after="120" w:line="120" w:lineRule="exact"/>', size(4)) +
      style("Footer", "footer", '<w:spacing w:after="0"/><w:jc w:val="center"/>', '<w:color w:val="' + SOFT + '"/>' + size(9)) +
      '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="' + BLUE + '"/><w:u w:val="single"/></w:rPr></w:style>' +
      '<w:style w:type="table" w:styleId="LuminaTable"><w:name w:val="Lumina Table"/><w:basedOn w:val="TableNormal"/><w:qFormat/><w:tblPr><w:tblBorders><w:top w:val="nil"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="' + LINE + '"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="' + LINE + '"/></w:tblBorders><w:tblCellMar><w:top w:w="28" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="28" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:bCs/><w:color w:val="' + DEEP + '"/></w:rPr><w:tcPr><w:tcBorders><w:bottom w:val="single" w:sz="12" w:space="0" w:color="' + BLUE + '"/></w:tcBorders><w:shd w:val="clear" w:color="auto" w:fill="' + TINT + '"/><w:vAlign w:val="bottom"/></w:tcPr></w:tblStylePr></w:style></w:styles>';

    const abs = function (id, levels) { return '<w:abstractNum w:abstractNumId="' + id + '"><w:multiLevelType w:val="hybridMultilevel"/>' + levels.map(function (v, i) { return '<w:lvl w:ilvl="' + i + '"><w:start w:val="1"/><w:numFmt w:val="' + v[0] + '"/><w:lvlText w:val="' + v[1] + '"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="' + (400 + i * 380) + '" w:hanging="' + (v[0] === "bullet" ? 280 : 360) + '"/></w:pPr>' + (v[2] ? "<w:rPr>" + v[2] + "</w:rPr>" : "") + "</w:lvl>"; }).join("") + "</w:abstractNum>"; };
    const blue = '<w:color w:val="' + BLUE + '"/>', sym = '<w:rFonts w:ascii="Segoe UI Symbol" w:hAnsi="Segoe UI Symbol" w:cs="Segoe UI Symbol"/>', num = '<w:b w:val="0"/>' + blue;
    const numbering = HEAD + "<w:numbering " + W_NS + ">" + abs(0, [["bullet", "•", blue], ["bullet", "–", blue], ["bullet", "•", blue], ["bullet", "–", blue]]) + abs(1, [["decimal", "%1.", num], ["lowerLetter", "%2.", num], ["lowerRoman", "%3.", num], ["decimal", "%4.", num]]) +
      abs(2, ["☐", "☐", "☐", "☐"].map(function (c) { return ["bullet", c, sym + '<w:color w:val="' + SOFT + '"/>']; })) + abs(3, ["☑", "☑", "☑", "☑"].map(function (c) { return ["bullet", c, sym + blue]; })) +
      '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="3"/></w:num>' +
      lists.map(function (from, i) { return '<w:num w:numId="' + (11 + i) + '"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="' + from + '"/></w:lvlOverride></w:num>'; }).join("") + "</w:numbering>";
    const field = function (f) { return '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ' + f + ' </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'; };

    const parts = [["word/document.xml", "officedocument.wordprocessingml.document.main"], ["word/styles.xml", "officedocument.wordprocessingml.styles"], ["word/numbering.xml", "officedocument.wordprocessingml.numbering"], ["word/settings.xml", "officedocument.wordprocessingml.settings"]]
      .concat(long ? [["word/footer1.xml", "officedocument.wordprocessingml.footer"]] : [], charts.map(function (c, i) { return ["word/charts/chart" + (i + 1) + ".xml", "officedocument.drawingml.chart"]; }));
    const title = o.title ? o.title.text : D.titleFrom(name);
    const files = D.shell("word/document.xml", parts, title).concat([
      ["word/document.xml", HEAD + "<w:document " + W_NS + "><w:body>" + (body.join("") || "<w:p/>") + sect + "</w:body></w:document>"],
      ["word/_rels/document.xml.rels", D.rels([["rStyle", "styles", "styles.xml"], ["rNum", "numbering", "numbering.xml"], ["rSet", "settings", "settings.xml"]].concat(long ? [["rFoot", "footer", "footer1.xml"]] : [], charts.map(function (c, i) { return ["rChart" + (i + 1), "chart", "charts/chart" + (i + 1) + ".xml"]; }), links.map(function (h, i) { return ["rLink" + i, "hyperlink", h, true]; })))],
      ["word/styles.xml", styles], ["word/numbering.xml", numbering],
      ["word/settings.xml", HEAD + "<w:settings " + W_NS + '><w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>']
    ], long ? [["word/footer1.xml", HEAD + "<w:ftr " + W_NS + ">" + para("Footer", field("PAGE") + '<w:r><w:t xml:space="preserve"> / </w:t></w:r>' + field("NUMPAGES")) + "</w:ftr>"]] : [], D.chartParts(charts, "word"));
    return D.zip(files);
  }

  /* ================= slides: what goes where, in inches ================= */

  const SW = 13.333, SH = 7.5, MX = 0.75, FULL = SW - MX * 2, BOTTOM = 6.7;
  const NOTES = /^\**\s*(?:speaker notes?|presenter notes?|notes?|โน้ตผู้พูด|บันทึกผู้พูด|บทพูด|โน้ต)\s*\**\s*:\s*\**\s*/i;

  function collect(source, name) {
    const slides = [];
    let cur = null, noting = false;
    const open = function (kind, runs) { cur = { kind: kind, runs: runs, blocks: [], notes: [] }; noting = false; slides.push(cur); };
    const blocks = D.parse(source), levels = blocks.filter(function (b) { return b.type === "heading"; }).map(function (b) { return b.level; });
    const most = levels.filter(function (l) { return l === 1; }).length > 1 && levels.indexOf(2) < 0 ? 1 : 2;
    let split = false;
    blocks.forEach(function (b) {
      if (b.type === "hr" || b.type === "break") { split = true; return; }
      if (b.type === "heading") {
        const t = plain(b.runs), cut = t.replace(/^(?:slide|สไลด์)(?:ที่)?\s*\d+\s*(?:[:.\-–—|]\s*|$)/i, ""), runs = cut === t ? b.runs : inline(cut || t);
        if (!slides.length && b.level === 1) { split = false; return open("title", runs); }
        /* a smaller heading is a part of this slide, unless a line across came before it */
        if (b.level > most && cur && !split && !(cur.kind === "title" && !cur.blocks.length && levels.indexOf(2) < 0)) { noting = false; cur.blocks.push({ type: "sub", runs: runs }); return; }
        split = false;
        return open(b.level < most ? "section" : "content", runs);
      }
      if (!cur) open("content", inline(D.titleFrom(name)));
      else if (split && cur.blocks.length && !noting && b.type !== "p") open("content", cur.runs);
      split = false;
      if (b.type === "p" && NOTES.test(b.text)) { noting = true; const t = b.text.replace(NOTES, "").replace(/\*\*$/, "").trim(); if (t) cur.notes.push(t); return; }
      if (noting) { if (b.type === "p") cur.notes.push(plain(b.runs)); else if (b.type === "list") b.items.forEach(function (it) { cur.notes.push("• " + plain(it.runs)); }); return; }
      if (b.type === "chart" && !b.series.length) return;
      cur.blocks.push(b);
    });
    slides.forEach(function (s) { if (s.kind === "section" && s.blocks.length > 1) s.kind = "content"; });
    return slides;
  }

  /* "**Lead:** the rest" -> its two halves */
  function lead(runs) {
    let k = 0;
    while (k < runs.length && runs[k].b && !runs[k].br) k++;
    if (!k) return null;
    const rest = runs.slice(k).map(function (r) { return Object.assign({}, r); });
    if (rest.length && rest[0].br) rest.shift();
    if (rest.length && rest[0].t) rest[0].t = rest[0].t.replace(/^\s*[:：–—-]?\s*/, "");
    if (!plain(rest).trim()) return null;
    return { head: plain(runs.slice(0, k)).replace(/\s*[:：]\s*$/, "").trim(), rest: rest };
  }

  /* how tall text comes out: Thai needs more room between lines */
  function tall(paras, w) {
    return paras.reduce(function (h, p) {
      const t = plain(p.runs), pad = p.bullet ? 0.3 + (p.level || 0) * 0.32 : 0;
      return h + linesAt(t, p.sz, w - pad, p.b) * p.sz * (THAI.test(t) ? 1.42 : 1.24) / 72 + (p.gap || 0) / 72;
    }, 0);
  }
  /* the biggest of these sizes that fits; 0 when none does */
  function fits(make, w, h, sizes) { return sizes.find(function (s) { return tall(make(s), w) <= h; }) || 0; }

  /* the points on a slide, as paragraphs */
  function points(blocks, sz) {
    const out = [];
    blocks.forEach(function (b) {
      const gap = out.length ? sz * 0.55 : 0;
      if (b.type === "p") out.push({ runs: b.runs, sz: sz, gap: gap });
      else if (b.type === "sub") out.push({ runs: b.runs, sz: sz, b: true, color: BLUE, gap: out.length ? sz * 0.9 : 0 });
      else if (b.type === "quote") out.push({ runs: b.runs, sz: sz, i: true, color: SOFT, gap: gap });
      else if (b.type === "code") b.text.split("\n").forEach(function (l, i) { out.push({ runs: [{ t: l || " ", code: true }], sz: Math.max(11, sz - 4), gap: i ? 0 : gap }); });
      else if (b.type === "list") {
        let count = [];
        b.items.forEach(function (it, i) {
          count = count.slice(0, it.level + 1);
          count[it.level] = (count[it.level] || 0) + 1;
          out.push({ runs: it.runs, sz: it.level ? Math.max(12, sz - 2) : sz, level: it.level, gap: i || out.length ? (it.level ? sz * 0.25 : sz * 0.55) : 0,
            bullet: it.check !== null ? (it.check ? "☑" : "☐") : it.ordered ? count[it.level] + "." : it.level % 2 ? "–" : "•" });
        });
      }
    });
    return out;
  }

  const box = function (bx, by, w, h, paras, more) { return Object.assign({ k: "text", x: bx, y: by, w: w, h: h, paras: paras }, more); };
  const rect = function (bx, by, w, h, fill) { return { k: "rect", x: bx, y: by, w: w, h: h, fill: fill }; };

  /* one slide's content -> one or more slides' shapes */
  function lay(s) {
    if (s.kind === "title" || s.kind === "section") {
      const dark = s.kind === "title", sub = s.blocks.filter(function (b) { return b.runs || b.items; });
      const size = fits(function (z) { return [{ runs: s.runs, sz: z, b: true }]; }, 10.6, dark ? 2.6 : 2, dark ? [48, 44, 40, 36, 32, 28] : [40, 36, 32, 28]) || 26;
      const th = tall([{ runs: s.runs, sz: size, b: true }], 10.6) + 0.1, lines = [];
      sub.forEach(function (b) { (b.items || [b]).forEach(function (q) { lines.push({ runs: q.runs, sz: lines.length ? 16 : 20, gap: lines.length ? 6 : 0, color: dark ? ONDEEP : SOFT }); }); });
      const sh = lines.length ? tall(lines, 10.6) + 0.1 : 0, y = Math.max(0.8, (SH - th - (sh ? sh + 0.3 : 0)) / 2 - 0.15);
      const shapes = [box(MX + 0.35, y, 10.6, th, [{ runs: s.runs, sz: size, b: true, color: dark ? "FFFFFF" : DEEP }], { ph: dark ? "ctrTitle" : "title", anchor: "t" })];
      if (sh) shapes.push(box(MX + 0.35, y + th + 0.3, 10.6, sh, lines, { ph: "subTitle" }));
      return [{ layout: s.kind, title: plain(s.runs), shapes: shapes, notes: s.notes }];
    }

    const pages = [], titleSize = fits(function (z) { return [{ runs: s.runs, sz: z, b: true }]; }, FULL, 0.62, [30, 28, 26]) || 24;
    const th = Math.min(1.1, tall([{ runs: s.runs, sz: titleSize, b: true }], FULL) + 0.06), top = 0.55 + th + 0.38;
    const page = function (shapes) {
      const more = pages.length ? [{ t: " (" + (pages.length + 1) + ")" }] : [];
      pages.push({ layout: "content", title: plain(s.runs), notes: pages.length ? [] : s.notes, shapes: [box(MX, 0.55, FULL, th, [{ runs: s.runs.concat(more), sz: titleSize, b: true, color: DEEP }], { ph: "title", anchor: "t" })].concat(shapes) });
    };
    const texts = s.blocks.filter(function (b) { return b.type !== "table" && b.type !== "chart"; }), seen = s.blocks.filter(function (b) { return b.type === "table" || b.type === "chart"; });

    if (!seen.length) {
      if (!cards(texts, top, page) && !alone(texts, top, page)) prose(texts, top, page);
      return pages.length ? pages : (page([]), pages);
    }

    /* a picture of the numbers, with what it means beside it */
    const first = seen[0], room = BOTTOM - top;
    if (first.type === "chart") {
      const second = seen[1] && seen[1].type === "chart" && !texts.length ? seen[1] : null, w = second ? (FULL - 0.4) / 2 : texts.length ? 7.3 : FULL;
      const sz = texts.length ? fits(function (z) { return points(texts, z); }, FULL - w - 0.45, room, [20, 18, 16, 15, 14]) : 0;
      if (texts.length && !sz) { prose(texts, top, page); page([{ k: "chart", x: MX, y: top, w: FULL, h: room, ch: first }]); }
      else {
        const shapes = [{ k: "chart", x: second ? MX : SW - MX - w, y: top, w: w, h: room, ch: first }];
        if (second) shapes.push({ k: "chart", x: MX + w + 0.4, y: top, w: w, h: room, ch: second });
        if (texts.length) shapes.push(box(MX, top, FULL - w - 0.45, room, points(texts, sz), { ph: "body" }));
        page(shapes);
      }
      seen.splice(0, second ? 2 : 1);
    } else if (texts.length) {
      const h = tall(points(texts, 16), FULL);
      if (h > room * 0.42) prose(texts, top, page);
      else { const box1 = box(MX, top, FULL, h + 0.05, points(texts, 16), { ph: "body" }); table(seen.shift(), top + h + 0.3, top, page, [box1]); }
    }
    seen.forEach(function (v) { if (v.type === "chart") page([{ k: "chart", x: MX, y: top, w: FULL, h: room, ch: v }]); else table(v, top, top, page, []); });
    return pages;
  }

  function table(t, y, top, page, before) {
    const raw = shown(t), n = raw[0].length;
    const measure = function (z) { const part = shares(raw, FULL, z); return { sz: z, part: part, hs: raw.map(function (r, i) { return Math.max.apply(null, r.map(function (c, k) { return tall([{ runs: inline(c), sz: z, b: !i }], part[k] * FULL - (after(t.align, k) ? 0.54 : 0.24)); })) + 0.17; }) }; };
    const sum = function (l) { return l.reduce(function (p, q) { return p + q; }, 0); };
    let m = null;
    [18, 16, 14, 13, 12].some(function (z) { if (z === 18 && (n > 4 || raw.length > 6)) return false; m = measure(z); return sum(m.hs) <= BOTTOM - y; });
    /* a short table breathes instead of huddling at the top */
    const spare = (BOTTOM - y) * 0.72 - sum(m.hs);
    if (spare > 0) m.hs = m.hs.map(function (h) { return Math.min(Math.max(h, 0.66), h + spare / m.hs.length); });
    let at = 1, from = y;
    while (at < raw.length || at === 1) {
      const rows = [0];
      let h = m.hs[0];
      while (at < raw.length && (rows.length === 1 || h + m.hs[at] <= BOTTOM - from)) { h += m.hs[at]; rows.push(at++); }
      page((from === y ? before : []).concat([{ k: "table", x: MX, y: from, w: FULL, h: h, sz: m.sz, part: m.part, align: t.align, rows: rows.map(function (r) { return { cells: raw[r].map(function (c) { return inline(c); }), h: m.hs[r], head: !r, total: isTotal(raw, r) }; }) }]));
      from = top;
      if (raw.length === 1) break;
    }
  }

  /* two to six points that each have a name: side by side, not a list */
  function cards(texts, top, page) {
    let items = null, intro = [], steps = false;
    const subs = texts.filter(function (b) { return b.type === "sub"; });
    if (subs.length >= 2 && subs.length <= 4) {
      const at = texts.indexOf(subs[0]);
      intro = texts.slice(0, at);
      items = [];
      texts.slice(at).forEach(function (b) { if (b.type === "sub") items.push({ head: plain(b.runs), body: [] }); else items[items.length - 1].body.push(b); });
      if (items.some(function (i) { return !i.body.length; })) return false;
    } else {
      const lists = texts.filter(function (b) { return b.type === "list"; }), li = lists[0];
      if (lists.length !== 1 || texts[texts.length - 1] !== li || li.items.length < 2 || li.items.length > 6 || li.items.some(function (i) { return i.level || i.check !== null; })) return false;
      const halves = li.items.map(function (i) { return lead(i.runs); });
      if (!halves.every(Boolean) || halves.some(function (h) { return wide(h.head) > 34; })) return false;
      intro = texts.slice(0, -1);
      steps = li.items[0].ordered;
      items = halves.map(function (h) { return { head: h.head, body: [{ type: "p", runs: h.rest }] }; });
    }
    const n = items.length, GAP = 0.3;
    const big = !steps && n <= 4 && items.every(function (i) { return /\d/.test(i.head) && wide(i.head) <= 9; });
    const introH = intro.length ? tall(points(intro, 18), FULL) : 0;
    if (introH > 1.4) return false;
    const y = top + (introH ? introH + 0.3 : 0), room = BOTTOM - y;
    const attempt = function (cols) {
      const rows = Math.ceil(n / cols), w = (FULL - GAP * (cols - 1)) / cols, iw = w - 0.56, h = (room - GAP * (rows - 1)) / rows;
      const heads = function (i, z) { const q = items[i]; return (steps ? [{ runs: [{ t: String(i + 1) }], sz: 24, b: true, color: BLUE }] : []).concat([{ runs: [{ t: q.head }], sz: big ? 54 : z + 2, b: true, color: big ? BLUE : DEEP, gap: steps ? 4 : 0 }]); };
      const paras = function (i, z) { return heads(i, z).concat(points(items[i].body, z).map(function (p, k) { return k ? p : Object.assign({}, p, { gap: big ? 4 : 7 }); })); };
      const need = function (z) { return Math.max.apply(null, items.map(function (q, i) { return tall(paras(i, z), iw); })) + 0.62; };
      const z = [22, 20, 18, 17, 16, 15, 14].find(function (k) { return (k < 20 || rows === 1) && need(k) <= h; });
      if (!z) return null;
      const ch = Math.min(h, Math.max(need(z), rows > 1 ? 1.9 : 3.3)), shapes = [];
      if (intro.length) shapes.push(box(MX, top, FULL, introH, points(intro, 18), { ph: "body" }));
      items.forEach(function (q, i) {
        const cx = MX + (i % cols) * (w + GAP), cy = y + Math.floor(i / cols) * (ch + GAP);
        shapes.push(rect(cx, cy, w, ch, PALE), box(cx + 0.28, cy + 0.28, iw, ch - 0.5, paras(i, z)));
      });
      return shapes;
    };
    const tries = n <= 3 ? [n, 1] : n === 4 ? (big ? [4, 2] : items.some(function (i) { return wide(plain([].concat.apply([], i.body.map(function (b) { return b.runs || [].concat.apply([], b.items.map(function (q) { return q.runs; })); })))) > 90; }) ? [2, 4] : [4, 2]) : [3];
    for (let i = 0; i < tries.length; i++) { const got = tries[i] === 1 ? null : attempt(tries[i]); if (got) { page(got); return true; } }
    return false;
  }

  /* one sentence on its own is the slide's message: big */
  function alone(texts, top, page) {
    if (texts.length !== 1 || !/^(p|quote)$/.test(texts[0].type) || wide(plain(texts[0].runs)) > 190) return false;
    const make = function (z) { return [{ runs: texts[0].runs, sz: z, color: INK }]; }, z = fits(make, 10.4, 3.4, [32, 28, 26, 24, 22, 20]) || 20;
    page([box(MX, top + 0.35, 10.4, tall(make(z), 10.4) + 0.1, make(z), { ph: "body" })]);
    return true;
  }

  function prose(texts, top, page) {
    if (!texts.length) return;
    const room = BOTTOM - top, list = texts.length === 1 && texts[0].type === "list" ? texts[0] : null, flat = list && list.items.every(function (i) { return !i.level; });
    if (flat && list.items.length >= 7 && list.items.length <= 16 && list.items.every(function (i) { return wide(plain(i.runs)) < 60; })) {
      const half = Math.ceil(list.items.length / 2), w = (FULL - 0.6) / 2;
      const side = function (z, a, b) { return points([list], z).slice(a, b).map(function (p, i) { return i ? p : Object.assign({}, p, { gap: 0 }); }); };
      const z = [20, 18, 17, 16, 15, 14].find(function (k) { return tall(side(k, 0, half), w) <= room && tall(side(k, half), w) <= room; });
      if (z) { page([box(MX, top, w, room, side(z, 0, half), { ph: "body" }), box(MX + w + 0.6, top, w, room, side(z, half))]); return; }
    }
    const few = points(texts, 20).length <= 4, w = 11.2, make = function (z) { return points(texts, z); };
    const z = fits(make, w, room, few ? [24, 22, 20, 18, 17, 16] : [20, 18, 17, 16]);
    if (z) { page([box(MX, top, w, room, make(z), { ph: "body" })]); return; }
    /* too much for one slide */
    let part = [], all = make(17);
    all.forEach(function (p, i) {
      const heading = p.b && all[i + 1] ? [all[i + 1]] : [];
      if (part.length && tall(part.concat([p], heading), w) > room) { page([box(MX, top, w, room, part, { ph: "body" })]); part = [Object.assign({}, p, { gap: 0 })]; } else part.push(p);
    });
    if (part.length) page([box(MX, top, w, room, part, { ph: "body" })]);
  }

  function deck(source, name) { return [].concat.apply([], collect(source, name).map(lay)).slice(0, MAX_SLIDES); }

  /* ================= slides: PowerPoint ================= */

  const P_NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="' + REL + '" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const emu = function (i) { return Math.round(i * 914400); };
  const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

  function pptx(slides, name) {
    const files = [], over = [], charts = [], add = function (path, type, body) { files.push([path, body]); if (type) over.push([path, "officedocument." + type]); };
    const noted = slides.filter(function (s) { return s.notes.length; }).length > 0;

    slides.forEach(function (s, si) {
      const no = si + 1, links = [["rLayout", "slideLayout", "../slideLayouts/slideLayout" + { title: 1, content: 2, section: 3 }[s.layout] + ".xml"]];
      let id = 1;
      const run = function (r, p) {
        if (r.br) return "<a:br/>";
        let link = "";
        if (r.href) { let k = links.findIndex(function (l) { return l[2] === r.href; }); if (k < 0) { k = links.length; links.push(["rLink" + k, "hyperlink", r.href, true]); } link = '<a:hlinkClick r:id="' + links[k][0] + '"/>'; }
        return '<a:r><a:rPr lang="' + (THAI.test(r.t) ? "th-TH" : "en-US") + '" sz="' + Math.round(p.sz * 100) + '" b="' + (p.b || r.b ? 1 : 0) + '"' + (p.i || r.i ? ' i="1"' : "") + (r.u ? ' u="sng"' : "") + (r.s ? ' strike="sngStrike"' : "") + (r.sup ? ' baseline="30000"' : r.sub ? ' baseline="-25000"' : "") + ' dirty="0">' + solid(p.color || INK) +
          (r.code ? '<a:latin typeface="' + L.MONO + '"/><a:cs typeface="' + L.THAI + '"/>' : face) + link + "</a:rPr><a:t>" + x(r.t) + "</a:t></a:r>";
      };
      const para = function (p, align) {
        const pad = p.bullet ? 0.3 + (p.level || 0) * 0.32 : 0, auto = /^\d+\.$/.test(p.bullet || "");
        return '<a:p><a:pPr marL="' + emu(pad) + '" indent="' + (p.bullet ? -emu(0.3) : 0) + '"' + (align && align !== "left" ? ' algn="' + (align === "right" ? "r" : "ctr") + '"' : "") + '><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="' + Math.round((p.gap || 0) * 100) + '"/></a:spcBef>' +
          (p.bullet ? "<a:buClr><a:srgbClr val=\"" + BLUE + '"/></a:buClr><a:buFont typeface="' + (/[☐☑]/.test(p.bullet) ? "Segoe UI Symbol" : "Arial") + '"/>' + (auto ? '<a:buAutoNum type="arabicPeriod"' + (p.bullet === "1." ? "" : ' startAt="' + parseInt(p.bullet, 10) + '"') + "/>" : '<a:buChar char="' + p.bullet + '"/>') : "<a:buNone/>") + "</a:pPr>" + p.runs.map(function (r) { return run(r, p); }).join("") + "</a:p>";
      };
      const shapes = s.shapes.map(function (q) {
        id++;
        const at = '<a:off x="' + emu(q.x) + '" y="' + emu(q.y) + '"/><a:ext cx="' + emu(q.w) + '" cy="' + emu(q.h) + '"/>';
        if (q.k === "rect") return '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="Card ' + id + '"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>' + at + '</a:xfrm><a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ' + Math.round(0.09 / Math.min(q.w, q.h) * 100000) + '"/></a:avLst></a:prstGeom>' + solid(q.fill) + '<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>';
        if (q.k === "text") {
          const label = { title: "Title", ctrTitle: "Title", subTitle: "Subtitle", body: "Content" }[q.ph] || "Text";
          return '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + label + " " + id + '"/><p:cNvSpPr' + (q.ph ? '><a:spLocks noGrp="1"/></p:cNvSpPr>' : ' txBox="1"/>') + "<p:nvPr>" + (q.ph ? '<p:ph type="' + q.ph + '"' + (/title$/i.test(q.ph) && q.ph !== "subTitle" ? "" : ' idx="1"') + "/>" : "") + "</p:nvPr></p:nvSpPr><p:spPr><a:xfrm>" + at + '</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:normAutofit/></a:bodyPr><a:lstStyle/>' + q.paras.map(function (p) { return para(p); }).join("") + "</p:txBody></p:sp>";
        }
        const frame = function (uri, inner) { return '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="' + id + '" name="' + (q.k === "chart" ? "Chart " : "Table ") + id + '"' + (q.ch && q.ch.title ? ' descr="' + x(q.ch.title) + '"' : "") + '/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm>' + at + '</p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/' + uri + '">' + inner + "</a:graphicData></a:graphic></p:graphicFrame>"; };
        if (q.k === "chart") { charts.push(q.ch); links.push(["rChart" + charts.length, "chart", "../charts/chart" + charts.length + ".xml"]); return frame("chart", '<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rChart' + charts.length + '"/>'); }
        const edge = function (tag, w, c) { return "<a:" + tag + (w ? ' w="' + w + '">' + solid(c) : ' w="0"><a:noFill/>') + "</a:" + tag + ">"; };
        return frame("table", '<a:tbl><a:tblPr firstRow="1"/><a:tblGrid>' + q.part.map(function (f) { return '<a:gridCol w="' + emu(f * q.w) + '"/>'; }).join("") + "</a:tblGrid>" + q.rows.map(function (r) {
          return '<a:tr h="' + emu(r.h) + '">' + r.cells.map(function (c, k) {
            return "<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>" + para({ runs: c, sz: q.sz, b: r.head || r.total, color: r.head ? DEEP : INK }, q.align[k]) + '</a:txBody><a:tcPr marL="' + emu(after(q.align, k) ? 0.42 : 0.12) + '" marR="' + emu(0.12) + '" marT="' + emu(0.07) + '" marB="' + emu(0.07) + '" anchor="ctr">' + edge("lnL") + edge("lnR") + (r.total ? edge("lnT", 12700, SOFT) : edge("lnT")) + edge("lnB", r.head ? 19050 : 6350, r.head ? BLUE : LINE) + (r.head ? solid(TINT) : "<a:noFill/>") + "</a:tcPr></a:tc>";
          }).join("") + "</a:tr>";
        }).join("") + "</a:tbl>");
      }).join("");
      const number = s.layout === "content" ? '<p:sp><p:nvSpPr><p:cNvPr id="' + (id + 1) + '" name="Slide Number"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldNum" sz="quarter" idx="12"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/><a:t>' + no + "</a:t></a:fld></a:p></p:txBody></p:sp>" : "";
      if (s.notes.length) {
        links.push(["rNotes", "notesSlide", "../notesSlides/notesSlide" + no + ".xml"]);
        add("ppt/notesSlides/notesSlide" + no + ".xml", "presentationml.notesSlide", HEAD + "<p:notes " + P_NS + "><p:cSld><p:spTree>" + TREE + '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>' + s.notes.map(function (t) { return '<a:p><a:r><a:rPr lang="' + (THAI.test(t) ? "th-TH" : "en-US") + '"/><a:t>' + x(plain(inline(t))) + "</a:t></a:r></a:p>"; }).join("") + "</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>");
        add("ppt/notesSlides/_rels/notesSlide" + no + ".xml.rels", "", D.rels([["rId1", "notesMaster", "../notesMasters/notesMaster1.xml"], ["rId2", "slide", "../slides/slide" + no + ".xml"]]));
      }
      add("ppt/slides/slide" + no + ".xml", "presentationml.slide", HEAD + "<p:sld " + P_NS + "><p:cSld><p:spTree>" + TREE + shapes + number + "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>");
      add("ppt/slides/_rels/slide" + no + ".xml.rels", "", D.rels(links));
    });

    const holder = function (id, type, idx, bx, by, w, h, sz, color, bold, words) {
      return '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + type + '"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="' + type + '"' + (idx ? ' idx="' + idx + '"' : "") + (type === "sldNum" ? ' sz="quarter"' : "") + '/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="' + emu(bx) + '" y="' + emu(by) + '"/><a:ext cx="' + emu(w) + '" cy="' + emu(h) + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:normAutofit/></a:bodyPr><a:lstStyle><a:lvl1pPr' + (type === "sldNum" ? ' algn="r"' : "") + '><a:defRPr sz="' + sz * 100 + '" b="' + (bold ? 1 : 0) + '">' + solid(color) + face + "</a:defRPr></a:lvl1pPr></a:lstStyle><a:p>" + (type === "sldNum" ? '<a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/><a:t>‹#›</a:t></a:fld>' : '<a:r><a:rPr lang="en-US"/><a:t>' + words + "</a:t></a:r>") + "</a:p></p:txBody></p:sp>";
    };
    const bg = function (c) { return "<p:bg><p:bgPr>" + solid(c) + "<a:effectLst/></p:bgPr></p:bg>"; };
    const layout = function (n, type, label, back, inner) {
      add("ppt/slideLayouts/slideLayout" + n + ".xml", "presentationml.slideLayout", HEAD + "<p:sldLayout " + P_NS + ' type="' + type + '" preserve="1"><p:cSld name="' + label + '">' + (back ? bg(back) : "") + "<p:spTree>" + TREE + inner + "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>");
      add("ppt/slideLayouts/_rels/slideLayout" + n + ".xml.rels", "", D.rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]));
    };
    const num = holder(9, "sldNum", 12, SW - MX - 1, 6.95, 1, 0.25, 11, SOFT, false, "");
    layout(1, "title", "Title", DEEP, holder(2, "ctrTitle", 0, MX + 0.35, 2.4, 10.6, 1.5, 44, "FFFFFF", true, "Title") + holder(3, "subTitle", 1, MX + 0.35, 4.2, 10.6, 1, 20, ONDEEP, false, "Subtitle"));
    layout(2, "obj", "Title and content", "", holder(2, "title", 0, MX, 0.55, FULL, 0.6, 30, DEEP, true, "Title") + holder(3, "body", 1, MX, 1.55, FULL, 5.1, 20, INK, false, "Text") + num);
    layout(3, "secHead", "Section", TINT, holder(2, "title", 0, MX + 0.35, 2.8, 10.6, 1.2, 40, DEEP, true, "Section") + holder(3, "subTitle", 1, MX + 0.35, 4.2, 10.6, 1, 20, SOFT, false, "Text"));

    const lvl = function (n, sz, color, b, bullet) { return "<a:lvl" + n + 'pPr marL="' + (bullet ? n * 274320 : 0) + '" indent="' + (bullet ? -274320 : 0) + '" algn="l" defTabSz="914400" rtl="0"><a:spcBef><a:spcPts val="' + (bullet ? 900 : 0) + '"/></a:spcBef>' + (bullet ? '<a:buClr><a:srgbClr val="' + BLUE + '"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="•"/>' : "<a:buNone/>") + '<a:defRPr sz="' + sz * 100 + '" b="' + b + '" kern="1200">' + solid(color) + '<a:latin typeface="+mn-lt"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl' + n + "pPr>"; };
    const map = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';
    add("ppt/slideMasters/slideMaster1.xml", "presentationml.slideMaster", HEAD + "<p:sldMaster " + P_NS + "><p:cSld>" + bg("FFFFFF") + "<p:spTree>" + TREE + holder(2, "title", 0, MX, 0.55, FULL, 0.6, 30, DEEP, true, "Title") + holder(3, "body", 1, MX, 1.55, FULL, 5.1, 20, INK, false, "Text") + num + "</p:spTree></p:cSld><p:clrMap " + map + '/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/><p:sldLayoutId id="2147483651" r:id="rId3"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>' + lvl(1, 30, DEEP, 1) + "</p:titleStyle><p:bodyStyle>" + [1, 2, 3, 4, 5].map(function (n) { return lvl(n, n === 1 ? 20 : 18, INK, 0, true); }).join("") + "</p:bodyStyle><p:otherStyle>" + lvl(1, 18, INK, 0) + "</p:otherStyle></p:txStyles></p:sldMaster>");
    add("ppt/slideMasters/_rels/slideMaster1.xml.rels", "", D.rels([1, 2, 3].map(function (n) { return ["rId" + n, "slideLayout", "../slideLayouts/slideLayout" + n + ".xml"]; }).concat([["rId4", "theme", "../theme/theme1.xml"]])));
    const theme = HEAD + '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Lumina"><a:themeElements><a:clrScheme name="Lumina">' +
      [["dk1", INK], ["lt1", "FFFFFF"], ["dk2", DEEP], ["lt2", TINT]].concat(D.SERIES.slice(0, 6).map(function (c, i) { return ["accent" + (i + 1), c]; }), [["hlink", BLUE], ["folHlink", SOFT]]).map(function (c) { return "<a:" + c[0] + '><a:srgbClr val="' + c[1] + '"/></a:' + c[0] + ">"; }).join("") +
      '</a:clrScheme><a:fontScheme name="Lumina">' + ["major", "minor"].map(function (f) { return "<a:" + f + 'Font><a:latin typeface="' + L.FONT + '"/><a:ea typeface=""/><a:cs typeface="' + L.THAI + '"/><a:font script="Thai" typeface="' + L.THAI + '"/></a:' + f + "Font>"; }).join("") + '</a:fontScheme><a:fmtScheme name="Lumina"><a:fillStyleLst>' + '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3) + "</a:fillStyleLst><a:lnStyleLst>" + '<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'.repeat(3) + "</a:lnStyleLst><a:effectStyleLst>" + "<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3) + "</a:effectStyleLst><a:bgFillStyleLst>" + '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3) + "</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>";
    add("ppt/theme/theme1.xml", "theme", theme);
    if (noted) {
      add("ppt/theme/theme2.xml", "theme", theme);
      const spot = function (id, type, idx, by, h) { return '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + type + '"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="' + type + '"' + (idx ? ' idx="1"' : "") + '/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="' + by + '"/><a:ext cx="5486400" cy="' + h + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' + (idx ? "" : '<a:noFill/><a:ln w="9525">' + solid(LINE) + "</a:ln>") + "</p:spPr>" + (idx ? '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Notes</a:t></a:r></a:p></p:txBody>' : "") + "</p:sp>"; };
      add("ppt/notesMasters/notesMaster1.xml", "presentationml.notesMaster", HEAD + "<p:notesMaster " + P_NS + "><p:cSld>" + bg("FFFFFF") + "<p:spTree>" + TREE + spot(2, "sldImg", 0, 1143000, 3086100) + spot(3, "body", 1, 4400550, 3600450) + "</p:spTree></p:cSld><p:clrMap " + map + '/><p:notesStyle><a:lvl1pPr><a:defRPr sz="1200">' + solid(INK) + '<a:latin typeface="+mn-lt"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>');
      add("ppt/notesMasters/_rels/notesMaster1.xml.rels", "", D.rels([["rId1", "theme", "../theme/theme2.xml"]]));
    }
    charts.forEach(function (c, i) { over.push(["ppt/charts/chart" + (i + 1) + ".xml", "officedocument.drawingml.chart"]); });
    add("ppt/presentation.xml", "presentationml.presentation.main", HEAD + "<p:presentation " + P_NS + '><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rMaster"/></p:sldMasterIdLst>' + (noted ? '<p:notesMasterIdLst><p:notesMasterId r:id="rNotes"/></p:notesMasterIdLst>' : "") + "<p:sldIdLst>" + slides.map(function (s, i) { return '<p:sldId id="' + (256 + i) + '" r:id="rSlide' + (i + 1) + '"/>'; }).join("") + '</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>');
    add("ppt/_rels/presentation.xml.rels", "", D.rels([["rMaster", "slideMaster", "slideMasters/slideMaster1.xml"], ["rTheme", "theme", "theme/theme1.xml"]].concat(noted ? [["rNotes", "notesMaster", "notesMasters/notesMaster1.xml"]] : [], slides.map(function (s, i) { return ["rSlide" + (i + 1), "slide", "slides/slide" + (i + 1) + ".xml"]; }))));
    return D.zip(D.shell("ppt/presentation.xml", over, slides.length ? slides[0].title : D.titleFrom(name)).concat(files, D.chartParts(charts, "ppt")));
  }

  /* ================= pages to look at and print =================
     Nothing in them runs and nothing is fetched, whatever the text says. */

  const FACES = 'Calibri,Carlito,"Helvetica Neue","Segoe UI",Arial,"Leelawadee UI","Leelawadee",Thonburi,"Noto Sans Thai","Sarabun",Loma,sans-serif';
  /* bare: css brings its own fonts and colors */
  function sheetOfHtml(title, css, body, bare) {
    return '<!doctype html><html lang="' + (THAI.test(body.replace(/<[^>]*>/g, "").slice(0, 2000)) ? "th" : "en") + '"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; font-src data:"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + x(title) + "</title><style>*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;print-color-adjust:exact;-webkit-print-color-adjust:exact}body{margin:0;color:#" + INK + (bare ? "" : ";font-family:" + FACES) + "}a{color:#" + BLUE + "}code{font-family:Consolas,Menlo,monospace;font-size:.9em;background:#" + PALE + ";padding:.08em .3em;border-radius:3px}svg{display:block;width:100%;height:auto;font-family:inherit}" + css + "</style></head><body>" + body + "</body></html>";
  }
  function spans(runs) {
    return runs.map(function (r) {
      if (r.br) return "<br>";
      let t = x(r.t);
      if (r.code) t = "<code>" + t + "</code>";
      if (r.sup) t = "<sup>" + t + "</sup>";
      if (r.sub) t = "<sub>" + t + "</sub>";
      if (r.u) t = "<u>" + t + "</u>";
      if (r.s) t = "<s>" + t + "</s>";
      if (r.i) t = "<em>" + t + "</em>";
      if (r.b) t = "<strong>" + t + "</strong>";
      return r.href ? '<a href="' + x(r.href) + '" rel="noopener noreferrer" target="_blank">' + t + "</a>" : t;
    }).join("");
  }
  function listHtml(items) {
    const build = function (i, level) {
      let out = "", tag = items[i].ordered ? "ol" : "ul", checks = items[i].check !== null;
      out = "<" + tag + (checks ? ' class="todo"' : tag === "ol" && items[i].n > 1 ? ' start="' + items[i].n + '"' : "") + ">";
      while (i < items.length && items[i].level >= level) {
        out += "<li" + (items[i].check !== null ? ' class="' + (items[i].check ? "yes" : "no") + '"' : "") + ">" + spans(items[i].runs);
        i++;
        if (i < items.length && items[i].level > level) { const sub = build(i, items[i].level); out += sub[0]; i = sub[1]; }
        out += "</li>";
      }
      return [out + "</" + tag + ">", i];
    };
    let i = 0, out = "";
    while (i < items.length) { const r = build(i, items[i].level); out += r[0]; i = r[1]; }
    return out;
  }
  function tableHtml(t, roomy) {
    const raw = shown(t), part = shares(raw, 6.27, raw[0].length > 6 ? 9 : 10, roomy);
    const row = function (r, tag, i) { return "<tr" + (isTotal(raw, i) ? ' class="total"' : "") + ">" + r.map(function (c, k) { return "<" + tag + (t.align[k] !== "left" ? ' style="text-align:' + t.align[k] + '"' : after(t.align, k) ? ' style="padding-left:16pt"' : "") + ">" + spans(inline(c)) + "</" + tag + ">"; }).join("") + "</tr>"; };
    return '<table' + (raw[0].length > 6 ? ' class="small"' : "") + "><colgroup>" + part.map(function (f) { return '<col style="width:' + round(f * 100) + '%">'; }).join("") + "</colgroup><thead>" + row(raw[0], "th", 0) + "</thead><tbody>" + raw.slice(1).map(function (r, i) { return row(r, "td", i + 1); }).join("") + "</tbody></table>";
  }

  /* base64 of a font in assets/fonts/doc: read by Node and the iPhone app
     (D.readFont), fetched ahead by a browser (D.loadFonts) */
  const fonts = {};
  function font(file) {
    if (!fonts[file] && D.readFont) { try { fonts[file] = D.readFont(file) || ""; } catch (e) { return ""; } }
    return fonts[file] || "";
  }
  async function loadFonts(source, from) {
    const s = S.split(source);
    if (!s.spec || D.readFont || typeof fetch !== "function") return;
    await Promise.all(S.files(s.spec, s.rest).map(async function (f) {
      if (fonts[f.file]) return;
      try {
        const r = await fetch((from || "assets/fonts/doc/") + f.file);
        if (!r.ok) return;
        const b = new Uint8Array(await r.arrayBuffer());
        let t = "";
        for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
        fonts[f.file] = btoa(t);
      } catch (e) { /* drawn in a font of the device instead */ }
    }));
  }

  /* with a Style line: a header, and a section for each part, so a look can
     dress them (PAGE in js/docs-style.js) */
  function styledHtml(o, name, spec, land, block, text) {
    const t = S.theme(spec), n = S.each[spec.look] ? t.tones.length : 1;
    let out = "", lead = false;
    if (o.title) out += "<header" + (t.tones.length < 2 ? ' class="solo"' : "") + '><h1>' + spans(o.title.runs) + "</h1>" + (o.subtitle ? '<p class="sub">' + spans(o.subtitle.runs) + "</p>" : "") + "</header>";
    /* A heading stays on the page of what it opens, and a short part whole.
       The iPhone knows no break-after, so what stays together is wrapped (.k). */
    const short = function (h) { return h.replace(/<[^>]+>/g, "").length < 520 && (h.match(/<(li|tr|p)\b/g) || []).length < 10; };
    const parts = [{ cut: "", all: [] }];
    o.blocks.forEach(function (b, i) {
      if (b.type === "heading" && b.level === 1) parts.push({ cut: block.gap(), all: [] });
      const p = parts[parts.length - 1];
      p.all.push({ head: b.type === "heading", html: block(b, i, parts.length < 2 && b.type === "p" && !lead ? "lead" : "") });
      if (b.type === "p") lead = true;
    });
    parts.forEach(function (p, k) {
      const all = p.all.map(function (b) { return b.html; }).join("");
      if (k && short(all) && all.indexOf("<figure") < 0) { out += p.cut + '<section class="s k s' + ((k - 1) % n) + '">' + all + "</section>"; return; }
      let h = "";
      for (let i = 0; i < p.all.length; i++) {
        let group = p.all[i].html;
        if (p.all[i].head) {
          let j = i;
          while (p.all[j + 1] && p.all[j].head) j++;
          const more = p.all.slice(i, j + 1).map(function (b) { return b.html; }).join("");
          if (j > i && short(more)) { group = '<div class="k">' + more + "</div>"; i = j; }
        }
        h += group;
      }
      out += k ? p.cut + '<section class="s s' + ((k - 1) % n) + '">' + h + "</section>" : h;
    });
    return sheetOfHtml(o.title ? o.title.text : D.titleFrom(name), S.faces(spec, text, font) + S.css(spec, t, land), "<main>" + out + "</main>", true);
  }

  function docHtml(source, name, spec) {
    const o = outline(D.parse(source));
    let gap = false;
    const land = o.blocks.some(function (b) { return b.type === "table" && b.raw[0].length >= 9; });
    const block = function (b, i, cls) {
      if (b.type === "break") { gap = true; return ""; }
      const cut = gap ? '<div class="cut"></div>' : "";
      gap = false;
      const next = o.blocks[i + 1];
      if (b.type === "heading") return cut + "<h" + (b.level + 1) + ">" + spans(b.runs) + "</h" + (b.level + 1) + ">";
      if (b.type === "p") { const c = [cls, next && /list|table|chart/.test(next.type) && wide(b.text) < 160 ? "with" : ""].filter(Boolean).join(" "); return cut + "<p" + (c ? ' class="' + c + '"' : "") + ">" + spans(b.runs) + "</p>"; }
      if (b.type === "quote") return cut + "<blockquote>" + spans(b.runs) + "</blockquote>";
      if (b.type === "code") return cut + "<pre>" + x(b.text) + "</pre>";
      if (b.type === "hr") return cut + "<hr>";
      if (b.type === "list") return cut + listHtml(b.items);
      if (b.type === "table") return cut + tableHtml(b, !!spec);
      if (b.type === "chart" && b.series.length) return cut + "<figure>" + D.chartSvg(b, 640, b.kind === "hbar" ? Math.max(220, Math.min(480, 90 + b.labels.length * 34)) : 310) + "</figure>";
      return cut;
    };
    block.gap = function () { const c = gap ? '<div class="cut"></div>' : ""; gap = false; return c; };
    if (spec) return styledHtml(o, name, spec, land, block, source);
    const body = (o.title ? '<h1 class="title">' + spans(o.title.runs) + "</h1>" : "") + (o.subtitle ? '<p class="sub">' + spans(o.subtitle.runs) + "</p>" : "") + o.blocks.map(function (b, i) { return block(b, i, ""); }).join("");
    const css = "@page{size:A4" + (land ? " landscape" : "") + ";margin:0.9in 1in}body{font-size:11pt;line-height:1.5;background:#fff;overflow-wrap:break-word}:lang(th){line-height:1.62}" +
      "main{max-width:" + (land ? "10in" : "6.6in") + ";margin:0 auto}h1,h2,h3,h4,h5{line-height:1.25;break-after:avoid;margin:0}h1.title{font-size:25pt;color:#" + DEEP + ";letter-spacing:-.01em;margin-bottom:4pt;text-wrap:balance}.sub{font-size:13pt;color:#" + SOFT + ";margin:0 0 16pt}h2{font-size:16pt;color:#" + BLUE + ";margin:19pt 0 5pt}h3{font-size:13pt;color:#" + DEEP + ";margin:14pt 0 4pt}h4{font-size:11.5pt;margin:11pt 0 3pt}h5{font-size:11pt;color:#" + SOFT + ";margin:9pt 0 2pt}" +
      "p{margin:0 0 8pt;orphans:2;widows:2}.with{break-after:avoid}ul,ol{margin:0 0 9pt;padding-left:18pt}li{margin:0 0 3.5pt}li::marker{color:#" + BLUE + "}li>ul,li>ol{margin:3.5pt 0 0}.todo{list-style:none;padding-left:0}.todo li{padding-left:18pt;text-indent:-18pt}.todo li::before{content:\"☐\";display:inline-block;width:18pt;text-indent:0;color:#" + SOFT + "}.todo li.yes::before{content:\"☑\";color:#" + BLUE + "}" +
      "table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:10pt;line-height:1.4;margin:4pt 0 13pt;font-variant-numeric:tabular-nums}table.small{font-size:9pt}th{background:#" + TINT + ";color:#" + DEEP + ";border-bottom:1.5pt solid #" + BLUE + ";text-align:left;vertical-align:bottom}td{border-bottom:.5pt solid #" + LINE + ";vertical-align:top}th,td{padding:4.5pt 6pt}tr{break-inside:avoid}.total td{font-weight:700;border-top:1pt solid #" + SOFT + "}" +
      "blockquote{margin:10pt 0 13pt;padding:9pt 12pt;background:#" + TINT + ";border-radius:5pt;break-inside:avoid}pre{font:9.5pt/1.45 Consolas,Menlo,monospace;background:#" + PALE + ";border:.5pt solid #" + LINE + ";border-radius:5pt;padding:9pt 11pt;margin:8pt 0 12pt;white-space:pre-wrap}hr{border:0;border-top:.75pt solid #" + LINE + ";margin:14pt 0}figure{margin:8pt 0 14pt;break-inside:avoid}.cut{break-before:page}@media screen{main{padding:28px 22px 48px}.cut{border-top:1px dashed #" + LINE + ";margin:24px 0}}@media screen and (max-width:520px){table{table-layout:auto}}";
    return sheetOfHtml(o.title ? o.title.text : D.titleFrom(name), css, "<main>" + body + "</main>");
  }

  function sheetHtml(source, name) {
    const sheets = D.booked(source, name), many = sheets.length > 1;
    const body = sheets.map(function (s) {
      const side = s.heads.map(function (h, c) { const v = s.cells.slice(1).map(function (r) { return r[c].v; }).filter(function (q) { return q !== "" && q !== undefined; }); return v.length && v.filter(function (q) { return typeof q === "number"; }).length >= v.length * 0.6; });
      return "<section>" + (many ? "<h2>" + x(s.name) + "</h2>" : "") + '<div class="scroll"><table><thead><tr><th class="n"></th>' + s.heads.map(function (h, c) { return '<th class="n">' + D.col(c) + "</th>"; }).join("") + "</tr></thead><tbody>" + s.cells.slice(0, 301).map(function (row, r) {
        return "<tr" + (r === 0 ? ' class="head"' : r >= s.end ? ' class="total"' : "") + '><td class="n">' + (r + 1) + "</td>" + row.map(function (c, k) { return "<td" + (side[k] ? ' class="num"' : "") + ">" + x(D.display(c) || (c.f ? "=" + c.f : "")).replace(/\n/g, "<br>") + "</td>"; }).join("") + "</tr>";
      }).join("") + "</tbody></table></div>" + (s.cells.length > 301 ? "<p>… " + (s.cells.length - 301) + " more rows</p>" : "") + s.notes.map(function (t) { return "<p>" + x(t) + "</p>"; }).join("") +
        s.charts.map(function (ch) { const c = D.sheetChart(ch, s); return c ? "<figure>" + D.chartSvg(c.ch, 640, 320) + "</figure>" : ""; }).join("") + "</section>";
    }).join("");
    const css = "body{font-size:13px;line-height:1.4;background:#fff}section{padding:0 0 22px}h2{font-size:14px;color:#" + DEEP + ";margin:0;padding:14px 14px 8px}.scroll{overflow-x:auto}table{border-collapse:collapse;font-variant-numeric:tabular-nums}td,th{border:1px solid #E6E9EE;padding:6px 10px;text-align:left;vertical-align:top;max-width:340px;min-width:60px}.n{background:#" + PALE + ";color:#" + SOFT + ";font-weight:400;font-size:11px;text-align:center;min-width:34px;padding:4px 6px}.head td:not(.n){background:#" + TINT + ";color:#" + DEEP + ";font-weight:700;border-bottom:2px solid #" + BLUE + "}.num{text-align:right;white-space:nowrap}.total td:not(.n){font-weight:700}.total td{border-top-color:#" + SOFT + "}p{margin:10px 14px 0;color:#" + SOFT + "}figure{margin:18px 14px 0;max-width:640px}";
    return sheetOfHtml(D.titleFrom(name), css, body);
  }

  function deckHtml(slides, name) {
    const u = function (i) { return round(i * 750) / 100 + "cqw"; }, pt = function (p) { return Math.round(p * 1041.7) / 10000 + "cqw"; };   /* 1 inch is 7.5% of a slide's width */
    const body = slides.map(function (s, i) {
      return '<div class="wrap"><section class="' + s.layout + '">' + s.shapes.map(function (q) {
        const at = "left:" + u(q.x) + ";top:" + u(q.y) + ";width:" + u(q.w) + ";height:" + u(q.h);
        if (q.k === "rect") return '<div class="card" style="' + at + ";background:#" + q.fill + '"></div>';
        if (q.k === "chart") return '<div style="' + at + '">' + D.chartSvg(q.ch, 640, Math.round(640 * q.h / q.w)) + "</div>";
        if (q.k === "table") return '<table style="' + at.replace(/height:.*/, "") + "font-size:" + pt(q.sz) + '"><colgroup>' + q.part.map(function (f) { return '<col style="width:' + round(f * 100) + '%">'; }).join("") + "</colgroup>" + q.rows.map(function (r) { return '<tr class="' + (r.head ? "head" : r.total ? "total" : "") + '" style="height:' + u(r.h) + '">' + r.cells.map(function (c, k) { return '<td style="text-align:' + q.align[k] + (after(q.align, k) ? ";padding-left:3.2cqw" : "") + '">' + spans(c) + "</td>"; }).join("") + "</tr>"; }).join("") + "</table>";
        return '<div style="' + at + '">' + q.paras.map(function (p) {
          const pad = p.bullet ? 0.3 + (p.level || 0) * 0.32 : 0, tag = /title$/i.test(q.ph || "") && q.ph !== "subTitle" ? "h2" : "p";
          return "<" + tag + ' style="font-size:' + pt(p.sz) + ";margin-top:" + pt(p.gap || 0) + ";color:#" + (p.color || INK) + (p.b ? ";font-weight:700" : "") + (p.i ? ";font-style:italic" : "") + (pad ? ";padding-left:" + u(pad) + ";text-indent:-" + u(0.3) : "") + '">' + (p.bullet ? '<i style="width:' + u(0.3) + '">' + p.bullet + "</i>" : "") + spans(p.runs) + "</" + tag + ">";
        }).join("") + "</div>";
      }).join("") + (s.layout === "content" ? '<b class="no">' + (i + 1) + "</b>" : "") + "</section></div>";
    }).join("");
    const css = "@page{size:13.333in 7.5in;margin:0}body{background:#fff}.wrap{container-type:inline-size;break-after:page;break-inside:avoid}.wrap:last-child{break-after:auto}section{position:relative;width:100cqw;height:56.25cqw;background:#fff;overflow:hidden}section.title{background:#" + DEEP + "}section.section{background:#" + TINT + "}section>*{position:absolute}.card{border-radius:.7cqw}h2,p{margin:0;line-height:1.22;font-weight:400;overflow-wrap:break-word}:lang(th) h2,:lang(th) p{line-height:1.38}p i{display:inline-block;font-style:normal;color:#" + BLUE + ";text-indent:0}table{border-collapse:collapse;table-layout:fixed}td{padding:.5cqw .9cqw;border-bottom:.06cqw solid #" + LINE + ";line-height:1.25;vertical-align:middle}.head td{background:#" + TINT + ";color:#" + DEEP + ";font-weight:700;border-bottom:.16cqw solid #" + BLUE + "}.total td{font-weight:700;border-top:.1cqw solid #" + SOFT + "}.no{right:5.6cqw;bottom:2.3cqw;font-size:1.15cqw;font-weight:400;color:#" + SOFT + "}@media screen{body{background:#E9ECF0;padding:12px}.wrap{margin:0 auto 12px;max-width:1100px;border-radius:6px;overflow:hidden;box-shadow:0 1px 4px rgba(15,47,87,.16)}}";
    return sheetOfHtml(slides.length ? slides[0].title : D.titleFrom(name), css, body);
  }

  /* ================= the two calls everyone uses ================= */

  /* what the card under a message says about a file */
  function info(kind, source, name) {
    source = S.split(source).rest;
    if (kind === "pptx") return { slides: deck(source, name).length };
    if (kind === "xlsx" || kind === "csv") { const s = D.booked(source, name); return { sheets: s.length, rows: s.reduce(function (n, q) { return n + q.cells.length - 1; }, 0), problems: [].concat.apply([], s.map(function (q) { return q.problems; })) }; }
    return { words: plain(inline(source)).split(/\s+/).filter(function (w) { return /[^\W_]|[\u0e00-\u0e7f]/.test(w); }).length };
  }
  function make(kind, source, o) {
    const name = (o && o.name) || "", s = S.split(source);
    source = s.rest;
    wear(s.spec);
    if (kind === "docx") return { data: docx(source, name), info: info(kind, source, name), problems: [] };
    if (kind === "xlsx") { const w = D.workbook(D.sheetsOf(source, name), D.titleFrom(name)); return { data: w.data, info: { sheets: w.sheets.length, rows: w.sheets.reduce(function (n, q) { return n + q.cells.length - 1; }, 0) }, problems: w.problems }; }
    if (kind === "pptx") { const d = deck(source, name); return { data: pptx(d, name), info: { slides: d.length }, problems: [] }; }
    throw new Error("No such kind of file: " + kind);
  }
  function html(kind, source, o) {
    const name = (o && o.name) || "", s = S.split(source);
    source = s.rest;
    wear(s.spec);
    return kind === "pptx" ? deckHtml(deck(source, name), name) : kind === "xlsx" || kind === "csv" ? sheetHtml(source, name) : docHtml(source, name, kind === "pdf" ? s.spec : null);
  }

  D.kinds = ["docx", "xlsx", "pptx"];
  D.make = make; D.html = html; D.info = info; D.outline = outline; D.deck = deck; D.loadFonts = loadFonts;
  wear(null);
  if (node && !D.readFont) D.readFont = function (file) { const fs = require("fs"), path = require("path"), dir = [path.join(__dirname, "fonts"), path.join(__dirname, "..", "assets", "fonts", "doc"), path.join(__dirname, "..", "..", "web", "assets", "fonts", "doc")].find(function (d) { return fs.existsSync(path.join(d, file)); }); return dir ? fs.readFileSync(path.join(dir, file)).toString("base64") : ""; };
  if (node) module.exports = D;
})(typeof window !== "undefined" ? window : this);
