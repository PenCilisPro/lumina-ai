/* Fetches the voice models /api/speak uses (server/speak.js) while Vercel
   builds: Kokoro-82M at full precision for English, the desktop app's Thai one
   (desktop/lib/voice/index.js), and Supertonic 3, int8, as packaged by
   sherpa-onnx, for iPhone apps built before Dec 25 2026. They are too big
   to keep in the repository. Elsewhere: LUMINA_FETCH_VOICE=1.
   A failed fetch doesn't fail the build: the site still deploys, and the
   pages use the device's own voices until the next one works.          */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const NAME = "sherpa-onnx-supertonic-3-tts-int8-2026-05-11";
const URL_ = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/" + NAME + ".tar.bz2";
const SHA = "82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427";
const FILES = ["duration_predictor.int8.onnx", "text_encoder.int8.onnx", "vector_estimator.int8.onnx", "vocoder.int8.onnx", "tts.json", "unicode_indexer.bin", "voice.bin"];
const OUT = path.resolve(__dirname, "..", "server", "voice-model");

async function main() {
  if (!process.env.VERCEL && process.env.LUMINA_FETCH_VOICE !== "1") return;
  await Promise.all([
    english(),
    kokoro("Thai", require("../desktop/lib/voice/index").FILES.th),
    kokoro("English light", [{ url: "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.fp16.onnx", size: 177464787, sha: "c1610a859f3bdea01107e73e50100685af38fff88f5cd8e5c56df109ec880204" }]),
    kokoro("English", [{ url: "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx", size: 325532387, sha: "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5" }])
  ]);
}

/* one failed download used to leave a voice out until the next deployment */
async function download(url, sha) {
  for (let tries = 1; ; tries++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error("the download answered " + res.status);
      const data = Buffer.from(await res.arrayBuffer());
      if (crypto.createHash("sha256").update(data).digest("hex") !== sha) throw new Error("the download was damaged");
      return data;
    } catch (e) {
      if (tries >= 4) throw e;
      console.warn("Trying " + url.split("/").pop() + " again: " + e.message + (e.cause ? " (" + (e.cause.code || e.cause.message) + ")" : ""));
      await new Promise((done) => setTimeout(done, tries * 3000));
    }
  }
}

async function kokoro(name, list) {
  const files = list.map((f) => Object.assign({ to: path.join(OUT, f.url.split("/").pop()) }, f));
  if (files.every((f) => fs.existsSync(f.to))) return;
  try {
    fs.mkdirSync(OUT, { recursive: true });
    for (const f of files) {
      fs.writeFileSync(f.to, await download(f.url, f.sha));
    }
    console.log(name + " voice ready: " + (files.reduce((n, f) => n + f.size, 0) / 1e6).toFixed(0) + " MB");
  } catch (e) {
    files.forEach((f) => fs.rmSync(f.to, { force: true }));
    console.warn("WARNING: no natural " + name + " voice in this build: " + e.message);
  }
}

async function english() {
  if (FILES.every((f) => fs.existsSync(path.join(OUT, f)))) return;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "voice-"));
  try {
    const data = await download(URL_, SHA);
    const tar = path.join(tmp, "voice.tar.bz2");
    fs.writeFileSync(tar, data);
    execFileSync("tar", ["-xjf", tar, "-C", tmp], { stdio: "inherit" });
    fs.mkdirSync(OUT, { recursive: true });
    for (const f of FILES) fs.copyFileSync(path.join(tmp, NAME, f), path.join(OUT, f));
    console.log("voice model ready: " + (FILES.reduce((n, f) => n + fs.statSync(path.join(OUT, f)).size, 0) / 1e6).toFixed(0) + " MB");
  } catch (e) {
    for (const f of FILES) fs.rmSync(path.join(OUT, f), { force: true });
    console.warn("WARNING: no natural voices in this build: " + e.message);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
main();
