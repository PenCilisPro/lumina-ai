/* Questions before a job and the checklist of a long one: js/jobs.js (reading
   them, test/jobs.json has the examples the iPhone apps are checked with too),
   server/jobs.js (deciding), and server/shared.js (the whole way). */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const J = require("../js/jobs.js");
const S = require("../server/jobs.js");
const H = require("./helpers.js");
const data = require("./jobs.json");

const pairs = function (steps) { return steps && steps.map(function (x) { return [x.title, x.state]; }); };

data.read.forEach(function (x) {
  test("reads: " + x.name, function () {
    const r = J.read(x.raw, { live: x.live, broken: x.broken });
    assert.deepEqual([r.text, r.ask, r.asking, pairs(r.steps), J.plain(x.raw)], [x.text, x.ask, x.asking, x.steps, x.plain]);
  });
});

test("nothing of a block ever shows while it arrives", function () {
  ["questions", "finished"].forEach(function (name) {
    const raw = data.read.find(function (x) { return x.name === name; }).raw;
    let done = 0;
    for (let n = 1; n <= raw.length; n++) {
      const r = J.read(raw.slice(0, n), { live: true });
      assert.doesNotMatch(r.text, /`|\[\[|^Q:|\n- /, JSON.stringify(raw.slice(0, n).slice(-30)));
      const now = J.left(r.steps).length, ticks = r.steps ? r.steps.length - now : 0;
      assert.ok(ticks >= done, "a tick never goes away");
      done = ticks;
    }
  });
});

test("keep going keeps the ticks of the replies before it", function () {
  data.earlier.forEach(function (x) {
    assert.deepEqual(pairs(J.withEarlier(x.steps.map(function (y) { return { title: y[0], state: y[1] }; }), x.before)), x.result);
  });
  /* another job's list is left alone */
  const s = [{ title: "Buy paint", state: "now" }, { title: "Paint", state: "todo" }];
  assert.deepEqual(J.withEarlier(s, data.earlier[0].before), s);
});

test("answers become one message, and questions survive being written and read again", function () {
  data.answers.forEach(function (x) { assert.equal(J.answers(J.read(x.raw).ask, x.picks), x.result); });
  const q = J.questions(data.read[2].raw.split("```ask")[1]);
  assert.deepEqual(J.read(J.write("Hi.", q)).ask, q);
});

test("Lumina Code: a tick needs something that ran and worked", function () {
  const l = J.list(), three = function (a, b, c) { return [["Look", a], ["Fix", b], ["Test", c]].map(function (x) { return { title: x[0], status: x[1] }; }); };
  assert.match(l.set([{ title: "only one" }]), /^Error/);
  l.set(three("now", "todo", "todo"));
  assert.match(l.set(three("done", "now", "todo")), /Not ticked: Look/);
  l.ran(true);
  l.set(three("done", "now", "todo"));
  assert.deepEqual(pairs(l.steps()), [["Look", "done"], ["Fix", "now"], ["Test", "todo"]]);
  l.ran(true);
  l.set(three("todo", "done", "now"));                     /* a tick isn't taken back either */
  l.ran(false);
  assert.match(l.set(three("done", "done", "done")), /except a call that failed/);
  l.end(true);
  assert.deepEqual(pairs(l.steps()), [["Look", "done"], ["Fix", "done"], ["Test", "todo"]]);
  /* one call can't tick two steps */
  const m = J.list(); m.set(three("now", "todo", "todo")); m.ran(true);
  assert.match(m.set(three("done", "done", "todo")), /Not ticked: Fix/);
});

/* ---------------- deciding ---------------- */

const user = function (t) { return { role: "user", content: t }; }, bot = function (t) { return { role: "assistant", content: t }; };
const ASK = "ASK Happy to.\nQ: How long?\n- Two days\n- A week\nQ: What for? (pick any)\n- Food\n- Other\n- Nature", STEPS = "STEPS\n- Where to stay\n- Day one\n- Day two";

test("only what sounds like a job waits for the deciding call", function () {
  const yes = ["plan a trip to Japan", "make me a website", "ช่วยวางแผนอ่านหนังสือสอบหน่อย", "Schreib mir einen Plan für die Woche", "帮我写一个故事", "interview me first"];
  const no = ["hi", "thanks!", "why is the sky blue", "เหนื่อยจังวันนี้", "what does photosynthesis mean"];
  yes.forEach(function (x) { assert.ok(S._soundsLikeJob(S._turn([user(x)])), x); });
  no.forEach(function (x) { assert.ok(!S._soundsLikeJob(S._turn([user(x)])), x); });
});

test("never asks twice in a row, or when told not to", function () {
  const raw = S._readDecision(ASK, S._turn([user("plan a trip")])).text;
  assert.deepEqual(J.read(raw).ask.map(function (x) { return x.options.length; }), [2, 2]);
  assert.equal(S._readDecision(ASK, S._turn([user("plan a trip"), bot(raw), user("How long? → A week")])).kind, "answer");
  ["plan a trip, no questions please", "plan a trip, just do it", "วางแผนทริปให้หน่อย ไม่ต้องถาม", "plan a trip. surprise me"].forEach(function (x) {
    assert.equal(S._readDecision(ASK, S._turn([user(x)])).kind, "answer", x);
    assert.equal(S._readDecision(STEPS, S._turn([user(x)])).kind, "steps", x);
  });
});

test("a muddled decision is an ordinary answer", function () {
  const t = S._turn([user("plan a trip")]);
  ["", "I think you should ASK", "ASK Sure!", "ASK Sure!\nQ: Which?\n- only one", "STEPS\n- one", "ANSWER", "Here is the plan: …"].forEach(function (x) { assert.equal(S._readDecision(x, t).kind, "answer", x); });
  assert.equal(S._readDecision("**STEPS**\n1. A b\n2. C d\n3. E f", t).steps.length, 3);
  assert.equal(S._readDecision("<think>hm</think>\n" + STEPS, t).kind, "steps");
});

/* ---------------- the whole way ---------------- */

function setup(t, decide, answer) {
  const env = H.load({ LUMINA_SEARCH: "0" });
  env.mock.nvidia = function (p) {
    if (/You decide how their assistant/.test(JSON.stringify(p.messages[0]))) return typeof decide === "string" ? H.json(200, { choices: [{ message: { role: "assistant", content: decide } }] }) : decide();
    const text = answer || "[[step 1]]\nwork";
    return p.stream ? new Response("data: " + JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] }) + "\n\ndata: [DONE]\n\n", { status: 200, headers: { "Content-Type": "text/event-stream" } })
      : H.json(200, { choices: [{ message: { role: "assistant", content: text } }] });
  };
  return H.serve(t, env.handler("chat.js")).then(function (request) {
    return { calls: env.mock.nvidiaCalls, ask: async function (body) {
      const r = await request("/api/chat", { token: "tok-max", body: Object.assign({ model: "lumina-comet", stream: true, max_tokens: 4096 }, body) }), raw = await r.text();
      assert.equal(r.status, 200, raw);
      return raw.split("\n").filter(function (l) { return /^data: \{/.test(l); }).map(function (l) { const j = JSON.parse(l.slice(6)); return (j.choices && j.choices[0].delta && j.choices[0].delta.content) || ""; }).join("");
    } };
  });
}

test("questions are the whole reply, and the answering model isn't called", async function (t) {
  const s = await setup(t, ASK);
  const got = await s.ask({ jobs: true, messages: [user("plan me a trip")] });
  assert.equal(J.read(got).ask.length, 2);
  assert.equal(s.calls.length, 1);
});

test("a long job: the server writes the list, the model does the parts", async function (t) {
  const s = await setup(t, STEPS);
  const got = await s.ask({ jobs: true, messages: [user("old"), bot("```steps\n- a b\n- c d\n```\n\n[[step 1]]\nold work\n\n[[step 2]]\nmore"), user("plan two days in Tokyo")] });
  assert.match(got, /^```steps\n- Where to stay\n- Day one\n- Day two\n```\n\n\[\[step 1\]\]/);
  const p = s.calls[1];
  assert.match(p.messages[0].content, /THIS REPLY HAS A CHECKLIST[\s\S]*2\. Day one/);
  assert.equal(p.max_tokens, 8192);
  assert.doesNotMatch(JSON.stringify(p.messages.slice(1)), /\[\[step|```steps/);
});

test("a checklist is done by the larger model first, other replies as before", async function (t) {
  const s = await setup(t, STEPS);
  await s.ask({ model: "lumina-flash", jobs: true, messages: [user("plan two days in Tokyo")] });
  assert.match(s.calls[1].model, /super/);
  s.calls.length = 0;
  await s.ask({ model: "lumina-flash", jobs: true, messages: [user("hi")] });
  assert.match(s.calls[0].model, /lightning/);
});

test("Keep going asks nobody and does only what is left", async function (t) {
  const s = await setup(t, ASK);
  const got = await s.ask({ jobs: { steps: ["Where to stay", "Day one", "Day two"], left: [2, 3] }, messages: [user("plan it"), bot("…"), user("Keep going")] });
  assert.equal(s.calls.length, 1);
  assert.match(got, /^```steps\n- Where to stay/);
  assert.match(s.calls[0].messages[0].content, /Do only what is left now: 2\. Day one; 3\. Day two/);
  assert.match(s.calls[0].messages[0].content, /Start your reply with \[\[step 2\]\]/);
});

test("older apps, tools, calls that aren't streamed and small talk are as before", async function (t) {
  const s = await setup(t, ASK, "fine");
  for (const b of [{ messages: [user("plan me a trip")] }, { jobs: true, stream: false, messages: [user("plan me a trip")] }, { jobs: true, agent: true, messages: [user("plan me a trip")] }, { jobs: true, messages: [user("hi")] }]) {
    s.calls.length = 0;
    await s.ask(b);
    assert.equal(s.calls.length, 1, JSON.stringify(b));
    assert.doesNotMatch(JSON.stringify(s.calls[0].messages), /CHECKLIST/);
  }
});

test("when the deciding call fails, it just answers", async function (t) {
  const s = await setup(t, function () { return H.json(500, { error: "down" }); }, "Here you go.");
  assert.equal(await s.ask({ jobs: true, messages: [user("plan me a trip")] }), "Here you go.");
});

test("a reply the server carries on keeps its list and isn't asked about again", async function () {
  const on = "Carry on.", begun = bot("```steps\n- A b\n- C d\n- E f\n```\n\n[[step 1]]\nwork");
  let called = 0;
  const r = await S.start({ jobs: true, carryOn: on, messages: [user("plan it"), begun, user(on)], call: async function () { called++; return ASK; } });
  assert.equal(called, 0);
  assert.equal(r.lead, "");
  assert.match(r.prompt, /already started/);
  assert.deepEqual(S.forgetBlocks([begun], true), [begun]);
  assert.doesNotMatch(S.forgetBlocks([begun], false)[0].content, /```|\[\[/);
});

test("questions come in the language they wrote in, or not at all", async function () {
  const said = [{ role: "user", content: "ช่วยวางแผนงานวันเกิดให้หน่อย" }];
  const thai = "ASK ได้เลย ขอถามสั้นๆ ก่อน\nQ: จัดที่ไหน\n- ที่บ้าน\n- ร้านอาหาร";
  const english = "ASK Happy to.\nQ: Where is it?\n- At home\n- A restaurant";
  async function go(answers, messages) {
    const calls = [];
    const r = await S.start({ jobs: true, messages: messages || said, call: async function (m) { calls.push(m); return answers[calls.length - 1]; } });
    return { r: r, calls: calls };
  }
  let x = await go([thai]);
  assert.match(x.calls[0][1].content, /and the steps in Thai\./);
  assert.equal(x.calls.length, 1);
  assert.match(x.r.ask, /จัดที่ไหน/);
  x = await go([english, thai]);                     /* asked in English: once more, in Thai */
  assert.equal(x.calls.length, 2);
  assert.match(x.calls[1][3].content, /in Thai\.$/);
  assert.match(x.r.ask, /จัดที่ไหน/);
  x = await go([english, english]);                  /* still English: a normal reply instead */
  assert.equal(x.r, null);
  x = await go(["ANSWER"]);
  assert.deepEqual([x.calls.length, x.r], [1, null]);
  x = await go([english], [{ role: "user", content: "help me plan a birthday party" }]);
  assert.equal(x.calls.length, 1);
  assert.match(x.r.ask, /Where is it/);
  assert.deepEqual(["ทำ website ให้หน่อย", "京都旅行計画作って", "帮我写一份计划", "여행 계획 짜줘", "plan a trip", "1 + 1", ""].map(function (t) { return (S._language(t) || {}).name; }),
    ["Thai", "Japanese", "Chinese", "Korean", undefined, undefined, undefined]);
});
