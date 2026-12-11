#!/usr/bin/env node
/* Writes <dist>/latest.json, the manifest tauri-plugin-updater reads from the newest release
   (see src/updater.rs). Run by the release job in .github/workflows/desktop.yml with
   TAG, VERSION and GITHUB_REPOSITORY set. Without .sig files (no signing secrets) it writes
   nothing, and the release says that build doesn't update itself. */
const fs = require("fs");
const path = require("path");

const dist = process.argv[2] || "dist";
const { TAG, VERSION, GITHUB_REPOSITORY, GITHUB_OUTPUT } = process.env;
if (!TAG || !VERSION || !GITHUB_REPOSITORY) throw new Error("TAG, VERSION and GITHUB_REPOSITORY are required");

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : [p];
  });
}

// the update file for each platform, and the signature the build wrote next to it
const targets = { "windows-x86_64": /-setup\.exe\.sig$/, "linux-x86_64": /\.AppImage\.sig$/ };
const all = files(dist);
const platforms = {};
for (const [platform, re] of Object.entries(targets)) {
  const sig = all.find((f) => re.test(f));
  if (!sig) continue;
  const asset = path.basename(sig, ".sig");
  if (!all.some((f) => path.basename(f) === asset)) throw new Error("missing " + asset + " next to " + sig);
  platforms[platform] = {
    signature: fs.readFileSync(sig, "utf8").trim(),
    url: `https://github.com/${GITHUB_REPOSITORY}/releases/download/${TAG}/${encodeURIComponent(asset)}`,
  };
}

let note;
if (Object.keys(platforms).length) {
  const manifest = { version: VERSION, notes: `Lumina Desktop ${VERSION}`, pub_date: new Date().toISOString(), platforms };
  fs.writeFileSync(path.join(dist, "latest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log("latest.json: " + Object.keys(platforms).join(", "));
  note = "Already installed? Lumina updates itself on Windows and from the AppImage, once nothing is running. The .deb and .rpm don't: install new versions from this page.";
} else {
  console.log("no .sig files: no latest.json (updater secrets not set)");
  note = "This build doesn't update itself: get new versions from this page.";
}
if (GITHUB_OUTPUT) fs.appendFileSync(GITHUB_OUTPUT, "note=" + note + "\n");
