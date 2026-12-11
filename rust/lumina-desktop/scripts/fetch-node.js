#!/usr/bin/env node
/* Downloads the official Windows node.exe (same version as the Node running
   this script) into rust/lumina-desktop/node/, checked against nodejs.org's
   SHASUMS256.txt. The Windows installer ships it (tauri.windows.conf.json)
   so the `lumina` terminal command (bin/lumina.cmd -> ../../bin/lumina.js)
   runs without a separate Node install.                                */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const OUT = path.resolve(__dirname, "..", "node", "node.exe");
const BASE = "https://nodejs.org/dist/" + process.version + "/";

(async function () {
  const sums = await (await fetch(BASE + "SHASUMS256.txt")).text();
  const want = (/^([0-9a-f]{64})\s+win-x64\/node\.exe$/m.exec(sums) || [])[1];
  if (!want) throw new Error("win-x64/node.exe not listed for " + process.version);
  if (fs.existsSync(OUT) && crypto.createHash("sha256").update(fs.readFileSync(OUT)).digest("hex") === want) {
    console.log("[lumina-desktop] node.exe " + process.version + " already present");
    return;
  }
  const res = await fetch(BASE + "win-x64/node.exe");
  if (!res.ok) throw new Error("download failed: HTTP " + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = crypto.createHash("sha256").update(buf).digest("hex");
  if (got !== want) throw new Error("node.exe checksum mismatch");
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, buf);
  console.log("[lumina-desktop] node.exe " + process.version + " -> " + path.relative(process.cwd(), OUT));
})().catch(function (e) { console.error("[lumina-desktop] " + e.message); process.exit(1); });
