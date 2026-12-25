/* Lumina AI — natural voices for the website and the iPhone apps.
   Turns one short stretch of text into speech on the server:
     - English: Kokoro-82M (hexgrad, Apache-2.0) at half precision, read by
       the desktop app's own rules (desktop/lib/voice). Picked for how people
       rated it in blind listening tests, not for a computer's score.
     - English for iPhone apps built before Dec 25 2026, which ask for F1 to
       M5: Supertonic 3 (Supertone, OpenRAIL-M), int8, from the sherpa-onnx
       release. It is quicker, and those apps don't wait long enough for the
       other one.
     - Thai: Kokoro-82M as AWS Labs trained it for Thai (Apache-2.0), at full
       precision (smaller versions of it sound clearly worse), with the
       desktop app's own reading rules and voices (desktop/lib/voice).
   The build fetches the models (tools/fetch-voice.js); where one isn't there,
   the pages keep using the device's own voices for that language.

   GET  /api/speak                    -> { voices: [ids] }  ([] when off)
   GET  /api/speak?warm=en2,th        -> the same, once those are ready to talk
                                         ("en" is the older English one)
   POST /api/speak { text, voice, speed }   (signed in)    -> audio/wav

   One core makes a second of English in about 0.75 s, of Thai in 0.95, of the
   older English in 0.3. How much of that a person and the whole site get is in
   server/speech-limit.js; past it the answer is 429 "voice_limit". */
"use strict";
const fs = require("fs");
const path = require("path");
const limit = require("./speech-limit");

const DIR = process.env.LUMINA_VOICE_DIR || path.join(__dirname, "voice-model");
const VOICES = ["F1", "F2", "F3", "F4", "F5", "M1", "M2", "M3", "M4", "M5"];
/* the new voices, best rated first, and the older one that stands in for each
   when the new model isn't there */
const ENGLISH = { af_heart: "F1", af_bella: "F2", am_michael: "M1", am_fenrir: "M3", bf_emma: "F3", am_puck: "M2", bm_george: "M4", af_sarah: "F5", af_aoede: "F4" };
const THAI_VOICES = ["mali", "fah", "tawan", "nont", "som"];     /* desktop/lib/voice/host.js */
const THAI = /[\u0E00-\u0E7F]/;
/* more steps and slightly calmer noise: scored higher than 5 and 1 on a
   listening-test model, above all on short first lines */
const STEPS = 6, NOISE = 0.85;
const MAX_CHARS = 320;          /* the pages send a sentence at a time */
const PER_MINUTE = 60;          /* stretches per person, per server instance */
/* letters said in a second, and processor seconds for a second of speech */
const PACE = { en: [17, 0.75], th: [12.5, 0.95], old: [15, 0.3] };
const LOAD_S = 3;               /* the same for loading a voice; a guess too high is made up for at the next line */
const loaded = function (l) { return !!(l === "old" ? loading : kokoroLoading[l]); };
const PARTS = ["duration_predictor", "text_encoder", "vector_estimator", "vocoder"];

function available() {
  return PARTS.every(function (p) { return fs.existsSync(path.join(DIR, p + ".int8.onnx")); }) && fs.existsSync(path.join(DIR, "voice.bin"));
}

const KOKORO = { en: path.join(DIR, "kokoro-v1.0.fp16.onnx"), th: path.join(DIR, "kokoro_thai.onnx"), thVoice: path.join(DIR, "thai_som.npy") };
function thaiAvailable() { return fs.existsSync(KOKORO.th) && fs.existsSync(KOKORO.thVoice); }
function englishAvailable() { return fs.existsSync(KOKORO.en); }

/* the server has one core: a second thread there only gets in the way */
function cores() { return Math.max(1, Math.min(4, require("os").availableParallelism())); }

/* The server has 2 GB and each model takes a good part of it, so no more than
   two of the three stay loaded: the one unused for longest makes room. */
const used = [];
async function room(name) {
  const i = used.indexOf(name);
  if (i >= 0) used.splice(i, 1);
  used.push(name);
  while (used.length > 2) {
    const out = used.shift();
    if (out === "old") { const m = loading; loading = null; if (m) for (const s of (await m).sessions) await s.release(); }
    else { kokoroLoading[out] = null; await kokoro.release(out); }
  }
}

let kokoro = null;
const kokoroLoading = { en: null, th: null };
async function loadKokoro(lang) {
  await room(lang);
  if (!kokoroLoading[lang]) {
    kokoroLoading[lang] = (async function () {
      if (!kokoro) {
        kokoro = require("../desktop/lib/voice/host");
        kokoro._files(KOKORO, { intraOpNumThreads: cores() });
      }
      kokoro.plan(lang, lang === "th" ? "สวัสดี OK" : "Hello.");       /* reads the word lists */
      await kokoro.session(lang);
    })();
    kokoroLoading[lang].catch(function () { kokoroLoading[lang] = null; });
  }
  return kokoroLoading[lang];
}

let loading = null;
function load() {
  if (!loading) {
    loading = (async function () {
      const ort = require("onnxruntime-node");
      const read = function (f) { return fs.readFileSync(path.join(DIR, f)); };
      const cfg = JSON.parse(read("tts.json"));
      const ib = read("unicode_indexer.bin");
      const index = new Int32Array(ib.buffer.slice(ib.byteOffset, ib.byteOffset + ib.length));
      /* voice.bin: two shapes [n, a, b] as int64, then the two blocks of floats */
      const vb = read("voice.bin");
      const h = [0, 1, 2, 3, 4, 5].map(function (i) { return Number(vb.readBigInt64LE(i * 8)); });
      const all = new Float32Array(vb.buffer.slice(vb.byteOffset + 48, vb.byteOffset + vb.length));
      const ttl = h[1] * h[2], dp = h[4] * h[5];
      const styles = VOICES.map(function (_, i) {
        return {
          ttl: new ort.Tensor("float32", all.slice(i * ttl, (i + 1) * ttl), [1, h[1], h[2]]),
          dp: new ort.Tensor("float32", all.slice(h[0] * ttl + i * dp, h[0] * ttl + (i + 1) * dp), [1, h[4], h[5]])
        };
      });
      const open = function (p) { return ort.InferenceSession.create(path.join(DIR, p + ".int8.onnx"), { intraOpNumThreads: cores() }); };
      const sessions = [];
      for (const p of PARTS) sessions.push(await open(p));
      return { ort: ort, cfg: cfg, index: index, styles: styles, sessions: sessions };
    })();
    loading.catch(function () { loading = null; });
  }
  return loading;
}

/* Thai keeps its letters as they are (NFKD would take ำ apart) */
function cleanThai(text) {
  const s = String(text || "")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200B}-\u{200D}]/gu, "")
    .replace(/[\[\]|/#_*~<>\\]/g, " ").replace(/\s+/g, " ").trim();
  return /[\p{L}\p{N}]/u.test(s) ? s : "";
}
/* what the English model can read: plain characters, ending like a sentence */
function clean(text) {
  let s = String(text || "").normalize("NFKD")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "")
    .replace(/[–‑—]/g, "-").replace(/[“”]/g, "\"").replace(/[‘’´`]/g, "'")
    .replace(/[\[\]|/#_*~<>\\]/g, " ").replace(/\s+/g, " ")
    .replace(/ ([,.!?;:'])/g, "$1").trim();
  if (!/[\p{L}\p{N}]/u.test(s)) return "";
  if (!/[.!?;:,'")\]}…]$/.test(s)) s += ".";
  return s;
}

async function synth(text, voice, speed) {
  await room("old");
  const m = await load();
  const ort = m.ort, style = m.styles[Math.max(0, VOICES.indexOf(voice))];
  const [duration, encoder, estimator, vocoder] = m.sessions;
  const ids = Array.from("<en>" + text + "</en>", function (c) { const i = m.index[c.codePointAt(0)]; return i === undefined ? -1 : i; }).filter(function (i) { return i >= 0; });
  const n = ids.length;
  const ids_ = new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, n]);
  const mask = new ort.Tensor("float32", new Float32Array(n).fill(1), [1, 1, n]);
  const seconds = (await duration.run({ text_ids: ids_, style_dp: style.dp, text_mask: mask })).duration.data[0] / speed;
  const emb = (await encoder.run({ text_ids: ids_, style_ttl: style.ttl, text_mask: mask })).text_emb;
  const rate = m.cfg.ae.sample_rate, chunk = m.cfg.ae.base_chunk_size * m.cfg.ttl.chunk_compress_factor;
  const dims = m.cfg.ttl.latent_dim * m.cfg.ttl.chunk_compress_factor;
  const samples = Math.floor(seconds * rate), len = Math.ceil(samples / chunk);
  let x = new Float32Array(dims * len);
  for (let i = 0; i < x.length; i++) x[i] = NOISE * Math.sqrt(-2 * Math.log(Math.max(1e-10, Math.random()))) * Math.cos(2 * Math.PI * Math.random());
  const latentMask = new ort.Tensor("float32", new Float32Array(len).fill(1), [1, 1, len]);
  const total = new ort.Tensor("float32", Float32Array.of(STEPS), [1]);
  for (let step = 0; step < STEPS; step++) {
    x = (await estimator.run({
      noisy_latent: new ort.Tensor("float32", x, [1, dims, len]), text_emb: emb, style_ttl: style.ttl,
      latent_mask: latentMask, text_mask: mask, current_step: new ort.Tensor("float32", Float32Array.of(step), [1]), total_step: total
    })).denoised_latent.data;
  }
  const wave = (await vocoder.run({ latent: new ort.Tensor("float32", x, [1, dims, len]) })).wav_tts.data;
  return { pcm: wave.subarray(0, samples), rate: rate };
}

async function synthKokoro(lang, text, voice, speed) {
  await loadKokoro(lang);
  const parts = [];
  for (const p of kokoro.plan(lang, text)) {
    const pcm = await kokoro.speak(lang, p.sounds, voice, speed);
    if (pcm && pcm.length) parts.push(pcm, new Float32Array(Math.round(p.pause * 24000)));
  }
  const all = new Float32Array(parts.reduce(function (n, p) { return n + p.length; }, 0));
  let at = 0;
  parts.forEach(function (p) { all.set(p, at); at += p.length; });
  return { pcm: all, rate: 24000 };
}

/* half the samples, with what no longer fits filtered out first: averaging
   pairs instead dulls s and t sounds and folds hiss back into the speech */
const HALF = (function () {
  const n = 31, mid = (n - 1) / 2, h = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const x = i - mid, sinc = x ? Math.sin(Math.PI * x * 0.47) / (Math.PI * x) : 0.47;
    h[i] = sinc * (0.42 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)) + 0.08 * Math.cos(4 * Math.PI * i / (n - 1)));
    sum += h[i];
  }
  return h.map(function (v) { return v / sum; });
})();
function halve(pcm) {
  const out = new Float32Array(pcm.length >> 1), mid = (HALF.length - 1) / 2, last = pcm.length - 1;
  for (let i = 0; i < out.length; i++) {
    let v = 0;
    for (let k = 0; k < HALF.length; k++) v += HALF[k] * pcm[Math.min(last, Math.max(0, i * 2 + k - mid))];
    out[i] = v;
  }
  return out;
}

/* 16-bit mono; the English model's 44100 a second is halved: plenty for
   speech, and half the bytes */
function wav(pcm, rate) {
  if (rate > 32000) { pcm = halve(pcm); rate /= 2; }
  const n = pcm.length, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF"); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767), 44 + i * 2);
  return b;
}

const recent = new Map();       /* user id -> [times] */
function tooMany(id, now) {
  const l = (recent.get(id) || []).filter(function (t) { return now - t < 60000; });
  l.push(now);
  recent.set(id, l);
  if (recent.size > 5000) recent.clear();
  return l.length > PER_MINUTE;
}

/* one core, one sentence at a time: requests queue instead of fighting */
let line = Promise.resolve();

/* -> { status, body } (JSON) or { status: 200, audio } */
async function speak(input, who) {
  const no = function (status, code, message) { return { status: status, body: { error: { message: message, code: code } } }; };
  const raw = String(input && input.text || ""), thai = THAI.test(raw), text = thai ? cleanThai(raw) : clean(raw);
  if (!text) return no(400, "no_text", "There is nothing to say.");
  if (text.length > MAX_CHARS) return no(413, "too_long", "That's too much to say at once.");
  if (thai && !thaiAvailable()) return no(422, "no_thai", "There is no natural Thai voice right now.");
  if (!thai && !available() && !englishAvailable()) return no(503, "voices_off", "Natural voices aren't available right now.");
  if (tooMany(who, Date.now())) return no(429, "slow_down", "Too much at once. Try again in a moment.");
  const speed = Math.min(1.6, Math.max(0.7, +input.speed || 1));
  /* an older app's voice, or the new model isn't here */
  const old = VOICES.indexOf(input.voice) >= 0 ? input.voice : ENGLISH[input.voice] || VOICES[0];
  const older = !thai && available() && (old === input.voice || !englishAvailable());
  const kind = thai ? "th" : older ? "old" : "en", pace = PACE[kind], seconds = text.length / pace[0] / speed;
  const meter = limit.get(), sure = meter.plenty(who);
  const count = meter.take(who, seconds, seconds * pace[1] + (loaded(kind) ? 0 : LOAD_S));
  count.catch(function () { /* looked at below */ });
  const job = line.then(async function () {
    if (!sure && !(await count).ok) return null;
    if (thai) return synthKokoro("th", text, THAI_VOICES.indexOf(input.voice) >= 0 ? input.voice : THAI_VOICES[0], speed);
    if (older) return synth(text, old, speed * 1.05);
    return synthKokoro("en", text, ENGLISH[input.voice] ? input.voice : Object.keys(ENGLISH).find(function (v) { return ENGLISH[v] === input.voice; }) || "af_heart", speed);
  });
  line = job.catch(function () { /* the next one still runs */ });
  let got, may;
  try { may = await count; got = await job; }
  finally { job.catch(function () { /* told already */ }).then(function () { if (may && may.ok) may.done(); }); }
  if (!may.ok) {
    const r = no(429, "voice_limit", may.scope === "person" ? "That's all of today's natural voice. Your device's own voice reads until tomorrow." : "Lumina's natural voices are resting. Your device's own voice reads for now.");
    r.body.error.scope = may.scope;
    r.body.error.resetsAt = may.until;
    return r;
  }
  if (!got.pcm.length) return no(400, "no_text", "There is nothing to say.");
  return { status: 200, audio: wav(got.pcm, got.rate) };
}

const warmed = {};
const WARM_EVERY = 240000;      /* asked again sooner, they're still loaded (js/tts.js asks as often) */
function status() { return { voices: (available() || englishAvailable() ? Object.keys(ENGLISH).concat(VOICES) : []).concat(thaiAvailable() ? THAI_VOICES : []) }; }
/* a talk is starting: load what it will need and say one word to nobody, so
   the first line isn't the one that waits -> { en: ms, th: ms } */
async function warm(langs) {
  const want = String(langs || "").split(","), took = {};
  const wake = {
    en: available() && function () { return synth("Hi.", VOICES[0], 1); },
    en2: englishAvailable() && function () { return synthKokoro("en", "Hi.", "af_heart", 1); },
    th: thaiAvailable() && function () { return synthKokoro("th", "สวัสดี", THAI_VOICES[0], 1); }
  };
  for (const l of Object.keys(wake)) {
    if (want.indexOf(l) < 0 || !wake[l] || Date.now() - warmed[l] < WARM_EVERY) continue;
    const from = Date.now(), may = await limit.get().take(null, 0, loaded({ en: "old", en2: "en" }[l] || l) ? 0.5 : LOAD_S);
    if (!may.ok) break;         /* there is no speech left to get ready for */
    warmed[l] = from;
    const job = line.then(wake[l]);
    line = job.catch(function () { /* the next one still runs */ });
    try { await job; } finally { may.done(); }
    took[l] = Date.now() - from;
  }
  return took;
}

/* GET says what there is; POST is for signed-in people only */
async function speakApi(method, raw, authorization, url) {
  if (method === "GET") {
    const langs = new URL(String(url || "/"), "http://x").searchParams.get("warm");
    return { status: 200, body: langs ? Object.assign(status(), { warm: await warm(langs) }) : status() };
  }
  if (method !== "POST") return { status: 405, body: { error: { message: "Use POST /api/speak" } } };
  const who = await require("./shared").identify(authorization);
  if (!who.ok) return { status: who.status, body: { error: who.error } };
  let body;
  try { body = JSON.parse(raw || "{}"); }
  catch (e) { return { status: 400, body: { error: { message: "Invalid JSON body" } } }; }
  return speak(body, who.account.id || "local");
}

module.exports = { speakApi: speakApi, speak: speak, status: status, synth: synth, wav: wav, clean: clean, cleanThai: cleanThai, synthKokoro: synthKokoro, warm: warm, thaiAvailable: thaiAvailable, englishAvailable: englishAvailable, available: available, load: load, VOICES: VOICES, ENGLISH: ENGLISH, THAI_VOICES: THAI_VOICES, MAX_CHARS: MAX_CHARS };
