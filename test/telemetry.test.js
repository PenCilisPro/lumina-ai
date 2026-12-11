/* Error tracking and first-answer analytics (server/shared.js).
   No network: Supabase and NVIDIA are faked by replacing fetch.
   Run: node --test test/telemetry.test.js                              */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const SUPA = "https://supabase.test";
const NVIDIA = "https://integrate.api.nvidia.com/v1/chat/completions";
const realFetch = globalThis.fetch;
const SECRET = "my bank PIN is 4321 and my email is pat@example.com";

function json(status, body) {
  return new Response(JSON.stringify(body), { status: status, headers: { "Content-Type": "application/json" } });
}

/* Fresh server modules pointed at a fake Supabase and NVIDIA. */
function load() {
  process.env.NVIDIA_API_KEY = "nvapi-test";
  delete process.env.VERCEL;
  delete process.env.LUMINA_REQUIRE_AUTH;
  process.env.SUPABASE_URL = SUPA;
  process.env.SUPABASE_ANON_KEY = "anon-test-key";
  Object.keys(require.cache).forEach(function (k) {
    if (k.startsWith(path.join(ROOT, "server")) || k.startsWith(path.join(ROOT, "api"))) delete require.cache[k];
  });
  const mock = {
    errors: [],          /* bodies POSTed to lumina_errors */
    events: [],          /* { url, headers, rows } POSTed to lumina_events */
    nvidia: function () {
      return json(200, { choices: [{ message: { role: "assistant", content: "hello" } }] });
    },
    eventsStatus: 201,
    eventsDelay: 0,
    order: [],
    charges: 0,          /* lumina_usage_reserve calls */
    refunds: []          /* charge ids handed back */
  };
  globalThis.fetch = async function (input, init) {
    const url = new URL(typeof input === "string" ? input : input.url);
    init = init || {};
    const headers = new Headers(init.headers || {});
    if (url.hostname === "127.0.0.1") return realFetch(input, init);
    if (url.origin === SUPA && url.pathname === "/auth/v1/user") {
      const tok = (headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      if (!/^tok-/.test(tok)) return json(401, {});
      return json(200, { id: "uid-" + tok, email: tok + "@example.com", app_metadata: { plan: "pro" } });
    }
    if (url.origin === SUPA && url.pathname === "/rest/v1/rpc/lumina_usage_hit") return json(200, 1);
    if (url.origin === SUPA && url.pathname === "/rest/v1/rpc/lumina_usage_reserve") {
      mock.charges += 1;
      return json(200, { used: 1, charge: "c" + mock.charges });
    }
    if (url.origin === SUPA && url.pathname === "/rest/v1/rpc/lumina_usage_refund") {
      mock.refunds.push(JSON.parse(init.body).charge);
      return json(200, true);
    }
    if (mock.supabaseDown && /^\/rest\/v1\/lumina_/.test(url.pathname)) throw new TypeError("fetch failed");
    if (url.origin === SUPA && url.pathname === "/rest/v1/lumina_errors") {
      mock.errors.push({ body: JSON.parse(init.body), headers: headers });
      return new Response(null, { status: 201 });
    }
    if (url.origin === SUPA && url.pathname === "/rest/v1/lumina_events") {
      if (mock.eventsDelay) await new Promise(function (r) { setTimeout(r, mock.eventsDelay); });
      mock.events.push({ url: url, headers: headers, rows: JSON.parse(init.body) });
      mock.order.push("events");
      return new Response(null, { status: mock.eventsStatus });
    }
    if (url.href === NVIDIA) return mock.nvidia(JSON.parse(init.body));
    throw new Error("test tried to reach the network: " + url.href);
  };
  return { mock: mock, shared: require(path.join(ROOT, "server", "shared.js")), chat: require(path.join(ROOT, "api", "chat.js")) };
}

async function serve(t, handler) {
  const server = http.createServer(function (req, res) { handler(req, res); });
  await new Promise(function (r) { server.listen(0, "127.0.0.1", r); });
  t.after(function () { return new Promise(function (r) { server.close(r); }); });
  const base = "http://127.0.0.1:" + server.address().port;
  return function (token, body) {
    return realFetch(base + "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(body)
    });
  };
}

const MSG = [{ role: "user", content: SECRET }];

test.after(function () { globalThis.fetch = realFetch; });

test("scrubText removes emails, tokens, long numbers, long quotes and URL queries", function () {
  const { shared } = load();
  const out = shared.scrubText('for pat@example.com eyJhbGc.eyJzdWIi.sig Bearer abc.def 1234567 "' + "x".repeat(30) + '" https://a.test/p?access_token=zz#h');
  assert.ok(!/pat@example\.com|eyJ|abc\.def|1234567|xxxx|access_token/.test(out), out);
  assert.match(out, /\[email\]/);
  assert.match(out, /https:\/\/a\.test\/p/);
  assert.ok(shared.scrubText("y".repeat(1000)).length <= 300);
});

test("a good first answer is recorded once, with the user's own token and no chat text", async function (t) {
  const { mock, chat } = load();
  const req = await serve(t, chat);
  const r = await req("tok-a", { model: "lumina-comet", messages: MSG });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /hello/);
  assert.equal(mock.events.length, 1);
  const e = mock.events[0];
  assert.deepEqual(e.rows, [
    { user_id: "uid-tok-a", name: "first_answer", ok: true },
    { user_id: "uid-tok-a", name: "first_good_answer", ok: true }
  ]);
  assert.equal(e.url.searchParams.get("on_conflict"), "user_id,name");
  assert.match(e.headers.get("prefer"), /resolution=ignore-duplicates/);
  assert.equal(e.headers.get("authorization"), "Bearer tok-a");
  assert.equal(mock.errors.length, 0);

  /* the same user again: nothing more is sent from this instance */
  await (await req("tok-a", { model: "lumina-comet", messages: MSG })).text();
  assert.equal(mock.events.length, 1);
});

test("an upstream failure is reported by status only, and the first answer is marked failed", async function (t) {
  const { mock, chat } = load();
  mock.nvidia = function () { return json(503, { error: "overloaded while reading: " + SECRET }); };
  const req = await serve(t, chat);
  const r = await req("tok-b", { model: "lumina-comet", messages: MSG });
  assert.equal(r.status, 503, "the user still gets the upstream status");
  await r.text();
  assert.deepEqual(mock.events[0].rows, [{ user_id: "uid-tok-b", name: "first_answer", ok: false }]);
  assert.equal(mock.errors.length, 1);
  const body = mock.errors[0].body;
  assert.equal(body.source, "server");
  assert.equal(body.kind, "UpstreamError");
  assert.match(body.message, /lumina-comet .* returned 503/);
  assert.match(body.place, /^chat:upstream lumina-comet$/);
  assert.ok(!JSON.stringify(mock.errors).includes("4321"), "no chat text in the report");
  assert.ok(!JSON.stringify(mock.errors).includes("pat@example.com"), "no chat text in the report");

  /* a failed first answer doesn't stop the good one from being recorded later */
  mock.nvidia = function () { return json(200, { choices: [{ message: { content: "ok" } }] }); };
  await (await req("tok-b", { model: "lumina-comet", messages: MSG })).text();
  assert.equal(mock.events.length, 2);
  assert.deepEqual(mock.events[1].rows.map(function (x) { return x.name; }), ["first_answer", "first_good_answer"]);
});

test("NVIDIA unreachable: 502 to the user, error reported", async function (t) {
  const { mock, chat } = load();
  mock.nvidia = function () { throw new TypeError("fetch failed"); };
  const req = await serve(t, chat);
  const r = await req("tok-c", { model: "lumina-comet", messages: MSG });
  assert.equal(r.status, 502);
  assert.equal(mock.errors.length, 1);
  assert.equal(mock.errors[0].body.kind, "TypeError");
  assert.equal(mock.errors[0].headers.get("authorization"), "Bearer tok-c");
  assert.deepEqual(mock.events[0].rows, [{ user_id: "uid-tok-c", name: "first_answer", ok: false }]);
});

test("a streamed answer ends only after the analytics write, and the text arrives whole", async function (t) {
  const { mock, chat } = load();
  mock.eventsDelay = 150;
  mock.nvidia = function () {
    const sse = "data: {\"choices\":[{\"delta\":{\"content\":\"one \"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"two\"}}]}\n\ndata: [DONE]\n\n";
    return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  const req = await serve(t, chat);
  const r = await req("tok-d", { model: "lumina-comet", messages: MSG, stream: true });
  const text = await r.text();
  mock.order.push("response-ended");
  assert.match(text, /one /);
  assert.match(text, /\[DONE\]/);
  assert.deepEqual(mock.order, ["events", "response-ended"]);
});

test("analytics tables missing: chat still works", async function (t) {
  const { mock, chat } = load();
  mock.eventsStatus = 404;
  const req = await serve(t, chat);
  const r = await req("tok-e", { model: "lumina-comet", messages: MSG });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /hello/);
});

test("Supabase unreachable: reporting resolves quietly and chat is unaffected", async function (t) {
  const { mock, chat, shared } = load();
  mock.supabaseDown = true;
  await shared.reportError(new Error("x"), "test");
  const req = await serve(t, chat);
  const r = await req("tok-f", { model: "lumina-comet", messages: MSG });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /hello/);
});

test("with refunds: a failed reply is refunded and reported, a good one is charged and recorded", async function (t) {
  const { mock, chat } = load();
  mock.nvidia = function () { return json(503, { error: "overloaded" }); };
  const req = await serve(t, chat);
  await (await req("tok-g", { model: "lumina-comet", messages: MSG })).text();
  assert.deepEqual(mock.refunds, ["c1"], "the failed reply's units go back");
  assert.equal(mock.errors.length, 1);
  assert.deepEqual(mock.events[0].rows, [{ user_id: "uid-tok-g", name: "first_answer", ok: false }]);

  mock.nvidia = function () { return json(200, { choices: [{ message: { content: "ok" } }] }); };
  await (await req("tok-g", { model: "lumina-comet", messages: MSG })).text();
  assert.equal(mock.charges, 2);
  assert.deepEqual(mock.refunds, ["c1"], "a good reply keeps its charge");
  assert.equal(mock.errors.length, 1);
  assert.deepEqual(mock.events[1].rows.map(function (x) { return x.name; }), ["first_answer", "first_good_answer"]);
});

test("a stream that breaks before any answer is refunded, reported and marked failed", async function (t) {
  const { mock, chat } = load();
  mock.nvidia = function () {
    const enc = new TextEncoder();
    let sent = false;
    const body = new ReadableStream({
      pull: function (c) {
        if (!sent) { sent = true; c.enqueue(enc.encode("data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\n\n")); return; }
        c.error(new Error("socket hang up"));
      }
    });
    return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
  const req = await serve(t, chat);
  const text = await (await req("tok-h", { model: "lumina-comet", messages: MSG, stream: true })).text();
  assert.match(text, /upstream_error/);
  assert.deepEqual(mock.refunds, ["c1"]);
  assert.equal(mock.errors.length, 1);
  assert.equal(mock.errors[0].body.place, "chat:stream lumina-comet");
  assert.match(mock.errors[0].body.message, /broke before answering/);
  assert.deepEqual(mock.events[0].rows, [{ user_id: "uid-tok-h", name: "first_answer", ok: false }]);
});
