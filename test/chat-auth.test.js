/* POST /api/chat and GET /api/usage: who may call, on which plan, how much. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { load, serve } = require("./helpers");

const env = load();
const { mock, plans } = env;
const chat = env.handler("chat.js");
const usage = env.handler("usage.js");
const health = env.handler("usage.js");    /* /api/health is rewritten to it */

const MSG = [{ role: "user", content: "hi" }];

test("chat only answers POST", async function (t) {
  const req = await serve(t, chat);
  const r = await req("/api/chat", { method: "GET" });
  assert.equal(r.status, 404);
  assert.match((await r.json()).error.message, /POST/);
});

test("a body that isn't JSON is a 400", async function (t) {
  const req = await serve(t, chat);
  const r = await req("/api/chat", { token: "tok-pro-badjson", raw: "{not json" });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error.message, "Invalid JSON body");
  assert.equal(mock.nvidiaCalls.length, 0);
});

test("no token: 401 sign_in, NVIDIA never called", async function (t) {
  const req = await serve(t, chat);
  const before = mock.nvidiaCalls.length;
  const r = await req("/api/chat", { body: { model: "lumina-comet", messages: MSG } });
  assert.equal(r.status, 401);
  assert.equal((await r.json()).error.code, "sign_in");
  assert.equal(mock.nvidiaCalls.length, before);
});

test("a token Supabase rejects: 401 sign_in", async function (t) {
  const req = await serve(t, chat);
  const r = await req("/api/chat", { token: "forged", body: { model: "lumina-comet", messages: MSG } });
  assert.equal(r.status, 401);
  const body = await r.json();
  assert.equal(body.error.code, "sign_in");
  assert.match(body.error.message, /expired/);
});

test("an unknown model is a 400 before any usage is spent", async function (t) {
  const req = await serve(t, chat);
  const r = await req("/api/chat", { token: "tok-pro-unknown", body: { model: "gpt-9", messages: MSG } });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error.code, "bad_model");
  assert.equal(mock.rpcCalls.filter(function (c) { return c.token === "tok-pro-unknown"; }).length, 0);
});

test("free plan asking for a Pro model: 403 plan_required naming Pro", async function (t) {
  const req = await serve(t, chat);
  for (const model of ["lumina-aurora", "lumina-eclipse", "lumina-code", "lumina-guard"]) {
    const r = await req("/api/chat", { token: "tok-free-gate", body: { model: model, messages: MSG } });
    assert.equal(r.status, 403, model);
    const body = await r.json();
    assert.equal(body.error.code, "plan_required");
    assert.equal(body.error.plan, "pro");
  }
  assert.equal(mock.rpcCalls.filter(function (c) { return c.token === "tok-free-gate"; }).length, 0, "a refused model spends nothing");
});

test("a plan Supabase doesn't know is treated as free", async function (t) {
  const req = await serve(t, chat);
  const r = await req("/api/chat", { token: "tok-weird", body: { model: "lumina-eclipse", messages: MSG } });
  assert.equal(r.status, 403);
});

test("free plan on Flash goes through and spends Flash's cost", async function (t) {
  const req = await serve(t, chat);
  const r = await req("/api/chat", { token: "tok-free-ok", body: { model: "lumina-flash", messages: MSG } });
  assert.equal(r.status, 200);
  const hits = mock.rpcCalls.filter(function (c) { return c.token === "tok-free-ok"; });
  assert.deepEqual(hits.map(function (h) { return [h.fn, h.args.cost]; }), [["lumina_usage_reserve", plans.costOf("lumina-flash")]]);
});

test("free plan on Comet: 403 plan_required naming Pro, nothing spent", async function (t) {
  const req = await serve(t, chat);
  const r = await req("/api/chat", { token: "tok-free-comet", body: { model: "lumina-comet", messages: MSG } });
  assert.equal(r.status, 403);
  const body = await r.json();
  assert.equal(body.error.code, "plan_required");
  assert.equal(body.error.plan, "pro");
  assert.equal(mock.rpcCalls.filter(function (c) { return c.token === "tok-free-comet"; }).length, 0);
});

test("the daily limit: the last message may overshoot, the next one is a 429", async function (t) {
  const req = await serve(t, chat);
  const tok = "tok-pro-limit";
  const limit = plans.PLANS.pro.daily;
  mock.usage.set(tok, limit - 1);         /* 1 unit left */
  let r = await req("/api/chat", { token: tok, body: { model: "lumina-comet", messages: MSG } });
  assert.equal(r.status, 200, "a Comet message (2 units) is allowed with 1 unit left");
  await r.text();
  const calls = mock.nvidiaCalls.length;
  r = await req("/api/chat", { token: tok, body: { model: "lumina-flash", messages: MSG } });
  assert.equal(r.status, 429);
  const body = await r.json();
  assert.equal(body.error.code, "usage_limit");
  assert.equal(body.error.limit, limit);
  assert.equal(body.error.plan, "pro");
  assert.equal(body.error.resetsAt, plans.nextReset());
  assert.equal(mock.nvidiaCalls.length, calls, "NVIDIA is not called once the limit is reached");
});

test("each plan's own budget is enforced", async function (t) {
  const req = await serve(t, chat);
  for (const p of ["pro", "max", "ultra"]) {
    const tok = "tok-" + p + "-budget";
    mock.usage.set(tok, plans.PLANS[p].daily);
    const r = await req("/api/chat", { token: tok, body: { model: "lumina-flash", messages: MSG } });
    assert.equal(r.status, 429, p);
    assert.equal((await r.json()).error.limit, plans.PLANS[p].daily);
  }
});

test("missing NVIDIA key: 500 before touching Supabase", async function (t) {
  const req = await serve(t, chat);
  const key = process.env.NVIDIA_API_KEY;
  delete process.env.NVIDIA_API_KEY;
  t.after(function () { process.env.NVIDIA_API_KEY = key; });
  const users = mock.userCalls;
  const r = await req("/api/chat", { token: "tok-pro-nokey", body: { model: "lumina-comet", messages: MSG } });
  assert.equal(r.status, 500);
  assert.match((await r.json()).error.message, /NVIDIA_API_KEY/);
  assert.equal(mock.userCalls, users);
});

test("usage report: plan, units used and limit", async function (t) {
  const req = await serve(t, usage);
  mock.usage.set("tok-max-report", 123);
  const r = await req("/api/usage", { method: "GET", token: "tok-max-report" });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const body = await r.json();
  assert.equal(body.plan, "max");
  assert.equal(body.used, 123);
  assert.equal(body.limit, plans.PLANS.max.daily);
  assert.equal(body.local, false);
  assert.equal(body.resetsAt, plans.nextReset());
});

test("usage report needs a sign-in and only answers GET", async function (t) {
  const req = await serve(t, usage);
  assert.equal((await req("/api/usage", { method: "GET" })).status, 401);
  assert.equal((await req("/api/usage", { method: "POST", token: "tok-pro" })).status, 404);
});

test("health is public and says nothing but up", async function (t) {
  const req = await serve(t, health);
  const r = await req("/api/health", { method: "GET" });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, keyConfigured: true });
});

test("usage SQL not installed: chat still works, untracked", async function (t) {
  const req = await serve(t, chat);
  mock.rpcMissing = true;
  t.after(function () { mock.rpcMissing = false; });
  const r = await req("/api/chat", { token: "tok-pro-norpc", body: { model: "lumina-comet", messages: MSG } });
  assert.equal(r.status, 200);
  /* the refundable spend fails, then the weighted one, then the old one-per-message call */
  const fns = mock.rpcCalls.filter(function (c) { return c.token === "tok-pro-norpc"; });
  assert.deepEqual(fns.map(function (c) { return [c.fn, c.args.cost]; }),
    [["lumina_usage_reserve", 2], ["lumina_usage_hit", 2], ["lumina_usage_hit", undefined]]);
});

test("Supabase answers once per token per minute (cache)", async function (t) {
  const req = await serve(t, chat);
  const before = mock.userCalls;
  await (await req("/api/chat", { token: "tok-pro-cache", body: { model: "lumina-comet", messages: MSG } })).text();
  await (await req("/api/chat", { token: "tok-pro-cache", body: { model: "lumina-comet", messages: MSG } })).text();
  assert.equal(mock.userCalls - before, 1);
});
