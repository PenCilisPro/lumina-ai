/* /api/speak (server/speak.js) without the model: who may ask and what for */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
process.env.LUMINA_VOICE_DIR = require("path").join(__dirname, "no-voice-model");
const voices = require("../server/speak");

test("text is made readable before it is spoken", () => {
  assert.equal(voices.clean("  Sure — here’s *one*  thing 😊 "), "Sure - here's one thing.");
  assert.equal(voices.clean("Done!"), "Done!");
  assert.equal(voices.clean("🎉 ..."), "");
});

test("without the model the pages are told there are no voices", async () => {
  assert.deepEqual((await voices.speakApi("GET", "", "")).body, { voices: [] });
  assert.equal((await voices.speak({ text: "Hello there." }, "a")).status, 503);
});

test("nothing, too much and Thai are turned down", async () => {
  assert.equal((await voices.speak({ text: "  " }, "a")).status, 400);
  assert.equal((await voices.speak({ text: "word ".repeat(100) }, "a")).status, 413);
  assert.equal((await voices.speak({ text: "สวัสดี" }, "a")).status, 422);
});

test("Thai keeps its letters, and never loses its vowels", () => {
  assert.equal(voices.cleanThai("**ทำน้ำ** 😊 #1 ที่นี่"), "ทำน้ำ 1 ที่นี่");
  assert.equal(voices.cleanThai("🎉"), "");
});

test("sound comes back as 16-bit mono: English at half the model's rate, Thai as it is", () => {
  const tone = (hz) => Float32Array.from({ length: 8820 }, (_, i) => 0.5 * Math.sin(2 * Math.PI * hz * i / 44100));
  const loud = (b) => { let m = 0; for (let i = 44 + 400; i < b.length - 400; i += 2) m = Math.max(m, Math.abs(b.readInt16LE(i)) / 32767); return m; };
  const b = voices.wav(tone(1000), 44100);
  assert.equal(b.toString("ascii", 0, 4), "RIFF");
  assert.equal(b.readUInt32LE(24), 22050);
  assert.equal(b.length, 44 + 4410 * 2);
  assert.ok(Math.abs(loud(b) - 0.5) < 0.01);
  assert.ok(loud(voices.wav(tone(7000), 44100)) > 0.48, "s and t stay crisp");
  assert.ok(loud(voices.wav(tone(16000), 44100)) < 0.01, "what doesn't fit is left out, not folded back");
  const t = voices.wav(Float32Array.from([0.5, -1, 2]), 24000);
  assert.equal(t.readUInt32LE(24), 24000);
  assert.deepEqual([t.readInt16LE(44), t.readInt16LE(46), t.readInt16LE(48)], [16384, -32767, 32767]);
});

test("the Thai voices are ones the desktop app's own voice process knows", () => {
  const host = require("../desktop/lib/voice/host");
  voices.THAI_VOICES.forEach((v) => assert.ok(v === "som" || host.THAI.includes(v), v));
});

test("every app and the server mean the same English voices", () => {
  const fs = require("node:fs"), path = require("node:path"), read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const ids = Object.keys(voices.ENGLISH).sort();
  const host = require("../desktop/lib/voice/host");
  ids.forEach((v) => assert.ok(host._voice(v).length > 256, v));
  const swift = /static let english: \[Voice\] = \[([\s\S]*?)\n    \]/.exec(read("ios/Lumina/Core/CloudVoice.swift"))[1];
  assert.deepEqual([...swift.matchAll(/id: "(\w+)"/g)].map((m) => m[1]).sort(), ids);
  const web = /const CLOUD = \[([\s\S]*?)\]\.map/.exec(read("js/tts.js"))[1];
  assert.deepEqual([...web.matchAll(/\["([a-z]{2}_\w+)"/g)].map((m) => m[1]).sort(), ids);
  /* an app built before they came still gets the voice it asks for */
  assert.deepEqual(Object.values(voices.ENGLISH).sort(), voices.VOICES.filter((v) => v !== "M5"));
});

test("the website stays within the 12 functions a Hobby deployment may have", () => {
  const fs = require("node:fs"), path = require("node:path");
  const count = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, f) => n + (f.isDirectory() ? count(path.join(dir, f.name)) : /\.js$/.test(f.name) ? 1 : 0), 0);
  assert.ok(count(path.join(__dirname, "..", "api")) <= 12);
});
