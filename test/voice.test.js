/* js/voice.js: turning a streamed reply into sentences to read aloud, and
   the mic beside Send, which must go off the moment it is pressed again */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function load(more) {
  const on = {};
  const ctx = Object.assign({ window: {}, navigator: { language: "en-US" }, setTimeout, clearTimeout, console,
    document: { readyState: "complete", hidden: false, getElementById: () => null, addEventListener: (k, f) => { on[k] = f; } },
    addEventListener: (k, f) => { on[k] = f; }, localStorage: { getItem: () => null, setItem() {} } }, more);
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "voice.js"), "utf8"), ctx);
  ctx.LM.on = on;
  return more ? ctx : ctx.LM.voice;
}
const voice = load();

function chunks(pieces) {
  const out = [];
  const c = voice._Chunker((s) => out.push(s), () => "CODE");
  pieces.forEach((p) => c.push(p));
  c.end();
  return out;
}

test("sentences come out as soon as they end, even mid-stream", () => {
  const out = [];
  const c = voice._Chunker((s) => out.push(s), () => "CODE");
  c.push("Sure, here's the plan for today. First");
  assert.deepEqual(out, ["Sure, here's the plan for today."]);
  c.push(" we fix the bug.");
  c.end();
  assert.deepEqual(out, ["Sure, here's the plan for today.", "First we fix the bug."]);
});

test("markdown is spoken as plain words", () => {
  assert.deepEqual(chunks(["## Steps\n", "- **Open** [the settings](https://x.y) page.\n", "- Press `Save`.\n"]),
    ["Steps", "Open the settings page.", "Press Save."]);
});

test("code blocks are skipped with one note", () => {
  assert.deepEqual(chunks(["Run this:\n```js\nconsole.log(1);\n``", "`\nThen this:\n```\nls\n```\nDone now."]),
    ["Run this:", "CODE", "Then this:", "Done now."]);
});

test("the first phrase goes out early, so the voice starts sooner", () => {
  assert.deepEqual(chunks(["Start with the chemistry sheet, because it's due first. Then rest a bit, because you can."]),
    ["Start with the chemistry sheet,", "because it's due first.", "Then rest a bit, because you can."]);
  assert.deepEqual(chunks(["Yes, you can do that today."]), ["Yes, you can do that today."]);
  assert.equal(chunks(["ได้เลยครับผม เดี๋ยวช่วยดูให้ พรุ่งนี้ว่างไหม"])[0], "ได้เลยครับผม");
});

test("long Thai text without full stops is cut at a space", () => {
  const th = "วันนี้อากาศดีมาก เหมาะกับการออกไปเดินเล่นที่สวนสาธารณะใกล้บ้าน ".repeat(4);
  const out = chunks([th]);
  assert.ok(out.length >= 2);
  out.forEach((s) => assert.ok(s.length <= 150, s));
});

test("asking to switch language", () => {
  assert.equal(voice._requestedLanguage("Can you speak English please"), "en-US");
  assert.equal(voice._requestedLanguage("พูดภาษาไทยหน่อย"), "th-TH");
  assert.equal(voice._requestedLanguage("What's a good Thai restaurant near the office that is open late tonight"), null);
});

/* ---------- the mic beside Send ---------- */

const tick = () => new Promise((r) => setImmediate(r));

/* a microphone and a speech model that only move when told to */
function studio() {
  const s = { tracks: [], frames: null, opens: [], rests: 0, heard: [], texts: [], states: [], ends: [] };
  const node = () => ({ connect() {}, disconnect() {}, gain: {} });
  class AC {
    constructor() { this.sampleRate = 16000; }
    createMediaStreamSource() { return node(); }
    createAnalyser() { return node(); }
    createGain() { return node(); }
    createScriptProcessor() { s.proc = node(); return s.proc; }
    close() {}
  }
  s.ctx = load({
    luminaDesktop: {}, AudioContext: AC, setImmediate,
    navigator: { language: "en-US", mediaDevices: { getUserMedia: () => new Promise((yes) => s.opens.push(() => {
      const t = { on: true, stop() { t.on = false; } };
      s.tracks.push(t);
      yes({ getTracks: () => [t] });
    })) } }
  });
  s.ctx.LM.whisper = {
    ready: () => false,
    use: () => new Promise((yes, no) => { s.loaded = yes; s.failed = no; }),
    hear: (name, pcm) => new Promise((yes) => s.heard.push({ pcm, say: (text) => yes({ text, lang: "en-US" }) })),
    rest: () => { s.rests++; }
  };
  s.press = () => s.ctx.LM.voice.dictate({ lang: "en-US", auto: true, onText: (t) => s.texts.push(t), onState: (x) => s.states.push(x), onEnd: (e) => s.ends.push(e) });
  /* seconds of a loud or a silent room, 0.1 s at a time */
  s.sound = (sec, loud) => { for (let i = 0; i < sec * 10; i++) if (s.proc.onaudioprocess) s.proc.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(1600).fill(loud ? 0.2 : 0) } }); };
  return s;
}

test("the mic stops at once, even while the speech model is still loading", async () => {
  const s = studio();
  const mic = s.press();
  s.opens[0]();
  await tick();
  assert.deepEqual(s.states, ["loading"]);
  s.sound(1, true);
  mic.stop();
  assert.equal(s.tracks[0].on, false, "the microphone is off");
  assert.deepEqual(s.ends, [""], "and the button knows without waiting for the model");
  /* what was said before the stop still arrives */
  await tick();
  s.heard[0].say("call mum");
  await tick();
  assert.deepEqual(s.texts, ["call mum"]);
  assert.ok(s.rests >= 1, "the model may leave");
});

test("a microphone that opens after the stop, or twice, never stays on", async () => {
  const s = studio();
  s.press().stop();
  const second = s.press();
  s.opens[1]();
  await tick();
  s.opens[0]();          /* the first request is answered last */
  await tick();
  assert.deepEqual(s.tracks.map((t) => t.on), [true, false]);
  second.stop();
  assert.deepEqual(s.tracks.map((t) => t.on), [false, false]);
});

test("the mic goes off when the model can't load, the window hides or the page leaves", async () => {
  for (const how of ["load", "hide", "leave", "tray"]) {
    const s = studio();
    s.press();
    s.opens[0]();
    await tick();
    if (how === "load") s.failed(new Error("offline"));
    if (how === "hide") { s.ctx.document.hidden = true; s.ctx.LM.on.visibilitychange(); }
    if (how === "leave") s.ctx.LM.on.pagehide();
    if (how === "tray") s.ctx.LM.voice.hush();
    await tick();
    assert.equal(s.tracks[0].on, false, how);
    assert.equal(s.ends.length, 1, how);
    assert.equal(!!s.ends[0], how === "load", how);
  }
});

test("turns that pile up behind a slow model go together, one at a time", async () => {
  const s = studio();
  const mic = s.press();
  s.opens[0]();
  await tick();
  s.loaded();
  for (let i = 0; i < 4; i++) { s.sound(2, true); s.sound(1.5, false); }
  await tick();
  assert.equal(s.heard.length, 1);
  s.heard[0].say("one");
  await tick();
  assert.equal(s.heard.length, 2);
  assert.ok(s.heard[1].pcm.length > 2.5 * s.heard[0].pcm.length);
  s.heard[1].say("two three four");
  await tick();
  assert.deepEqual(s.texts, ["one", "one two three four"]);
  mic.stop();
});

test("the loudness line: a quiet room is flat, talking is halfway, close and loud is full", () => {
  assert.equal(voice._loudness(0), 0);
  assert.equal(voice._loudness(0.0015), 0);
  const talk = voice._loudness(0.03);
  assert.ok(talk > 0.4 && talk < 0.7, String(talk));
  assert.equal(voice._loudness(0.5), 1);
});

/* a call on this computer's own speech model, fed sound by hand:
   loud(ms) and quiet(ms); `parts` is what the model writes for each stretch */
async function talkOnWhisper(parts, sent, extra) {
  const heard = [], el = () => { const e = { dataset: {}, style: { getPropertyValue: () => "", setProperty() {} }, children: [], hidden: false, offsetParent: {}, textContent: "", classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, removeAttribute() {}, addEventListener() {}, focus() {}, insertBefore() {}, appendChild() {}, append() {}, getContext: () => null, elements: {} };
    e.querySelector = () => el(); e.querySelectorAll = () => []; e.voice = { innerHTML: "" }; e.speed = {}; e.speedOut = {}; e.engine = {}; e.voiceTh = {}; e.bargeIn = {}; return e; };
  let proc = null, n = 0;
  class AC { constructor() { this.sampleRate = 16000; this.destination = {}; }
    createMediaStreamSource() { return { connect() {} }; } createAnalyser() { return { connect() {}, getFloatTimeDomainData() {} }; }
    createScriptProcessor() { proc = { connect() {}, disconnect() {} }; return proc; } createGain() { return { gain: {}, connect() {} }; } close() { return Promise.resolve(); } }
  const seat = el();
  const ctx = load({ performance, AudioContext: AC, requestAnimationFrame: () => 0, cancelAnimationFrame() {}, setInterval: () => 0, clearInterval() {}, luminaDesktop: {},
    navigator: { language: "en-US", mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } },
    document: { readyState: "complete", hidden: false, body: el(), activeElement: null, getElementById: () => null, querySelector: () => seat, querySelectorAll: () => [], createElement: el, addEventListener() {}, removeEventListener() {} } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "bot-core.js"), "utf8"), ctx);
  ctx.LM.whisper = { ready: () => true, use: async () => {}, rest() {}, hear: async (_, pcm) => { heard.push(pcm.length / 16); return { text: parts[Math.min(n++, parts.length - 1)], lang: "en-US", ms: 50 }; } };
  const spoken = [];
  ctx.LM.tts = { onChange() {}, news: () => "", warm() {}, unlock() {}, voices: () => [], score: () => 0, best: () => null, pieces: (t) => [t], line: (s) => { spoken.push(s); return { play() {}, cancel() {} }; } };
  ctx.LM.ui = { toast() {} };
  const host = Object.assign({ title: "x", bot: true, mount() {}, seat: () => seat, busy: () => false, stop() {}, voice: () => ({}), hangUp: ctx.LM.botCore.hangUp, onEnd() { host.over = true; },
    send: async (t, out) => { sent.push(t); if (extra && extra.reply) for (const d of extra.reply) out.delta(d); return {}; } }, extra && extra.host);
  await ctx.LM.voice.start(host);
  const feed = async (ms, v) => { for (let t = 0; t < ms; t += 128) { if (!proc.onaudioprocess) return; const d = new Float32Array(2048).fill(v); proc.onaudioprocess({ inputBuffer: { getChannelData: () => d } }); await new Promise((r) => setImmediate(r)); } };
  return { loud: (ms) => feed(ms, 0.2), quiet: (ms) => feed(ms, 0.0005), heard, spoken, over: () => !!host.over, settle: () => new Promise((r) => setTimeout(r, 30)) };
}

test("stopping two seconds to think never ends your turn, whatever the words look like", async () => {
  for (const s of ["I want to tell you something.", "What time is it?", "Thanks.", "yes", "พรุ่งนี้อากาศเป็นยังไงครับ"]) assert.ok(voice.turnPause(s) >= 2500, s);
  assert.ok(voice.turnPause("remind me to call mum and") >= 4000);
  const sent = [];
  /* the speech model ends half a sentence with a full stop of its own */
  const c = await talkOnWhisper(["I was thinking.", "I was thinking. We could go to the beach."], sent);
  await c.loud(1500); await c.quiet(2100);
  assert.deepEqual(sent, []);
  await c.loud(1500); await c.quiet(3300); await c.settle();
  assert.deepEqual(sent, ["I was thinking. We could go to the beach."]);
});
test("talking for a minute isn't cut off: it's written down in parts", async () => {
  const sent = [], c = await talkOnWhisper(["one", "two", "three"], sent);
  await c.loud(60000); assert.deepEqual(sent, []);
  await c.quiet(3300); await c.settle();
  assert.deepEqual(sent, ["one two three"]);
  assert.ok(c.heard.every((ms) => ms < 30000), c.heard);
});
test("hanging up ends the talk: your words, or the AI's sign when they were unusual", async () => {
  let sent = [], c = await talkOnWhisper(["Lumi, hang up."], sent);
  await c.loud(1200); await c.quiet(1300); await c.settle();
  assert.deepEqual([sent.length, c.over(), c.spoken.length], [0, true, 0]);
  sent = []; c = await talkOnWhisper(["Okay I'm off, let me go."], sent, { reply: ["[Call", " ended]"] });
  await c.loud(1200); await c.quiet(3300); await c.settle();
  assert.deepEqual([sent.length, c.over(), c.spoken.length], [1, true, 0]);
  sent = []; c = await talkOnWhisper(["Good night."], sent, { reply: ["Sleep ", "well, talk soon."] });
  await c.loud(1200); await c.quiet(3300); await c.settle();
  assert.equal(c.over(), false);
  assert.match(c.spoken.join(" "), /^Sleep well, talk soon\./);
});
