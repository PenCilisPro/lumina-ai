/* How the documents look (js/docs-style.js): the wish in a person's words,
   the Style line, colors that can be read, and fonts that go in the file.
   Run: node --test test/docs-style.test.js                               */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const D = require("../js/docs-files.js"), S = D.style;
const FONTS = path.join(__dirname, "../assets/fonts/doc");
const first = function (s) { return s.split("\n")[0]; }, spec = function (s) { return S.split(s).spec; };

test("what people ask for, in English and Thai", function () {
  [["make it green", { color: "green" }], ["Make a PDF about green tea", {}], ["a pdf on black holes", {}], ["change it from blue to dark red", { color: "dark red" }], ["make a pdf plan in navy and gold", { color: "navy+gold" }],
    ["don't use blue, use orange", { color: "orange" }], ["make the total row red", {}], ["use times new roman", { font: "serif" }], ["another font pls", { font: "other" }], ["make the text bigger", { size: "large" }],
    ["use a handwritten font and pink", { color: "pink", font: "handwritten" }], ["make it look elegant", { look: "elegant" }], ["more colors please", { color: "rainbow" }], ["black and white please", { color: "black" }], ["use #ff6600 for the headings", { color: "#ff6600" }],
    ["I love the Red Sox, write a report", {}], ["make it shorter", {}], ["add a day in Nikko", {}], ["ใช้ฟอนต์อ่านง่าย", { font: "easy" }], ["ขอฟอนต์ลายมือ", { font: "handwritten" }], ["เปลี่ยนสีเขียวเป็นสีฟ้า", { color: "sky" }],
    ["ไม่เอาสีเขียว ขอสีส้ม", { color: "orange" }], ["ทำสรุปเป็น pdf สีชมพูกับม่วง", { color: "pink+purple" }], ["ให้ดูทางการกว่านี้", { look: "report" }], ["ขอสีอื่น", { color: "other" }], ["ตัวหนังสือใหญ่ขึ้นหน่อย", { size: "large" }],
    ["เพิ่มหน้าเกี่ยวกับทะเลสีฟ้า", {}], ["ทำให้สั้นลง", {}], ["ขอหลากสี", { color: "rainbow" }]
  ].forEach(function (t) { assert.deepEqual(S.asked(t[0]), t[1], t[0]); });
});

test("the Style line is read however a model writes it, and never shows", function () {
  assert.deepEqual(spec("Style: look=magazine, title=slab, font=official, color=coral+teal\n\n# A"), { look: "magazine", title: "slab", font: "official", color: "coral+teal" });
  assert.deepEqual(spec("**Style:** Font: Comic Sans; Colour: green, gold; Look: formal\n# A"), { font: "handwritten", color: "green+gold", look: "report" });
  assert.deepEqual(spec("---\ntitle: My trip\nfont: Georgia\ncolor: สีฟ้า\n---\nHello"), { font: "serif", color: "sky" });
  assert.match(S.split("---\ntitle: My trip\nfont: Georgia\n---\nHello").rest, /^# My trip/);
  assert.equal(S.split("Style: a guide for writers\n\nUse short words.").spec, null, "a document may start with the word");
  ["docx", "pdf", "pptx", "xlsx"].forEach(function (k) { assert.ok(!D.html(k, "Style: color=green\n\n# Plan\n\n| a |\n|---|\n| b |").replace(/<style>[\s\S]*?<\/style>/, "").includes("Style:"), k); });
  assert.equal(D.info("pdf", "Style: color=green\n\none two").words, 2);
});

test("a line made to break out of the page does nothing", function () {
  const h = D.html("pdf", 'Style: look=bold, color=red;}</style><script>alert(1)</script>, font=x"}body{display:none}\n\n# Hi');
  assert.ok(!/<script|alert|display:none/.test(h), h.slice(0, 600));
  assert.match(h, /default-src 'none'; style-src 'unsafe-inline'; font-src data:/);
});

test("a file keeps its look, and only what was asked changes", function () {
  const plan = "# Sales report\nText", made = S.settle(plan, { name: "a.pdf", kind: "pdf" }), was = spec(made);
  assert.ok(was.look && was.font && was.color, first(made));
  const longer = S.settle("# Sales report\nText and more", { name: "a.pdf", kind: "pdf", said: "add more", before: made });
  assert.equal(first(longer), first(made), "the model left the line out");
  const green = spec(S.settle(made, { name: "a.pdf", kind: "pdf", said: "make it green", before: made }));
  assert.deepEqual(green, Object.assign({}, was, { color: "green" }), "the model left the line as it was");
  const hand = spec(S.settle(made, { name: "a.pdf", kind: "pdf", said: "ใช้ฟอนต์ลายมือ", before: made }));
  assert.equal(hand.font, "handwritten"); assert.equal(hand.color, was.color); assert.equal(hand.look, was.look);
  ["ขอสีอื่น", "another font", "a different look"].forEach(function (said) { assert.notEqual(first(S.settle(made, { name: "a.pdf", kind: "pdf", said: said, before: made })), first(made), said); });
  assert.equal(spec(S.settle("Style: color=pink\n\n" + plan, { kind: "pdf", name: "a.pdf" })).color, "pink", "the model's own choice counts");
  assert.equal(S.settle(plan, { kind: "docx", name: "a.docx" }), plan, "Word is left alone until somebody asks");
  assert.equal(first(S.settle(plan, { kind: "docx", name: "a.docx", said: "make it purple" })), "Style: color=purple");
});

test("nobody asked: the look suits the document, and two in a row aren't twins", function () {
  [["# Employment contract\nThis agreement", "formal"], ["# สรุปชีวะ: ระบบย่อยอาหาร\nก่อนสอบ", "study"], ["# Trip to Osaka\nitinerary", "travel"], ["# Mint's birthday party\nfor kids", "kids"], ["# สูตรผัดไทย\nวัตถุดิบ", "food"], ["# Hello\nthere", "other"]].forEach(function (t) { assert.equal(S.kindOf(t[0], "x.pdf"), t[1], t[0]); });
  const chat = [];
  for (let i = 0; i < 4; i++) chat.push(S.settle("# Notes\nsame title", { kind: "pdf", name: i + ".pdf", others: chat.slice(-3) }));
  assert.equal(new Set(chat.map(first)).size, 4, chat.map(first).join("\n"));
});

test("every color can be read wherever it's used", function () {
  const names = Object.keys(S.COLORS), all = names.concat(names.map(function (n) { return "light " + n; }), names.map(function (n) { return "dark " + n; }), ["#ffffff", "#ffff00", "#00ff00", "#000000", "#777777"]);
  all.forEach(function (n) {
    const c = S.colorsOf(n)[0], t = S.tones(c), ink = D.LOOK.INK;
    [["text on white", t.a, "FFFFFF"], ["text on a tint", t.a, t.t], ["dark text on a marker", t.d, t.m], ["dark text on white", t.d, "FFFFFF"], ["words on a filled area", t.n, t.f], ["words on a tint", ink, t.t], ["words on a marker", ink, t.m]].forEach(function (p) { assert.ok(S.contrast(p[1], p[2]) >= 4.5, n + ", " + p[0] + ": " + S.contrast(p[1], p[2]).toFixed(2)); });
    assert.ok(S.contrast(t.b, "FFFFFF") >= 3, n + ", a big heading");
  });
  Object.values(S.SUITS).flat().forEach(function (r) { const p = r.split(" "); assert.ok(S.LOOKS.includes(p[0]) && S.FONTS[p[1]] && S.FONTS[p[2]] && S.colorsOf(p[3]).length === (p[3] === "rainbow" ? 5 : p[3].split("+").length), r); });
});

test("each font is there with Thai, has its license, and goes inside the file", function () {
  const license = fs.readFileSync(path.join(FONTS, "LICENSES.txt"), "utf8");
  assert.match(license, /SIL OPEN FONT LICENSE Version 1\.1/);
  Object.keys(S.FONTS).forEach(function (k) {
    assert.ok(license.includes(k + "-*.woff2"), k);
    const h = D.html("pdf", "Style: look=clean, font=" + k + ", color=blue\n\n# ผู้ใหญ่ and résumé, Łódź\nHi", { name: "a.pdf" }), faces = h.match(/@font-face\{[^}]*base64,[A-Za-z0-9+/=]{2000,}/g) || [];
    assert.equal(faces.length, 6, k + ": Latin, extended and Thai, regular and bold");
  });
  const size = fs.readdirSync(FONTS).reduce(function (n, f) { return n + fs.statSync(path.join(FONTS, f)).size; }, 0);
  assert.ok(size < 1.3e6, "all of them together: " + size);
  assert.ok(D.html("pdf", "Style: font=serif, color=blue\n\n# Plain\nwords").length < 1.4e5, "an English page carries no Thai");
});

test("a PDF from before looks keeps the one it had", function () {
  const h = D.html("pdf", "# Old\nfile", { name: "a.pdf" });
  assert.ok(!h.includes("@font-face") && h.includes("color:#0F2F57"));
});

test("Word, PowerPoint and Excel take the color", function () {
  const has = function (kind, src, want) { const b = D.make(kind, src, { name: "a." + kind }).data; return Buffer.from(b).toString("latin1").includes(want); };
  const green = S.theme({ color: "green" });
  ["docx", "pptx", "xlsx"].forEach(function (k) {
    const md = "# T\n\n## One\n\n| a | b |\n|---|---|\n| x | 1 |";
    const a = Buffer.from(D.make(k, md, { name: "a" }).data), b = Buffer.from(D.make(k, "Style: color=green\n\n" + md, { name: "a" }).data);
    assert.ok(!a.equals(b), k + " changes");
    assert.ok(Buffer.from(D.make(k, md, { name: "a" }).data).equals(a), k + ": the next one is back to its own colors");
  });
  assert.ok(green.BLUE !== D.LOOK.BLUE && !has("docx", "# T", green.BLUE));
});

test("a heading stays with what it opens, and a short part stays whole", function () {
  const long = "Many words to read here. ".repeat(40), page = D.html("pdf", "Style: look=notes, color=purple\n\n# Plan\n\n## Short\n\nOne line.\n\n## Long\n\nA line first.\n\n" + long + "\n\n### Inside\n\n- a\n- b\n");
  assert.match(page, /<section class="s k s0"><h2>Short<\/h2><p>One line\.<\/p><\/section>/);
  assert.match(page, /<section class="s s\d"><div class="k"><h2>Long<\/h2><p>A line first\.<\/p><\/div><p>Many/);
  assert.match(page, /<div class="k"><h3>Inside<\/h3><ul>.*?<\/ul><\/div><\/section>/);
  assert.match(page, /\.k,header,h2,h3,h4,h5\{break-inside:avoid\}/);
});

test("on a phone only a boxed header is padded, so a title lines up with its text", function () {
  S.LOOKS.forEach(function (k) {
    const narrow = D.html("pdf", "Style: look=" + k + ", color=blue\n\n# Title\n\nText").split("@media screen and (max-width:520px)").pop();
    assert.equal(/header\{padding-left/.test(narrow), k === "bold" || k === "playful", k);
  });
});

test("both iPhone apps carry the fonts and the writer", function () {
  const read = function (p) { return fs.readFileSync(path.join(__dirname, "..", p)); };
  ["ios/Lumina", "ios-bot/LuminaBot"].forEach(function (app) {
    fs.readdirSync(FONTS).filter(function (f) { return /woff2$/.test(f); }).forEach(function (f) { assert.ok(read(app + "/Resources/DocFonts/" + f).equals(read("assets/fonts/doc/" + f)), app + " " + f); });
    assert.ok(read(app + "/Resources/DocFonts/DocFontLicenses.txt").equals(read("assets/fonts/doc/LICENSES.txt")));
    ["docs.js", "docs-style.js", "docs-sheet.js", "docs-files.js"].forEach(function (f) { assert.equal(read(app + "/Resources/" + f + ".txt").toString(), read("js/" + f).toString(), app + " " + f); });
  });
  assert.equal(read("ios/Lumina/Core/DocPDF.swift").toString(), read("ios-bot/LuminaBot/Core/DocPDF.swift").toString());
});
