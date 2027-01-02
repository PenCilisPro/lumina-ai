/* Swift files that both iPhone apps carry a copy of, and that must match. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = function (p) { return fs.readFileSync(path.join(__dirname, "..", p), "utf8"); };

test("the activity rows are the same in both iPhone apps", function () {
  assert.equal(read("ios/Lumina/Views/Activity.swift"), read("ios-bot/LuminaBot/Shared/Activity.swift"));
});

test("the photo and camera panel is the same in both iPhone apps", function () {
  assert.equal(read("ios/Lumina/Views/AttachPanel.swift"), read("ios-bot/LuminaBot/Shared/AttachPanel.swift"));
});

test("typing and attaching on a call is the same in both iPhone apps", function () {
  assert.equal(read("ios/Lumina/Views/CallMessageRow.swift"), read("ios-bot/LuminaBot/Shared/CallMessageRow.swift"));
});

test("the menus, the effort slider, the tab bar and the Plugins page are the same in both iPhone apps", function () {
  for (const f of ["MenuKit", "EffortSlider", "LiquidTabBar", "PluginsPage", "Icon"]) assert.equal(read("ios/Lumina/Views/" + f + ".swift"), read("ios-bot/LuminaBot/Shared/" + f + ".swift"), f);
});

test("both iPhone apps carry the same line icons, and every icon the code names", function () {
  const icons = (app) => fs.readdirSync(path.join(__dirname, "..", app, "Assets.xcassets/Icons")).sort();
  const have = icons("ios/Lumina");
  assert.deepEqual(have, icons("ios-bot/LuminaBot"));
  const map = /static let lucide[^=]*= \[([\s\S]*?)\n    \]/.exec(read("ios/Lumina/Views/Icon.swift"))[1];
  for (const m of map.matchAll(/": "([^"]+)"/g)) assert.ok(have.includes("li-" + m[1] + ".imageset"), m[1]);
});

test("the context window's counting, ring and /compact are the same in both iPhone apps, and weigh letters like the website", function () {
  const swift = read("ios/Lumina/Views/ContextRing.swift");
  assert.equal(swift, read("ios-bot/LuminaBot/Shared/ContextRing.swift"));
  const PER = require("../js/context.js").PER;
  const n = function (re) { return +re.exec(swift)[1]; };
  assert.deepEqual([1 / n(/Double\(letters\) \/ ([\d.]+)\s/), n(/Double\(signs\) \* ([\d.]+)/), n(/Double\(thai\) \* ([\d.]+)/), n(/Double\(cjk\) \* ([\d.]+)/), 1 / n(/Double\(other\) \/ ([\d.]+)/)],
    [PER.ascii, PER.signs, PER.thai, PER.cjk, PER.other]);
  /* the summary is asked for and handed on in the same words */
  const ai = read("js/ai.js");
  for (const words of ["[Summary of this chat up to here. The messages before it were compacted, so rely on this:]", "Pause the conversation and write a summary of this whole chat so far.", "Use short headings and lists, under 900 words."]) {
    assert.ok(ai.includes(words) && swift.includes(words), words);
  }
});

test("the questions before a job and the checklist are the same in both iPhone apps", function () {
  assert.equal(read("ios/Lumina/Core/Jobs.swift"), read("ios-bot/LuminaBot/Shared/Jobs.swift"));
  assert.equal(read("ios/Lumina/Views/JobCards.swift"), read("ios-bot/LuminaBot/Shared/JobCards.swift"));
});

test("signing in is the same in both iPhone apps", function () {
  assert.equal(read("ios/Lumina/Views/SignIn.swift"), read("ios-bot/LuminaBot/Shared/SignIn.swift"));
});

test("Lumina Bot draws PDFs the way the main app does", function () {
  const from = function (s, a, b) { const i = s.indexOf(a), j = b ? s.indexOf(b, i) : s.length; assert.ok(i >= 0 && j > i, a); return s.slice(i, j).trim(); };
  const bot = read("ios-bot/LuminaBot/Shared/PDFMaker.swift");
  const start = "/// Draws Markdown as an A4 PDF.";
  assert.equal(from(bot, start, "/// Splits Markdown into"), from(read("ios/Lumina/Core/MadeFile.swift"), start));
  assert.equal(from(bot, "    enum Block {").replace(/\n}$/, "").trim(), from(read("ios/Lumina/Views/MarkdownText.swift"), "    enum Block {", "    static func attributed("));
});

test("both iPhone apps tell spoken languages apart the same way", function (t) {
  assert.equal(read("ios/Lumina/Core/VoiceCatalog.swift"), read("ios-bot/LuminaBot/Core/VoiceCatalog.swift"));
  const bot = "ios-bot/LuminaBot/Core/SpeechLanguages.swift";
  if (!fs.existsSync(path.join(__dirname, "..", bot))) return t.skip("Lumina Bot gets its copy with PR #61");
  assert.equal(read("ios/Lumina/Core/SpeechLanguages.swift"), read(bot));
  assert.equal(read("ios/Lumina/Core/NewerSpeech.swift"), read("ios-bot/LuminaBot/Core/NewerSpeech.swift"));
});

test("the message box in both iPhone apps is translated", function () {
  const strings = (p) => JSON.parse(read(p)).strings;
  const box = /TextField\("([^"]+)", text: \$draft, prompt: \.hint\("([^"]+)"\)/.exec(read("ios/Lumina/Views/ComposerView.swift"));
  assert.equal(box[1], box[2]);
  assert.equal(Object.keys(strings("ios/Lumina/Localizable.xcstrings")[box[1]].localizations).length, 16);
  assert.ok(strings("ios-bot/LuminaBot/Localizable.xcstrings")["Message %@"].localizations.th);
});

test("calls end and sound the same in both iPhone apps", function () {
  for (const f of ["HangUp", "CallSound", "CloudVoice"]) assert.equal(read("ios/Lumina/Core/" + f + ".swift"), read("ios-bot/LuminaBot/Core/" + f + ".swift"), f);
  const notes = (s) => (s.match(/[\d.]+/g) || []).map(Number).join();
  const swift = /let notes[^=]*= \[([\s\S]*?)\n    \]/.exec(read("ios/Lumina/Core/CallSound.swift"))[1];
  assert.equal(notes(swift), notes(/const PICKUP = .*notes: (.*) \};/.exec(read("js/bot-sound.js"))[1]));
});
