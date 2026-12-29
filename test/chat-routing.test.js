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

function raw() { return mock.nvidiaCalls[mock.nvidiaCalls.length - 1]; }
/* the request as the tests below expect it: without the date note every
   chat now carries (its own test is in chat-validation.test.js) */
function last() {
  const p = raw();
  if (!p || !Array.isArray(p.messages)) return p;
  const note = /(^|\n\n)Today's date is \d{4}-\d\d-\d\d \(UTC\)\. [^\n]*$/;
  const messages = p.messages.map(function (m) {
    return m.role === "system" && typeof m.content === "string" ? Object.assign({}, m, { content: m.content.replace(note, "") }) : m;
  }).filter(function (m) { return !(m.role === "system" && m.content === ""); });
  return Object.assign({}, p, { messages: messages });
}
function system(p) { return p.messages.filter(function (m) { return m.role === "system"; }).map(function (m) { return m.content; }).join("\n"); }

async function send(req, body) {
  const r = await req("/api/chat", { token: "tok-ultra", body: body });
  const text = await r.text();
  return { status: r.status, headers: r.headers, text: text };
}

test.afterEach(function () { mock.nvidia = DEFAULT_NVIDIA; shared.clearOverloaded(); });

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

test("effort: thinking on reasoning models, a prompt elsewhere", async function (t) {
  const req = await serve(t, chat);
  await send(req, { model: "lumina-code-fast", agent: true, reasoning_effort: "xhigh", messages: MSG });
  assert.equal(last().reasoning_effort, undefined);
  await send(req, { model: "lumina-eclipse", reasoning_effort: "xhigh", messages: MSG });
  assert.deepEqual(last().chat_template_kwargs, { enable_thinking: true });
  await send(req, { model: "lumina-comet", reasoning_effort: "low", messages: MSG });
  assert.equal(last().reasoning_effort, undefined);
  assert.match(system(last()), /Response effort: LIGHT/);
  await send(req, { model: "lumina-comet", reasoning_effort: "medium", messages: MSG });
  assert.equal(system(last()), "", "medium is the default and adds nothing");
});

test("Ultra Brain: the most thinking, room for it, and the answer worked out twice", async function (t) {
  const req = await serve(t, chat);
  for (const model of ["lumina-flash", "lumina-aurora", "lumina-eclipse"]) {
    await send(req, { model: model, max_tokens: 4096, reasoning_effort: "ultra", messages: MSG });
    assert.equal(last().chat_template_kwargs.enable_thinking, true, model);
    assert.equal(last().max_tokens, 16000, model);
    assert.match(system(last()), /ULTRA BRAIN.*solve it twice/, model);
    assert.notEqual(last().reasoning_effort, "ultra", "no model knows the word");
  }
  await send(req, { model: "lumina-flash", max_tokens: 4096, reasoning_effort: "xhigh", messages: MSG });
  assert.equal(last().max_tokens, 4096, "Extra High is as it was");
});

/* the owner's words for this: "the model it thinks too long" */
test("quick chats and calls ask every model not to think first", async function (t) {
  const req = await serve(t, chat);
  for (const model of ["lumina-flash", "lumina-aurora", "lumina-aurora-2"]) {
    for (const effort of ["low", "medium", undefined]) {
      await send(req, { model: model, reasoning_effort: effort, messages: MSG });
      assert.equal(last().chat_template_kwargs.enable_thinking, false, model + " " + effort);
    }
    await send(req, { model: model, reasoning_effort: "xhigh", messages: MSG });
    assert.equal(last().chat_template_kwargs.enable_thinking, true, model + " xhigh");
  }
});

test("how much each model is asked to think", function () {
  const f = shared.thinkingFields, l = shared.thinkingLevel;
  assert.deepEqual(["low", "medium", "high", "xhigh", "ultra"].map(function (e) { return l(false, e); }), ["off", "off", "mid", "high", "high"]);
  assert.deepEqual(["low", "medium", "high", "xhigh", "ultra"].map(function (e) { return l(true, e); }), ["low", "mid", "high", "high", "high"]);
  assert.equal(l(false, "low", true), "high", "Deep Thinking wins");
  const superVl = shared.VISION_MODEL, ultra = shared.MODELS["lumina-aurora"].id, small = shared.MODELS["lumina-flash"].id;
  assert.deepEqual(f(superVl, "low"), { chat_template_kwargs: { enable_thinking: true }, reasoning_effort: "low" });
  assert.deepEqual(f(superVl, "off"), { chat_template_kwargs: { enable_thinking: false } });
  assert.deepEqual(f(ultra, "mid"), { chat_template_kwargs: { enable_thinking: true, medium_effort: true } });
  /* no short way of thinking: low goes without */
  assert.deepEqual(f(small, "low"), { chat_template_kwargs: { enable_thinking: false } });
  assert.deepEqual(f(small, "mid"), { chat_template_kwargs: { enable_thinking: true } });
  assert.deepEqual(f("openai/gpt-oss-120b", "off"), {}, "a model without the switch isn't sent one");
});

test("a model that rejects the thinking fields is retried without them", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function (payload, i) {
    if (payload.chat_template_kwargs) return json(400, { error: "unsupported parameter chat_template_kwargs" });
    return DEFAULT_NVIDIA(payload, i);
  };
  const before = mock.nvidiaCalls.length;
  const r = await send(req, { model: "lumina-guard", reasoning_effort: "low", messages: MSG });
  assert.equal(r.status, 200);
  assert.equal(mock.nvidiaCalls.length - before, 2);
  assert.equal(last().model, shared.MODELS["lumina-guard"].id);
  assert.equal(last().chat_template_kwargs, undefined);
});

test("deep think: max effort, 8192+ tokens and its prompt on any model", async function (t) {
  const req = await serve(t, chat);
  await send(req, { model: "lumina-comet", deep_think: true, messages: MSG });
  assert.equal(last().max_tokens, 8192);
  assert.match(system(last()), /Deep Thinking mode is active/);
  await send(req, { model: "lumina-guard", deep_think: true, reasoning_effort: "low", messages: MSG });
  assert.deepEqual(last().chat_template_kwargs, { enable_thinking: true });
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
  assert.deepEqual(mock.nvidiaCalls.slice(before).map(function (c) { return c.model; }),
    [shared.MODELS["lumina-comet"].id, shared.MODELS["lumina-comet"].fallbackId, shared.VISION_MODEL], "each once, then stop");
});

test("Code falls back to its backup when its model is overloaded", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function (payload, i) {
    if (payload.model === shared.MODELS["lumina-code"].id) return json(503, { error: "overloaded" });
    return DEFAULT_NVIDIA(payload, i);
  };
  const r = await send(req, { model: "lumina-code", messages: MSG });
  assert.equal(r.status, 200);
  assert.equal(last().model, shared.MODELS["lumina-code"].fallbackId);
});

test("after a 503, the next request skips the overloaded model for a while", async function (t) {
  const req = await serve(t, chat);
  const first = shared.MODELS["lumina-code"].id;
  mock.nvidia = function (payload, i) {
    if (payload.model === first) return json(503, { error: "overloaded" });
    return DEFAULT_NVIDIA(payload, i);
  };
  await send(req, { model: "lumina-code", messages: MSG });
  const before = mock.nvidiaCalls.length;
  const r = await send(req, { model: "lumina-code", messages: MSG });
  assert.equal(r.status, 200);
  assert.equal(mock.nvidiaCalls.length - before, 1, "straight to the backup, no second wait on it");
  assert.equal(last().model, shared.MODELS["lumina-code"].fallbackId);
  shared.clearOverloaded();
  mock.nvidia = DEFAULT_NVIDIA;
  await send(req, { model: "lumina-code", messages: MSG });
  assert.equal(last().model, first, "back to it once the memory clears");
});

test("a model skipped as busy is asked last, and only if nobody else answers", async function (t) {
  const req = await serve(t, chat);
  const first = shared.MODELS["lumina-code"].id;
  const backup = shared.MODELS["lumina-code"].fallbackId;
  const steady = shared.MODELS["lumina-flash"].id;   /* always the last resort */
  let firstBusy = true;
  mock.nvidia = function (payload, i) {
    if (payload.model === first && firstBusy) return json(503, { error: "overloaded" });
    if (payload.model === backup && !firstBusy) return json(503, { error: "overloaded" });
    return DEFAULT_NVIDIA(payload, i);
  };
  await send(req, { model: "lumina-code", messages: MSG });   /* 503 -> remembered */
  firstBusy = false;                                            /* it recovers, the backup gets busy */
  let before = mock.nvidiaCalls.length;
  assert.equal((await send(req, { model: "lumina-code", messages: MSG })).status, 200);
  assert.deepEqual(mock.nvidiaCalls.slice(before).map(function (c) { return c.model; }), [backup, steady]);
  mock.nvidia = function (payload, i) { return payload.model === first ? DEFAULT_NVIDIA(payload, i) : json(503, { error: "overloaded" }); };
  before = mock.nvidiaCalls.length;
  assert.equal((await send(req, { model: "lumina-code", messages: MSG })).status, 200);
  assert.deepEqual(mock.nvidiaCalls.slice(before).map(function (c) { return c.model; }), [steady, first]);
});

test("when every model is busy, the 503 reaches the person (and isn't retried forever)", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function () { return json(503, { error: "overloaded" }); };
  await send(req, { model: "lumina-code", messages: MSG });
  const before = mock.nvidiaCalls.length;
  const r = await send(req, { model: "lumina-code", messages: MSG });
  assert.equal(r.status, 503);
  assert.equal(mock.nvidiaCalls.length - before, 3, "each once");
});

test("a model that is merely retired (410) is not remembered as overloaded", async function (t) {
  const req = await serve(t, chat);
  const id = shared.MODELS["lumina-eclipse"].id;
  mock.nvidia = function (payload, i) {
    if (payload.model === id) return json(410, { error: "gone" });
    return DEFAULT_NVIDIA(payload, i);
  };
  await send(req, { model: "lumina-eclipse", messages: MSG });
  mock.nvidia = DEFAULT_NVIDIA;
  await send(req, { model: "lumina-eclipse", messages: MSG });
  assert.equal(last().model, id);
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

test("chat_tools: the app's own tools go along, and the persona stays", async function (t) {
  const req = await serve(t, chat);
  const tools = [{ type: "function", function: { name: "make_file", parameters: { type: "object", properties: { name: {} } } } }];
  await send(req, { model: "lumina-flash", chat_tools: true, tools: tools, messages: MSG });
  assert.equal(last().tools[0].function.name, "make_file");
  assert.equal(last().tool_choice, "auto");
  assert.match(system(last()), /Lumina Flash 1\.5/);
  await send(req, { model: "lumina-flash", tools: tools, messages: MSG });
  assert.equal(last().tools, undefined, "tools are ignored without the flag");
  await send(req, { model: "lumina-flash", chat_tools: true, tools: tools, messages: [{ role: "user", content: [{ type: "text", text: "x" }, { type: "image_url", image_url: { url: PNG } }] }] });
  assert.equal(last().tools, undefined, "the vision model gets none");
});
