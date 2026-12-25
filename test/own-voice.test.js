/* Lumina's own voice: the text rules and the download in desktop/lib/voice,
   and js/tts.js, which plays it and falls back to the system's voice */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const zlib = require("zlib");
const crypto = require("crypto");
const { EventEmitter } = require("events");
const { Readable } = require("stream");

const LIB = path.join(__dirname, "..", "desktop", "lib", "voice");
const thai = require(path.join(LIB, "thai.js")), english = require(path.join(LIB, "english.js")), host = require(path.join(LIB, "host.js"));
const { createVoice, supported, FILES } = require(path.join(LIB, "index.js"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- text to sounds ---------------- */

test("English numbers, times and money are read as words", () => {
  const n = english.normalize;
  assert.equal(n("It costs $4.50"), "It costs four dollars fifty cents");
  assert.match(n("at 9:30 am"), /nine thirty AM/);
  assert.match(n("In 2026"), /twenty twenty six/);
  assert.match(n("the 21st"), /twenty first/);
  assert.match(n("50%"), /fifty percent/);
});
test("Thai numbers, times and signs are read the way people say them", () => {
  const n = thai.normalize;
  assert.match(n("9:30 น."), /เก้าโมงครึ่ง/);
  assert.match(n("20:00 น."), /สองทุ่ม/);
  assert.match(n("฿250"), /สองร้อยห้าสิบบาท/);
  assert.match(n("21 วัน"), /ยี่สิบเอ็ด/);
  assert.match(n("5555"), /ฮ่าฮ่าฮ่า/);
});
test("every sound either language makes is one the voice knows", () => {
  const vocab = JSON.parse(fs.readFileSync(path.join(LIB, "vocab.json"), "utf8"));
  const all = [["en", "Hi, I'm Lumi! PenCil's ClipForge app shipped 3 fixes at 9:05, e.g. the TTS & Supabase login (v2.1) — nice…"],
    ["th", "สวัสดีครับ พรุ่งนี้ประชุม 9:30 น. ส่งไฟล์ใน Discord ให้ครูด้วยนะ การ์ดราคา ฿1,250 ลด 10% แล้ว OK ไหม"]];
  for (const [lang, text] of all) {
    const p = host.plan(lang, text);
    assert.ok(p.length >= 1);
    for (const x of p) for (const c of x.sounds) assert.ok(vocab[c] !== undefined, lang + " " + JSON.stringify(c) + " in " + x.sounds);
  }
});
test("a long text is made in stretches the voice can take", () => {
  const p = host.plan("en", "This is one of many sentences about the same thing. ".repeat(30));
  assert.ok(p.length >= 25);
  p.forEach((x) => assert.ok(x.sounds.length <= 481));
  host.plan("th", "วันนี้อากาศดีมากเลยนะ".repeat(60)).forEach((x) => assert.ok(x.sounds.length <= 481));
});

/* ---------------- the download and the process ---------------- */

function fake(opt) {
  const o = opt || {}, body = Buffer.alloc(70000, 7), sent = [], procs = [];
  const sha = crypto.createHash("sha256").update(body).digest("hex");
  const files = { th: [{ key: "th", url: "https://x.test/th.onnx", size: body.length, sha }], en: [{ key: "en", url: "https://x.test/en.onnx", size: body.length, sha: sha }] };
  const dir = o.dir || fs.mkdtempSync(path.join(os.tmpdir(), "voice-"));
  const v = createVoice({
    dir, files, supported: o.supported === undefined ? true : o.supported, restMs: o.restMs || 60,
    fork: () => { const p = new EventEmitter(); p.got = []; p.postMessage = (m) => p.got.push(m); p.kill = () => { p.killed = true; setImmediate(() => p.emit("exit", 0)); }; procs.push(p); return p; },
    fetch: async () => (o.status ? { ok: false, status: o.status } : { ok: true, body: Readable.from([o.body || body.subarray(0, 30000), o.body ? Buffer.alloc(0) : body.subarray(30000)]) }),
    send: (c, m) => sent.push([c, m]), log: (e) => { sent.push(["log", e.message]); }
  });
  return { v, dir, sent, procs, body };
}
const until = async (f) => { for (let i = 0; i < 200 && !f(); i++) await sleep(5); assert.ok(f(), "never happened"); };

test("a voice is downloaded once, checked, and there the next time", async () => {
  const f = fake();
  assert.equal(f.v.say({ id: "a", lang: "en", text: "hi" }), false);
  f.v.prepare("en"); f.v.prepare("en");
  await until(() => f.v.status().en.state === "ready");
  assert.equal(fs.readdirSync(f.dir).length, 1);
  assert.equal(f.v.status().th.state, "none");
  assert.equal(fake({ dir: f.dir }).v.status().en.state, "ready");
});
test("a damaged or refused download leaves nothing behind and can be tried again", async () => {
  for (const o of [{ body: Buffer.alloc(70000, 8) }, { body: Buffer.alloc(90000, 7) }, { status: 503 }]) {
    const f = fake(o);
    f.v.prepare("en");
    await until(() => f.v.status().en.state === "failed");
    assert.deepEqual(fs.existsSync(f.dir) ? fs.readdirSync(f.dir) : [], []);
    assert.equal(f.v.prepare("en").en.state, "downloading");
    await until(() => f.v.status().en.state === "failed");
  }
});
test("the voice's process starts on the first line, ends after a rest, and never mid-line", async () => {
  const f = fake();
  f.v.prepare("en");
  await until(() => f.v.status().en.state === "ready");
  assert.equal(f.procs.length, 0);
  assert.equal(f.v.say({ id: "a", lang: "en", text: "hi", voice: "../../x", speed: 99 }), true);
  const p = f.procs[0], said = p.got.find((m) => m.act === "say");
  assert.equal(said.voice, "af_heart");
  assert.equal(said.speed, 2);
  await sleep(120);
  assert.ok(!p.killed, "still speaking");
  p.emit("message", { id: "a", end: true });
  await until(() => p.killed);
  f.v.say({ id: "b", lang: "en", text: "again" });
  assert.equal(f.procs.length, 2);
  f.v.stop();
});
test("a call's second language is only loaded ahead where there is room", async () => {
  const f = fake();
  f.v.prepare("en"); f.v.prepare("th");
  await until(() => f.v.status().en.state === "ready" && f.v.status().th.state === "ready");
  f.v.warm("th"); f.v.warm("en", true);
  assert.deepEqual(f.procs[0].got.filter((m) => m.act === "warm").map((m) => [m.lang, m.extra]), [["th", false], ["en", true]]);
  assert.equal(f.procs[0].got[0].one, os.totalmem() < 20e9);
  f.v.stop();
});
test("when the process dies, its lines are ended so the system's voice can take them", async () => {
  const f = fake();
  f.v.prepare("en");
  await until(() => f.v.status().en.state === "ready");
  f.v.say({ id: "a", lang: "en", text: "hi" });
  f.procs[0].emit("exit", 1);
  const last = f.sent[f.sent.length - 1];
  assert.equal(last[0], "voice:audio");
  assert.deepEqual([last[1].id, last[1].end, last[1].error], ["a", true, "stopped"]);
});
test("small or unusual computers keep the system's voice", () => {
  assert.equal(supported({ platform: "win32", arch: "x64", memory: 8e9 }), true);
  assert.equal(supported({ platform: "win32", arch: "x64", memory: 4e9 }), false);
  assert.equal(supported({ platform: "darwin", arch: "x64", memory: 16e9 }), false);
  assert.equal(fake({ supported: false }).v.prepare("en").supported, false);
});
test("the voices' addresses, sizes and hashes are complete", () => {
  Object.values(FILES).flat().forEach((f) => { assert.match(f.url, /^https:\/\/github\.com\/.+\/releases\/download\//); assert.match(f.sha, /^[0-9a-f]{64}$/); assert.ok(f.size > 1e5); });
  for (const n of ["af_heart", "am_michael", "af_bella", "am_fenrir", "af_sarah", "am_puck"]) assert.equal(fs.statSync(path.join(LIB, "data", "voice-" + n + ".bin")).size, 510 * 256 * 2);
  assert.ok(zlib.gunzipSync(fs.readFileSync(path.join(LIB, "data", "th.tsv.gz"))).length > 1e6);
});

/* ---------------- js/tts.js ---------------- */

function page(o) {
  const log = { system: [], own: [], played: 0 };
  let audio = null, status = null;
  const voices = [{ name: "Microsoft Pattara", lang: "th-TH", voiceURI: "p", default: true }, { name: "Microsoft Premwadee Online (Natural)", lang: "th-TH", voiceURI: "q" }, { name: "Microsoft David", lang: "en-US", voiceURI: "d" }];
  const ctx = {
    console, setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 40)), clearTimeout, Promise, Float32Array,
    SpeechSynthesisUtterance: function (t) { this.text = t; },
    speechSynthesis: { getVoices: () => voices, cancel() {}, speak(u) { log.system.push([u.text, u.voice && u.voice.name]); setTimeout(() => u.onend(), 2); } },
    AudioContext: function () {
      return { state: "running", currentTime: 0, destination: {}, suspend: async () => {}, resume: async () => {}, createGain: () => ({ gain: {}, connect() {} }),
        createBuffer: (c, n) => ({ duration: n / 24000, copyToChannel() {} }),
        createBufferSource: () => { const s = { playbackRate: {}, connect() {}, stop() {}, start() { log.played++; setTimeout(() => s.onended && s.onended(), 2); } }; return s; } };
    }
  };
  if (o && o.own) ctx.luminaDesktop = { voice: { status: async () => o.own, onStatus: (f) => { status = f; }, onAudio: (f) => { audio = f; }, say: async (m) => { log.own.push(m); return o.say ? o.say(m, (x) => setTimeout(() => audio(x), 1)) : true; }, skip: async () => {}, warm: async () => {}, prepare: async (l) => { log.prepared = l; } } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "tts.js"), "utf8"), ctx);
  return { tts: ctx.LM.tts, log, status: (s) => status(s) };
}
const READY = { supported: true, th: { state: "ready", mb: 326 }, en: { state: "ready", mb: 92 } };
const read = (tts, text, lang) => new Promise((yes) => { let started = 0; tts.line(text, { lang, voice: tts.best(lang) }).play(() => started++, () => yes(started)); });

test("on the website the best system voice reads", async () => {
  const p = page();
  assert.equal(p.tts.own, null);
  assert.equal(await read(p.tts, "สวัสดี", "th-TH"), 1);
  assert.deepEqual(p.log.system, [["สวัสดี", "Microsoft Premwadee Online (Natural)"]]);
});
test("in the desktop app Lumina's own voice reads, and starts once", async () => {
  const p = page({ own: READY, say: (m, send) => { send({ id: m.id, pcm: new Float32Array(2400), pause: 0.1 }); send({ id: m.id, pcm: new Float32Array(2400), pause: 0.1 }); send({ id: m.id, end: true }); return true; } });
  await sleep(5);
  assert.equal(p.tts.best("th-TH").name, "Lumina Mali (Natural)");
  assert.equal(p.tts.best("en-US").name, "Lumina Heart (Natural)");
  assert.equal(await read(p.tts, "hello", "en-US"), 1);
  assert.deepEqual([p.log.system.length, p.log.played, p.log.own[0].voice], [0, 2, "af_heart"]);
});
test("the system's voice reads the line when Lumina's own is refused, fails or stays silent", async () => {
  for (const say of [() => false, () => { throw new Error("gone"); }, (m, send) => { send({ id: m.id, end: true, error: "out of memory" }); return true; }, () => true]) {
    const p = page({ own: READY, say });
    await sleep(5);
    assert.equal(await read(p.tts, "hello", "en-US"), 1);
    assert.deepEqual(p.log.system, [["hello", "Microsoft David"]]);
    assert.equal(p.log.played, 0);
  }
});
test("a voice that failed isn't tried again, so companions sound different from each other", async () => {
  const p = page({ own: READY, say: (m, send) => { send({ id: m.id, end: true, error: "no such library" }); return true; } });
  await sleep(5);
  await read(p.tts, "one", "en-US");
  assert.equal(p.tts.best("en-US").name, "Microsoft David");
  assert.equal(p.tts.best("th-TH").own, true, "the Thai one may still work");
  await read(p.tts, "two", "en-US");
  assert.equal(p.log.own.length, 1);
  assert.equal(p.log.system.length, 2);
});
/* the website's voices: what the page asks the server for, and what it does without an answer */
function web(o) {
  const p = page(), asked = [];
  const ctx = { console, setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 60)), clearTimeout, Promise, Float32Array, AbortController, location: { protocol: "https:" },
    LM: { voice: { active: () => false }, ui: { toast: (t) => p.log.told = (p.log.told || []).concat(t) } }, Date: o.now ? { now: o.now } : Date,
    speechSynthesis: { getVoices: () => o.system || [], cancel() {}, speak(u) { p.log.system.push(u.text); setTimeout(() => u.onend(), 2); } }, SpeechSynthesisUtterance: function (t) { this.text = t; },
    AudioContext: function () { return { state: "running", currentTime: 0, destination: {}, suspend: async () => {}, resume: async () => {}, createGain: () => ({ gain: {}, connect() {} }),
      decodeAudioData: (d, yes) => yes({ duration: 1 }), createBufferSource: () => { const s = { playbackRate: {}, connect() {}, stop() {}, start() { p.log.played++; setTimeout(() => s.onended && s.onended(), 2); } }; return s; } }; },
    fetch: async (url, init) => { asked.push([url, init && init.body ? JSON.parse(init.body) : null]);
      if (!init || !init.method) return { ok: true, json: async () => ({ voices: o.voices || ["af_heart", "am_michael", "F1", "mali", "fah"] }) };
      const said = JSON.parse(init.body); if (o.limited) return { ok: false, status: 429, json: async () => ({ error: { code: "voice_limit", message: "used up", resetsAt: o.limited } }) };
      return o.fail && o.fail(said) ? { ok: false, status: 503 } : { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "tts.js"), "utf8"), ctx);
  return { tts: ctx.LM.tts, log: p.log, asked };
}
test("on the website, Thai and English each get a voice made by the server", async () => {
  const w = web({ system: [{ name: "Kanya", lang: "th-TH", voiceURI: "k" }] });
  await sleep(5);
  assert.equal(w.tts.best("th-TH").id, "mali");
  assert.equal(w.tts.best("en-US").id, "af_heart");
  await read(w.tts, "สวัสดี", "th-TH"); await read(w.tts, "Hello there.", "en-US");
  assert.deepEqual(w.asked.filter((a) => a[1]).map((a) => a[1].voice), ["mali", "af_heart"]);
  assert.deepEqual([w.log.played, w.log.system.length], [2, 0]);
});
test("a voice picked before the newer ones came keeps its name", async () => {
  const w = web({});
  await sleep(5);
  assert.equal(w.tts.best("en-US", "lumina-web:M1").name, "Lumina Leo (Natural)");
});
test("a reply is cut so that no piece leaves a silence before the next", async () => {
  const w = web({});
  const text = "Honestly, I'd make egg fried rice. Use cold rice and a really hot pan, push the rice to the side, scramble the eggs in the empty space, and then mix it all with a bit of soy sauce at the very end. It takes ten minutes.";
  const got = w.tts.pieces(text, { lang: "en-US", voice: { cloud: true } }, {});
  assert.deepEqual([...got], ["Honestly, I'd make egg fried rice.", "Use cold rice and a really hot pan,", "push the rice to the side,", "scramble the eggs in the empty space,", "and then mix it all with a bit of soy sauce at the very end. It takes ten minutes."]);
  /* the iPhone apps check the same cuts in their self tests */
  for (const p of ["ios/Lumina", "ios-bot/LuminaBot"]) {
    const swift = fs.readFileSync(path.join(__dirname, "..", p, "Core/SelfTest.swift"), "utf8");
    [...got].forEach((one) => assert.ok(swift.includes(JSON.stringify(one)), p + ": " + one));
  }
  /* made at 0.7 s a second, one after the other */
  let ready = 0, said = 0;
  got.forEach((one, i) => { const s = one.length / 16; ready += 0.7 * s; if (i) assert.ok(ready <= said + 0.01, one); said = Math.max(said, ready) + s; });
  assert.deepEqual([...w.tts.pieces("สวัสดี, วันนี้เป็นไงบ้าง", { lang: "th-TH", voice: { cloud: true } }, {})], ["สวัสดี, วันนี้เป็นไงบ้าง"]);
});
test("Edge's own natural Thai voice, which sounds better, still goes first", async () => {
  const w = web({ system: [{ name: "Microsoft Premwadee Online (Natural) - Thai (Thailand)", lang: "th-TH", voiceURI: "q" }] });
  await sleep(5);
  assert.match(w.tts.best("th-TH").name, /Premwadee/);
});
test("Thai failing on the server leaves English alone", async () => {
  const w = web({ system: [{ name: "Kanya", lang: "th-TH", voiceURI: "k" }], fail: (s) => /[ก-๙]/.test(s.text) });
  await sleep(5);
  await read(w.tts, "หนึ่ง", "th-TH"); await read(w.tts, "สอง", "th-TH");
  assert.deepEqual(w.log.system, ["หนึ่ง", "สอง"]);
  assert.equal(w.tts.best("th-TH").name, "Kanya");
  assert.equal(w.tts.best("en-US").id, "af_heart");
});
test("past the speech limit the system's voice reads, the page says so once and stops asking until it's over", async () => {
  let now = 1e12;
  const o = { now: () => now, system: [{ name: "Samantha", lang: "en-US", voiceURI: "s" }], limited: 1e12 + 3600000 };
  const w = web(o), posts = () => w.asked.filter((a) => a[1]).length;
  await sleep(5);
  const voice = w.tts.best("en-US");
  assert.equal(voice.id, "af_heart");
  await read(w.tts, "One.", "en-US");
  assert.equal(w.tts.best("en-US").name, "Samantha");
  /* a talk that had already picked the natural voice */
  await new Promise((done) => w.tts.line("Two.", { lang: "en-US", voice }).play(() => {}, done));
  w.tts.warm(["en-US"]);
  assert.deepEqual([w.log.system, w.log.told, posts(), w.asked.length], [["One.", "Two."], ["used up"], 1, 2]);
  now += 3600001; o.limited = 0;
  assert.equal(w.tts.best("en-US").id, "af_heart");
  await read(w.tts, "Three.", "en-US");
  assert.deepEqual([w.log.played, posts()], [1, 2]);
});
test("a talk gets the server's voices ready once, not at every line", async () => {
  let now = 1e12;
  const w = web({ now: () => now });
  await sleep(5);
  w.tts.warm(["en-US", "th-TH"]); w.tts.warm(["en-US"]);
  now += 300000;
  w.tts.warm(["th-TH"]);
  assert.deepEqual(w.asked.map((a) => a[0]).filter((u) => /warm/.test(u)), ["/api/speak?warm=en2,th", "/api/speak?warm=th"]);
});
test("while a voice downloads, the system's reads and the call can say so", async () => {
  const p = page({ own: { supported: true, th: { state: "none", mb: 326, percent: 0 }, en: { state: "ready", mb: 92 } } });
  await sleep(5);
  assert.equal(p.tts.best("th-TH").own, undefined, "companions still get different system voices");
  p.tts.warm(["th-TH"]);
  assert.equal(p.log.prepared, "th");
  p.status({ supported: true, th: { state: "downloading", mb: 326, percent: 12 }, en: { state: "ready", mb: 92 } });
  assert.deepEqual(Object.values(p.tts.news(["en-US", "th-TH"])), ["th", 326, 12]);
  await read(p.tts, "สวัสดี", "th-TH");
  assert.equal(p.log.own.length, 0);
  assert.equal(p.log.system.length, 1);
});
test("the Rust server and the offline copy know the new file", () => {
  assert.match(fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8"), /"\/js\/tts\.js"/);
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.indexOf("js/tts.js") > 0 && html.indexOf("js/tts.js") < html.indexOf("js/voice.js"));
});
