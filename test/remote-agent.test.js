/* Lumina Code in the background (desktop/lib/remote): the folder rules, the
   policy for each tool call, a whole task against a fake relay and a fake
   model, and the service's handling of queued work. No network, no
   database: test/remote-rls.test.js covers the relay's access rules.   */
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tools = require("../desktop/lib/tools");
const folders = require("../desktop/lib/remote/folders");
const agent = require("../desktop/lib/remote/agent");
const { createService } = require("../desktop/lib/remote/service");

function tmp(name) { return fs.mkdtempSync(path.join(os.tmpdir(), "lumina-remote-" + name + "-")); }

/* ---------------- a fake relay that keeps everything in memory ---------------- */

function fakeRelay(tasks) {
  const events = [];
  let nextId = 1;
  const r = {
    events: events,
    tasks: tasks || [],
    statuses: [],
    devices: [],
    post: async function (taskId, kind, data) { events.push({ id: nextId++, task_id: taskId, kind: kind, data: data }); },
    setStatus: async function (taskId, status, extra) {
      r.statuses.push({ taskId: taskId, status: status, extra: extra });
      const t = r.tasks.find(function (x) { return x.id === taskId; });
      if (t) t.status = status;
    },
    eventsAfter: async function (taskId, after, kinds) {
      return events.filter(function (e) { return e.task_id === taskId && e.id > after && kinds.indexOf(e.kind) >= 0; });
    },
    upsertDevice: async function (d) { const row = Object.assign({ id: d.id || "dev-1" }, d); r.devices.push(row); return row; },
    poll: async function () { return r.tasks.filter(function (t) { return t.status === "queued"; }); },
    claim: async function (id) {
      const t = r.tasks.find(function (x) { return x.id === id && x.status === "queued"; });
      if (!t) return null;
      t.status = "running";
      return t;
    },
    tidy: async function () {},
    removeDevice: async function () {},
    of: function (taskId, kind) { return events.filter(function (e) { return e.task_id === taskId && (!kind || e.kind === kind); }); }
  };
  return r;
}

/* ---------------- a fake model: one scripted reply per request ---------------- */

function sse(chunks) {
  const body = chunks.map(function (c) { return "data: " + JSON.stringify({ choices: [{ delta: c }] }) + "\n\n"; }).join("") + "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}
function call(name, args, id) {
  return { tool_calls: [{ index: 0, id: id || "c_" + name, function: { name: name, arguments: JSON.stringify(args) } }] };
}
function fakeModel(replies) {
  const seen = [];
  const f = async function (url, init) {
    seen.push(JSON.parse(init.body));
    const next = replies.shift();
    if (!next) return sse([{ content: "All done." }]);
    return sse(next);
  };
  f.seen = seen;
  return f;
}

function task(over) {
  return Object.assign({ id: "11111111-1111-1111-1111-111111111111", prompt: "do it", model: "lumina-code", mode: "ask", status: "running", created_at: new Date().toISOString() }, over || {});
}

const FAST = { checkMs: 20, flushMs: 0 };
const TOKEN = async function () { return "header.eyJzdWIiOiJ1c2VyLTEifQ.sig"; };

/* answers every question the task asks with `choice`, as the phone would */
function answerer(relay, taskId, choice) {
  const done = new Set();
  const t = setInterval(function () {
    relay.of(taskId, "ask").forEach(function (e) {
      if (done.has(e.data.askId)) return;
      done.add(e.data.askId);
      relay.post(taskId, "answer", { askId: e.data.askId, choice: choice });
    });
  }, 10);
  return function () { clearInterval(t); };
}

/* ---------------- folders ---------------- */

test("folders: only real, specific folders can be allowed", function () {
  const dir = tmp("f");
  const c = folders.defaults();
  const f = folders.add(c, dir);
  assert.ok(f.id && f.name);
  assert.throws(function () { folders.add(c, path.join(dir, "missing")); });
  assert.throws(function () { folders.add(c, path.parse(dir).root); }, /too broad|whole/i);
  assert.throws(function () { folders.add(c, os.homedir()); }, /too broad|home/i);
  /* the same folder twice is one entry */
  folders.add(c, dir + path.sep);
  assert.strictEqual(c.folders.length, 1);
});

test("folders: a task's folder is looked up in this computer's own list", function () {
  const dir = tmp("f");
  const c = folders.defaults();
  const f = folders.add(c, dir);
  assert.strictEqual(folders.resolve(c, f.id).cwd, path.resolve(dir));
  assert.ok(folders.resolve(c, "not-a-folder").error);
  assert.ok(folders.resolve(c, dir).error, "a path is not an id");
  folders.remove(c, f.id);
  assert.ok(folders.resolve(c, f.id).error, "removed folders stop working at once");
});

test("folders: the list sent to the relay has no more than id, name and path", function () {
  const c = folders.defaults();
  folders.add(c, tmp("f"));
  folders.publicList(c).forEach(function (f) { assert.deepStrictEqual(Object.keys(f).sort(), ["id", "name", "path"]); });
});

/* ---------------- policy ---------------- */

test("policy: reads run, edits and commands ask, everything else is blocked", function () {
  const cwd = tmp("p");
  fs.writeFileSync(path.join(cwd, "a.txt"), "x");
  function p(c, mode, granted) { return agent.policy(c, tools.describe(c, cwd), cwd, mode || "ask", granted || {}, tools).act; }
  assert.strictEqual(p({ name: "read_file", args: { path: "a.txt" } }), "run");
  assert.strictEqual(p({ name: "write_file", args: { path: "b.txt", content: "y" } }), "ask");
  assert.strictEqual(p({ name: "write_file", args: { path: "b.txt", content: "y" } }, "edits"), "run");
  assert.strictEqual(p({ name: "bash", args: { command: "ls" } }), "ask");
  assert.strictEqual(p({ name: "bash", args: { command: "ls" } }, "edits"), "ask", "edits mode never covers commands");
  assert.strictEqual(p({ name: "bash", args: { command: "ls" } }, "ask", { exec: true }), "run");
  assert.strictEqual(p({ name: "read_file", args: { path: "../outside.txt" } }), "block");
  assert.strictEqual(p({ name: "read_file", args: { path: os.homedir() + "/.ssh/id_rsa" } }), "block");
  assert.strictEqual(p({ name: "write_file", args: { path: "../x.txt", content: "y" } }, "edits", { edit: true }), "block");
  assert.strictEqual(p({ name: "bash", args: { command: "ls", cwd: ".." } }, "ask", { exec: true }), "block");
  assert.strictEqual(p({ name: "computer", args: { action: "screenshot" } }), "block");
  assert.strictEqual(p({ name: "github", args: { method: "GET", path: "/user" } }), "block");
  assert.strictEqual(p({ name: "google", args: { method: "GET", url: "https://www.googleapis.com/drive/v3/files" } }), "block");
});

test("policy: a symlink inside the folder can't reach outside it", { skip: process.platform === "win32" && "symlinks need admin rights on Windows" }, function () {
  const cwd = tmp("p");
  const secret = tmp("secret");
  fs.writeFileSync(path.join(secret, "key"), "s3cret");
  fs.symlinkSync(secret, path.join(cwd, "link"));
  const c = { name: "read_file", args: { path: "link/key" } };
  assert.strictEqual(agent.policy(c, tools.describe(c, cwd), cwd, "ask", {}, tools).act, "block");
  const w = { name: "write_file", args: { path: "link/new.txt", content: "x" } };
  assert.strictEqual(agent.policy(w, tools.describe(w, cwd), cwd, "edits", { edit: true }, tools).act, "block");
  /* a new file in a real subfolder is fine */
  fs.mkdirSync(path.join(cwd, "src"));
  const ok = { name: "write_file", args: { path: "src/new/deep.txt", content: "x" } };
  assert.strictEqual(agent.policy(ok, tools.describe(ok, cwd), cwd, "edits", {}, tools).act, "run");
});

test("text tool calls are understood and hidden from what the phone shows", function () {
  const text = 'Let me look.\n<tool_call>{"name":"read_file","arguments":{"path":"a.txt"}}</tool_call>';
  const calls = agent.parseTextCalls(text);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].name, "read_file");
  assert.strictEqual(agent.visible(text).trim(), "Let me look.");
});

/* ---------------- a whole task ---------------- */

test("task: an edit waits for Allow from the phone, then runs in the folder", async function () {
  const cwd = tmp("t");
  const relay = fakeRelay();
  const t = task();
  const stop = answerer(relay, t.id, "allow");
  const model = fakeModel([
    [{ content: "Creating it." }, call("write_file", { path: "hello.txt", content: "hi" })]
  ]);
  const out = await agent.runTask(Object.assign({ task: t, cwd: cwd, relay: relay, tools: tools, backend: "http://x", token: TOKEN, fetch: model }, FAST));
  stop();
  assert.strictEqual(out.result.status, "done");
  assert.strictEqual(fs.readFileSync(path.join(cwd, "hello.txt"), "utf8"), "hi");
  const asks = relay.of(t.id, "ask");
  assert.strictEqual(asks.length, 1);
  assert.match(asks[0].data.preview, /\+ hi/);
  assert.ok(relay.statuses.some(function (s) { return s.status === "waiting"; }), "the task shows as waiting while it asks");
  const final = relay.of(t.id, "status").pop();
  assert.strictEqual(final.data.status, "done");
  /* the model is asked with the background tools only */
  const names = model.seen[0].tools.map(function (x) { return x.function.name; }).sort();
  assert.deepStrictEqual(names, ["bash", "checklist", "edit_file", "glob", "grep", "list_dir", "read_file", "web_fetch", "write_file"]);
  assert.strictEqual(model.seen[0].agent, true);
});

test("task: the checklist on the phone is ticked by what ran", async function () {
  const cwd = tmp("t"), relay = fakeRelay(), t = task(), stop = answerer(relay, t.id, "allow");
  const list = function (a, b, id) { return call("checklist", { steps: [{ title: "Write the note", status: a }, { title: "Read it back", status: b }] }, id); };
  const model = fakeModel([
    [list("done", "now", "l1")],                                                           /* nothing ran: refused */
    [call("write_file", { path: "n.txt", content: "hi" }, "w")],
    [list("done", "now", "l2")],
    [call("read_file", { path: "missing.txt" }, "r")],
    [list("done", "done", "l3")]                                                           /* that failed: refused */
  ]);
  const out = await agent.runTask(Object.assign({ task: t, cwd: cwd, relay: relay, tools: tools, backend: "http://x", token: TOKEN, fetch: model }, FAST));
  stop();
  const plans = relay.of(t.id, "tool").filter(function (e) { return e.data.name === "checklist"; }).map(function (e) { return e.data.plan.map(function (x) { return x.state; }).join(); });
  assert.deepStrictEqual(plans, ["now,todo", "done,now", "done,now", "done,todo"]);
  assert.match(out.messages.filter(function (m) { return m.role === "tool"; })[0].content, /Not ticked: Write the note/);
});

test("task: Deny on the phone stops the task and nothing is written", async function () {
  const cwd = tmp("t");
  const relay = fakeRelay();
  const t = task();
  const stop = answerer(relay, t.id, "deny");
  const model = fakeModel([[call("write_file", { path: "nope.txt", content: "x" })]]);
  const out = await agent.runTask(Object.assign({ task: t, cwd: cwd, relay: relay, tools: tools, backend: "http://x", token: TOKEN, fetch: model }, FAST));
  stop();
  assert.strictEqual(fs.existsSync(path.join(cwd, "nope.txt")), false);
  assert.match(out.result.summary, /said no/);
  assert.strictEqual(relay.of(t.id, "tool").pop().data.status, "denied");
});

test("task: Always covers later edits in the same task only", async function () {
  const cwd = tmp("t");
  const relay = fakeRelay();
  const t = task();
  const stop = answerer(relay, t.id, "always");
  const model = fakeModel([
    [call("write_file", { path: "a.txt", content: "1" }, "c1")],
    [call("write_file", { path: "b.txt", content: "2" }, "c2")]
  ]);
  await agent.runTask(Object.assign({ task: t, cwd: cwd, relay: relay, tools: tools, backend: "http://x", token: TOKEN, fetch: model }, FAST));
  stop();
  assert.strictEqual(relay.of(t.id, "ask").length, 1);
  assert.ok(fs.existsSync(path.join(cwd, "b.txt")));
});

test("task: reading outside the folder is refused without asking", async function () {
  const cwd = tmp("t");
  const outside = tmp("o");
  fs.writeFileSync(path.join(outside, "secret.txt"), "TOPSECRET");
  const relay = fakeRelay();
  const t = task();
  const model = fakeModel([[call("read_file", { path: path.join(outside, "secret.txt") })]]);
  await agent.runTask(Object.assign({ task: t, cwd: cwd, relay: relay, tools: tools, backend: "http://x", token: TOKEN, fetch: model }, FAST));
  assert.strictEqual(relay.of(t.id, "ask").length, 0);
  assert.strictEqual(relay.of(t.id, "tool")[0].data.status, "blocked");
  /* the secret never reached the model or the phone */
  assert.ok(!JSON.stringify(model.seen).includes("TOPSECRET"));
  assert.ok(!JSON.stringify(relay.events).includes("TOPSECRET"));
});

test("task: Stop from the phone ends a task that is waiting for an answer", async function () {
  const cwd = tmp("t");
  const relay = fakeRelay();
  const t = task();
  const model = fakeModel([[call("bash", { command: "echo hi" })]]);
  const timer = setInterval(function () {
    if (relay.of(t.id, "ask").length && !relay.of(t.id, "stop").length) relay.post(t.id, "stop", {});
  }, 10);
  const out = await agent.runTask(Object.assign({ task: t, cwd: cwd, relay: relay, tools: tools, backend: "http://x", token: TOKEN, fetch: model }, FAST));
  clearInterval(timer);
  assert.strictEqual(out.result.status, "stopped");
  assert.strictEqual(relay.of(t.id, "status").pop().data.status, "stopped");
});

test("task: no answer in time means the step isn't run", async function () {
  const cwd = tmp("t");
  const relay = fakeRelay();
  const t = task();
  const model = fakeModel([[call("bash", { command: "touch made.txt" })]]);
  const out = await agent.runTask(Object.assign({ task: t, cwd: cwd, relay: relay, tools: tools, backend: "http://x", token: TOKEN, fetch: model, askTimeoutMs: 100 }, FAST));
  assert.strictEqual(out.result.status, "stopped");
  assert.strictEqual(fs.existsSync(path.join(cwd, "made.txt")), false);
});

test("task: a signed-out computer fails the task with a clear message", async function () {
  const relay = fakeRelay();
  const t = task();
  const out = await agent.runTask(Object.assign({ task: t, cwd: tmp("t"), relay: relay, tools: tools, backend: "http://x", token: async function () { return ""; }, fetch: fakeModel([]) }, FAST));
  assert.strictEqual(out.result.status, "failed");
  assert.match(out.result.error, /Sign in/);
});

/* ---------------- the service ---------------- */

function service(relay, config, model) {
  const dir = tmp("svc");
  const file = path.join(dir, "remote.json");
  folders.save(file, config);
  return createService({
    configFile: file, historyDir: path.join(dir, "tasks"), kind: "cli", supabase: { url: "http://x", key: "k" },
    backend: "http://x", token: TOKEN, tools: tools, relay: relay, fetch: model || fakeModel([])
  });
}

test("service: work for a folder this computer doesn't allow is refused", async function () {
  const c = folders.defaults();
  c.enabled = true;
  folders.add(c, tmp("ok"));
  const relay = fakeRelay([task({ status: "queued", folder_id: "someone-elses-folder" })]);
  await service(relay, c)._tick();
  assert.strictEqual(relay.tasks[0].status, "failed");
  assert.match(relay.of(relay.tasks[0].id, "status")[0].data.error, /folder/i);
});

test("service: work that waited more than an hour is not run", async function () {
  const c = folders.defaults();
  c.enabled = true;
  const f = folders.add(c, tmp("ok"));
  const relay = fakeRelay([task({ status: "queued", folder_id: f.id, created_at: new Date(Date.now() - 2 * 3600e3).toISOString() })]);
  await service(relay, c)._tick();
  assert.strictEqual(relay.tasks[0].status, "failed");
  assert.match(relay.of(relay.tasks[0].id, "status")[0].data.error, /offline/);
});

test("service: when it's turned off it takes no work", async function () {
  const c = folders.defaults();
  const f = folders.add(c, tmp("ok"));
  const relay = fakeRelay([task({ status: "queued", folder_id: f.id })]);
  const s = service(relay, c);
  await s._tick();
  assert.strictEqual(relay.tasks[0].status, "queued");
  assert.strictEqual(s.status().state, "off");
});

test("service: runs queued work in the named folder and keeps its history for follow-ups", async function () {
  const c = folders.defaults();
  c.enabled = true;
  const dir = tmp("ok");
  fs.writeFileSync(path.join(dir, "notes.md"), "remember the milk");
  const f = folders.add(c, dir);
  const relay = fakeRelay([task({ status: "queued", folder_id: f.id })]);
  const model = fakeModel([[call("read_file", { path: "notes.md" })], [{ content: "It says to remember the milk." }]]);
  const s = service(relay, c, model);
  await s._tick();
  assert.strictEqual(relay.tasks[0].status, "done");
  assert.match(JSON.stringify(model.seen[1].messages), /remember the milk/);
  /* the follow-up starts from that conversation */
  relay.tasks.push(task({ id: "22222222-2222-2222-2222-222222222222", status: "queued", folder_id: f.id, parent_id: relay.tasks[0].id, prompt: "and then?" }));
  await s._tick();
  const last = model.seen[model.seen.length - 1].messages;
  assert.ok(last.some(function (m) { return m.role === "user" && m.content === "do it"; }));
  assert.ok(last.some(function (m) { return m.role === "user" && m.content === "and then?"; }));
});

test("service: a computer removed from the account turns itself off", async function () {
  const c = folders.defaults();
  c.enabled = true;
  c.deviceId = "dev-gone";
  c.owner = "user-1";
  const relay = fakeRelay();
  relay.upsertDevice = async function (d, opts) { return opts && opts.create === false ? null : { id: "new" }; };
  const s = service(relay, c);
  await s._tick();
  const st = s.status();
  assert.strictEqual(st.enabled, false);
  assert.strictEqual(st.deviceId, "");
  assert.match(st.error, /removed/);
});

/* ---------------- Windows (run by the windows-latest test job) ---------------- */

test("windows: drive roots are refused and C:\\Dev equals c:/dev/", { skip: process.platform !== "win32" && "Windows only" }, function () {
  assert.ok(folders.tooBroad("C:\\"));
  assert.ok(folders.tooBroad(os.homedir()));
  const dir = tmp("w");
  assert.ok(folders.samePath(dir, dir.toUpperCase()));
  assert.ok(folders.samePath(dir, dir.replace(/\\/g, "/") + "/"));
  const c = folders.defaults();
  const f = folders.add(c, dir);
  folders.add(c, dir.toLowerCase());
  assert.strictEqual(c.folders.length, 1);
  assert.strictEqual(folders.resolve(c, f.id).cwd, path.resolve(dir));
});

test("windows: another drive or a UNC path is outside the folder", { skip: process.platform !== "win32" && "Windows only" }, function () {
  const cwd = tmp("w");
  function act(p) { const c = { name: "read_file", args: { path: p } }; return agent.policy(c, tools.describe(c, cwd), cwd, "ask", {}, tools).act; }
  assert.strictEqual(act("Z:\\secret.txt"), "block");
  assert.strictEqual(act("\\\\server\\share\\x.txt"), "block");
  assert.strictEqual(act("..\\x.txt"), "block");
  fs.writeFileSync(path.join(cwd, "a.txt"), "x");
  assert.strictEqual(act("A.TXT"), "run");
});
