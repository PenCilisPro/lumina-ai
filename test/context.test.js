/* What a request holds, and /compact (js/context.js, js/ai.js). */
"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = function (f) { return fs.readFileSync(path.join(__dirname, "..", f), "utf8"); };
function load(saved) {
  const kept = Object.assign({}, saved);
  const LM = { config: { contextWindows: { small: 20000, big: 1000000, default: 262144 }, maxTokens: 4096, callMessages: 30, models: { Big: "big", Small: "small" } },
    storage: { getSettings: function () { return { ai: { skill: "" } }; } } };
  const ctx = { LM: LM, console: console, setTimeout: setTimeout, WeakMap: WeakMap, localStorage: { getItem: function (k) { return kept[k] || null; }, setItem: function (k, v) { kept[k] = v; } } };
  ctx.window = ctx;
  vm.createContext(ctx);
  ["js/context.js", "js/ai.js"].forEach(function (f) { vm.runInContext(read(f), ctx, { filename: f }); });
  return { LM: LM, C: LM.context, kept: kept };
}
const chat = function (n, words) { return Array.from({ length: n }, function (_, i) { return { id: "m" + i, role: i % 2 ? "assistant" : "user", content: "word ".repeat(words || 20) + i }; }); };

test("a big window takes the whole chat, a small one its newest part", function () {
  const { C } = load();
  const all = chat(200, 200);
  assert.equal(C.fit(all, "big").sent.length, 200);
  const f = C.fit(all, "small");
  assert.ok(f.sent.length > 20 && f.sent.length < 100, String(f.sent.length));
  assert.equal(f.sent[f.sent.length - 1], all[199]);
  assert.equal(f.dropped, 200 - f.sent.length);
  const e = C.estimate(all, "small");
  assert.ok(e.tokens < 20000 * 0.95, "what is shown is what is sent");
  assert.equal(e.dropped, f.dropped);
});

test("the newest message always goes, however long", function () {
  const { C } = load();
  assert.equal(C.fit([{ role: "user", content: "x".repeat(400000) }], "small").sent.length, 1);
});

test("a call sends the last few", function () {
  const { C } = load();
  const f = C.fit(chat(100), "big", { cap: 30 });
  assert.equal(f.sent.length, 30);
  assert.equal(f.dropped, 70);
});

test("after /compact only the summary and what follows count", function () {
  const { C } = load();
  const list = chat(50, 300), before = C.estimate(list, "big").tokens;
  list.push({ id: "s", role: "assistant", compact: true, content: "Summary. ".repeat(40) }, { id: "n", role: "user", content: "go on" });
  const f = C.fit(list, "big");
  assert.deepEqual(Array.from(f.sent, function (m) { return m.id; }), ["s", "n"]);
  assert.equal(f.dropped, 0);
  const e = C.estimate(list, "big");
  assert.ok(e.tokens < before / 5);
  assert.ok(e.parts.summary > 0 && e.parts.messages > 0);
});

test("files count by their real size, and by a guess when it isn't known", function () {
  const { C } = load();
  const m = function (a) { return [{ role: "user", content: "look", attachments: [a] }]; };
  assert.equal(C.estimate(m({ kind: "pdf", pages: 300, tokens: 250000 }), "big").parts.attachments, 250000);
  const old = C.estimate(m({ kind: "pdf", pages: 3 }), "big").parts.attachments;
  assert.ok(old > 1000 && old < 3000, String(old));
  assert.ok(C.estimate(m({ kind: "pdf", tokens: 250000 }), "small").parts.attachments < 20000 * 0.7, "a file bigger than the window is cut");
});

test("Thai counts for more than its letters' share", function () {
  const { C } = load();
  const thai = "สวัสดีครับวันนี้อากาศดีมาก";
  assert.ok(C.tokensOf(thai) > thai.length / 4 * 1.3);
});

test("the server's numbers win, and are kept for next time", function () {
  const a = load();
  assert.equal(a.C.windowFor("small"), 20000);
  a.C.learn({ small: 1048576 });
  assert.equal(a.C.windowFor("small"), 1048576);
  assert.equal(a.C.fmtTokens(1048576), "1M");
  assert.equal(a.C.fmtTokens(262144), "262K");
  assert.equal(load(a.kept).C.windowFor("small"), 1048576);
});

test("/compact asks once, looks nothing up, and gives back the summary", async function () {
  const { LM } = load();
  const calls = [];
  LM.api = { streamChat: async function (o) { calls.push(o); o.onDelta("The "); o.onDelta("summary "); return { ended: true }; } };
  const out = await LM.ai.compact({ messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }], focus: "the budget", model: "big" });
  assert.equal(out, "The summary");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].plain, true);
  const last = calls[0].messages[calls[0].messages.length - 1];
  assert.equal(last.role, "user");
  assert.match(last.content, /the budget/);
});

test("a summary that broke off is never used", async function () {
  const { LM } = load();
  LM.api = { streamChat: async function (o) { o.onDelta("half"); return { ended: false }; } };
  await assert.rejects(LM.ai.compact({ messages: [{ role: "user", content: "a" }], model: "big" }));
});
