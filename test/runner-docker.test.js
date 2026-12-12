/* The VM runner against real Docker containers. Skipped unless
   RUNNER_DOCKER_TEST=1 (needs Docker and the sandbox image:
   docker build -t lumina-runner-sandbox:1 runner/sandbox). Run it on the
   VM after setup:  RUNNER_DOCKER_TEST=1 node --test test/runner-docker.test.js */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const RUNNER = path.join(__dirname, "..", "runner");
const on = process.env.RUNNER_DOCKER_TEST === "1";

test("runner in Docker: files, commands, limits, timeout, cancel", { skip: !on && "set RUNNER_DOCKER_TEST=1 to run" }, async function (t) {
  const { createSandbox } = require(path.join(RUNNER, "lib", "sandbox.js"));
  const sb = createSandbox({ cpus: "0.5", memory: "256m", pids: 64, maxUsers: 3, maxTimeoutSec: 4, disk: process.env.RUNNER_DISK || "" });
  const uid = "docker-test-" + process.pid;
  t.after(function () { return sb.reset(uid); });

  assert.equal((await sb.file(uid, { name: "write_file", args: { path: "a/b.txt", content: "hello" } })).ok, true);
  assert.match((await sb.file(uid, { name: "read_file", args: { path: "a/b.txt" } })).output, /hello/);
  assert.equal((await sb.file(uid, { name: "read_file", args: { path: "/etc/passwd" } })).ok, false);

  const who = await sb.exec(uid, uid + ":1", "id -u; pwd; grep CapEff /proc/self/status", 10);
  assert.match(who.output, /^1000\n\/workspace\n/);
  assert.match(who.output, /CapEff:\s+0+\n/);

  const code = await sb.exec(uid, uid + ":2", "exit 3", 10);
  assert.equal(code.exitCode, 3);

  const slow = await sb.exec(uid, uid + ":3", "sleep 30", 60);
  assert.equal(slow.summary, "Timed out", "capped at maxTimeoutSec");

  const p = sb.exec(uid, uid + ":4", "sleep 3; echo late", 10);
  await new Promise(function (ok) { setTimeout(ok, 800); });
  assert.equal(await sb.cancel(uid + ":4"), true);
  const c = await p;
  assert.equal(c.summary, "Stopped");
  assert.doesNotMatch(c.output, /late/);

  const inj = await sb.exec(uid, uid + ":5", "echo '$(id)' \"; echo hi\"", 10);
  assert.match(inj.output, /\$\(id\) ; echo hi/, "the command reaches bash as one argument");
});
