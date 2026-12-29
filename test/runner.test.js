/* The VM runner (runner/): sign-in, allowlist, limits, the risk names the
   apps' permission settings rely on, and the workspace fence of the file
   tools. No Docker and no network: Supabase and the sandbox are faked.
   test/runner-docker.test.js runs the real containers when Docker is there. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const RUNNER = path.join(__dirname, "..", "runner");
const { createAuth, parseAllow } = require(path.join(RUNNER, "lib", "auth.js"));
const { createLimiter, createGate } = require(path.join(RUNNER, "lib", "limits.js"));
const { createRunner, describe, configFromEnv } = require(path.join(RUNNER, "server.js"));

const TOKEN = "tok-owner-" + "x".repeat(24);
const OTHER = "tok-other-" + "x".repeat(24);

function fakeSupabase(users) {
  const calls = [];
  const fetch = async function (url, init) {
    calls.push(url);
    const tok = String(init.headers.Authorization).replace(/^Bearer /, "");
    const u = users[tok];
    return u ? new Response(JSON.stringify(u), { status: 200 }) : new Response("{}", { status: 401 });
  };
  return { fetch: fetch, calls: calls };
}

/* ---------------- auth ---------------- */

test("allowlist: empty means nobody, even with a valid token", async function () {
  const sb = fakeSupabase({ [TOKEN]: { id: "u1", email: "me@x.com", email_confirmed_at: "2026-01-01" } });
  const a = createAuth({ supabaseUrl: "https://s.test", supabaseAnonKey: "anon", allow: "", fetch: sb.fetch });
  const r = await a.check("Bearer " + TOKEN);
  assert.equal(r.status, 403);
  assert.equal(sb.calls.length, 0, "no Supabase call when nobody can get in");
});

test("allowlist: user id or confirmed email; unconfirmed email is refused", async function () {
  const sb = fakeSupabase({
    [TOKEN]: { id: "u1", email: "Me@X.com", email_confirmed_at: "2026-01-01" },
    [OTHER]: { id: "u2", email: "me2@x.com" }
  });
  const byEmail = createAuth({ supabaseUrl: "https://s.test", supabaseAnonKey: "anon", allow: "me@x.com, me2@x.com", fetch: sb.fetch });
  assert.equal((await byEmail.check("Bearer " + TOKEN)).status, 200);
  assert.equal((await byEmail.check("Bearer " + OTHER)).status, 403, "email not confirmed");
  const byId = createAuth({ supabaseUrl: "https://s.test", supabaseAnonKey: "anon", allow: "u2", fetch: sb.fetch });
  assert.equal((await byId.check("Bearer " + OTHER)).status, 200);
  assert.equal((await byId.check("Bearer " + TOKEN)).status, 403);
});

test("auth: missing, malformed and expired tokens are 401; results are cached", async function () {
  const sb = fakeSupabase({ [TOKEN]: { id: "u1" } });
  const a = createAuth({ supabaseUrl: "https://s.test/", supabaseAnonKey: "anon", allow: "u1", fetch: sb.fetch });
  assert.equal((await a.check(undefined)).status, 401);
  assert.equal((await a.check("Basic abc")).status, 401);
  assert.equal((await a.check("Bearer short")).status, 401);
  assert.equal((await a.check("Bearer " + OTHER)).status, 401);
  await a.check("Bearer " + TOKEN);
  await a.check("Bearer " + TOKEN);
  assert.equal(sb.calls.filter(function (u) { return u === "https://s.test/auth/v1/user"; }).length, 2, "one for OTHER, one for TOKEN");
});

test("auth: not configured is a 500, not an open door", async function () {
  const a = createAuth({ supabaseUrl: "", supabaseAnonKey: "", allow: "u1" });
  assert.equal((await a.check("Bearer " + TOKEN)).status, 500);
});

test("parseAllow splits on commas and spaces and lowercases", function () {
  assert.deepEqual(parseAllow(" A@b.com,u-1  c@D.com "), ["a@b.com", "u-1", "c@d.com"]);
});

/* ---------------- limits ---------------- */

test("limiter: fixed window per key", function () {
  const l = createLimiter(2, 1000);
  assert.ok(l.take("a", 0)); assert.ok(l.take("a", 10)); assert.ok(!l.take("a", 20));
  assert.ok(l.over("a", 30));
  assert.ok(l.take("b", 20), "other keys unaffected");
  assert.ok(l.take("a", 1001), "window resets");
});

test("gate: caps work at once per key", function () {
  const g = createGate(1);
  assert.ok(g.enter("u")); assert.ok(!g.enter("u")); g.leave("u"); assert.ok(g.enter("u"));
});

/* ---------------- the HTTP API ---------------- */

function fakeSandbox() {
  const s = {
    calls: [],
    hold: null,     /* a promise bash waits on */
    file: async function (uid, call) { s.calls.push(["file", uid, call.name]); return { ok: true, output: "ran " + call.name }; },
    exec: async function (uid, id, command, timeout, cwd) {
      s.calls.push(["exec", uid, id, command, timeout, cwd]);
      if (s.hold) await s.hold;
      return { ok: true, exitCode: 0, output: "out", summary: "Done" };
    },
    cancel: async function (id) { s.calls.push(["cancel", id]); return true; },
    reset: async function (uid) { s.calls.push(["reset", uid]); },
    reap: async function () { return []; }
  };
  return s;
}

async function start(over) {
  const cfg = Object.assign(configFromEnv({}), { origins: "https://app.test", ratePerMinute: 50, concurrency: 1 }, over || {});
  const sb = fakeSupabase({ [TOKEN]: { id: "owner" }, [OTHER]: { id: "stranger" } });
  const auth = createAuth({ supabaseUrl: "https://s.test", supabaseAnonKey: "anon", allow: "owner", fetch: sb.fetch });
  const sandbox = fakeSandbox();
  const r = createRunner(cfg, { auth: auth, sandbox: sandbox });
  await new Promise(function (ok) { r.server.listen(0, "127.0.0.1", ok); });
  const base = "http://127.0.0.1:" + r.server.address().port;
  function call(p, opts) {
    opts = opts || {};
    const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    if (opts.token !== null) headers.Authorization = "Bearer " + (opts.token || TOKEN);
    return fetch(base + p, { method: opts.body === undefined ? (opts.method || "GET") : "POST", headers: headers, body: opts.body === undefined ? undefined : (typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body)) });
  }
  return { call: call, sandbox: sandbox, close: function () { r.server.close(); } };
}

test("API: health is open, everything else needs an allowed sign-in", async function (t) {
  const s = await start();
  t.after(s.close);
  assert.equal((await s.call("/health", { token: null })).status, 200);
  assert.equal((await s.call("/v1/info", { token: null })).status, 401);
  assert.equal((await s.call("/v1/info", { token: OTHER })).status, 403);
  const info = await (await s.call("/v1/info")).json();
  assert.equal(info.cwd, "/workspace");
  assert.deepEqual(info.tools, ["read_file", "write_file", "edit_file", "list_dir", "glob", "grep", "bash", "web_fetch", "computer"]);
  assert.equal(s.sandbox.calls.length, 0, "a refused caller never reaches the sandbox");
});

test("API: runs tools in the caller's own sandbox", async function (t) {
  const s = await start();
  t.after(s.close);
  const r = await (await s.call("/v1/run", { body: { call: { name: "read_file", args: { path: "a.txt" } } } })).json();
  assert.equal(r.output, "ran read_file");
  const b = await (await s.call("/v1/run", { body: { id: "job-1", call: { name: "bash", args: { command: "ls", timeout: 9, cwd: "src" } } } })).json();
  assert.equal(b.ok, true);
  assert.deepEqual(s.sandbox.calls[1], ["exec", "owner", "owner:job-1", "ls", 9, "/workspace/src"]);
  const u = await (await s.call("/v1/run", { body: { call: { name: "github", args: {} } } })).json();
  assert.equal(u.ok, false);
  assert.match(u.output, /Unknown tool/);
});

test("API: bash needs a safe id; cancel ids are scoped to the caller", async function (t) {
  const s = await start();
  t.after(s.close);
  assert.equal((await s.call("/v1/run", { body: { call: { name: "bash", args: { command: "ls" } } } })).status, 400);
  assert.equal((await s.call("/v1/run", { body: { id: "a;rm -rf /", call: { name: "bash", args: { command: "ls" } } } })).status, 400);
  assert.equal((await s.call("/v1/cancel", { body: { id: "../x" } })).status, 400);
  await s.call("/v1/cancel", { body: { id: "job-2" } });
  assert.deepEqual(s.sandbox.calls.pop(), ["cancel", "owner:job-2"]);
});

test("API: one user can't run more than the concurrency limit", async function (t) {
  const s = await start({ concurrency: 1 });
  t.after(s.close);
  let release;
  s.sandbox.hold = new Promise(function (ok) { release = ok; });
  const first = s.call("/v1/run", { body: { id: "a", call: { name: "bash", args: { command: "sleep 5" } } } });
  await new Promise(function (ok) { setTimeout(ok, 50); });
  const second = await s.call("/v1/run", { body: { id: "b", call: { name: "bash", args: { command: "ls" } } } });
  assert.equal(second.status, 429);
  release();
  assert.equal((await first).status, 200);
});

test("API: rate limit per user, and repeated failed sign-ins are slowed down", async function (t) {
  const s = await start({ ratePerMinute: 3 });
  t.after(s.close);
  for (let i = 0; i < 3; i++) assert.equal((await s.call("/v1/info")).status, 200);
  const r = await s.call("/v1/info");
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get("retry-after")) >= 1);
  let last;
  for (let i = 0; i < 21; i++) last = await s.call("/v1/info", { token: "bad-" + "y".repeat(30) });
  assert.equal(last.status, 429);
});

test("API: bodies over 2 MB and non-JSON bodies are refused", async function (t) {
  const s = await start();
  t.after(s.close);
  const big = await s.call("/v1/run", { body: JSON.stringify({ call: { name: "write_file", args: { path: "x", content: "a".repeat(2.5 * 1024 * 1024) } } }) }).catch(function (e) { return { status: 413, e: e }; });
  assert.equal(big.status, 413);
  assert.equal((await s.call("/v1/run", { body: "not json" })).status, 400);
});

test("API: CORS only for the configured Lumina origin", async function (t) {
  const s = await start();
  t.after(s.close);
  const ok = await s.call("/health", { token: null, headers: { Origin: "https://app.test" } });
  assert.equal(ok.headers.get("access-control-allow-origin"), "https://app.test");
  const no = await s.call("/health", { token: null, headers: { Origin: "https://evil.test" } });
  assert.equal(no.headers.get("access-control-allow-origin"), null);
});

test("describe uses the desktop app's risk names", function () {
  assert.equal(describe({ name: "bash", args: { command: "ls" } }).risk, "exec");
  assert.equal(describe({ name: "write_file", args: { path: "a", content: "x" } }).risk, "edit");
  assert.equal(describe({ name: "edit_file", args: { path: "a" } }).risk, "edit");
  assert.equal(describe({ name: "read_file", args: { path: "a" } }).risk, "read");
  assert.equal(describe({ name: "web_fetch", args: { url: "https://x" } }).risk, "net-read");
  assert.equal(describe({ name: "nope" }).risk, "unknown");
  assert.equal(describe({ name: "read_file", args: { path: "../../etc" } }).path, "/etc", "shown as the real target so the user sees it");
});

test("defaults: nobody allowed, 1 CPU / 2 GB, sandbox on the internet, listens on localhost", function () {
  const c = configFromEnv({});
  assert.equal(c.allow, "");
  assert.equal(c.host, "127.0.0.1");
  assert.equal(c.sandbox.cpus, "1");
  assert.equal(c.sandbox.memory, "2g");
  assert.equal(c.sandbox.network, "bridge");
  assert.equal(configFromEnv({ RUNNER_NETWORK: "none" }).sandbox.network, "none");
  assert.equal(configFromEnv({ RUNNER_MAX_TIMEOUT: "99999" }).sandbox.maxTimeoutSec, 1800);
});

/* ---------------- the workspace fence (tool.js) ---------------- */

function toolIn(ws, call) {
  const r = spawnSync(process.execPath, [path.join(RUNNER, "sandbox", "tool.js")], {
    input: JSON.stringify(call), env: Object.assign({}, process.env, { LUMINA_WORKSPACE: ws }), encoding: "utf8"
  });
  return JSON.parse(r.stdout);
}

test("file tools stay inside the workspace, symlinks included", function (t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "lumina-ws-"));
  t.after(function () { fs.rmSync(base, { recursive: true, force: true }); });
  const ws = path.join(base, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(base, "secret.txt"), "nope");
  assert.equal(toolIn(ws, { name: "write_file", args: { path: "src/a.js", content: "let a = 1;\n" } }).ok, true);
  assert.match(toolIn(ws, { name: "read_file", args: { path: "src/a.js" } }).output, /let a = 1/);
  assert.equal(toolIn(ws, { name: "read_file", args: { path: "../secret.txt" } }).ok, false);
  assert.equal(toolIn(ws, { name: "write_file", args: { path: path.join(base, "evil.txt"), content: "x" } }).ok, false);
  assert.ok(!fs.existsSync(path.join(base, "evil.txt")));
  assert.equal(toolIn(ws, { name: "edit_file", args: { path: "src/a.js", old_string: "1", new_string: "2" } }).ok, true);
  assert.match(toolIn(ws, { name: "grep", args: { pattern: "a = 2" } }).output, /src\/a\.js:1/);
  assert.match(toolIn(ws, { name: "glob", args: { pattern: "**/*.js" } }).output, /src\/a\.js/);
  try { fs.symlinkSync(base, path.join(ws, "out"), "dir"); }
  catch (e) { t.diagnostic("no symlinks here (Windows without privilege); skipped that part"); return; }
  assert.equal(toolIn(ws, { name: "read_file", args: { path: "out/secret.txt" } }).ok, false, "a symlink out of the workspace is refused");
  assert.equal(toolIn(ws, { name: "write_file", args: { path: "out/new.txt", content: "x" } }).ok, false);
  assert.ok(!fs.existsSync(path.join(base, "new.txt")));
});
