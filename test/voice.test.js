/* js/voice.js: turning a streamed reply into sentences to read aloud */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function load() {
  const ctx = { window: {}, navigator: { language: "en-US" }, document: { readyState: "complete", getElementById: () => null }, localStorage: { getItem: () => null, setItem() {} } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "voice.js"), "utf8"), ctx);
  return ctx.LM.voice;
}
const voice = load();

function chunks(pieces) {
  const out = [];
  const c = voice._Chunker((s) => out.push(s), () => "CODE");
  pieces.forEach((p) => c.push(p));
  c.end();
  return out;
}

test("sentences come out as soon as they end, even mid-stream", () => {
  const out = [];
  const c = voice._Chunker((s) => out.push(s), () => "CODE");
  c.push("Sure, here's the plan for today. First");
  assert.deepEqual(out, ["Sure, here's the plan for today."]);
  c.push(" we fix the bug.");
  c.end();
  assert.deepEqual(out, ["Sure, here's the plan for today.", "First we fix the bug."]);
});

test("markdown is spoken as plain words", () => {
  assert.deepEqual(chunks(["## Steps\n", "- **Open** [the settings](https://x.y) page.\n", "- Press `Save`.\n"]),
    ["Steps", "Open the settings page.", "Press Save."]);
});

test("code blocks are skipped with one note", () => {
  assert.deepEqual(chunks(["Run this:\n```js\nconsole.log(1);\n``", "`\nThen this:\n```\nls\n```\nDone now."]),
    ["Run this:", "CODE", "Then this:", "Done now."]);
});

test("long Thai text without full stops is cut at a space", () => {
  const th = "วันนี้อากาศดีมาก เหมาะกับการออกไปเดินเล่นที่สวนสาธารณะใกล้บ้าน ".repeat(4);
  const out = chunks([th]);
  assert.ok(out.length >= 2);
  out.forEach((s) => assert.ok(s.length <= 150, s));
});

test("asking to switch language", () => {
  assert.equal(voice._requestedLanguage("Can you speak English please"), "en-US");
  assert.equal(voice._requestedLanguage("พูดภาษาไทยหน่อย"), "th-TH");
  assert.equal(voice._requestedLanguage("What's a good Thai restaurant near the office that is open late tonight"), null);
});
