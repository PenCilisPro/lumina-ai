/* Fetches the voice model /api/speak uses (server/speak.js) while Vercel
   builds: Supertonic 3, int8, as packaged by sherpa-onnx. It is too big to
   keep in the repository. Elsewhere: LUMINA_FETCH_VOICE=1.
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
    fs.rmSync(OUT, { recursive: true, force: true });
    console.warn("WARNING: no natural voices in this build: " + e.message);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
main();
