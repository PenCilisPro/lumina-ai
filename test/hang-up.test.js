/* "Hang up" in Lumina Bot: asking for it ends the talk, talking about it
   doesn't. The iPhone app's rule (Core/HangUp.swift) is a copy: the same
   patterns, checked here to be the same and on a Mac with the same sentences. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const said = JSON.parse(fs.readFileSync(path.join(__dirname, "hang-up.json"), "utf8"));
const ctx = vm.createContext({ window: {}, navigator: {}, console, setTimeout, Intl, Date });
ctx.window.LM = ctx.LM = {};
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "bot-core.js"), "utf8"), ctx);
const hangUp = (ctx.window.LM.botCore || ctx.LM.botCore).hangUp;

test("asking to hang up ends the talk, in English and Thai", () => {
  assert.deepEqual(said.ends.filter((s) => !hangUp(s)), []);
});
test("talking about hanging up doesn't", () => {
  assert.deepEqual(said.stays.filter((s) => hangUp(s)), []);
});
test("a long ramble is decided at once", () => {
  const from = Date.now();
  hangUp("ok so and then please just now ".repeat(5) + "x");
  hangUp("นะครับแล้วก็ขอให้ผม".repeat(8) + "ก");
  assert.ok(Date.now() - from < 200);
});
