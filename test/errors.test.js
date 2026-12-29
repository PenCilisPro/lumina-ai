/* Error tracking: server reports, the browser/desktop script, and
   what never leaves (chat text, emails, tokens). */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { load, serve, json, SUPA_URL } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const env = load();
const { mock, shared } = env;
const chat = env.handler("chat.js");
const DEFAULT_NVIDIA = mock.nvidia;
const SECRET = "my secret wedding plan for Ada";

/* Catches every POST to lumina_errors; the rest goes to the usual mock. */
const rows = [];
const base = globalThis.fetch;
globalThis.fetch = async function (input, init) {
  const url = String(typeof input === "string" ? input : input.url);
  if (url === SUPA_URL + "/rest/v1/lumina_errors") {
    rows.push({ headers: new Headers(init.headers), body: JSON.parse(init.body), raw: init.body });
    return new Response(null, { status: 201 });
  }
  return base(input, init);
};

test.afterEach(function () { mock.nvidia = DEFAULT_NVIDIA; rows.length = 0; });

let n = 0;
function token() { return "tok-pro-errors-" + (++n); }
async function send(req, tok, model) {
  const r = await req("/api/chat", { token: tok, body: { model: model || "lumina-comet", messages: [{ role: "user", content: SECRET }] } });
  return { status: r.status, text: await r.text() };
}

test("scrubText hides emails, tokens, keys, long numbers and query strings", function () {
  const s = require(path.join(ROOT, "server", "errors.js")).scrubText;
  const out = s("ada@example.com Bearer abc.def nvapi-XYZ123 eyJhbGciOiJ.eyJzdWIi.sig 12345678 https://x.dev/p?token=abc#h");
  assert.doesNotMatch(out, /ada@example\.com|abc\.def|XYZ123|eyJ|12345678|token=abc/);
  assert.match(out, /\[email\]/);
  assert.match(out, /https:\/\/x\.dev\/p/);
  assert.equal(s("x".repeat(500)).length, 300);
});

test("the reporter sends one row with the user's token, and repeats once a minute", async function () {
  const errors = require(path.join(ROOT, "server", "errors.js"));
  const report = errors.createReporter({ url: SUPA_URL, anon: "anon-test-key" });
  await report(new TypeError("boom for ada@example.com"), "api/test", { token: "user-tok" });
  await report(new TypeError("boom for ada@example.com"), "api/test", { token: "user-tok" });
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.headers.get("apikey"), "anon-test-key");
  assert.equal(r.headers.get("authorization"), "Bearer user-tok");
  assert.equal(r.body.source, "server");
  assert.equal(r.body.kind, "TypeError");
  assert.equal(r.body.place, "api/test");
  assert.equal(r.body.message, "boom for [email]");
});

test("without Supabase settings nothing is sent", async function () {
  const errors = require(path.join(ROOT, "server", "errors.js"));
  await errors.createReporter(null)(new Error("x"), "api/test");
  assert.equal(rows.length, 0);
});

test("a missing table (migration not run) never breaks the caller", async function () {
  const errors = require(path.join(ROOT, "server", "errors.js"));
  const saved = globalThis.fetch;
  globalThis.fetch = async function () { return json(404, { code: "PGRST205" }); };
  try {
    await assert.doesNotReject(errors.createReporter({ url: SUPA_URL, anon: "k" })(new Error("x"), "api/test"));
  } finally { globalThis.fetch = saved; }
});

test("NVIDIA 503 on every model is logged with the status, never the chat text", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function () { return json(503, { error: "overloaded" }); };
  const r = await send(req, token());
  assert.ok(r.status >= 500);
  const failed = rows.filter(function (x) { return x.body.kind === "UpstreamError"; });
  assert.equal(failed.length, 1, JSON.stringify(rows.map(function (x) { return x.body; })));
  assert.match(failed[0].body.message, /503/);
  assert.match(failed[0].body.place, /^chat/);
  rows.forEach(function (x) { assert.ok(!x.raw.includes("wedding"), "chat text leaked: " + x.raw); });
});

test("an NVIDIA network failure is logged as unreachable", async function (t) {
  const req = await serve(t, chat);
  mock.nvidia = function () { throw new TypeError("fetch failed"); };
  await send(req, token());
  assert.ok(rows.some(function (x) { return x.body.kind === "UpstreamUnreachable"; }),
    JSON.stringify(rows.map(function (x) { return x.body; })));
});

test("a normal reply logs nothing", async function (t) {
  const req = await serve(t, chat);
  const r = await send(req, token());
  assert.equal(r.status, 200);
  assert.equal(rows.length, 0);
});

test("js/errors.js reports page errors and failed replies, scrubbed, once each", function () {
  const posts = [];
  const listeners = {};
  const store = { "sb-ifluozcvuwlmhrljyfte-auth-token": JSON.stringify({ access_token: "user-jwt" }) };
  const ctx = vm.createContext({
    LM: { supabaseConfig: { url: "https://ifluozcvuwlmhrljyfte.supabase.co", anonKey: "anon" }, config: { version: "3.7.0" } },
    addEventListener: function (k, f) { listeners[k] = f; },
    navigator: { userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/130 LuminaDesktop/3.6.200" },
    location: { href: "https://lumina.app/index.html?code=secret#access_token=x", origin: "https://lumina.app", pathname: "/index.html" },
    localStorage: { getItem: function (k) { return store[k] || null; } },
    URL: URL,
    fetch: function (url, init) { posts.push({ url: url, init: init }); return Promise.resolve({ ok: true }); }
  });
  ctx.window = ctx; /* in a browser the global object is window */
  const window = ctx;
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js", "errors.js"), "utf8"), ctx);
  const LM = window.LM;

  listeners.error({ target: window, error: new TypeError("x is undefined for ada@example.com"), filename: "https://lumina.app/js/app.js?v=2", lineno: 10, colno: 4 });
  listeners.error({ target: window, error: new TypeError("x is undefined for ada@example.com"), filename: "https://lumina.app/js/app.js?v=2", lineno: 10, colno: 4 });
  listeners.error({ target: window, message: "Script error.", filename: "" });
  LM.reportFailure("ReplyFailed", "HTTP 503 (upstream_error)", "chat lumina-comet");

  assert.equal(posts.length, 2);
  const a = JSON.parse(posts[0].init.body);
  assert.equal(posts[0].url, "https://ifluozcvuwlmhrljyfte.supabase.co/rest/v1/lumina_errors");
  assert.equal(posts[0].init.headers.Authorization, "Bearer user-jwt");
  assert.equal(a.source, "desktop");
  assert.equal(a.version, "3.6.200");
  assert.equal(a.page, "/index.html");
  assert.equal(a.place, "js/app.js:10:4");
  assert.equal(a.message, "x is undefined for [email]");
  const b = JSON.parse(posts[1].init.body);
  assert.equal(b.kind, "ReplyFailed");
  assert.equal(b.source, "desktop");
  assert.ok(!posts.some(function (p) { return /secret|access_token/.test(p.init.body); }));
});

test("the owner page and the error script are served and cached for offline", function () {
  const server = fs.readFileSync(path.join(ROOT, "server", "server.js"), "utf8");
  const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  ["/errors.html", "/js/errors.js", "/js/errors-page.js", "/css/errors.css"].forEach(function (p) {
    assert.ok(server.includes('"' + p + '"'), p + " in STATIC_ROUTES");
    assert.ok(fs.existsSync(path.join(ROOT, p)), p + " exists");
  });
  assert.ok(sw.includes('"/js/errors.js"'));
  ["index.html", "settings.html", "login.html"].forEach(function (page) {
    const html = fs.readFileSync(path.join(ROOT, page), "utf8");
    const first = html.indexOf("<script src=");
    assert.ok(first >= 0 && html.indexOf('<script src="js/errors.js"></script>') === first, page + " loads js/errors.js first");
  });
});
