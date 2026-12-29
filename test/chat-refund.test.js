/* POST /api/chat: a reply that fails gives its usage units back. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { load, serve, json } = require("./helpers");

const env = load();
const { mock, plans, shared } = env;
const chat = env.handler("chat.js");
const MSG = [{ role: "user", content: "hi" }];
const COMET = plans.costOf("lumina-comet");
const FLASH = plans.costOf("lumina-flash");
const DEFAULT_NVIDIA = mock.nvidia;

test.afterEach(function () {
  mock.nvidia = DEFAULT_NVIDIA;
  mock.refundMissing = false;
  delete process.env.LUMINA_UPSTREAM_DEADLINE_MS;
  delete process.env.LUMINA_UPSTREAM_IDLE_MS;
  delete process.env.LUMINA_UPSTREAM_SILENCE_MS;
});

let n = 0;
function token(plan) { return "tok-" + (plan || "pro") + "-refund-" + (++n); }
function used(tok) { return mock.usage.get(tok) || 0; }
function refunds(tok) { return mock.rpcCalls.filter(function (c) { return c.token === tok && c.fn === "lumina_usage_refund"; }); }
function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

/* An SSE body from a list of steps: an object is sent as a data line,
   "DONE" as [DONE], "BREAK" errors the stream, "HANG" never ends it. */
function sse(steps) {
  const enc = new TextEncoder();
  let i = 0;
  return new Response(new ReadableStream({
    pull: function (c) {
      if (i >= steps.length) { c.close(); return; }
      const s = steps[i++];
      if (s === "BREAK") { c.error(new Error("upstream reset")); return; }
      if (s === "HANG") return new Promise(function () {});
      c.enqueue(enc.encode(s === "DONE" ? "data: [DONE]\n\n" : "data: " + JSON.stringify(s) + "\n\n"));
    }
  }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
}
function delta(d, finish) { return { choices: [{ index: 0, delta: d, finish_reason: finish || null }] }; }

async function send(req, tok, body) {
  const r = await req("/api/chat", { token: tok, body: Object.assign({ model: "lumina-comet", messages: MSG }, body || {}) });
  return { status: r.status, text: await r.text() };
}

test("a normal answer keeps its charge", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  const r = await send(req, tok);
  assert.equal(r.status, 200);
  assert.equal(used(tok), COMET);
  assert.equal(refunds(tok).length, 0);
});

test("NVIDIA unreachable (and its fallback): 502, units given back", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  mock.nvidia = function () { throw new TypeError("fetch failed"); };
  const r = await send(req, tok);
  assert.equal(r.status, 502);
  assert.equal(used(tok), 0);
  assert.equal(refunds(tok).length, 1);
});

test("NVIDIA answers with an error: the status passes through, units given back", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  mock.nvidia = function () { return json(503, { error: "overloaded" }); };
  const r = await send(req, tok);
  assert.equal(r.status, 503);
  assert.match(r.text, /overloaded/);
  assert.equal(used(tok), 0);
});

test("a 200 with no answer in it is refunded but still passed on", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  mock.nvidia = function () { return json(200, { choices: [{ message: { role: "assistant", content: "" } }] }); };
  const r = await send(req, tok);
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(r.text).choices[0].message.content, "");
  assert.equal(used(tok), 0);
});

test("a tool call counts as an answer", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  mock.nvidia = function () {
    return json(200, { choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "read", arguments: "{}" } }] } }] });
  };
  await send(req, tok);
  assert.equal(used(tok), COMET);
});

test("a stream that answers keeps its charge, and passes through unchanged", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  mock.nvidia = function () { return sse([delta({ role: "assistant" }), delta({ content: "Hel" }), delta({ content: "lo" }, "stop"), "DONE"]); };
  const r = await send(req, tok, { stream: true });
  assert.equal(r.status, 200);
  assert.match(r.text, /"Hel"/);
  assert.match(r.text, /\[DONE\]/);
  assert.doesNotMatch(r.text, /upstream_error/);
  assert.equal(used(tok), COMET);
});

test("a stream that ends with no answer token (reasoning only) is refunded", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  mock.nvidia = function () { return sse([delta({ role: "assistant" }), delta({ reasoning_content: "thinking" }), delta({}, "stop"), "DONE"]); };
  await send(req, tok, { stream: true });
  assert.equal(used(tok), 0);
});

test("a stream that breaks before its first answer token: refunded, client told", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  mock.nvidia = function () { return sse([delta({ role: "assistant" }), "BREAK"]); };
  const r = await send(req, tok, { stream: true });
  assert.match(r.text, /"lumina_status":"upstream_error"/);
  assert.equal(used(tok), 0);
});

test("a stream that breaks after answer tokens keeps its charge", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  mock.nvidia = function () { return sse([delta({ content: "partial" }), "BREAK"]); };
  const r = await send(req, tok, { stream: true });
  assert.match(r.text, /partial/);
  assert.match(r.text, /upstream_error/);
  assert.equal(used(tok), COMET);
});

test("a stream that goes quiet before answering is cut and refunded", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  process.env.LUMINA_UPSTREAM_SILENCE_MS = "50";
  mock.nvidia = function () { return sse([delta({ role: "assistant" }), "HANG"]); };
  const r = await send(req, tok, { stream: true });
  assert.equal(r.status, 504);
  assert.equal(JSON.parse(r.text).error.code, "upstream_timeout");
  assert.equal(used(tok), 0);
});

test("a stream that goes quiet part way is ended, not left open", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  process.env.LUMINA_UPSTREAM_IDLE_MS = "50";
  mock.nvidia = function () { return sse([delta({ content: "half" }), "HANG"]); };
  const r = await send(req, tok, { stream: true });
  assert.match(r.text, /half/);
  assert.match(r.text, /upstream_error/);
  assert.equal(used(tok), COMET);
});

test("past the deadline before NVIDIA answers: 504, refunded", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  process.env.LUMINA_UPSTREAM_DEADLINE_MS = "50";
  let calls = 0;
  mock.nvidia = function (payload, i, init) {
    calls++;
    return new Promise(function (_, reject) {
      init.signal.addEventListener("abort", function () { reject(init.signal.reason); });
    });
  };
  const r = await send(req, tok);
  assert.equal(r.status, 504);
  assert.equal(JSON.parse(r.text).error.code, "upstream_timeout");
  assert.equal(calls, 1, "no fallback call once the deadline has passed");
  assert.equal(used(tok), 0);
});

test("the client leaving mid-stream keeps the charge", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  mock.nvidia = function () { return sse([delta({ content: "half" }), "HANG"]); };
  const r = await req("/api/chat", { token: tok, body: { model: "lumina-comet", messages: MSG, stream: true } });
  const reader = r.body.getReader();
  await reader.read();
  await reader.cancel();
  await wait(100);
  assert.equal(used(tok), COMET);
  assert.equal(refunds(tok).length, 0);
});

test("streaming with web search: an upstream error is refunded", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  mock.nvidia = function () { return json(500, { error: "boom" }); };
  const r = await send(req, tok, { stream: true, web_search: true });
  assert.match(r.text, /searching_web/);
  assert.match(r.text, /upstream_error/);
  assert.equal(used(tok), 0);
});

test("a message refused at the daily limit isn't counted", async function (t) {
  const req = await serve(t, chat);
  const tok = token("free");
  const limit = plans.PLANS.free.daily;
  mock.usage.set(tok, limit);
  const r = await send(req, tok, { model: "lumina-flash" });
  assert.equal(r.status, 429);
  assert.equal(used(tok), limit);
});

test("parallel requests at the limit still can't all pass", async function (t) {
  const req = await serve(t, chat);
  const tok = token("free");
  const limit = plans.PLANS.free.daily;
  mock.usage.set(tok, limit - 1);
  const rs = await Promise.all([0, 1, 2, 3, 4].map(function () { return send(req, tok, { model: "lumina-flash" }); }));
  assert.equal(rs.filter(function (r) { return r.status === 200; }).length, 1);
  assert.equal(rs.filter(function (r) { return r.status === 429; }).length, 4);
  assert.equal(used(tok), limit - 1 + FLASH);
});

test("refund() hands each charge back once, even when called twice", async function () {
  const tok = token();
  const bill = shared.makeBill({ token: tok, local: false });
  await bill.charge(3);
  await bill.charge(2);
  assert.equal(used(tok), 5);
  await Promise.all([bill.refund(), bill.refund()]);
  await bill.refund();
  assert.equal(used(tok), 0);
  assert.equal(refunds(tok).length, 2);
});

test("refund migration not applied: chat works, the failed reply keeps its units", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  mock.refundMissing = true;
  mock.nvidia = function () { return json(500, { error: "boom" }); };
  const r = await send(req, tok);
  assert.equal(r.status, 500);
  assert.equal(used(tok), COMET);
  const fns = mock.rpcCalls.filter(function (c) { return c.token === tok; }).map(function (c) { return c.fn; });
  assert.deepEqual(fns, ["lumina_usage_reserve", "lumina_usage_hit"]);
});
