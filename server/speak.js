/* Lumina AI — natural voices for the website and the iPhone apps.
   Turns one short stretch of English into speech on the server, with
   Supertonic 3 (Supertone, OpenRAIL-M), int8, from the sherpa-onnx release.
   The build fetches the model (tools/fetch-voice.js); where it isn't there,
   the pages keep using the device's own voices.

   GET  /api/speak                    -> { voices: [ids] }  ([] when off)
   POST /api/speak { text, voice, speed }   (signed in)    -> audio/wav

   English only: the model has no Thai. About 0.3 s of one core per second
   of speech.                                                            */
"use strict";
const fs = require("fs");
const path = require("path");

const DIR = process.env.LUMINA_VOICE_DIR || path.join(__dirname, "voice-model");
const VOICES = ["F1", "F2", "F3", "F4", "F5", "M1", "M2", "M3", "M4", "M5"];
const STEPS = 5;
const MAX_CHARS = 320;          /* the pages send a sentence at a time */
const PER_MINUTE = 60;          /* stretches per person, per server instance */
const PARTS = ["duration_predictor", "text_encoder", "vector_estimator", "vocoder"];

function available() {
  return PARTS.every(function (p) { return fs.existsSync(path.join(DIR, p + ".int8.onnx")); }) && fs.existsSync(path.join(DIR, "voice.bin"));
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
      const open = function (p) { return ort.InferenceSession.create(path.join(DIR, p + ".int8.onnx")); };
      const sessions = [];
      for (const p of PARTS) sessions.push(await open(p));
      return { ort: ort, cfg: cfg, index: index, styles: styles, sessions: sessions };
    })();
    loading.catch(function () { loading = null; });
  }
  return loading;
}

/* what the model can read: plain characters, ending like a sentence */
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
  for (let i = 0; i < x.length; i++) x[i] = Math.sqrt(-2 * Math.log(Math.max(1e-10, Math.random()))) * Math.cos(2 * Math.PI * Math.random());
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

/* 16-bit mono at half the model's rate: plenty for speech, half the bytes */
function wav(pcm, rate) {
  const n = pcm.length >> 1, out = rate / 2, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF"); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(out, 24); b.writeUInt32LE(out * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const v = (pcm[i * 2] + pcm[i * 2 + 1]) / 2;
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2);
  }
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
  const text = clean(input && input.text);
  if (!text) return no(400, "no_text", "There is nothing to say.");
  if (text.length > MAX_CHARS) return no(413, "too_long", "That's too much to say at once.");
  if (/[\u0E00-\u0E7F]/.test(text)) return no(422, "no_thai", "This voice doesn't speak Thai.");
  if (!available()) return no(503, "voices_off", "Natural voices aren't available right now.");
  if (tooMany(who, Date.now())) return no(429, "slow_down", "Too much at once. Try again in a moment.");
  const voice = VOICES.indexOf(input.voice) >= 0 ? input.voice : VOICES[0];
  const speed = Math.min(1.6, Math.max(0.7, +input.speed || 1));
  const job = line.then(function () { return synth(text, voice, speed * 1.05); });
  line = job.catch(function () { /* the next one still runs */ });
  const got = await job;
  return { status: 200, audio: wav(got.pcm, got.rate) };
}

function status() { return { voices: available() ? VOICES : [] }; }

/* GET says what there is; POST is for signed-in people only */
async function speakApi(method, raw, authorization) {
  if (method === "GET") {
    /* temporary probe, never merged */
    const out = status(), t0 = Date.now();
    try {
      await load(); out.loadMs = Date.now() - t0;
      out.runs = [];
      for (const text of ["Sure,", "Sure, I added it to your list. You have two things due today."]) {
        const t = Date.now(), r = await speak({ text: text, voice: "F1" }, "probe");
        out.runs.push({ chars: text.length, ms: Date.now() - t, status: r.status, bytes: r.audio ? r.audio.length : 0 });
      }
      out.rssMb = Math.round(process.memoryUsage().rss / 1e6);
    } catch (e) { out.error = String(e && e.stack || e).slice(0, 600); }
    return { status: 200, body: out };
  }
  if (method !== "POST") return { status: 405, body: { error: { message: "Use POST /api/speak" } } };
  const who = await require("./shared").identify(authorization);
  if (!who.ok) return { status: who.status, body: { error: who.error } };
  let body;
  try { body = JSON.parse(raw || "{}"); }
  catch (e) { return { status: 400, body: { error: { message: "Invalid JSON body" } } }; }
  return speak(body, who.account.id || "local");
}

module.exports = { speakApi: speakApi, speak: speak, status: status, synth: synth, wav: wav, clean: clean, available: available, load: load, VOICES: VOICES, MAX_CHARS: MAX_CHARS };
