/* Lumina desktop — Lumina's own voices, made on this computer.
   Free and without an account: two Kokoro-82M models (Apache-2.0), an English
   one and the Thai one AWS Labs trained. Each is downloaded once, the first
   time someone talks to Lumina in that language, and checked against the hash
   below. They run in a process of their own (host.js) that ends when nobody
   has listened for a while, so the window never holds that memory.

     status() · prepare(lang) · warm(lang) · say(o) · skip(id) · stop()     */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const REST_MS = 60000;
const THAI_VOICES = ["mali", "fah", "tawan", "nont", "som"];   /* host.js */
const GITHUB = "https://github.com/";
const FILES = {
  th: [
    { key: "th", url: GITHUB + "awslabs/FastThaiG2P/releases/download/v0.3.0/kokoro_thai.onnx", size: 325563297, sha: "a41a5ea020919e47df03226aebe72a64833bc666dfd6eeca6744d8c248270038" },
    { key: "thVoice", url: GITHUB + "awslabs/FastThaiG2P/releases/download/v0.3.0/thai_som.npy", size: 522368, sha: "bdec2300889bd5db59c81a4f0e1604c78124abf6096d6e84d4db1bbeef122240" }
  ],
  en: [{ key: "en", url: GITHUB + "thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.int8.onnx", size: 92361271, sha: "6e742170d309016e5891a994e1ce1559c702a2ccd0075e67ef7157974f6406cb" }]
};

/* the speech library has no build for every computer, and the voices need room */
function supported(o) {
  o = o || { platform: process.platform, arch: process.arch, memory: os.totalmem() };
  const built = o.platform === "darwin" ? o.arch === "arm64" : (o.platform === "win32" || o.platform === "linux") && (o.arch === "x64" || o.arch === "arm64");
  return built && o.memory >= 5.5e9;
}

/* o: { dir, fork() -> process, fetch, send(channel, value), log(error, place), files?, restMs? } */
function createVoice(o) {
  const all = o.files || FILES, can = o.supported === undefined ? supported() : o.supported;
  const state = {}, loading = {};
  let host = null, rest = 0, lines = new Set(), toldFiles = "";
  const file = function (f) { return path.join(o.dir, f.sha.slice(0, 12) + "-" + f.url.split("/").pop()); };
  const have = function (lang) { return all[lang].every(function (f) { try { return fs.statSync(file(f)).size === f.size; } catch (e) { return false; } }); };
  Object.keys(all).forEach(function (l) { state[l] = { state: can && have(l) ? "ready" : "none", percent: 0, mb: Math.round(all[l].reduce(function (n, f) { return n + f.size; }, 0) / 1e6) }; });

  function status() { return { supported: can, th: Object.assign({}, state.th), en: Object.assign({}, state.en) }; }
  function set(lang, s) { Object.assign(state[lang], s); o.send("voice:status", status()); }

  async function get(f, onBytes) {
    const to = file(f), part = to + ".part";
    try { if (fs.statSync(to).size === f.size) { onBytes(f.size); return; } } catch (e) { /* not here yet */ }
    fs.mkdirSync(o.dir, { recursive: true });
    const r = await o.fetch(f.url);
    if (!r.ok || !r.body) throw new Error("The download answered " + r.status);
    const hash = crypto.createHash("sha256"), out = fs.createWriteStream(part);
    let broken = null;
    out.on("error", function (e) { broken = e; });
    try {
      let n = 0;
      for await (const chunk of r.body) {
        if (broken) throw broken;
        n += chunk.length;
        if (n > f.size) throw new Error("The download is bigger than it should be");
        hash.update(chunk); onBytes(chunk.length);
        if (!out.write(chunk)) await new Promise(function (go) { out.once("drain", go); out.once("error", go); });
      }
      await new Promise(function (yes, no) { out.end(function () { if (broken) no(broken); else yes(); }); out.once("error", no); });
      if (hash.digest("hex") !== f.sha) throw new Error("The download was damaged");
      fs.renameSync(part, to);
    } catch (e) { await new Promise(function (yes) { if (out.closed) yes(); else { out.once("close", yes); out.destroy(); } }); try { fs.unlinkSync(part); } catch (e2) { /* nothing there */ } throw e; }
  }
  /* -> status; the download goes on by itself */
  function prepare(lang) {
    if (!can || !all[lang] || state[lang].state === "ready" || loading[lang]) return status();
    const total = all[lang].reduce(function (n, f) { return n + f.size; }, 0);
    let done = 0, told = -1;
    set(lang, { state: "downloading", percent: 0 });
    loading[lang] = (async function () {
      for (const f of all[lang]) await get(f, function (n) { done += n; const p = Math.floor(done / total * 100); if (p > told) { told = p; set(lang, { percent: Math.min(99, p) }); } });
      set(lang, { state: "ready", percent: 100 });
    })().catch(function (e) {
      set(lang, { state: "failed", percent: 0 });
      if (o.log && !/net::|fetch failed|ENOTFOUND|ETIMEDOUT/i.test(String(e))) o.log(e, "voice download " + lang);
    }).finally(function () { delete loading[lang]; });
    return status();
  }

  function settle() {
    clearTimeout(rest);
    if (host && !lines.size) { rest = setTimeout(stop, o.restMs || REST_MS); if (rest.unref) rest.unref(); }
  }
  function start() {
    if (!host) {
      const h = host = o.fork();
      toldFiles = "";
      h.on("message", function (m) {
        if (h !== host) return;
        if (m.warm) { if (m.error && o.log) o.log(new Error(m.error), "voice " + m.warm); settle(); return; }
        if (m.error && o.log) o.log(new Error(m.error), "voice");
        if (m.end) lines.delete(m.id);
        o.send("voice:audio", m);
        settle();
      });
      h.on("exit", function () {
        if (h !== host) return;
        host = null;
        const left = Array.from(lines);
        lines = new Set();
        left.forEach(function (id) { o.send("voice:audio", { id: id, end: true, error: "stopped" }); });
      });
    }
    const files = {};
    Object.keys(all).forEach(function (l) { if (state[l].state === "ready") all[l].forEach(function (f) { files[f.key] = file(f); }); });
    const now = JSON.stringify(files);
    if (now !== toldFiles) { toldFiles = now; host.postMessage({ act: "files", files: files, one: os.totalmem() < 20e9 }); }
    return host;
  }
  function stop() {
    clearTimeout(rest);
    const h = host;
    if (!h) return;
    host = null;
    const left = Array.from(lines);
    lines = new Set();
    left.forEach(function (id) { o.send("voice:audio", { id: id, end: true, error: "stopped" }); });
    h.kill();
  }

  return {
    status: status, prepare: prepare, stop: stop,
    /* extra: a second language, loaded ahead only where there is plenty of memory */
    warm: function (lang, extra) { if (state[lang] && state[lang].state === "ready") { start().postMessage({ act: "warm", lang: lang, extra: !!extra }); settle(); } return status(); },
    say: function (m) {
      const lang = m && m.lang === "th" ? "th" : "en";
      if (!can || state[lang].state !== "ready") return false;
      const id = String(m.id).slice(0, 40), voice = lang === "th" ? (THAI_VOICES.indexOf(m.voice) >= 0 ? m.voice : "som") : m.voice === "dawn" || /^[ab][fm]_[a-z]{3,10}$/.test(m.voice) ? m.voice : "af_heart";
      const h = start();
      lines.add(id); clearTimeout(rest);
      h.postMessage({ act: "say", id: id, lang: lang, text: String(m.text || "").slice(0, 4000), voice: voice, speed: Math.min(2, Math.max(0.5, +m.speed || 1)) });
      return true;
    },
    skip: function (id) { if (host && lines.has(String(id))) host.postMessage({ act: "skip", id: String(id) }); }
  };
}

module.exports = { createVoice: createVoice, supported: supported, FILES: FILES };
