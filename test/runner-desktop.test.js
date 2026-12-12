/* The VM's live screen (runner/lib/ws.js, runner/lib/desktop.js and the
   /v1/desktop routes): viewer sessions, Watch and Take control, Lumina
   waiting while you have control, Lumina's cursor events, and the viewer
   page's headers. Docker is faked: the "VNC server" is `cat`, which
   echoes bytes back, so the byte pipe is tested end to end. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawn } = require("node:child_process");

const RUNNER = path.join(__dirname, "..", "runner");
const { createAuth } = require(path.join(RUNNER, "lib", "auth.js"));
const { createDesktop } = require(path.join(RUNNER, "lib", "desktop.js"));
const { createRunner, describe, configFromEnv } = require(path.join(RUNNER, "server.js"));

const TOKEN = "tok-owner-" + "x".repeat(24);

function fakeSandbox() {
  const s = {
    calls: [],
    file: async function () { return { ok: true, output: "" }; },
    exec: async function () { return { ok: true, exitCode: 0, output: "out", summary: "Done" }; },
    cancel: async function () { return true; },
    reset: async function (uid) { s.calls.push(["reset", uid]); },
    reap: async function () { return []; },
    startDesktop: async function (uid) { s.calls.push(["desktop", uid]); return { width: 1280, height: 800 }; },
    computer: async function (uid, a) { s.calls.push(["computer", uid, a.action]); return { ok: true, output: "Done", image: a.action === "screenshot" ? "data:image/jpeg;base64,AAAA" : undefined }; },
    vnc: async function (uid, port) { s.calls.push(["vnc", uid, port]); return spawn("cat", [], { stdio: ["pipe", "pipe", "ignore"] }); },
    keepAlive: function () {}
  };
  return s;
}

async function start() {
  const cfg = Object.assign(configFromEnv({}), { origins: "https://app.test", ratePerMinute: 200, concurrency: 2 });
  const fetchFn = async function (url, init) {
    return String(init.headers.Authorization) === "Bearer " + TOKEN ? new Response(JSON.stringify({ id: "owner" }), { status: 200 }) : new Response("{}", { status: 401 });
  };
  const auth = createAuth({ supabaseUrl: "https://s.test", supabaseAnonKey: "anon", allow: "owner", fetch: fetchFn });
  const sandbox = fakeSandbox();
  const r = createRunner(cfg, { auth: auth, sandbox: sandbox });
  await new Promise(function (ok) { r.server.listen(0, "127.0.0.1", ok); });
  const base = "http://127.0.0.1:" + r.server.address().port;
  function call(p, body, method) {
    return fetch(base + p, {
      method: method || (body === undefined ? "GET" : "POST"),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + TOKEN },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  }
  const sockets = [];
  function socket(p, protocols) {
    const w = new WebSocket(base.replace("http", "ws") + p, protocols);
    w.binaryType = "arraybuffer";
    sockets.push(w);
    w.inbox = [];
    w.addEventListener("message", function (e) { w.inbox.push(e.data); });
    return w;
  }
  return {
    base: base, call: call, socket: socket, sandbox: sandbox, desktop: r.desktop,
    close: function () { sockets.forEach(function (w) { try { w.close(); } catch (e) { /* closed */ } }); r.server.closeAllConnections(); r.server.close(); }
  };
}

function opened(w) {
  return new Promise(function (ok, bad) {
    w.addEventListener("open", function () { ok(); }, { once: true });
    w.addEventListener("error", function () { bad(new Error("socket refused")); }, { once: true });
  });
}
function closed(w) { return new Promise(function (ok) { w.addEventListener("close", function (e) { ok(e); }, { once: true }); }); }
async function until(fn, ms) {
  const end = Date.now() + (ms || 2000);
  while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise(function (r) { setTimeout(r, 15); }); }
  throw new Error("timed out");
}
async function viewer(s) {
  const r = await s.call("/v1/desktop", {});
  assert.equal(r.status, 200);
  const j = await r.json();
  return { json: j, id: /#s=([A-Za-z0-9_-]+)$/.exec(j.url)[1] };
}

test("describe: screenshots are 'screen', mouse and keyboard are 'computer'", function () {
  assert.equal(describe({ name: "computer", args: { action: "screenshot" } }).risk, "screen");
  const d = describe({ name: "computer", args: { action: "click", x: 10, y: 20 } });
  assert.equal(d.risk, "computer");
  assert.match(d.detail, /click at \(10, 20\)/);
  assert.match(describe({ name: "computer", args: { action: "type", text: "hello" } }).detail, /type: hello/);
});

test("desktop: starting the screen gives a viewer link on this runner", async function (t) {
  const s = await start();
  t.after(s.close);
  const v = await viewer(s);
  assert.equal(v.json.width, 1280);
  assert.ok(v.json.url.startsWith(s.base + "/desktop#s="), v.json.url);
  assert.deepEqual(s.sandbox.calls[0], ["desktop", "owner"]);
  const info = await (await s.call("/v1/info")).json();
  assert.equal(info.screen, true);
  assert.ok(info.tools.indexOf("computer") >= 0);
});

test("desktop: the screen's bytes go both ways; Watch uses the view-only server", async function (t) {
  const s = await start();
  t.after(s.close);
  const v = await viewer(s);
  const w = s.socket("/v1/desktop/vnc?s=" + v.id + "&mode=watch", ["binary"]);
  await opened(w);
  assert.equal(w.protocol, "binary");
  const big = new Uint8Array(70000).map(function (_, i) { return i & 255; });
  w.send(big);
  await until(function () { return w.inbox.reduce(function (n, b) { return n + b.byteLength; }, 0) >= big.length; });
  const back = Buffer.concat(w.inbox.map(function (b) { return Buffer.from(b); }));
  assert.ok(back.equals(Buffer.from(big)), "echoed bytes match");
  assert.deepEqual(s.sandbox.calls.filter(function (c) { return c[0] === "vnc"; })[0], ["vnc", "owner", 5900]);
});

test("desktop: while you have control, Lumina's tools wait (409) until you hand back", async function (t) {
  const s = await start();
  t.after(s.close);
  const v = await viewer(s);
  const ev = s.socket("/v1/desktop/events?s=" + v.id);
  await opened(ev);
  await until(function () { return ev.inbox.length; });
  assert.deepEqual(JSON.parse(ev.inbox[0]).held, false);

  const ctl = s.socket("/v1/desktop/vnc?s=" + v.id + "&mode=control", ["binary"]);
  await opened(ctl);
  await until(function () { return s.sandbox.calls.some(function (c) { return c[0] === "vnc" && c[2] === 5901; }); });
  await until(function () { return ev.inbox.some(function (m) { return JSON.parse(m).held === true; }); });
  assert.equal((await (await s.call("/v1/control")).json()).held, true);
  const blocked = await s.call("/v1/run", { id: "a1", call: { name: "bash", args: { command: "ls" } } });
  assert.equal(blocked.status, 409);
  assert.equal((await blocked.json()).control, true);

  ctl.close();
  await closed(ctl);
  await until(function () { return !s.desktop.controlled("owner"); });
  assert.equal((await s.call("/v1/run", { id: "a2", call: { name: "bash", args: { command: "ls" } } })).status, 200);
});

test("desktop: taking control on a second screen takes it from the first", async function (t) {
  const s = await start();
  t.after(s.close);
  const v = await viewer(s);
  const one = s.socket("/v1/desktop/vnc?s=" + v.id + "&mode=control", ["binary"]);
  await opened(one);
  const gone = closed(one);
  const two = s.socket("/v1/desktop/vnc?s=" + v.id + "&mode=control", ["binary"]);
  await opened(two);
  const e = await gone;
  assert.equal(e.code, 4001);
  assert.equal(s.desktop.controlled("owner"), true);
});

test("desktop: Lumina's clicks reach everyone watching, with where they land", async function (t) {
  const s = await start();
  t.after(s.close);
  const v = await viewer(s);
  const ev = s.socket("/v1/desktop/events?s=" + v.id);
  await opened(ev);
  const r = await s.call("/v1/run", { id: "c1", call: { name: "computer", args: { action: "click", x: 300, y: 140 } } });
  assert.equal(r.status, 200);
  const msg = await until(function () { return ev.inbox.map(function (m) { return JSON.parse(m); }).filter(function (m) { return m.type === "agent"; })[0]; });
  assert.equal(msg.action, "click");
  assert.equal(msg.x, 300);
  assert.equal(msg.y, 140);
  await until(function () { return ev.inbox.some(function (m) { return JSON.parse(m).type === "agent-done"; }); });
  const shot = await (await s.call("/v1/run", { id: "c2", call: { name: "computer", args: { action: "screenshot" } } })).json();
  assert.match(shot.image, /^data:image\/jpeg;base64,/);
});

test("desktop: bad or foreign sockets are refused", async function (t) {
  const s = await start();
  t.after(s.close);
  const v = await viewer(s);
  await assert.rejects(opened(s.socket("/v1/desktop/vnc?s=" + "n".repeat(32) + "&mode=watch")));
  await assert.rejects(opened(s.socket("/v1/desktop/nope?s=" + v.id)));
  /* a page on another site can't open your screen, even with the id */
  const res = await fetch(s.base + "/v1/desktop/events?s=" + v.id, {
    headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==", Origin: "https://evil.test" }
  }).catch(function (e) { return e; });
  assert.ok(res instanceof Error || res.status === 403, "foreign origin refused");
});

test("desktop: reset ends the viewer sessions", async function (t) {
  const s = await start();
  t.after(s.close);
  const v = await viewer(s);
  const ev = s.socket("/v1/desktop/events?s=" + v.id);
  await opened(ev);
  const c = closed(ev);
  await s.call("/v1/reset", {});
  assert.equal((await c).code, 4004);
  await assert.rejects(opened(s.socket("/v1/desktop/events?s=" + v.id)));
});

test("desktop: viewer page is framed only by Lumina and loads nothing from elsewhere", async function (t) {
  const s = await start();
  t.after(s.close);
  const r = await fetch(s.base + "/desktop");
  assert.equal(r.status, 200);
  const csp = r.headers.get("content-security-policy");
  assert.match(csp, /frame-ancestors 'self' https:\/\/app\.test/);
  assert.match(csp, /script-src 'self'/);
  assert.match(await r.text(), /desktop\.js/);
  assert.equal((await fetch(s.base + "/novnc/core/../../../server.js")).status, 404);
  assert.equal((await fetch(s.base + "/novnc/core/rfb.js")).status, require("node:fs").existsSync(path.join(RUNNER, "node_modules", "@novnc", "novnc")) ? 200 : 404);
});

test("desktop sessions: unused links expire; ids are long and random", function () {
  let t = 1000;
  const d = createDesktop({ now: function () { return t; } });
  const id = d.create("u1");
  assert.ok(id.length >= 30);
  assert.notEqual(d.create("u1"), id);
  t += 3 * 60 * 1000;
  assert.equal(d.use(id), null, "not used within 2 minutes");
  const id2 = d.create("u1");
  assert.equal(d.use(id2), "u1");
  t += 20 * 60 * 1000;
  assert.equal(d.use(id2), "u1", "still fine after 20 idle minutes");
  t += 31 * 60 * 1000;
  assert.equal(d.use(id2), null, "ends after 30 idle minutes");
  assert.equal(d.use("../../etc"), null);
});
