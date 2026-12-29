/* How much each model holds (server/windows.js), and long chats (server/shared.js). */
"use strict";
const { test, beforeEach } = require("node:test");
const assert = require("node:assert");
const zlib = require("node:zlib");
const { Readable } = require("node:stream");
const { load, serve, json } = require("./helpers");
const lettersOf = function (s) { return Math.round(s.length / 4.6); };       /* what the made-up words really take */

const env = load();
const h = { state: env.mock };
const chat = env.handler("chat.js");
const shared = env.shared, W = require("../server/windows"), { memory } = require("../server/speech-limit");
const SUPER = shared.MODELS["lumina-comet"].id, LIGHT = shared.MODELS["lumina-flash"].id, ULTRA = shared.MODELS["lumina-aurora"].id;
const J = json;
const sse = function (list) { return new Response(list.map(function (d) { return "data: " + JSON.stringify(d) + "\n\n"; }).join("") + "data: [DONE]\n\n", { status: 200, headers: { "Content-Type": "text/event-stream" } }); };
const refuse = function (n) { return J(400, { error: { message: "This model's maximum context length is " + n + " tokens. However, you requested more. Please reduce the length of the messages." } }); };

let store;
beforeEach(function () { store = memory(); W._use(store); h.state.nvidiaCalls.length = 0; if (shared.clearOverloaded) shared.clearOverloaded(); });

/* NVIDIA with `real` tokens of room per model */
function service(real, says) {
  h.state.nvidia = function (p) {
    const n = p.messages.reduce(function (a, m) { return a + lettersOf(m.content); }, 0);
    if (says !== false && n + (p.max_tokens || 0) > real[p.model]) return refuse(real[p.model]);
    if (n > real[p.model]) return J(500, { error: { message: "out of memory" } });
    if (!p.stream) return J(200, { choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: n } });
    const code = /MANGO-\d+/.exec(p.messages[p.messages.length - 1].content);
    return sse([{ choices: [{ delta: { content: code ? code[0] : "hello" } }] }, { choices: [], usage: { prompt_tokens: n } }]);
  };
}
async function measure(n) { let t = Date.now(); for (let i = 0; i < n; i++) await W.tick(function () { return t; }); }

test("reads the limit out of NVIDIA's refusals", function () {
  assert.equal(W.limitIn("This model's maximum context length is 262144 tokens. However"), 262144);
  assert.equal(W.limitIn("max_tokens=9999999 cannot be greater than max_model_len=131072"), 131072);
  assert.equal(W.limitIn("Validation: Max tokens must not exceed 1048576, got 9999999"), 1048576);
  assert.equal(W.limitIn("Too many requests"), 0);
  assert.ok(W.tooLong("Input is too long for this model"));
  assert.ok(!W.tooLong("Tools are not supported"));
});

test("the made-up text is about as long as asked", function () {
  const n = lettersOf(W.longText(200000));
  assert.ok(n > 190000 && n < 215000, String(n));
});

test("measures each model once, and the apps are told", async function () {
  service({ [SUPER]: 1048576, [LIGHT]: 262144, [ULTRA]: 131072 });
  assert.equal((await W.all())["lumina-flash"], W.UNKNOWN);
  await measure(8);
  const all = await W.all();
  assert.equal(all["lumina-comet"], 1048576);
  assert.equal(all["lumina-flash"], 262144);
  assert.equal(all["lumina-aurora"], 131072);
  const calls = h.state.nvidiaCalls.length;
  await measure(3);
  assert.equal(h.state.nvidiaCalls.length, calls, "measured: nothing more is asked");
  const s = JSON.parse((await store.get()).replace(/^\d+ /, ""));
  assert.ok(s.models[SUPER].log[0].read, "it read the start of the text");
  assert.ok(s.models[SUPER].per.thai > 0);
  const u = await shared.usageReport("Bearer tok-pro");
  assert.equal(u.body.windows["lumina-comet"], 1048576);
});

test("a model the free service doesn't offer: the apps show what its backup holds, and it isn't asked", async function (t) {
  service({ [SUPER]: 1048576, [LIGHT]: 1048576, [ULTRA]: 1048576 });
  const there = h.state.nvidia;
  h.state.nvidia = function (p) { return p.model === ULTRA ? J(404, { status: 404, title: "Not Found", detail: "Function 'x': Not found for account 'y'" }) : there(p); };
  await measure(10);
  assert.equal(await W.of(ULTRA), 0);
  assert.equal((await W.all())["lumina-aurora"], 1048576);
  h.state.nvidiaCalls.length = 0;
  const r = await ask(t, { model: "lumina-aurora", messages: long(300000), web_search: false }, "tok-pro");
  assert.equal(r.status, 200);
  assert.ok(h.state.nvidiaCalls.length && h.state.nvidiaCalls.every(function (p) { return p.model !== ULTRA; }));
});

test("a model that breaks on long texts without saying so gets the size that worked", async function () {
  service({ [SUPER]: 300000, [LIGHT]: 300000, [ULTRA]: 300000 }, false);
  await measure(20);
  const w = (await W.all())["lumina-comet"];
  assert.ok(w > 240000 && w < 300000, String(w));
});

const ask = async function (t, body, token) {
  const r = await (await serve(t, chat))("/api/chat", { token: token, body: body });
  return { status: r.status, json: await r.json().catch(function () { return null; }) };
};
const long = function (tokens) { return [{ role: "user", content: W.longText(tokens) }]; };
const known = async function (w) { const m = {}; Object.keys(w).forEach(function (k) { m[k] = { window: w[k], at: Date.now() }; }); await store.put(null, "1 " + JSON.stringify({ models: m })); W._use(store); };

test("a long chat only goes to models that can hold it", async function (t) {
  await known({ [SUPER]: 1048576, [LIGHT]: 262144, [ULTRA]: 1048576 });
  h.state.nvidia = function (p) { return p.model === SUPER ? J(503, {}) : J(200, { model: p.model, choices: [{ message: { content: "ok" } }] }); };
  const r = await ask(t, { model: "lumina-comet", messages: long(500000), web_search: false }, "tok-pro");
  assert.equal(r.status, 503);
  assert.ok(h.state.nvidiaCalls.every(function (p) { return p.model !== LIGHT; }), "the small backup isn't asked");
});

test("a chat nobody can hold is refused before it's sent, and costs nothing", async function (t) {
  await known({ [SUPER]: 200000, [LIGHT]: 200000, [ULTRA]: 200000 });
  service({ [SUPER]: 200000, [LIGHT]: 200000, [ULTRA]: 200000 });
  const before = h.state.usage.get("tok-max") || 0;
  const r = await ask(t, { model: "lumina-comet", messages: long(400000), web_search: false }, "tok-max");
  assert.equal(r.status, 413);
  assert.equal(r.json.error.code, "chat_too_long");
  assert.match(r.json.error.message, /\/compact/);
  assert.equal(h.state.nvidiaCalls.length, 0);
  assert.equal(h.state.usage.get("tok-max") || 0, before);
});

test("a refusal teaches the server the real limit", async function (t) {
  await known({ [SUPER]: 1048576, [LIGHT]: 1048576, [ULTRA]: 1048576 });
  service({ [SUPER]: 150000, [LIGHT]: 150000, [ULTRA]: 150000 });
  const r = await ask(t, { model: "lumina-flash", messages: long(400000), web_search: false }, "tok-max");
  assert.equal(r.status, 413);
  assert.equal(r.json.error.code, "chat_too_long");
  assert.equal(await W.of(LIGHT), 150000);
});

test("a packed body reads the same, Thai split across pieces too", async function () {
  const raw = JSON.stringify({ a: "ภาษาไทย ".repeat(5000) }), packed = zlib.deflateRawSync(raw);
  const pieces = function (b) { const out = []; for (let i = 0; i < b.length; i += 1001) out.push(b.subarray(i, i + 1001)); return Readable.from(out); };
  const req = pieces(packed); req.headers = { "x-lumina-packed": "1" };
  assert.equal(await shared.readBody(req), raw);
  const plain = pieces(Buffer.from(raw)); plain.headers = {};
  assert.equal(await shared.readBody(plain), raw);
  const bad = pieces(Buffer.from("nonsense")); bad.headers = { "x-lumina-packed": "1" };
  await assert.rejects(shared.readBody(bad));
});
