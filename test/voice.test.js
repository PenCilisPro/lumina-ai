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
