/* Files in Lumina Bot's replies (js/bot-files.js): reading them out of a
   reply, what the message then says, and changing one made earlier. The same
   cases run in the iPhone app (ios-bot/LuminaBot/Core/FileTest.swift).
   Run: node --test test/bot-files.test.js                                */
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const read = function (f) { return fs.readFileSync(path.join(__dirname, "..", f), "utf8"); };

function load() {
  const window = { addEventListener: function () { /* none */ } };
  const ctx = vm.createContext({ window: window, navigator: {}, console: console, Intl: Intl, Date: Date });
  window.LM = ctx.LM = {};
  ["docs.js", "docs-sheet.js", "docs-files.js", "bot-files.js", "bot-core.js"].forEach(function (f) { vm.runInContext(read("js/" + f), ctx, { filename: f }); });
  return ctx.LM;
}
const LM = load(), F = LM.botFiles, C = LM.botCore;
const same = function (a, b, m) { assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b, m); };
const done = function (raw, o) { const r = F.finish(raw, Object.assign({ ending: "finished", thai: false, asked: true }, o)); return [r.text, r.files.map(function (f) { return f.name; })]; };

test("a file comes out of the reply, and only its message shows", function () {
  const raw = "Here you go.\n[[file: Plan.docx]]\n# Plan\n\nครับ [[todo: not this]]\n[[/file]]\n[[todo: Send it | 2026-12-25 09:00]]";
  const r = F.finish(raw, { ending: "finished", asked: true });
  same(r.files.map(function (f) { return [f.name, f.kind, f.source]; }), [["Plan.docx", "docx", "# Plan\n\nครับ [[todo: not this]]"]]);
  const p = C.parseActions(C.noPolite(C.tidy(r.text)));
  assert.strictEqual(p.text, "Here you go.");
  same(p.actions.map(function (a) { return a.title; }), ["Send it"], "a marker inside the file isn't for the app");
  assert.strictEqual(C.visible(raw), "Here you go.");
  assert.strictEqual(C.visible("On it.\n[[file: a.pdf]]\nhalf of"), "On it.", "half a file never shows as text");
});

test("fences, a missing end, two files, the same one carried on", function () {
  same(F.split("ok\n```\n[[file: a.md]]\n```markdown\n# A\n```\n[[/file]]\n```").blocks, [{ name: "a.md", content: "# A", closed: true }]);
  same(F.split("[[file: a.docx]]\n```markdown\n# A\n```chart\ntype: bar\n```\n```\n[[/file]]").blocks[0].content, "# A\n```chart\ntype: bar\n```");
  same(F.split("[[file: a.txt]]\none\n[[file: b.txt]]\ntwo").blocks, [{ name: "a.txt", content: "one", closed: true }, { name: "b.txt", content: "two", closed: false }]);
  same(F.split("[[file: a.txt]]\none two\n[[file: a.txt]]\nthree\n[[/file]]").blocks, [{ name: "a.txt", content: "one two\nthree", closed: true }]);
});

test("names are only names", function () {
  same(["../../etc/passwd", "C:\\Users\\x\\a.docx", ".env", "a\u202ecod.exe", "Budget.XLS", "งบ ปี 70.xlsx", "x.sh.weird!", ""].map(F.clean), ["passwd.txt", "a.docx", "env.txt", "acod.exe", "Budget.xlsx", "งบ ปี 70.xlsx", "x.sh.weird!.txt", "file.txt"]);
  same(done("Done.\n[[file: run.bat]]\ndel *\n[[/file]]"), ["Done.", ["run.bat.txt"]]);
});

test("the message always matches what came of it", function () {
  same(done("Here's your PDF!"), ["Here's your PDF!\nHold on, no file actually came through. Ask me once more and I'll make it.", []]);
  same(done("Here's your PDF!", { asked: false }), ["Here's your PDF!", []]);
  same(done("Want a PDF?"), ["Want a PDF?", []]);
  same(done("Done.\n[[file: a.zip]]\nx\n[[/file]]"), ["I couldn't make a.zip. I can't make .zip files. Word, Excel, PowerPoint and PDF all work.", []]);
  same(done("Done.\n[[file: a.pdf]]\nhalf", { ending: "unsure" }), ["I couldn't make a.pdf. It got cut off before the end, so try asking for a shorter one.", []]);
  same(done("[[file: a.pdf]]\n# A\n[[/file]]", { thai: true }), ["ได้แล้ว a.pdf", ["a.pdf"]]);
  same(done("x\n[[file: a.pdf]]\nhalf", { ending: "failed" }), ["x", []]);
});

test("asking for a file, in English and Thai", function () {
  ["make me a pdf of this", "Can you put that in a Word doc", "export it as an xlsx", "slides about water please, make 5", "ทำสไลด์เรื่องน้ำให้หน่อย", "ขอไฟล์ excel ค่าใช้จ่าย", "เขียนรายงานเรื่องเชียงใหม่"].forEach(function (s) { assert.ok(F.wanted(s), s); });
  ["how are you", "what's in my files?", "ไฟล์คืออะไร"].forEach(function (s) { assert.ok(!F.wanted(s), s); });
  assert.ok(!C.needsConnectors("make me a spreadsheet of my costs", []) && C.needsConnectors("what's in my spreadsheet", []));
});

test("a file made earlier goes back to the model, so it can be changed", function () {
  const make = function (n, s) { return F.make(n, s).file; };
  const f = make("cost.xlsx", "| a | b |\n|---|---|\n| x | =[Nope] |"), big = make("old.txt", "z".repeat(19990));
  const list = [{ role: "assistant", content: "old", files: [big] }, { role: "assistant", content: "Here.", files: [f] }], ids = F.shown(list);
  same(Object.keys(ids), [f.id]);
  const now = C.forModel(list[1], ids);
  assert.match(now, /^Here\.\n\[\[file: cost\.xlsx\]\]\n\| a \| b \|[\s\S]*\[\[\/file\]\]\n\(The app found mistakes in it: B2: there is no column called “Nope”\)$/);
  assert.strictEqual(C.forModel(list[0], ids), "old\n(old.txt was made here; its text isn't shown.)");
});

test("every companion is told how, in the same words as on the iPhone", function (t) {
  const c = C.migrate(null).bots[0];
  assert.ok(C.systemPrompt(c, {}).includes(F.PROMPT));
  const g = { members: [c, C.migrate(null).bots[1]], group: { name: "G" }, you: "P", history: [{ role: "user", content: "hi" }] };
  assert.ok(C.groupRequest(c, g).system.includes(F.PROMPT));
  assert.ok(!C.groupRequest(c, Object.assign({ makesFiles: false }, g)).system.includes(F.PROMPT), "one of them makes it, not all");
  const swift = /static let prompt = """\n([\s\S]*?)\n\s*"""/.exec(read("ios-bot/LuminaBot/Core/FileBlocks.swift"))[1].replace(/^ {8}/gm, "");
  if (!/\.docx for a Word document/.test(swift)) return t.skip("the iPhone app comes next");
  assert.strictEqual(swift, F.PROMPT);
});
