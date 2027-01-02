/* The web side of the VM runner: js/runner.js (the bridge the Code tab
   uses on the web) talking to a real runner with fake auth and a fake
   sandbox, js/agent.js picking it up, and the build writing
   LUMINA_RUNNER_URL into the config. */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { createRunner } = require("../runner/server.js");

const ROOT = path.join(__dirname, "..");

function startRunner() {
  const calls = [];
  const cfg = {
    port: 0, host: "127.0.0.1", origins: "https://lumina.test",
    ratePerMinute: 100, concurrency: 3,
    sandbox: { cpus: "1", memory: "2g", disk: "10G", network: "bridge", maxTimeoutSec: 300 }
  };
  const auth = { check: async function (h) {
    return h === "Bearer good-token-good-token-1" ? { status: 200, user: { id: "u1" } } : { status: 401, error: "Sign in again." };
  } };
  const sandbox = {
    exec: async function (uid, job, cmd) { calls.push(["exec", uid, job, cmd]); return { ok: true, output: "hi\n", summary: "Done" }; },
    file: async function (uid, c) { calls.push(["file", uid, c.name]); return { ok: true, output: "a.txt" }; },
    cancel: async function (job) { calls.push(["cancel", job]); return true; },
    reset: async function (uid) { calls.push(["reset", uid]); },
    startDesktop: async function (uid) { calls.push(["desktop", uid]); return { width: 1280, height: 800 }; }
  };
  const r = createRunner(cfg, { auth: auth, sandbox: sandbox });
  return new Promise(function (resolve) {
    r.server.listen(0, "127.0.0.1", function () {
      resolve({ url: "http://127.0.0.1:" + r.server.address().port, calls: calls, desktop: r.desktop, close: function () { r.server.close(); } });
    });
  });
}

function browser(config, token, desktop) {
  const win = {
    LM: {
      config: config,
      auth: { isConfigured: function () { return true; }, getSession: async function () { return token ? { access_token: token } : null; } },
      ui: { uid: function () { return "abc123"; }, escapeHtml: String }
    },
    luminaDesktop: desktop || undefined
  };
  win.window = win;
  const ctx = vm.createContext(Object.assign(win, {
    fetch: fetch, AbortController: AbortController, setTimeout: setTimeout, clearTimeout: clearTimeout,
    localStorage: { getItem: function () { return null; }, setItem: function () {} }, console: console,
    events: [],
    CustomEvent: function (name, o) { this.type = name; this.detail = o && o.detail; },
    dispatchEvent: function (e) { win.events.push([e.type, e.detail]); return true; }
  }));
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/runner.js"), "utf8"), ctx);
  return ctx;
}

test("js/runner.js stays off without a runner URL, on http, and in the desktop app", function () {
  assert.strictEqual(browser({ runnerUrl: "" }).LM.runner, undefined);
  assert.strictEqual(browser({ runnerUrl: "http://evil.example" }).LM.runner, undefined);
  assert.strictEqual(browser({ runnerUrl: "https://vm.example" }, "t", { info: function () {} }).LM.runner, undefined);
  assert.ok(browser({ runnerUrl: "https://vm.example" }).LM.runner);
});

test("js/runner.js runs tools on the VM with the user's sign-in", async function () {
  const r = await startRunner();
  try {
    const run = browser({ runnerUrl: r.url }, "good-token-good-token-1").LM.runner;
    const info = await run.info();
    assert.strictEqual(info.cwd, "/workspace");
    assert.strictEqual(info.remote, true);
    assert.strictEqual(info.github, false);
    const d = await run.describe({ name: "bash", args: { command: "ls" } });
    assert.strictEqual(d.risk, "exec");
    const out = await run.run("job1", { name: "bash", args: { command: "echo hi" } });
    assert.strictEqual(out.output, "hi\n");
    await run.run("job2", { name: "list_dir", args: {} });
    await run.cancel("job1");
    await run.reset();
    assert.deepStrictEqual(r.calls, [
      ["exec", "u1", "u1:job1", "echo hi"], ["file", "u1", "list_dir"], ["cancel", "u1:job1"], ["reset", "u1"]
    ]);
  } finally { r.close(); }
});

test("js/runner.js turns refusals into plain errors", async function () {
  const r = await startRunner();
  try {
    const bad = browser({ runnerUrl: r.url }, "wrong-token-wrong-token").LM.runner;
    await assert.rejects(bad.info(), /Sign in again/);
    const out = await bad.run("j", { name: "bash", args: { command: "ls" } });
    assert.strictEqual(out.ok, false);
    assert.match(out.output, /Sign in again/);
    const none = browser({ runnerUrl: r.url }, "").LM.runner;
    await assert.rejects(none.info(), /Sign in to Lumina/);
    const down = browser({ runnerUrl: "http://127.0.0.1:1" }, "good-token-good-token-1").LM.runner;
    await assert.rejects(down.info(), /^Error: Couldn't reach Lumina's computer. Is it on/);
  } finally { r.close(); }
});

test("js/runner.js gets a screen link and waits while the user has control", async function () {
  const r = await startRunner();
  try {
    const ctx = browser({ runnerUrl: r.url }, "good-token-good-token-1");
    const run = ctx.LM.runner;
    const d = await run.desktop();
    assert.match(d.url, /\/desktop#s=[A-Za-z0-9_-]{20,}$/);
    assert.strictEqual((await run.control()).held, false);
    run.computerBegin();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx.events[0])), ["lumina:vm-screen", { reason: "agent" }]);
    /* the user takes control from a screen: Lumina's next call waits */
    const fakeWs = { close: function () {}, sendJSON: function () {}, send: function () {} };
    r.desktop.screenOpened("u1", fakeWs, "control");
    assert.strictEqual((await run.control()).held, true);
    const started = Date.now();
    const pending = run.run("job9", { name: "bash", args: { command: "echo hi" } });
    setTimeout(function () { r.desktop.screenClosed("u1", fakeWs); }, 600);
    const out = await pending;
    assert.strictEqual(out.output, "hi\n");
    assert.ok(Date.now() - started >= 1500, "it waited for the hand-back");
    const ev = JSON.parse(JSON.stringify(ctx.events.map(function (e) { return e[0] + ":" + e[1].held; })));
    assert.deepStrictEqual(ev.slice(1), ["lumina:vm-control:true", "lumina:vm-control:false"]);
    /* stopping the task while the user has control ends the wait */
    r.desktop.screenOpened("u1", fakeWs, "control");
    const stopped = run.run("job10", { name: "bash", args: { command: "echo hi" } });
    setTimeout(function () { run.cancel("job10"); }, 300);
    const o2 = await stopped;
    assert.strictEqual(o2.ok, false);
    assert.match(o2.output, /stopped the task/);
  } finally { r.close(); }
});

test("js/agent.js uses the VM with only the VM's tools", function () {
  const ctx = browser({ runnerUrl: "https://vm.example" }, "t");
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/agent.js"), "utf8"), ctx);
  const a = ctx.LM.agent;
  assert.strictEqual(a.available(), true);
  assert.strictEqual(a.remote, true);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(a.TOOLS.map(function (t) { return t.function.name; }))),
    ["read_file", "write_file", "edit_file", "list_dir", "glob", "grep", "bash", "web_fetch", "computer", "ask_user", "checklist"]);
  /* commands still ask by default */
  assert.strictEqual(a.policyFor("exec"), "ask");
});

test("js/agent.js in the desktop app works on this computer, not the VM", function () {
  /* the desktop bridge carries a remote: {...} object for background mode */
  const desktop = { info: async function () { return { cwd: "C:/proj" }; }, remote: { status: function () {} } };
  const ctx = browser({ runnerUrl: "https://vm.example" }, "t", desktop);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/agent.js"), "utf8"), ctx);
  const a = ctx.LM.agent;
  assert.strictEqual(a.available(), true);
  assert.strictEqual(a.remote, false);
  assert.ok(a.TOOLS.length > 9, "desktop gets its full tool set");
});

let hasEsbuild = true;
try { require.resolve("esbuild", { paths: [ROOT] }); } catch (e) { hasEsbuild = false; }

test("the build writes LUMINA_RUNNER_URL into the config, and refuses a bad one", { skip: hasEsbuild ? false : "esbuild isn't installed (npm install)" }, function () {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lumina-build-"));
  try {
    /* a throwaway copy, so the real dist/ is left alone */
    for (const item of ["js", "css", "assets", "tools", "sw.js", "manifest.webmanifest", "node_modules"]) {
      const src = path.join(ROOT, item);
      if (!fs.existsSync(src)) continue;
      if (item === "node_modules") fs.symlinkSync(src, path.join(tmp, item), "junction");
      else fs.cpSync(src, path.join(tmp, item), { recursive: true });
    }
    for (const f of fs.readdirSync(ROOT).filter(function (f) { return f.endsWith(".html"); })) fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f));
    const env = Object.assign({}, process.env, { LUMINA_RUNNER_URL: "https://1-2-3-4.sslip.io/" });
    execFileSync(process.execPath, [path.join(tmp, "tools/build.js")], { env: env, stdio: "pipe" });
    const cfg = fs.readFileSync(path.join(tmp, "dist/js/config.js"), "utf8");
    assert.match(cfg, /runnerUrl: "https:\/\/1-2-3-4\.sslip\.io"/);
    const bundles = fs.readdirSync(path.join(tmp, "dist/js")).filter(function (f) { return /^b-/.test(f); });
    assert.ok(bundles.some(function (b) { return fs.readFileSync(path.join(tmp, "dist/js", b), "utf8").indexOf("https://1-2-3-4.sslip.io") >= 0; }));
    env.LUMINA_RUNNER_URL = "http://plain.example";
    assert.throws(function () { execFileSync(process.execPath, [path.join(tmp, "tools/build.js")], { env: env, stdio: "pipe" }); });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
