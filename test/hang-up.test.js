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
test("the iPhone app has the same patterns", () => {
  const read = (...p) => fs.readFileSync(path.join(__dirname, "..", ...p), "utf8").replace(/\r\n/g, "\n");
  const swift = read("ios-bot", "LuminaBot", "Core", "HangUp.swift");
  const js = read("js", "bot-core.js");
  const raw = (s) => (s.match(/#"[^\n]*"#/g) || []).map((x) => x.slice(2, -2)).join("");
  const who = raw(/let who = .*\n/.exec(swift)[0]);
  const ofSwift = (name) => raw(new RegExp("let " + name + " = [\\s\\S]*?(?=\\n    private static|\\n\\n)").exec(swift)[0]).split("\\#(who)").join(who);
  const ofJs = (name) => vm.runInNewContext(/const HANG_WHO = .*;/.exec(js)[0] + new RegExp("const " + name + " = [\\s\\S]*?;\\n").exec(js)[0] + name + ".source");
  assert.equal(ofSwift("english"), ofJs("HANG_EN"));
  assert.equal(ofSwift("thai"), ofJs("HANG_TH"));
  assert.equal(ofSwift("thaiNot"), ofJs("HANG_TH_NOT"));
});
