/* Memory across chats (server/memory.js): saved facts go to the model,
   personal messages are saved, secrets never are, and a missing table or
   a user who turned memory off leaves chat exactly as before. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { load, serve, json, SUPA_URL } = require("./helpers");

const env = load();
const { mock } = env;
const chat = env.handler("chat.js");
const memory = require("../server/memory");

/* the memories table, on top of the shared fake Supabase */
const db = { rows: [], missing: false, calls: [], offFor: new Set() };
const baseFetch = globalThis.fetch;
globalThis.fetch = async function (input, init) {
  const url = new URL(typeof input === "string" ? input : input.url);
  init = init || {};
  const token = (new Headers(init.headers || {}).get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (url.origin === SUPA_URL && url.pathname === "/auth/v1/user" && db.offFor.has(token)) {
    const r = await baseFetch(input, init);
    const u = await r.json();
    u.user_metadata = { lumina_memory: false };
    return json(200, u);
  }
  if (url.origin === SUPA_URL && url.pathname === "/rest/v1/lumina_memories") {
    const method = init.method || "GET";
    db.calls.push({ method: method, token: token, url: url.href, body: init.body });
    if (db.missing) return json(404, { code: "PGRST205", message: "Could not find the table 'public.lumina_memories'" });
    const mine = db.rows.filter(function (r) { return r.owner === token; });
    if (method === "GET") return json(200, mine.map(function (r) { return { id: r.id, content: r.content }; }));
    if (method === "POST") {
      JSON.parse(init.body).forEach(function (x) { db.rows.push({ id: "m" + (db.rows.length + 1) + "-" + Math.random(), owner: token, content: x.content }); });
      return new Response(null, { status: 201 });
    }
    if (method === "DELETE") {
      const ids = decodeURIComponent(/id=in\.\(([^)]*)\)/.exec(url.search)[1]).split(",");
      db.rows = db.rows.filter(function (r) { return !(r.owner === token && ids.indexOf(r.id) >= 0); });
      return new Response(null, { status: 204 });
    }
  }
  return baseFetch(input, init);
};

/* NVIDIA: the memory model answers `decision`, the chat model "ok" */
let decision = { add: [], remove: [] };
mock.nvidia = function (payload) {
  const sys = payload.messages[0] && payload.messages[0].content;
  if (/You keep a short memory/.test(sys)) {
    return json(200, { choices: [{ message: { role: "assistant", content: "```json\n" + JSON.stringify(decision) + "\n```" } }] });
  }
  return json(200, { model: payload.model, choices: [{ message: { role: "assistant", content: "ok" } }] });
};
const DEFAULT_NVIDIA = mock.nvidia;

test.afterEach(function () {
  db.rows = []; db.missing = false; db.calls = []; db.offFor.clear();
  decision = { add: [], remove: [] };
  mock.nvidia = DEFAULT_NVIDIA;
  mock.nvidiaCalls.length = 0;
  memory.resetForTests();
});

let n = 0;
function token() { return "tok-pro-mem-" + (++n); }
function chatCalls() { return mock.nvidiaCalls.filter(function (p) { return !/You keep a short memory/.test(p.messages[0].content); }); }
function memCalls() { return mock.nvidiaCalls.filter(function (p) { return /You keep a short memory/.test(p.messages[0].content); }); }

async function send(req, tok, text, extra) {
  const r = await req("/api/chat", { token: tok, body: Object.assign({ model: "lumina-comet", memory: true, messages: [{ role: "user", content: text }] }, extra || {}) });
  return { status: r.status, text: await r.text() };
}

test("saved memories go to the model as one system note", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  db.rows.push({ id: "a", owner: tok, content: "Name is PenCil" }, { id: "b", owner: tok, content: "Prefers short answers" });
  db.rows.push({ id: "c", owner: "someone-else", content: "Not yours" });
  const r = await send(req, tok, "what's 2+2");
  assert.equal(r.status, 200);
  const sys = chatCalls()[0].messages.filter(function (m) { return m.role === "system"; }).map(function (m) { return m.content; }).join("\n");
  assert.match(sys, /Name is PenCil/);
  assert.match(sys, /Prefers short answers/);
  assert.doesNotMatch(sys, /Not yours/);
  assert.equal(memCalls().length, 0, "an impersonal message costs no extra model call");
});

test("a personal message is saved, and the stream says memory_updated", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  decision = { add: ["Name is Ana", "Studies in Bangkok"], remove: [] };
  mock.nvidia = (function (inner) {
    return function (payload) {
      if (/You keep a short memory/.test(payload.messages[0].content)) return inner(payload);
      const enc = new TextEncoder();
      return new Response(new ReadableStream({
        start: function (c) {
          c.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{"content":"Hi Ana"}}]}\n\n'));
          c.enqueue(enc.encode("data: [DONE]\n\n"));
          c.close();
        }
      }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
    };
  })(mock.nvidia);
  const r = await send(req, tok, "Hi, I'm Ana and I study in Bangkok", { stream: true });
  assert.equal(r.status, 200);
  assert.match(r.text, /Hi Ana/);
  assert.match(r.text, /"lumina_status":"memory_updated"/);
  assert.deepEqual(db.rows.filter(function (x) { return x.owner === tok; }).map(function (x) { return x.content; }), ["Name is Ana", "Studies in Bangkok"]);
});

test('memory: "read" uses saved facts but saves nothing (iPhone calls and check-ins)', async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  db.rows.push({ id: "a", owner: tok, content: "Name is PenCil" });
  decision = { add: ["Lives in Bangkok"], remove: [] };
  const r = await send(req, tok, "I live in Bangkok, remember that", { memory: "read" });
  assert.equal(r.status, 200);
  const sys = chatCalls()[0].messages.filter(function (m) { return m.role === "system"; }).map(function (m) { return m.content; }).join("\n");
  assert.match(sys, /Name is PenCil/);
  assert.equal(memCalls().length, 0, "no save is attempted");
  assert.deepEqual(db.rows.filter(function (x) { return x.owner === tok; }).map(function (x) { return x.content; }), ["Name is PenCil"]);
  assert.doesNotMatch(r.text, /memory_updated/);
});

test("Thai messages count as personal", function () {
  assert.ok(memory.looksPersonal("ผมชื่อเพนซิล เรียนอยู่ ม.5"));
  assert.ok(memory.looksPersonal("remember that I like dark mode"));
  assert.ok(!memory.looksPersonal("what is the capital of France"));
});

test("secrets are never saved, even when the model says to", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  decision = { add: ["API key is sk-abc123456789xyz", "Card number 4111 1111 1111 1111", "Email is ana@example.com", "Password is hunter2", "Likes football"], remove: [] };
  await send(req, tok, "my key is sk-abc123456789xyz and I like football");
  assert.deepEqual(db.rows.filter(function (x) { return x.owner === tok; }).map(function (x) { return x.content; }), ["Likes football"]);
});

test("a changed fact replaces the old one; duplicates are skipped", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  db.rows.push({ id: "old", owner: tok, content: "Lives in Bangkok" }, { id: "keep", owner: tok, content: "Name is Ana" });
  decision = { add: ["Lives in Chiang Mai", "name is ana"], remove: [1] };
  await send(req, tok, "I moved to Chiang Mai");
  assert.deepEqual(db.rows.filter(function (x) { return x.owner === tok; }).map(function (x) { return x.content; }).sort(), ["Lives in Chiang Mai", "Name is Ana"]);
});

test("memory turned off: nothing read, nothing saved", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  db.offFor.add(tok);
  db.rows.push({ id: "a", owner: tok, content: "Name is PenCil" });
  decision = { add: ["Likes football"], remove: [] };
  const r = await send(req, tok, "I like football");
  assert.equal(r.status, 200);
  assert.equal(db.calls.length, 0);
  assert.equal(memCalls().length, 0);
  assert.doesNotMatch(JSON.stringify(chatCalls()[0].messages), /PenCil/);
});

test("no memory table yet: chat works as before and stops asking", async function (t) {
  const req = await serve(t, chat);
  db.missing = true;
  const tok = token();
  const r1 = await send(req, tok, "I like football");
  assert.equal(r1.status, 200);
  assert.equal(JSON.parse(r1.text).choices[0].message.content, "ok");
  const r2 = await send(req, tok, "I like tennis");
  assert.equal(r2.status, 200);
  assert.equal(db.calls.length, 1, "the missing table is remembered for a while");
  assert.equal(memCalls().length, 0);
});

test("requests without memory (agent, scheduled tasks) are untouched", async function (t) {
  const req = await serve(t, chat);
  const tok = token();
  db.rows.push({ id: "a", owner: tok, content: "Name is PenCil" });
  await send(req, tok, "I like football", { memory: undefined });
  await send(req, tok, "I like football", { agent: true });
  assert.equal(db.calls.length, 0);
  assert.equal(memCalls().length, 0);
});

test("the note stays small however much is saved", function () {
  const list = [];
  for (let i = 0; i < 200; i++) list.push({ id: String(i), content: "Fact number " + i + " " + "x".repeat(150) });
  const block = memory.buildBlock(list);
  assert.ok(block.length < memory.BLOCK_CHARS + 600, "block is " + block.length + " chars");
  assert.match(block, /Fact number 199 /, "newest facts are kept");
  assert.doesNotMatch(block, /Fact number 0 /);
  assert.equal(memory.buildBlock([]), "");
});

test("a bad model answer saves nothing", function () {
  assert.equal(memory.parseDecision("I can't do that"), null);
  assert.deepEqual(memory.cleanDecision(null, []), { add: [], remove: [] });
  const c = memory.cleanDecision(memory.parseDecision('{"add":["a","bb","Likes tea","Likes coffee","Likes jazz","Likes rock"],"remove":[9]}'), [{ id: "x", content: "y" }]);
  assert.deepEqual(c.remove, []);
  assert.deepEqual(c.add, ["Likes tea", "Likes coffee", "Likes jazz"], "at most three, none too short");
});
