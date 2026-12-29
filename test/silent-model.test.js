/* A model that takes the message and then says nothing: the backup answers
   after a short wait, once and for one charge, and if nobody answers the
   person gets a clear error instead of an endless "typing".             */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { load, serve } = require("./helpers");

process.env.LUMINA_UPSTREAM_SILENCE_MS = "150";
const env = load();
const { mock, plans, shared } = env;
const chat = env.handler("chat.js");
const FLASH = shared.MODELS["lumina-flash"];
const COST = plans.costOf("lumina-flash");
let n = 0;

test.beforeEach(function () { shared.clearOverloaded(); mock.nvidiaCalls.length = 0; });

/* steps: a string is a word, a number waits, "HANG" never goes on */
function sse(steps) {
  const enc = new TextEncoder();
  let i = 0;
  return new Response(new ReadableStream({
    pull: async function (c) {
      for (;;) {
        if (i >= steps.length) { c.enqueue(enc.encode("data: [DONE]\n\n")); c.close(); return; }
        const s = steps[i++];
        if (typeof s === "number") { await new Promise(function (r) { setTimeout(r, s); }); continue; }
        if (s === "HANG") return new Promise(function () {});
        const d = s === "ROLE" ? { role: "assistant", content: "" } : { content: s };
        c.enqueue(enc.encode("data: " + JSON.stringify({ choices: [{ index: 0, delta: d, finish_reason: null }] }) + "\n\n"));
        return;
      }
    }
  }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
}
const never = function (init) { return new Promise(function (_, no) { init.signal.addEventListener("abort", function () { no(init.signal.reason); }); }); };
async function send(req, body) {
  const tok = "tok-free-silent-" + (++n);
  const r = await req("/api/chat", { token: tok, body: Object.assign({ model: "lumina-flash", messages: [{ role: "user", content: "hi" }], stream: true }, body || {}) });
  return { status: r.status, text: await r.text(), used: mock.usage.get(tok) || 0 };
}
const words = function (t) {
  return t.split("\n").filter(function (l) { return /^data: \{/.test(l); }).map(function (l) {
    const d = JSON.parse(l.slice(6));
    return d.choices ? d.choices[0].delta.content || "" : "";
  }).join("");
};
const asked = function () { return mock.nvidiaCalls.map(function (c) { return c.model; }); };

for (const how of ["never answers at all", "opens the stream and goes quiet"]) {
  test("Flash " + how + ": the backup answers, for one charge", async function (t) {
    const req = await serve(t, chat);
    mock.nvidia = function (p, i, init) {
      if (p.model !== FLASH.id) return sse(["ROLE", "Hello ", "there"]);
      return how[0] === "n" ? never(init) : sse(["ROLE", "HANG"]);
    };
    const r = await send(req);
    assert.equal(r.status, 200);
    assert.equal(words(r.text), "Hello there");
    assert.deepEqual(asked(), [FLASH.id, FLASH.fallbackId]);
    assert.equal(r.used, COST);
    /* the next message doesn't wait for the silent one again */
    mock.nvidiaCalls.length = 0;
    assert.equal(words((await send(req)).text), "Hello there");
    assert.deepEqual(asked(), [FLASH.fallbackId]);
  });
}

test("nobody answers: a clear error soon, and the message is given back", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function (p, i, init) { return never(init); };
  const t0 = Date.now();
  const r = await send(req);
  assert.equal(r.status, 504);
  assert.equal(JSON.parse(r.text).error.code, "upstream_timeout");
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(r.used, 0);
  /* known to be silent now: one round each at most, never a loop */
  mock.nvidiaCalls.length = 0;
  assert.equal((await send(req)).status, 504);
  assert.deepEqual(asked().sort(), [FLASH.fallbackId, FLASH.id].sort());
});

test("a model that has started is left to finish, however long it takes", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function () { return sse(["ROLE", "slow ", 400, "but ", 400, "fine"]); };
  const r = await send(req);
  assert.equal(words(r.text), "slow but fine");
  assert.equal(asked().length, 1);
});

test("a slow model gets company early: whoever starts first answers, for one charge", async function (t) {
  const req = await serve(t, chat);
  process.env.LUMINA_UPSTREAM_SILENCE_MS = "5000";
  process.env.LUMINA_HEDGE_MS = "60";
  let dropped = false;
  try {
    /* the backup is quicker: the first one is let go, and rests for the next message */
    mock.nvidia = function (p, i, init) {
      if (p.model !== FLASH.id) return sse(["ROLE", "from the ", "backup"]);
      init.signal.addEventListener("abort", function () { dropped = true; });
      return never(init);
    };
    const t0 = Date.now();
    let r = await send(req);
    assert.equal(words(r.text), "from the backup");
    assert.ok(Date.now() - t0 < 1000, "it didn't wait for the first one to give up");
    assert.equal(r.used, COST);
    assert.ok(dropped, "the silent call is ended");
    assert.deepEqual(asked(), [FLASH.id, FLASH.fallbackId]);
    mock.nvidiaCalls.length = 0;
    await send(req);
    assert.deepEqual(asked(), [FLASH.fallbackId]);

    /* the first one was only a bit slow and still wins */
    shared.clearOverloaded(); mock.nvidiaCalls.length = 0;
    mock.nvidia = function (p) { return p.model === FLASH.id ? sse([150, "from the first"]) : sse([400, "too late"]); };
    r = await send(req);
    assert.equal(words(r.text), "from the first");
    assert.equal(r.used, COST);
    mock.nvidiaCalls.length = 0;
    mock.nvidia = function () { return sse(["ok"]); };
    await send(req);
    assert.deepEqual(asked(), [FLASH.id], "it isn't put on a pause for that");
  } finally { process.env.LUMINA_UPSTREAM_SILENCE_MS = "150"; delete process.env.LUMINA_HEDGE_MS; }
});

test("a quick answer never costs a second call", async function (t) {
  const req = await serve(t, chat);
  process.env.LUMINA_HEDGE_MS = "100";
  try {
    mock.nvidia = function () { return sse(["one ", 250, "two"]); };
    assert.equal(words((await send(req)).text), "one two");
    assert.equal(asked().length, 1);
  } finally { delete process.env.LUMINA_HEDGE_MS; }
});

test("a whole answer (not streamed) switches too", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function (p, i, init) {
    if (p.model === FLASH.id) return never(init);
    return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const r = await send(req, { stream: false });
  assert.equal(JSON.parse(r.text).choices[0].message.content, "ok");
  assert.equal(r.used, COST);
});

test("Flash is given up on sooner than the big models", function () {
  delete process.env.LUMINA_UPSTREAM_SILENCE_MS;
  try {
    assert.equal(shared.silenceMs(FLASH.id, true), 12000);
    assert.equal(shared.silenceMs(shared.MODELS["lumina-aurora"].id, true), 60000);
  } finally { process.env.LUMINA_UPSTREAM_SILENCE_MS = "150"; }
});
