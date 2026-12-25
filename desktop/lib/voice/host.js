/* Lumina desktop — the process that makes Lumina's voice (Electron
   utilityProcess, started by index.js). Everything heavy is here: the window
   never waits for it, and ending the process gives its memory back.

   in:  { act: "say", id, lang, text, voice, speed }  { act: "skip", id }
   out: { id, pcm: Float32Array, pause }  one stretch of speech, in order
        { id, end: true, error? }                                       */
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const os = require("os");
const thai = require("./thai");
const english = require("./english");

const RATE = 24000;
const MAX = 480;            /* sounds the voice takes in one go (its limit is 510) */
const port = process.parentPort;
const lists = {}, voices = {}, sessions = {};
let files = {}, one = false, vocab = null, ort = null, tuning = null;

function list(name) {
  if (!lists[name]) {
    lists[name] = new Map(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, "data", name + ".tsv.gz"))).toString("utf8").split("\n").map(function (l) { return l.split("\t"); }));
  }
  return lists[name];
}
function half(h) {
  const e = (h >> 10) & 31, f = h & 1023, s = h & 32768 ? -1 : 1;
  return e === 0 ? s * f * Math.pow(2, -24) : s * (1 + f / 1024) * Math.pow(2, e - 15);
}
/* Voices made by mixing others. A row is 256 numbers: the first 128 are how
   it sounds, the rest how it talks (pitch, pace, melody).
   English "dawn": two voices averaged, warm and easy.
   Thai: the Thai voice (som) is the only one trained, so the others lean it
   towards an English voice by these two amounts. Picked from a dozen mixes by
   a model that scores how natural speech sounds, and checked by having
   Whisper read them back: as clear as som's own, or clearer. */
const BLENDS = { dawn: [["af_heart", 0.6], ["bf_emma", 0.4]] };
const THAI = { mali: ["af_heart", 0.5, 0.5], fah: ["am_michael", 0.5, 0.6], tawan: ["am_fenrir", 0.4, 0.6], nont: ["am_puck", 0.5, 0.7] };

/* 510 rows of 256: which row depends on how much is said */
function voice(name) {
  if (!voices[name]) {
    if (name === "som") voices[name] = npy(fs.readFileSync(files.thVoice));
    else if (THAI[name]) {
      const [other, sound, talk] = THAI[name], a = voice("som"), b = voice(other), v = new Float32Array(a.length);
      for (let i = 0; i < v.length; i++) { const w = i % 256 < 128 ? sound : talk; v[i] = a[i] * (1 - w) + b[i] * w; }
      voices[name] = v;
    } else if (BLENDS[name]) {
      const parts = BLENDS[name].map(function (p) { return [voice(p[0]), p[1]]; }), v = new Float32Array(parts[0][0].length);
      parts.forEach(function (p) { for (let i = 0; i < v.length; i++) v[i] += p[0][i] * p[1]; });
      voices[name] = v;
    } else {
      const b = fs.readFileSync(path.join(__dirname, "data", "voice-" + name + ".bin")), v = new Float32Array(b.length / 2);
      for (let i = 0; i < v.length; i++) v[i] = half(b.readUInt16LE(i * 2));
      voices[name] = v;
    }
  }
  return voices[name];
}
function npy(b) {
  const at = 10 + b.readUInt16LE(8);
  return new Float32Array(b.buffer.slice(b.byteOffset + at, b.byteOffset + b.length));
}

async function session(lang) {
  if (!sessions[lang]) {
    ort = ort || require("onnxruntime-node");
    if (one) for (const l of Object.keys(sessions)) { const s = sessions[l]; delete sessions[l]; await (await s).release(); }
    sessions[lang] = ort.InferenceSession.create(files[lang], tuning || {
      /* its memory is handed back after every sentence instead of being kept */
      enableCpuMemArena: false, enableMemPattern: false,
      intraOpNumThreads: Math.max(1, Math.min(4, Math.round(os.cpus().length * 0.6)))
    });
    sessions[lang].catch(function () { delete sessions[lang]; });
  }
  return sessions[lang];
}

async function speak(lang, sounds, name, speed) {
  vocab = vocab || JSON.parse(fs.readFileSync(path.join(__dirname, "vocab.json"), "utf8"));
  const ids = [];
  for (const c of sounds) if (vocab[c] !== undefined) ids.push(vocab[c]);
  if (!ids.length) return null;
  const s = await session(lang), style = voice(name), row = Math.min(ids.length, 510) - 1, n = s.inputNames;
  const feeds = {};
  feeds[n[0]] = new ort.Tensor("int64", BigInt64Array.from([0].concat(ids, 0), BigInt), [1, ids.length + 2]);
  feeds[n[1]] = new ort.Tensor("float32", style.slice(row * 256, row * 256 + 256), [1, 256]);
  feeds[n[2]] = new ort.Tensor("float32", Float32Array.of(speed), [1]);
  const out = await s.run(feeds), pcm = out[s.outputNames[0]].data;
  const lasts = s.outputNames[1] ? Array.from(out[s.outputNames[1]].data, Number) : null;
  return trim(pcm, lasts);
}

/* What comes before the first word and after the last one is hiss, and in Thai
   sometimes a faint copy of the first syllable (FastThaiG2P, tts.py): speech
   counts from where the voice says the first sound begins, and earlier only
   while it's really voiced. lasts: how long each sound is, when it tells. */
function trim(pcm, lasts) {
  const W = RATE / 100, n = Math.floor(pcm.length / W), level = new Float32Array(n);
  let top = 0;
  for (let i = 0; i < n; i++) {
    let e = 0;
    for (let k = i * W; k < i * W + W; k++) e += pcm[k] * pcm[k];
    level[i] = Math.sqrt(e / W); if (level[i] > top) top = level[i];
  }
  const loud = function (i) { return level[i] >= top * 0.1 && (!lasts || voiced(pcm, i * W, W)); };
  let a = 0, b = n - 1;
  if (lasts) {
    const total = lasts.reduce(function (x, y) { return x + y; }, 0) || 1, each = pcm.length / total;
    a = Math.min(n - 1, Math.floor(lasts[0] * each / W));
    b = Math.min(n - 1, Math.floor((pcm.length - lasts[lasts.length - 1] * each) / W));
    for (let i = a, gap = 0; i >= 0 && gap <= 5; i--) { if (loud(i)) { a = i; gap = 0; } else gap++; }
    for (let i = b, gap = 0; i < n && gap <= 5; i++) { if (loud(i)) { b = i; gap = 0; } else gap++; }
  } else {
    while (a < b && level[a] < top * 0.02) a++;
    while (b > a && level[b] < top * 0.02) b--;
  }
  const from = Math.max(0, Math.round((a - 2.5) * W)), to = Math.min(pcm.length, Math.round((b + 3.5) * W));
  const out = pcm.slice(from, to), fade = Math.min(W, out.length);
  for (let i = 0; i < fade; i++) { out[i] *= i / fade; out[out.length - 1 - i] *= i / fade; }
  return out;
}
/* speech repeats itself 60 to 400 times a second, hiss doesn't */
function voiced(x, at, W) {
  let mean = 0, zero = 0, best = 0;
  for (let i = 0; i < W; i++) mean += x[at + i] / W;
  for (let i = 0; i < W; i++) zero += (x[at + i] - mean) * (x[at + i] - mean);
  if (zero < 1e-9) return false;
  for (let lag = RATE / 400; lag < W; lag++) {
    let s = 0;
    for (let i = 0; i + lag < W; i++) s += (x[at + i] - mean) * (x[at + i + lag] - mean);
    if (s > best) best = s;
  }
  return best / zero > 0.5;
}

/* a long stretch in pieces, at a space */
function cut(s) {
  const out = [];
  while (s.length > MAX) {
    let i = Math.max(s.lastIndexOf(", ", MAX), s.lastIndexOf("; ", MAX));
    if (i < MAX / 3) i = s.lastIndexOf(" ", MAX);
    if (i < 1) i = MAX;
    out.push(s.slice(0, i + 1)); s = s.slice(i + 1).trim();
  }
  return s ? out.concat(s) : out;
}
/* -> [{ sounds, pause: seconds of quiet after it }] */
function plan(lang, text) {
  if (lang !== "th") {
    /* sentence by sentence, so the first one is heard soon */
    return english.sounds(text, list("en")).split(/(?<=.{12}[.!?…]) /).reduce(function (all, s) { return all.concat(cut(s)); }, []).map(function (s) { return { sounds: s, pause: 0.12 }; });
  }
  const breaths = thai.sounds(text, list("th"), 40, function (w) { return english.word(list("en"), w); }), out = [];
  /* a word or two alone sounds clipped: short ones are read together */
  breaths.forEach(function (b) {
    const last = out[out.length - 1];
    if (last && (last.sounds.length < 10 || b.length < 10) && last.sounds.length + b.length < 160) last.sounds += " " + b;
    else out.push({ sounds: b, pause: 0.14 });
  });
  return out.reduce(function (all, x) { return all.concat(cut(x.sounds).map(function (s) { return { sounds: s, pause: x.pause }; })); }, []);
}

const skipped = new Set();
let line = Promise.resolve();
async function say(m) {
  try {
    for (const p of plan(m.lang, String(m.text))) {
      if (skipped.has(m.id)) break;
      const pcm = await speak(m.lang, p.sounds, m.voice, m.speed || 1);
      if (pcm && pcm.length && !skipped.has(m.id)) port.postMessage({ id: m.id, pcm: pcm, pause: p.pause });
      await new Promise(setImmediate);   /* lets a "skip" in between two stretches */
    }
    port.postMessage({ id: m.id, end: true });
  } catch (e) { port.postMessage({ id: m.id, end: true, error: String(e && e.message || e) }); }
  skipped.delete(m.id);
}

if (port) port.on("message", function (e) {
  const m = e.data;
  if (m.act === "files") { files = m.files; one = m.one; return; }
  if (m.act === "skip") { skipped.add(m.id); return; }
  if (m.act === "warm") { if (one && m.extra) { port.postMessage({ warm: m.lang }); return; } line = line.then(function () { list("en"); if (m.lang === "th") list("th"); return session(m.lang); }).then(function () { port.postMessage({ warm: m.lang }); }, function (err) { port.postMessage({ warm: m.lang, error: String(err && err.message || err) }); }); return; }
  if (m.act === "say") line = line.then(function () { return say(m); });
});

/* the server makes room for another model (server/speak.js) */
async function release(lang) { const s = sessions[lang]; delete sessions[lang]; if (s) await (await s).release(); }

module.exports = { release: release, plan: plan, trim: trim, speak: speak, session: session, _files: function (f, t) { files = f; tuning = t || null; }, _voice: voice, THAI: Object.keys(THAI), BLENDS: Object.keys(BLENDS) };
