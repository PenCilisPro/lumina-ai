/* Looking recent things up without being asked (server/search.js): which
   messages set it off, what is looked up, where, and that plain and private
   messages stay out of it. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { load, serve } = require("./helpers");

const env = load();
const { mock, shared } = env;
const chat = env.handler("chat.js");
const search = require("../server/search.js");
const NOW = new Date("2026-12-23T06:00:00Z");
const auto = function () { return search.autoQuery(Array.from(arguments), { now: NOW }); };
const HIT = [{ url: "https://example.com/pm", title: "Anutin", publish_date: "2026-12-14", excerpts: ["32nd prime minister"] }];

const ANSWER = [{ content: "Anu" }, { content: "tin" }];
function sse(deltas) {
  const last = deltas.some(function (d) { return d.tool_calls; }) ? "tool_calls" : "stop";
  return new Response(deltas.map(function (d) { return "data: " + JSON.stringify({ choices: [{ index: 0, delta: d, finish_reason: null }] }) + "\n\n"; }).join("") +
    "data: " + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: last }] }) + "\n\ndata: [DONE]\n\n", { status: 200, headers: { "Content-Type": "text/event-stream" } });
}
const DEFAULT = mock.nvidia;
test.beforeEach(function () {
  search.reset(); shared.clearOverloaded();
  mock.found = HIT; mock.searches.length = 0; mock.searchDown = []; mock.nvidiaCalls.length = 0;
  mock.nvidia = DEFAULT;
});
const say = function (text, more) { return { token: "tok-pro", body: Object.assign({ model: "lumina-comet", messages: [{ role: "user", content: text }] }, more) }; };
const block = function (i) { return (mock.nvidiaCalls[i].messages.find(function (m) { return /^Web search results/.test(m.content); }) || {}).content; };

test("questions about recent things are looked up, in English and Thai", function () {
  for (const q of [
    "Who’s thailand president now", "Who is the prime minister of Thailand?", "Can u give me the benchmark chart of opus and sonnet 5.6",
    "is iphone 18 out yet", "what is the best ai model right now?", "who won the world cup", "weather in bangkok", "which club does Ronaldo play for",
    "latest version of nextjs", "How do I install Python 3.15", "did gta 6 come out?", "who is the ceo of openai", "GPT 6.3 vs Gemini 4", "what happened in 2026?",
    "Tell me about Claude Duet", "what is OpenAI", "do you know Anutin Charnvirakul?", "Claude Duet คืออะไร", "tell me about claude duet", "who sings the song golden",
    "have u heard of labubu? do you know labubu", "claude duet คืออะไร", "รู้จัก labubu ไหม",
    "นายกไทยคนปัจจุบันคือใคร", "ผลบอลเมื่อคืน", "ใครได้บัลลงดอร์ 2026", "ราคาทองวันนี้", "ตอนนี้ iPhone รุ่นล่าสุดคืออะไร", "มีข่าวอะไรบ้าง", "ปี 2569 มีอะไรใหม่บ้าง"
  ]) assert.equal(auto(q), q, q);
});

test("plain chat, private messages and work on their own words are not", function () {
  for (const q of [
    "Hello!", "Halloumi", "thanks", "how are you today?", "what should I do today", "I feel sad right now", "my dog died yesterday", "my exam score was bad",
    "did my boss email me today?", "my current weight is 70kg what should i eat", "write a poem about the king", "translate this to thai: the news is good",
    "summarize this: news about apple 2026", "make me a weather app", "remind me to call mom tomorrow", "2+2=?", "how much is 5+5?", "what time is it now",
    "explain photosynthesis", "what is the capital of France?", "who are you?", "fix this code ```a```", "how about you?",
    "What is Python?", "what is a prism?", "Explain DNA", "I know John Smith", "tell me about yourself", "do you know how to cook", "tell me about my homework", "การสังเคราะห์แสงคืออะไร", "สวัสดี", "ฉันรู้สึกเหนื่อยวันนี้", "วันนี้วันอะไร", "ทำอะไรอยู่", "คุณคือใคร", "แต่งนิทานเรื่องพระราชา", "แปลว่าอะไร hello", "news ".repeat(200)
  ]) assert.equal(auto(q), "", q);
});

test("'look it up' and 'and the UK?' mean the message before", function () {
  assert.equal(auto("Who’s thailand president now", "look it up"), "Who’s thailand president now");
  assert.equal(auto("ราคา iPhone 18", "หาให้หน่อย"), "ราคา iPhone 18");
  assert.equal(auto("who is the pm of Thailand", "and the UK?"), "who is the pm of Thailand and the UK?");
  assert.equal(auto("I like cats", "and dogs"), "");
  assert.equal(search.askedQuery(["who is x", "Yes look it up pls"]), "who is x");
});

test("addresses, links and phone numbers never leave in a search", function () {
  assert.equal(search.cleanQuery("price of iPhone 18 2026 a@b.co 081-234-5678 https://x.y/z?t=1"), "price of iPhone 18 2026");
  for (const q of ["call 081 234 5678", "call +66 81 234 5678", "call 555-123-4567", "call 1234 5678 9012 3456", "call 1100501234567"]) assert.equal(search.cleanQuery(q), "call", q);
  for (const q of ["world cup 2026 2030", "2026-12-23 news", "iPhone 18 vs 17", "1,000,000 baht to usd"]) assert.equal(search.cleanQuery(q), q);
});

test("the Code agent looks up only new versions and plain asks", function () {
  const code = function (q) { return search.autoQuery([q], { now: NOW, code: true }); };
  assert.equal(code("add the latest news to the page"), "");
  assert.equal(code("who owns this repo"), "");
  assert.ok(code("use the latest version of next.js"));
  assert.ok(code("look up the stripe docs"));
  assert.equal(code("<tool_result name=\"bash\">\nlatest version 5\n</tool_result>"), "");
});

test("a recent question is answered from the web with no switch turned on", async function (t) {
  const req = await serve(t, chat);
  const r = await req("/api/chat", say("Who’s thailand president now"));
  assert.equal(r.status, 200);
  assert.equal(mock.searches.length, 1);
  assert.match(block(0), /Anutin \(2026-12-14\)/);
  assert.match(block(0), /'Sources:' section/);
  await req("/api/chat", say("Who’s thailand president now"));
  assert.equal(mock.searches.length, 1, "the same question again uses what was found");
});

test("Lumina Bot's word check doesn't send a private message to a search", async function (t) {
  const req = await serve(t, chat);
  await req("/api/chat", say("my exam score was bad", { web_search: true, search_query: "my exam score was bad", search_style: "chat" }));
  assert.equal(mock.searches.length, 0);
  await req("/api/chat", say("how much is my iphone 18 worth", { web_search: true, search_query: "how much is my iphone 18 worth", search_style: "chat" }));
  assert.equal(mock.searches.length, 1);
});

test("plain chat makes no search, and web_search: false always means none", async function (t) {
  const req = await serve(t, chat);
  await req("/api/chat", say("Hello!"));
  await req("/api/chat", say("who is the ceo of openai", { web_search: false }));
  assert.equal(mock.searches.length, 0);
  assert.equal(block(0), undefined);
});

test("only the search words leave: not the account, not the rest of the chat", async function (t) {
  const req = await serve(t, chat);
  await req("/api/chat", { token: "tok-pro", body: { model: "lumina-comet", messages: [
    { role: "system", content: "SECRET-SYSTEM" }, { role: "user", content: "SECRET-EARLIER" }, { role: "assistant", content: "ok" }, { role: "user", content: "who is the pope" }
  ] } });
  assert.equal(mock.searches.length, 1);
  assert.doesNotMatch(mock.searches[0].sent, /SECRET|tok-pro|uid-/);
});

test("Lumina Bot and calls get their own wording from the server", async function (t) {
  const req = await serve(t, chat);
  await req("/api/chat", say("who is the pope", { reply: { app: "bot" } }));
  assert.match(block(0), /at most two plain links/);
  await req("/api/chat", { token: "tok-pro", body: { model: "lumina-comet", messages: [
    { role: "system", content: "You're on a voice call right now: your reply is read aloud by the phone." }, { role: "user", content: "who is the pope" }] } });
  assert.match(block(1), /No links, URLs, citations/);
});

test("when one search service refuses, the next one answers, and the busy one rests", async function () {
  mock.searchDown = ["parallel"];
  const r = await search.webSearch("a b");
  assert.deepEqual(r.map(function (x) { return [x.title, x.url, x.date, x.snippet]; }), [["First", "https://exa.example/1", "2026-12-02", "One"], ["Second", "https://exa.example/2", "", "Two"]]);
  await search.webSearch("c d");
  assert.deepEqual(mock.searches.map(function (s) { return s.service; }), ["parallel", "exa", "exa"]);
  mock.searchDown = ["parallel", "exa"];
  const w = await search.webSearch("นายก ไทย");
  assert.deepEqual(w.map(function (x) { return x.title; }), ["A - Wikipedia", "B - Wikipedia"]);
  assert.equal(mock.searches[mock.searches.length - 1].host, "th.wikipedia.org");
  mock.searchDown = ["parallel", "exa", "wikipedia"];
  assert.deepEqual(await search.webSearch("e f"), []);
});

test("the model can ask for a search itself; the call never shows, the answer follows", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function (p) {
    if (!p.tools || p.tools[0].function.name !== "web_search") return sse(ANSWER);
    return sse([{ role: "assistant", content: "" }, { reasoning_content: "hm" },
      { tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "web_search", arguments: "" } }] },
      { tool_calls: [{ index: 0, function: { arguments: "{\"query\": \"thai " } }] }, { tool_calls: [{ index: 0, function: { arguments: "pm\"}" } }] }]);
  };
  const r = await req("/api/chat", say("whats up with anutin charnvirakul", { stream: true }));
  const text = await r.text();
  assert.deepEqual(mock.searches.map(function (s) { return s.query; }), ["thai pm"]);
  assert.equal(mock.nvidiaCalls.length, 2);
  assert.equal(mock.nvidiaCalls[0].tools[0].function.name, "web_search");
  assert.match(mock.nvidiaCalls[0].messages[0].content, /You have a web_search tool/);
  assert.doesNotMatch(mock.nvidiaCalls[1].messages[0].content, /You have a web_search tool/, "not told of a tool it no longer has");
  assert.deepEqual(mock.nvidiaCalls[1].tools.map(function (x) { return x.function.name; }), ["read_page"], "one search a message; now it may open what was found");
  assert.match(block(1), /32nd prime minister/);
  assert.doesNotMatch(text, /tool_calls/);
  assert.equal(text.split("[DONE]").length, 2, "one end");
  assert.ok(text.indexOf("searching_web") < text.indexOf("search_done") && text.indexOf("search_done") < text.indexOf('"Anu"'));
  assert.ok(text.indexOf('"hm"') >= 0, "its thinking still shows");
});

test("a streamed answer without a search passes through whole", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function () { return sse(ANSWER); };
  const want = await sse(ANSWER).text();
  const r = await req("/api/chat", say("explain photosynthesis", { stream: true }));
  assert.equal(await r.text(), want);
  assert.equal(mock.nvidiaCalls.length, 1);
});

test("a model that takes no tools is asked again without, and not offered it next time", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function (p) {
    if (p.tools) return new Response(JSON.stringify({ error: "tools are not supported" }), { status: 400 });
    return sse(ANSWER);
  };
  const r = await req("/api/chat", say("explain gravity", { stream: true, model: "lumina-aurora" }));
  assert.match(await r.text(), /Anu/);
  assert.equal(mock.nvidiaCalls.length, 2);
  assert.doesNotMatch(JSON.stringify(mock.nvidiaCalls[1].messages), /tool_call/);
  await (await req("/api/chat", say("explain light", { stream: true, model: "lumina-aurora" }))).text();
  assert.equal(mock.nvidiaCalls.length, 3);
});

test("if the answer after a search fails, the person gets an error and their units back", async function (t) {
  const req = await serve(t, chat);
  const used = mock.usage.get("tok-pro") || 0;
  mock.nvidia = function (p) {
    if (!p.tools) return new Response("{}", { status: 500 });
    return sse([{ tool_calls: [{ index: 0, id: "c", type: "function", function: { name: "web_search", arguments: "{\"query\":\"x y\"}" } }] }]);
  };
  const r = await req("/api/chat", say("whats zorbo", { stream: true }));
  assert.match(await r.text(), /upstream_error/);
  assert.equal(mock.usage.get("tok-pro") || 0, used);
});

test("apps that bring their own tools, and the Code agent, keep just those", async function (t) {
  const req = await serve(t, chat);
  const tool = { type: "function", function: { name: "make_file", description: "", parameters: { type: "object", properties: {} } } };
  await req("/api/chat", say("hello there", { stream: true, chat_tools: true, tools: [tool] }));
  await req("/api/chat", say("hello there", { stream: true, agent: true, model: "lumina-code" }));
  assert.deepEqual(mock.nvidiaCalls[0].tools.map(function (x) { return x.function.name; }), ["make_file"]);
  assert.equal(mock.nvidiaCalls[1].tools, undefined);
  await req("/api/chat", { token: "tok-pro", body: { model: "lumina-comet", chat_tools: true, tools: [tool], messages: [
    { role: "user", content: "who is the pope" }, { role: "assistant", content: "", tool_calls: [{ id: "a", type: "function", function: { name: "make_file", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "a", content: "ok" }] } });
  assert.equal(mock.searches.length, 0, "the app's next step doesn't search again");
});
