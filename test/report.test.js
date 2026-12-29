/* POST /api/report: reported replies go to lumina_reports with the
   caller's own token. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { load, serve } = require("./helpers");

const env = load();
const { mock } = env;
const report = env.handler("report.js");

const GOOD = {
  reason: "harmful",
  message: "A reply that shouldn't have been sent.",
  note: "It made up a fact",
  model: "lumina-flash",
  companion: "Lumi",
  context: [{ role: "user", text: "hi" }, { role: "assistant", text: "hello" }, { role: "system", text: "x" }]
};

test("report only answers POST", async function (t) {
  const req = await serve(t, report);
  const r = await req("/api/report", { method: "GET", token: "tok-free" });
  assert.equal(r.status, 404);
});

test("no token: 401 and nothing stored", async function (t) {
  const req = await serve(t, report);
  const before = mock.reports.length;
  const r = await req("/api/report", { body: GOOD });
  assert.equal(r.status, 401);
  assert.equal((await r.json()).error.code, "sign_in");
  assert.equal(mock.reports.length, before);
});

test("a free user's report is stored with their own token", async function (t) {
  const req = await serve(t, report);
  const r = await req("/api/report", { token: "tok-free-report", body: GOOD });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true });
  const saved = mock.reports[mock.reports.length - 1];
  assert.equal(saved.token, "tok-free-report");
  assert.equal(saved.apikey, "anon-test-key");
  assert.equal(saved.row.user_id, "uid-tok-free-report");
  assert.equal(saved.row.reason, "harmful");
  assert.equal(saved.row.app, "bot");
  assert.equal(saved.row.companion, "Lumi");
  assert.equal(saved.row.message, GOOD.message);
  /* a "system" role is stored as user; nothing else is invented */
  assert.deepEqual(saved.row.context.map(function (m) { return m.role; }), ["user", "assistant", "user"]);
  assert.equal(saved.row.status, undefined);
});

test("an unknown reason or an empty message is a 400", async function (t) {
  const req = await serve(t, report);
  let r = await req("/api/report", { token: "tok-pro", body: Object.assign({}, GOOD, { reason: "spam" }) });
  assert.equal(r.status, 400);
  r = await req("/api/report", { token: "tok-pro", body: Object.assign({}, GOOD, { message: "   " }) });
  assert.equal(r.status, 400);
});

test("long fields are cut and context keeps the last six", async function (t) {
  const req = await serve(t, report);
  const ctx = [];
  for (let i = 0; i < 10; i++) ctx.push({ role: "user", text: "m" + i });
  const r = await req("/api/report", { token: "tok-pro-long", body: Object.assign({}, GOOD, {
    message: "x".repeat(9000), note: "n".repeat(2000), context: ctx
  }) });
  assert.equal(r.status, 200);
  const row = mock.reports[mock.reports.length - 1].row;
  assert.equal(row.message.length, 8000);
  assert.equal(row.note.length, 1000);
  assert.deepEqual(row.context.map(function (m) { return m.text; }), ["m4", "m5", "m6", "m7", "m8", "m9"]);
});

test("before the migration runs: 503 reports_off", async function (t) {
  const req = await serve(t, report);
  mock.reportsMissing = true;
  t.after(function () { mock.reportsMissing = false; });
  const r = await req("/api/report", { token: "tok-pro", body: GOOD });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error.code, "reports_off");
});
