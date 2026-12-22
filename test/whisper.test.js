/* js/whisper.js: the speech model lives in a worker that ends by itself, and
   the processor takes over when the graphics card can't do it */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const src = fs.readFileSync(path.join(__dirname, "..", "js", "whisper.js"), "utf8").replace(/\r\n/g, "\n");   /* git on Windows */
const tick = () => new Promise((r) => setImmediate(r));

function load(saved) {
  const store = Object.assign({}, saved), workers = [], timers = [];
  class FakeWorker {
    constructor() { this.sent = []; workers.push(this); }
    postMessage(m) { this.sent.push(m); }
    terminate() { this.ended = true; }
    answer(ok, i) { const m = this.sent[i === undefined ? this.sent.length - 1 : i]; this.onmessage({ data: { id: m.id, ok } }); }
    on(device) { this.onmessage({ data: { device } }); }
    fail(error) { this.onmessage({ data: { id: this.sent[this.sent.length - 1].id, error } }); }
  }
  const ctx = { console: { warn() {} }, navigator: { hardwareConcurrency: 8, onLine: true }, Worker: FakeWorker, Blob: class {}, URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} },
    localStorage: { getItem: (k) => k in store ? store[k] : null, setItem: (k, v) => { store[k] = v; } },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, on: true }); return timers.length; }, clearTimeout: (n) => { if (timers[n - 1]) timers[n - 1].on = false; } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return { W: ctx.LM.whisper, workers, store, fire: (ms) => { const t = timers.filter((x) => x.on && x.ms === ms).pop(); assert.ok(t, "a " + ms + " ms timer"); t.on = false; t.fn(); } };
}

test("the model never loads in the page itself", () => {
  const page = src.replace(/function workerMain\(\) \{[\s\S]*?\n {2}\}\n/, "");
  assert.ok(page.length < src.length);
  assert.doesNotMatch(page, /import\(|pipeline\(/);
  for (const f of ["voice.js", "attach.js"]) assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "..", "js", f), "utf8"), /transformers@|pipeline\(/, f);
});

test("one worker is shared, and ends once nobody uses it", async () => {
  const x = load();
  const a = x.W.use("voice"), b = x.W.use("voice");
  assert.equal(x.workers.length, 1);
  x.workers[0].answer({ device: "webgpu" });
  await a; await b;
  assert.ok(x.W.ready("voice"));
  x.W.rest("voice");
  const turn = x.W.hear("voice", new Float32Array(9), { lang: "en-US", auto: true });  /* used again: it stays */
  await tick();
  assert.equal(x.workers[0].sent[1].threads, undefined);
  x.workers[0].answer({ text: "สวัสดี", lang: "th", ms: 100, device: "webgpu" });
  assert.equal((await turn).lang, "th-TH");
  x.W.rest("voice");
  x.fire(30000);
  assert.ok(x.workers[0].ended);
  assert.equal(x.W.ready("voice"), false);
});

test("stopped while loading: it finishes, waits a little and leaves", async () => {
  const x = load();
  const a = x.W.use("voice");
  x.W.rest("voice");
  x.fire(30000);
  assert.ok(!x.workers[0].ended, "still loading");
  x.workers[0].answer({ device: "wasm" });
  await a;
  x.fire(30000);
  assert.ok(x.workers[0].ended);
});

test("a graphics card that fails or hangs hands over to the processor", async () => {
  for (const how of ["fail", "hang"]) {
    const x = load();
    const a = x.W.use("voice");
    assert.equal(x.workers[0].sent[0].gpu, true);
    x.workers[0].on("webgpu");
    if (how === "fail") x.workers[0].fail("no adapter"); else x.fire(40000);
    await tick(); await tick();
    assert.ok(x.workers[0].ended, how);
    assert.equal(x.workers[1].sent[0].gpu, false);
    x.workers[1].answer({ device: "wasm" });
    assert.equal((await a).device, "wasm");
    assert.equal(x.store["lumina.voice.nogpu"], "1");
  }
});

test("several cores that don't work here leave the graphics card out of it", async () => {
  const x = load({ "lumina.voice.nogpu": "1" });
  const a = x.W.use("voice");
  assert.equal(x.workers[0].sent[0].threads, 4);
  x.workers[0].on("wasm");
  x.workers[0].fail("no available backend found");
  await tick(); await tick();
  assert.equal(x.workers[1].sent[0].threads, 1);
  x.workers[1].answer({ device: "wasm" });
  await a;
  assert.equal(x.store["lumina.whisper.onethread"], "1");
});

test("no connection isn't the graphics card's fault, and it can be tried again", async () => {
  const x = load();
  const a = x.W.use("voice");
  x.workers[0].fail("Failed to fetch");
  await assert.rejects(a, /fetch/);
  assert.equal(x.store["lumina.voice.nogpu"], undefined);
  x.W.use("voice").catch(() => {});
  assert.equal(x.workers.length, 2);
});

test("a graphics card that breaks in the middle of a turn loses nothing", async () => {
  const x = load();
  const a = x.W.use("voice");
  x.workers[0].answer({ device: "webgpu" });
  await a;
  const turn = x.W.hear("voice", new Float32Array(9), { lang: "en-US" });
  await tick();
  x.workers[0].fail("device lost");
  await tick(); await tick();
  x.workers[1].answer({ device: "wasm" });
  await tick(); await tick();
  x.workers[1].answer({ text: "hello", lang: "en", ms: 5, device: "wasm" });
  assert.equal((await turn).text, "hello");
});

test("the quicker of the two is used", () => {
  const gpu = (s) => load({ "lumina.whisper.speed.v1": JSON.stringify(s) }).W._wantGpu();
  assert.equal(gpu({}), true);
  assert.equal(gpu({ webgpu: 900 }), true);
  assert.equal(gpu({ webgpu: 9000 }), false, "slow: find out what the processor does");
  assert.equal(gpu({ webgpu: 9000, wasm: 4000 }), false);
  assert.equal(gpu({ webgpu: 5000, wasm: 12000 }), true);
});
