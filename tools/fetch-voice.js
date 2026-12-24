/* Fetches the voice models /api/speak uses (server/speak.js) while Vercel
   builds: Supertonic 3, int8, as packaged by sherpa-onnx, for English, and
   the desktop app's Thai one (desktop/lib/voice/index.js). They are too big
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
  await Promise.all([english(), thai()]);
}

async function thai() {
  const files = require("../desktop/lib/voice/index").FILES.th.map((f) => Object.assign({ to: path.join(OUT, f.url.split("/").pop()) }, f));
  if (files.every((f) => fs.existsSync(f.to))) return;
  try {
    fs.mkdirSync(OUT, { recursive: true });
    for (const f of files) {
      const res = await fetch(f.url);
      if (!res.ok) throw new Error("the download answered " + res.status);
      const data = Buffer.from(await res.arrayBuffer());
      if (crypto.createHash("sha256").update(data).digest("hex") !== f.sha) throw new Error("the download was damaged");
      fs.writeFileSync(f.to, data);
    }
    console.log("Thai voice ready: " + (files.reduce((n, f) => n + f.size, 0) / 1e6).toFixed(0) + " MB");
  } catch (e) {
    files.forEach((f) => fs.rmSync(f.to, { force: true }));
    console.warn("WARNING: no natural Thai voice in this build: " + e.message);
  }
}

async function english() {
  if (FILES.every((f) => fs.existsSync(path.join(OUT, f)))) return;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "voice-"));
  try {
    const res = await fetch(URL_);
    if (!res.ok) throw new Error("the download answered " + res.status);
    const data = Buffer.from(await res.arrayBuffer());
    const sha = crypto.createHash("sha256").update(data).digest("hex");
    if (sha !== SHA) throw new Error("the download was damaged (" + sha + ")");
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
