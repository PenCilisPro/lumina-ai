/* Formulas in replies (js/markdown.js finds them, js/math.js draws them):
   shown properly, prices left alone, and nothing a model writes can turn
   into live HTML. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const katex = require("../js/vendor/katex/katex.min.js");
function load(withKatex) {
  const ctx = { console: console, URL: URL };
  ctx.window = ctx;
  if (withKatex) ctx.katex = katex;
  vm.createContext(ctx);
  ["ui.js", "math.js", "markdown.js"].forEach(function (f) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", f), "utf8"), ctx, { filename: f });
  });
  return ctx.LM.markdown;
}
const md = load(true);
/* the source of every formula found, "D:" for one on its own line */
function found(src, opts) {
  const out = [];
  md.render(src, opts).replace(/<span class="math( math-d)?"[\s\S]*?<annotation encoding="application\/x-tex">([\s\S]*?)<\/annotation>/g, function (m, d, tex) {
    out.push((d ? "D:" : "") + tex.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
    return m;
  });
  return out;
}

test("every common way of writing a formula is found", function () {
  assert.deepEqual(found("So \\(x^2 + 1\\) and $y_1$ hold."), ["x^2 + 1", "y_1"]);
  assert.deepEqual(found("Then\n\\[\n\\frac{a}{b}\n\\]\ndone"), ["D:\\frac{a}{b}"]);
  assert.deepEqual(found("$$E = mc^2$$"), ["D:E = mc^2"]);
  assert.deepEqual(found("\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}"), ["D:\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}"]);
  assert.deepEqual(found("```math\n\\sqrt{2}\n```"), ["D:\\sqrt{2}"]);
  assert.deepEqual(found("Let $x$ be $5$, $f(x)$ even, triangle $ABC$, \\(5\\) apples, $2n + 1$ odd, $n!$ ways, $2x$, $dx$."), ["x", "5", "f(x)", "ABC", "5", "2n + 1", "n!", "2x", "dx"]);
  assert.deepEqual(found("ให้ $x = 3$ แล้ว \\(\\text{พื้นที่} = x^2\\)"), ["x = 3", "\\text{พื้นที่} = x^2"]);
});

test("formulas inside lists, quotes, tables and bold", function () {
  assert.deepEqual(found("1. First\n   $$\n   x_1\n   $$\n2. Then $x_2$"), ["D:x_1", "x_2"]);
  assert.deepEqual(found("> \\[\n> a\n> + b_1\n> \\]"), ["D:a\n+ b_1"]);
  assert.deepEqual(found("**Area: $a_1 * b_2 * c$**"), ["a_1 * b_2 * c"]);
  const html = md.render("| P | v |\n|---|---|\n| $P(A|B)$ | 1 |");
  assert.equal((html.match(/<td/g) || []).length, 2);
  assert.match(html, /P\(A\|B\)<\/annotation>/);
});

test("prices, variables and plain brackets are left alone", function () {
  [
    "It costs $5 and $10.", "From $5-$10 a month", "Pay $5 (about ฿180) or C$ 7", "between US$20 and A$30",
    "ราคา $5 ถึง 10$ บาท", "| $5 | $6 |", "$5/$6 each", "Run $HOME/$USER now", "$a|$b", "I have $100, you have $200.",
    "Save $20 to the shop and 6$ more", "a $$ restaurant, not $$$", "$ 5 $", "Buy \\$5 or \\$6",
    "`$x^2$` in code", "```bash\necho $a_1 $b_2$\n```", "See \\[1\\] and \\(optional\\)", "Use C:\\temp\\new"
  ].forEach(function (s) { assert.deepEqual(found(s), [], s); assert.doesNotMatch(md.render(s), /class="math/, s); });
  assert.match(md.render("Buy \\$5"), /Buy \$5/);
  assert.match(md.render("See \\[1\\] and \\(optional\\)"), /See \[1\] and \(optional\)/);
  assert.deepEqual(found("Costs $5, and $x^2$ is a square"), ["x^2"]);
  assert.deepEqual(found("$a^2$ stays text in Lumina Code", { dollars: false }), []);
  assert.deepEqual(found("but \\(a^2\\) doesn't", { dollars: false }), ["a^2"]);
});

test("while a reply arrives, half a formula never shows its source", function () {
  const full = "Area \\(\\pi r^2\\) then\n\\[\n\\frac{1}{2}\n\\]\nand $\\sqrt{x}$ or\n$$\ny^2\n$$\nfor $5 end.";
  for (let n = 1; n <= full.length; n++) {
    const html = md.render(full.slice(0, n), { streaming: true });
    const shown = html.replace(/<annotation[\s\S]*?<\/annotation>/g, "").replace(/<[^>]+>/g, "");
    assert.doesNotMatch(shown, /\\(?:pi|frac|sqrt)|\^/, JSON.stringify(full.slice(0, n)) + " -> " + shown);
  }
  /* a reply that was cut short loses nothing */
  assert.match(md.render("so \\[ \\frac{1}{2"), /\\frac\{1\}\{2/);
});

test("a formula that can't be drawn, or not yet, shows what was written", function () {
  assert.match(md.render("\\(\\frac{1}{\\)"), /class="math math-bad">\\\(\\frac\{1\}\{\\\)</);
  /* KaTeX isn't here yet: the source, escaped, marked to be drawn later */
  assert.match(load(false).render("\\(a<b\\)"), /<span class="math math-wait">a&lt;b<\/span>/);
});

test("nothing in a formula turns into live HTML, links or pictures", function () {
  const bad = [
    "\\(\\href{javascript:alert(1)}{x^2}\\)", "\\(\\includegraphics{https://evil.example/x.png} + 1\\)",
    "\\(\\htmlStyle{background:url(https://evil.example)}{x}\\)", "\\(\\url{https://evil.example/a_b}\\)",
    "\\(<img src=x onerror=alert(1)> = 1\\)", "$<svg/onload=alert(1)>$", "\\(\\text{<script>alert(1)</script>} = 1\\)",
    "\\(\\frac{<b onclick=1>}{\\)", "[a](https://x.example/$\\text{\"onmouseover=alert(1)}=1$)", "![\\(x=\\text{\" onload=1}\\)](https://x.example/a.png)",
    "![\\(x=\\text{\" onload=1}\\)](data:image/png;base64,AA)", "https://x.example/?a=$\\text{\"onclick=1}=2$", "\u0001M0\u0001 \u0001B9\u0001 $x^2$"
  ];
  bad.forEach(function (s) {
    const html = md.render(s);
    /* tags whose attributes come from us only */
    (html.match(/<[a-zA-Z][^>]*>/g) || []).forEach(function (tag) {
      assert.doesNotMatch(tag.replace(/"[^"]*"/g, '""'), /\son\w+\s*=|<(?:script|img src=x|b\b|iframe)/i, s + " -> " + tag);
    });
    assert.doesNotMatch(html, /href="javascript|<img[^>]+evil|<script|<svg\/onload|style="[^"]*url/i, s);
    assert.ok(!html.includes("\u0001"), s);
  });
});

test("a formula that expands forever stops, and quickly", function () {
  const t = Date.now();
  md.render("\\(\\def\\a{\\a\\a}\\a = 1\\)");
  md.render("$" + "$x$".repeat(4000));
  md.render("\\(".repeat(3000) + "x^2");
  md.render("`".repeat(3000) + " $x$ " + "`a".repeat(3000));
  assert.ok(Date.now() - t < 3000, "took " + (Date.now() - t) + " ms");
});

test("reading aloud leaves out the LaTeX and the quiz's answers", function () {
  assert.equal(md.spoken("So \\(x = \\frac{a}{\\sqrt{b}}\\) at $5 or $y^2$.").replace(/\s+/g, " "), "So x = a / √ b at $5 or y^2 .");
  assert.equal(md.spoken("Ready?\n```quiz\nQ: a\n[x] b\n```").trim(), "Ready?\nQuiz.");
});

test("KaTeX's own files are all here, and only from this site", function () {
  const dir = path.join(__dirname, "..", "js/vendor/katex");
  const css = fs.readFileSync(path.join(dir, "katex.min.css"), "utf8");
  const fonts = Array.from(css.matchAll(/url\(([^)]+)\)/g)).map(function (m) { return m[1]; });
  assert.ok(fonts.length >= 15);
  fonts.forEach(function (f) { assert.match(f, /^fonts\/[\w-]+\.woff2$/); assert.ok(fs.existsSync(path.join(dir, f)), f); });
});
