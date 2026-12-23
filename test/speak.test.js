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

test("sound comes back as 16-bit mono at half the model's rate", () => {
  const b = voices.wav(Float32Array.from([0.5, 0.5, -1, -1, 2, 2]), 44100);
  assert.equal(b.toString("ascii", 0, 4), "RIFF");
  assert.equal(b.readUInt32LE(24), 22050);
  assert.equal(b.length, 44 + 6);
  assert.deepEqual([b.readInt16LE(44), b.readInt16LE(46), b.readInt16LE(48)], [16384, -32767, 32767]);
});

test("the website stays within the 12 functions a Hobby deployment may have", () => {
  const fs = require("node:fs"), path = require("node:path");
  const count = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, f) => n + (f.isDirectory() ? count(path.join(dir, f.name)) : /\.js$/.test(f.name) ? 1 : 0), 0);
  assert.ok(count(path.join(__dirname, "..", "api")) <= 12);
});
