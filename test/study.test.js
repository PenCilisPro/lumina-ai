/* Flashcards and quizzes (js/study.js), scanned files in a message
   (js/attach.js), the shared page's version of both, and the Thai front page. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const plain = (x) => JSON.parse(JSON.stringify(x));

function load(files, more) {
  const ctx = Object.assign({ console: console, URL: URL, TextDecoder: TextDecoder }, more);
  ctx.window = ctx;
  vm.createContext(ctx);
  files.forEach(function (f) { vm.runInContext(read("js/" + f), ctx, { filename: f }); });
  return ctx.LM;
}
const page = { addEventListener: function () {}, querySelectorAll: function () { return []; } };
const LM = load(["ui.js", "math.js", "study.js", "markdown.js"], { document: page });
const cards = (t) => plain(LM.study._read("cards", t)), quiz = (t) => plain(LM.study._read("quiz", t));

test("cards are read, in the labels models really use", function () {
  assert.deepEqual(cards("Q: a?\nA: b\n\nQ: c?\nA: d\nmore d"), { items: [{ q: "a?", a: "b" }, { q: "c?", a: "d\nmore d" }], rest: "" });
  assert.deepEqual(cards("**Q:** a?\n**A:** b\n\n2. Q2: c?\n   A2: d").items, [{ q: "a?", a: "b" }, { q: "c?", a: "d" }]);
  assert.deepEqual(cards("คำถาม: ก?\nคำตอบ: ข\nQ：ค\nA：ง").items, [{ q: "ก?", a: "ข" }, { q: "ค", a: "ง" }]);
});

test("a quiz is read, with boxes or with letters and an answer line", function () {
  assert.deepEqual(quiz("Q: a?\n[ ] one\n[x] two\nWhy: because").items, [{ q: "a?", opts: ["one", "two"], right: 1, why: "because" }]);
  assert.deepEqual(quiz("Q: a?\n- [ ] A) one\n- [X] B) two").items, [{ q: "a?", opts: ["one", "two"], right: 1, why: "" }]);
  assert.deepEqual(quiz("1. a?\nA) one\nB) two\nC) three\nAnswer: C\n\n2. b?\nก. หนึ่ง\nข. สอง\nเฉลย: ข. สอง").items.map((x) => x.right), [2, 1]);
  assert.deepEqual(quiz("Q: which?\n[ ] 1) x\n[x] y\nExplanation: z\n\nQ: next?\n[x] p\n[ ] q").items.length, 2);
});

test("what can't be read is shown as text, never dropped", function () {
  const two = quiz("Q: two right?\n[x] a\n[x] b\n\nQ: none?\n[ ] a\n[ ] b\n\nQ: fine?\n[x] a\n[ ] b\n\nloose");
  assert.equal(two.items.length, 1);
  ["two right?", "none?", "[x] b"].forEach(function (s) { assert.ok(two.rest.includes(s), s); });
  const html = LM.markdown.render("```cards\nhere are your cards\n- osmosis: water moves\n```");
  assert.doesNotMatch(html, /data-study/);
  assert.match(html, /osmosis: water moves/);
  assert.match(LM.markdown.render("```quiz\nnothing useful"), /nothing useful/);
});

test("a quiz never gives its answers away while it is written, or before a tap", function () {
  const src = "```quiz\nQ: a?\n[ ] one\n[x] two\nWhy: SECRET\n```";
  for (let n = 9; n < src.length - 3; n++) {
    const html = LM.markdown.render(src.slice(0, n), { streaming: true });
    assert.doesNotMatch(html, /SECRET|\[x\]|two/, src.slice(0, n));
  }
  const html = LM.markdown.render(src);
  assert.match(html, /data-study-act="pick"/);
  assert.doesNotMatch(html, /SECRET|is-right|aria-disabled/);
});

test("taps: flip, score, and only the missed ones again", function () {
  LM.study._decks.clear();
  LM.markdown.render("```cards\nQ: a\nA: 1\n\nQ: b\nA: 2\n\nQ: c\nA: 3\n```");
  const d = Array.from(LM.study._decks.values())[0], act = (w, i) => LM.study._act(d, w, i);
  assert.equal(act("known"), false, "not before the answer is showing");
  act("flip"); act("again"); act("flip"); act("known"); act("flip"); act("again");
  assert.deepEqual(plain(d.st.missed), [0, 2]);
  act("missed");
  assert.deepEqual(plain(d.st.order), [0, 2]);
  act("over");
  assert.equal(d.st.order.length, 3);

  LM.study._decks.clear();
  LM.markdown.render("```quiz\nQ: a\n[x] 1\n[ ] 2\n\nQ: b\n[ ] 1\n[x] 2\n```");
  const q = Array.from(LM.study._decks.values())[0];
  assert.equal(LM.study._act(q, "pick", 9), false);
  LM.study._act(q, "pick", 1);
  assert.equal(LM.study._act(q, "pick", 0), false, "the first tap counts");
  LM.study._act(q, "next"); LM.study._act(q, "pick", 1); LM.study._act(q, "next");
  assert.deepEqual(plain(q.st.missed), [0]);
});

test("nothing on a card turns into live HTML or loads a picture", function () {
  const html = LM.markdown.render("```cards\nQ: <img src=x onerror=alert(1)> ![x](https://evil.example/a.png)\nA: [go](javascript:alert(1)) <script>1</script>\n```\n" +
    "```quiz\nQ: <b onclick=1>?\n[x] \" onmouseover=alert(1)\n[ ] <svg onload=1>\nWhy: ![y](//evil.example/b.png)\n```");
  assert.doesNotMatch(html, /<img|<script|<svg onload|<b onclick|href="javascript/i);
  (html.match(/<[a-z][^>]*>/gi) || []).forEach(function (t) { assert.doesNotMatch(t.replace(/"[^"]*"/g, '""'), /\son\w+=/i, t); });
});

test("the model is told the format only when it's needed", function () {
  const ask = (t, before) => LM.study.promptFor((before || []).concat({ role: "user", content: t }));
  ["Make flashcards about cells", "quiz me on this", "ทำแฟลชการ์ดเรื่องเซลล์", "ขอควิซ 5 ข้อ", "ออกข้อสอบให้หน่อย"].forEach(function (t) { assert.match(ask(t), /```cards[\s\S]*```quiz/, t); });
  ["What's the weather?", "สรุปบทนี้ให้หน่อย"].forEach(function (t) { assert.equal(ask(t), "", t); });
  assert.notEqual(ask("ten more", [{ role: "assistant", content: "```quiz\nQ: a" }]), "");
});

test("a scan goes as pictures of the pages picked, and both sides are told", async function () {
  const stored = { s: { text: "", from: 5, images: ["data:image/jpeg;base64,A", "data:image/jpeg;base64,B"] }, t: "words" };
  const A = load(["ui.js", "attach.js"], {
    navigator: {}, document: page, indexedDB: { open: function () {
      const req = {};
      setTimeout(function () {
        req.result = { transaction: function () {
          const tx = { objectStore: function () { return { get: function (id) { const r = { result: stored[id] }; setTimeout(function () { tx.oncomplete(); }, 0); return r; } }; } };
          return tx;
        } };
        req.onsuccess();
      }, 0);
      return req;
    } }, setTimeout: setTimeout
  }).attach;
  const scan = { id: "s", kind: "pdf", name: "notes.pdf", pages: 12, from: 5, to: 6 };
  const out = plain(await A.buildMessages([{ role: "user", content: "what?", attachments: [scan, { id: "t", kind: "text", name: "a.docx", lines: 1 }] }, { role: "assistant", content: "ok" }, { role: "user", content: "and?" }]));
  assert.equal(out[0].content.filter(function (p) { return p.type === "image_url"; }).length, 2);
  assert.match(out[0].content[0].text, /12 pages\. The next 2 pictures are pages 5 to 6[\s\S]*can't see the other 10 pages/);
  assert.match(out[0].content[0].text, /Attached Word file: a\.docx\]\n```\nwords/);
  assert.match(A.describeReaders({ attachments: [scan] }, [out[0]]), /pages 5–6 of 12 in notes\.pdf/);
});

test("a shared chat shows formulas and cards with no script or inline style", function () {
  const h = require("../server/shares.js").renderShare({ id: "x", title: "t", created_at: 0, messages: [{ role: "assistant",
    content: "\\(\\frac{1}{2}\\) costs $5\n```cards\nQ: $x^2$?\nA: square\n```\n```quiz\nQ: a?\n[ ] b\n[x] c\n```" }] }, "");
  const log = h.slice(h.indexOf('class="sh-log"'), h.indexOf("</main>"));
  assert.match(log, /<mfrac>/);
  assert.match(log, /costs \$5/);
  assert.match(log, /<details class="study-item"><summary>[\s\S]*<msup>/);
  assert.doesNotMatch(log, / style=|<script|<button/);
  /* Vercel packs only the files it is told about */
  const inc = JSON.parse(read("vercel.json")).functions["api/share.js"].includeFiles;
  ["markdown", "study", "vendor/katex/katex.min"].forEach(function (f) { assert.ok(/\{(.*)\}/.exec(inc)[1].split(",").includes(f), f); });
});

test("the Thai front page has the same ways in as the English one", function () {
  const en = read("landing.html"), th = read("th.html");
  const links = (h) => Array.from(h.matchAll(/href="((?:login|privacy|terms|changelog)\.html[^"]*)"/g)).map((m) => m[1]).sort();
  assert.deepEqual(links(th), links(en));
  const scripts = (h) => Array.from(h.matchAll(/<script src="([^"]+)"/g)).map((m) => m[1]);
  assert.deepEqual(scripts(th), scripts(en));
  assert.match(th, /<html lang="th">/);
  assert.match(th, /href="landing\.html"[^>]*data-lang="en"/);
  assert.match(en, /href="th\.html"[^>]*data-lang="th"/);
  assert.doesNotMatch(th, /location\.replace/, "no way to bounce between the two");
});

test("a Thai browser gets the Thai page, unless English was chosen", function () {
  const code = /<script>\s*(\/\* a Thai browser[\s\S]*?)<\/script>/.exec(read("landing.html"))[1];
  const go = function (saved, langs) {
    let to = null;
    vm.runInNewContext(code, { localStorage: { getItem: () => saved }, navigator: { languages: langs, language: langs[0] }, location: { search: "?next=%2Fa", hash: "", replace: (u) => { to = u; } } });
    return to;
  };
  assert.equal(go(null, ["th-TH", "en"]), "th.html?next=%2Fa");
  assert.equal(go("auto", ["th"]), "th.html?next=%2Fa");
  assert.equal(go("en", ["th-TH"]), null);
  assert.equal(go("th", ["en-US"]), "th.html?next=%2Fa");
  assert.equal(go(null, ["en-US", "th"]), null);
});

test("every new word on screen has its Thai", function () {
  const words = new Set();
  Array.from(read("js/study.js").matchAll(/\bte?\("([^"]+)"/g)).forEach((m) => words.add(m[1]));
  ["Again", "Got it", "Start over", "Practise the {n} you missed", "Try the {n} you missed again", "Show answer", "Next question", "See your score", "Correct", "Not quite", "One at a time", "Show all", "Make flashcards", "Quiz me", "Make flashcards about", "Quiz me on"].forEach((w) => words.add(w));
  Array.from(read("js/attach.js").matchAll(/\btr\((?:[^"()]*\? )?"([^"]+)"/g)).forEach((m) => words.add(m[1]));
  assert.ok(words.size > 25, String(words.size));
  let dict = {};
  vm.runInNewContext(read("js/i18n/th.js"), { LM: { i18n: { register: function (l, d) { dict = d; } } } });
  words.forEach(function (w) { assert.ok(dict[w], "no Thai for: " + w); });
});
