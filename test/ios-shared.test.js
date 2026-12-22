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
