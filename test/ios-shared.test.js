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

test("both iPhone apps tell spoken languages apart the same way", function (t) {
  assert.equal(read("ios/Lumina/Core/VoiceCatalog.swift"), read("ios-bot/LuminaBot/Core/VoiceCatalog.swift"));
  const bot = "ios-bot/LuminaBot/Core/SpeechLanguages.swift";
  if (!fs.existsSync(path.join(__dirname, "..", bot))) return t.skip("Lumina Bot gets its copy with PR #61");
  assert.equal(read("ios/Lumina/Core/SpeechLanguages.swift"), read(bot));
});
