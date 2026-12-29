/* The PC version's sandbox (runner/lib/local-sandbox.js): no Docker, the
   WSL distro itself is the sandbox. Here the "become the lumina user"
   step is faked with a script that just runs the command, so the test
   checks the rest: commands, timeouts, cancel, file tools fenced to the
   workspace, one owner per PC, and reset. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const RUNNER = path.join(__dirname, "..", "runner");
const { createLocalSandbox } = require(path.join(RUNNER, "lib", "local-sandbox.js"));
const { configFromEnv } = require(path.join(RUNNER, "server.js"));

// the PC runner runs inside Linux (WSL); its shell steps don't run on Windows itself
const linuxOnly = { skip: process.platform === "win32" && "the PC runner runs inside WSL (Linux)" };

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lumina-local-"));
  const ws = path.join(dir, "workspace");
  fs.mkdirSync(ws);
  const asUser = path.join(dir, "as-user.sh");
  fs.writeFileSync(asUser, '#!/bin/sh\nexec "$@"\n', { mode: 0o755 });
  const sb = createLocalSandbox({
    workspace: ws, asUser: asUser, tools: path.join(RUNNER, "sandbox"),
    ownerFile: path.join(dir, "owner"), maxTimeoutSec: 30
  });
  return { dir: dir, ws: ws, sb: sb, done: function () { fs.rmSync(dir, { recursive: true, force: true }); } };
}

test("config: RUNNER_SANDBOX=local picks the PC sandbox, Docker stays the default", function () {
  assert.equal(configFromEnv({}).sandbox.kind, "docker");
  assert.equal(configFromEnv({ RUNNER_SANDBOX: "local" }).sandbox.kind, "local");
});

test("runs commands in the workspace, with exit codes and timeouts", linuxOnly, async function (t) {
  const s = setup(); t.after(s.done);
  const r = await s.sb.exec("owner", "owner:a", "pwd; echo hi", 10);
  assert.equal(r.ok, true);
  assert.match(r.output, new RegExp(s.ws + "\\n"));
  assert.match(r.output, /hi/);
  const bad = await s.sb.exec("owner", "owner:b", "exit 3", 10);
  assert.equal(bad.ok, false);
  assert.equal(bad.summary, "Exit code 3");
  const slow = await s.sb.exec("owner", "owner:c", "sleep 5", 1);
  assert.equal(slow.summary, "Timed out");
});

test("cancel stops a running command and what it started", linuxOnly, async function (t) {
  const s = setup(); t.after(s.done);
  const p = s.sb.exec("owner", "owner:job", "sleep 20 & sleep 20; echo never", 30);
  await new Promise(function (ok) { setTimeout(ok, 500); });
  assert.equal(await s.sb.cancel("owner:job"), true);
  const r = await p;
  assert.equal(r.summary, "Stopped");
  assert.doesNotMatch(r.output, /never/);
});

test("file tools stay inside the workspace", linuxOnly, async function (t) {
  const s = setup(); t.after(s.done);
  const w = await s.sb.file("owner", { name: "write_file", args: { path: "a/b.txt", content: "hello" } });
  assert.equal(w.ok, true, w.output);
  assert.equal(fs.readFileSync(path.join(s.ws, "a", "b.txt"), "utf8"), "hello");
  const out = await s.sb.file("owner", { name: "read_file", args: { path: "/etc/hostname" } });
  assert.equal(out.ok, false);
});

test("one owner per PC: the first allowed account claims it, others are refused", linuxOnly, async function (t) {
  const s = setup(); t.after(s.done);
  await s.sb.exec("owner", "owner:x", "true", 5);
  assert.equal(fs.readFileSync(path.join(s.dir, "owner"), "utf8").trim(), "owner");
  await assert.rejects(s.sb.exec("someone-else", "x:y", "true", 5), function (e) { return e.status === 403; });
});

test("reset empties the workspace", linuxOnly, async function (t) {
  const s = setup(); t.after(s.done);
  fs.writeFileSync(path.join(s.ws, "keep.txt"), "x");
  fs.mkdirSync(path.join(s.ws, "lost+found"));
  await s.sb.reset("owner");
  assert.deepEqual(fs.readdirSync(s.ws), ["lost+found"]);
});
