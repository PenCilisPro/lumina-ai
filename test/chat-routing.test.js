/* POST /api/chat: which upstream model a request reaches, and what it sends. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { load, serve, json } = require("./helpers");

/* LUMINA_MODEL_<KEY> swaps an upstream without a deploy */
const env = load({ LUMINA_MODEL_COMET: "vendor/comet-override" });
const { mock, shared } = env;
const chat = env.handler("chat.js");
const MSG = [{ role: "user", content: "hi" }];
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const DEFAULT_NVIDIA = mock.nvidia;

function last() { return mock.nvidiaCalls[mock.nvidiaCalls.length - 1]; }
function system(p) { return p.messages.filter(function (m) { return m.role === "system"; }).map(function (m) { return m.content; }).join("\n"); }

async function send(req, body) {
  const r = await req("/api/chat", { token: "tok-ultra", body: body });
  const text = await r.text();
  return { status: r.status, headers: r.headers, text: text };
}

test.afterEach(function () { mock.nvidia = DEFAULT_NVIDIA; });

test("every model maps to an upstream id and a label", function () {
  for (const [key, m] of Object.entries(shared.MODELS)) {
    assert.match(m.id, /^[\w.-]+\/[\w.-]+$/, key + " upstream id");
    assert.match(m.label, /^Lumina /, key + " label");
    if (m.fallbackId) assert.notEqual(m.fallbackId, m.id, key + " falls back to a different model");
  }
});

test("LUMINA_MODEL_<KEY> overrides the upstream id", async function (t) {
  const req = await serve(t, chat);
  await send(req, { model: "lumina-comet", messages: MSG });
  assert.equal(last().model, "vendor/comet-override");
});

test("each model reaches its own upstream id", async function (t) {
  const req = await serve(t, chat);
  for (const [key, m] of Object.entries(shared.MODELS)) {
    const r = await send(req, { model: key, messages: MSG });
    assert.equal(r.status, 200, key);
    assert.equal(last().model, m.id, key);
    assert.equal(r.headers.get("x-lumina-route"), "text");
  }
});

test("persona prompts: Flash, Eclipse, Code and Guard get theirs, Comet gets none", async function (t) {
  const req = await serve(t, chat);
  const want = { "lumina-flash": /Lumina Flash 1\.5/, "lumina-eclipse": /Lumina Eclipse/, "lumina-code": /You are Lumina Code/, "lumina-guard": /Lumina Guard/ };
  for (const [model, re] of Object.entries(want)) {
    await send(req, { model: model, messages: MSG });
    assert.match(system(last()), re, model);
  }
  await send(req, { model: "lumina-comet", messages: MSG });
  assert.equal(system(last()), "");
});

test("the persona goes ahead of the user's own system prompt", async function (t) {
  const req = await serve(t, chat);
  await send(req, { model: "lumina-code", messages: [{ role: "system", content: "USER RULES" }, { role: "user", content: "x" }] });
  const sys = last().messages[0];
  assert.equal(last().messages.filter(function (m) { return m.role === "system"; }).length, 1);
  assert.match(sys.content, /^You are Lumina Code[\s\S]*\n\nUSER RULES$/);
});

test("agent requests skip the Code persona and send tools as function calling", async function (t) {
  const req = await serve(t, chat);
  const tools = [
    { type: "function", function: { name: "write_file", description: "d", parameters: { type: "object", properties: { path: {} } } } },
    { type: "nope" },
    { type: "function", function: { name: "x".repeat(100) } }
  ];
  await send(req, { model: "lumina-code", agent: true, tools: tools, messages: MSG });
  const p = last();
  assert.equal(system(p), "");
  assert.equal(p.tool_choice, "auto");
  assert.equal(p.tools.length, 2, "malformed tools are dropped");
  assert.equal(p.tools[1].function.name.length, 64, "names are capped");
  assert.deepEqual(p.tools[1].function.parameters, { type: "object", properties: {} });
});

test("a model that refuses function calling gets the same tools as text", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function (payload, i) {
    if (payload.tools) return json(400, { error: "tool calling is not supported for this model" });
    return DEFAULT_NVIDIA(payload, i);
  };
  const before = mock.nvidiaCalls.length;
  const r = await send(req, {
    model: "lumina-code-fast", agent: true,
    tools: [{ type: "function", function: { name: "read_file", parameters: { type: "object", properties: { path: {} } } } }],
    messages: [
      { role: "user", content: "read a.txt" },
      { role: "assistant", content: "", tool_calls: [{ id: "c1", function: { name: "read_file", arguments: "{\"path\":\"a.txt\"}" } }] },
      { role: "tool", tool_call_id: "c1", content: "hello" }
    ]
  });
  assert.equal(r.status, 200);
  assert.equal(mock.nvidiaCalls.length - before, 2);
  const p = last();
  assert.equal(p.tools, undefined);
  assert.match(system(p), /TOOL CALL FORMAT[\s\S]*read_file \{path\}/);
  assert.match(p.messages[2].content, /<tool_call>\n\{"name":"read_file","args":\{"path":"a.txt"\}\}\n<\/tool_call>/);
  assert.equal(p.messages[3].role, "user");
  assert.match(p.messages[3].content, /<tool_result name="read_file">\nhello\n<\/tool_result>/);
});

test("Flash caps temperature at 0.7 and defaults to it", async function (t) {
  const req = await serve(t, chat);
  await send(req, { model: "lumina-flash", temperature: 1.5, messages: MSG });
  assert.equal(last().temperature, 0.7);
  await send(req, { model: "lumina-flash", temperature: 0.2, messages: MSG });
  assert.equal(last().temperature, 0.2);
  await send(req, { model: "lumina-flash", messages: MSG });
  assert.equal(last().temperature, 0.7);
  await send(req, { model: "lumina-comet", temperature: 1.5, messages: MSG });
  assert.equal(last().temperature, 1.5);
});

test("reasoning models get at least their minimum token budget", async function (t) {
  const req = await serve(t, chat);
  await send(req, { model: "lumina-eclipse", max_tokens: 500, messages: MSG });
  assert.equal(last().max_tokens, shared.MODELS["lumina-eclipse"].minTokens);
  await send(req, { model: "lumina-eclipse", max_tokens: 20000, messages: MSG });
  assert.equal(last().max_tokens, 20000);
});

test("reasoning_effort: native on reasoning models (xhigh becomes high), a prompt elsewhere", async function (t) {
  const req = await serve(t, chat);
  await send(req, { model: "lumina-eclipse", reasoning_effort: "xhigh", messages: MSG });
  assert.equal(last().reasoning_effort, "high");
  await send(req, { model: "lumina-comet", reasoning_effort: "low", messages: MSG });
  assert.equal(last().reasoning_effort, undefined);
  assert.match(system(last()), /Response effort: LIGHT/);
  await send(req, { model: "lumina-comet", reasoning_effort: "medium", messages: MSG });
  assert.equal(system(last()), "", "medium is the default and adds nothing");
});

test("a model that rejects reasoning_effort is retried without it", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function (payload, i) {
    if (payload.reasoning_effort) return json(400, { error: "unsupported parameter reasoning_effort" });
    return DEFAULT_NVIDIA(payload, i);
  };
  const before = mock.nvidiaCalls.length;
  const r = await send(req, { model: "lumina-guard", reasoning_effort: "low", messages: MSG });
  assert.equal(r.status, 200);
  assert.equal(mock.nvidiaCalls.length - before, 2);
  assert.equal(last().reasoning_effort, undefined);
});

test("deep think: max effort, 8192+ tokens and its prompt on any model", async function (t) {
  const req = await serve(t, chat);
  await send(req, { model: "lumina-comet", deep_think: true, messages: MSG });
  assert.equal(last().max_tokens, 8192);
  assert.match(system(last()), /Deep Thinking mode is active/);
  await send(req, { model: "lumina-guard", deep_think: true, reasoning_effort: "low", messages: MSG });
  assert.equal(last().reasoning_effort, "high");
});

test("an image routes to the vision model and keeps the persona", async function (t) {
  const req = await serve(t, chat);
  const r = await send(req, { model: "lumina-flash", messages: [{ role: "user", content: [{ type: "text", text: "what is this" }, { type: "image_url", image_url: { url: PNG } }] }] });
  assert.equal(r.headers.get("x-lumina-route"), "vision");
  assert.equal(last().model, shared.VISION_MODEL);
  assert.match(system(last()), /Lumina Flash 1\.5/);
});

test("Eclipse falls back when its upstream is down, overloaded or retired", async function (t) {
  const req = await serve(t, chat);
  for (const status of [404, 410, 429, 500, 503]) {
    mock.nvidia = function (payload, i) {
      if (payload.model === shared.MODELS["lumina-eclipse"].id) return json(status, { error: "down" });
      return DEFAULT_NVIDIA(payload, i);
    };
    const r = await send(req, { model: "lumina-eclipse", messages: MSG });
    assert.equal(r.status, 200, "status " + status);
    assert.equal(last().model, shared.MODELS["lumina-eclipse"].fallbackId);
  }
});

test("Eclipse falls back when its upstream can't be reached at all", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function (payload, i) {
    if (payload.model === shared.MODELS["lumina-eclipse"].id) throw new TypeError("fetch failed");
    return DEFAULT_NVIDIA(payload, i);
  };
  const r = await send(req, { model: "lumina-eclipse", messages: MSG });
  assert.equal(r.status, 200);
  assert.equal(last().model, shared.MODELS["lumina-eclipse"].fallbackId);
});

test("when the backup model fails too, its upstream error passes through", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function () { return json(503, { error: "overloaded" }); };
  const before = mock.nvidiaCalls.length;
  const r = await send(req, { model: "lumina-comet", messages: MSG });
  assert.equal(r.status, 503);
  assert.equal(mock.nvidiaCalls.length - before, 2, "first choice, then the backup, then stop");
  assert.equal(last().model, shared.MODELS["lumina-comet"].fallbackId);
});

test("NVIDIA unreachable for the model and its backup: 502", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function () { throw new TypeError("fetch failed"); };
  const r = await send(req, { model: "lumina-comet", messages: MSG });
  assert.equal(r.status, 502);
  assert.match(JSON.parse(r.text).error.message, /Could not reach the NVIDIA API/);
});

test("a vision request never falls back to a text-only model", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function () { return json(503, { error: "overloaded" }); };
  const r = await send(req, { model: "lumina-eclipse", messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: PNG } }] }] });
  assert.equal(r.status, 503);
  assert.equal(last().model, shared.VISION_MODEL);
});

test("an older picture doesn't sink the reply when the vision model is down", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function (payload, i) {
    if (payload.model === shared.VISION_MODEL) return json(503, { error: "overloaded" });
    return DEFAULT_NVIDIA(payload, i);
  };
  const r = await send(req, { model: "lumina-comet", messages: [
    { role: "user", content: [{ type: "text", text: "what is this" }, { type: "image_url", image_url: { url: PNG } }] },
    { role: "assistant", content: "a cat" },
    { role: "user", content: "hello" }
  ] });
  assert.equal(r.status, 200);
  assert.equal(last().model, shared.MODELS["lumina-comet"].id);
  const flat = JSON.stringify(last().messages);
  assert.doesNotMatch(flat, /image_url/);
  assert.match(flat, /image omitted/);
});

test("the desktop agent carries on without its screenshot when the vision model is down", async function (t) {
  const req = await serve(t, chat);
  const code = shared.MODELS["lumina-code"];
  mock.nvidia = function (payload, i) {
    if (payload.model === shared.VISION_MODEL || payload.model === code.id) return json(503, { error: "overloaded" });
    return DEFAULT_NVIDIA(payload, i);
  };
  const tools = [{ type: "function", function: { name: "read_file", description: "read", parameters: { type: "object", properties: { path: { type: "string" } } } } }];
  const r = await send(req, { model: "lumina-code", agent: true, tools: tools, messages: [
    { role: "user", content: "continue" },
    { role: "user", content: [{ type: "text", text: "The screenshot from the last computer action:" }, { type: "image_url", image_url: { url: PNG } }] }
  ] });
  assert.equal(r.status, 200);
  assert.equal(last().model, code.fallbackId, "vision, then Code's own model, then its backup");
  assert.ok(last().tools && last().tools.length, "the tools still go along");
  assert.doesNotMatch(JSON.stringify(last().messages), /image_url/);
});

test("a failed reply leaves one error line in the host's logs", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function () { return json(503, { error: "overloaded" }); };
  const lines = [];
  const orig = console.error;
  console.error = function (m) { lines.push(String(m)); };
  try {
    const r = await send(req, { model: "lumina-code-fast", messages: MSG });
    assert.equal(r.status, 503);
  } finally { console.error = orig; }
  const hit = lines.filter(function (l) { return /chat failed: lumina-code-fast/.test(l); });
  assert.equal(hit.length, 1);
  assert.match(hit[0], /HTTP 503/);
  assert.match(hit[0], /overloaded/);
});

test("streams pass through byte for byte", async function (t) {
  const req = await serve(t, chat);
  const sse = 'data: {"choices":[{"delta":{"content":"he"}}]}\n\ndata: {"choices":[{"delta":{"content":"llo"}}]}\n\ndata: [DONE]\n\n';
  mock.nvidia = function () { return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } }); };
  const r = await send(req, { model: "lumina-comet", stream: true, messages: MSG });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "text/event-stream");
  assert.equal(last().stream, true);
  assert.equal(r.text, sse);
});
