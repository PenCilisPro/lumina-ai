#!/usr/bin/env node
/* Builds the Lumina web UI (tools/build.js -> dist/) and copies it into
   rust/lumina-desktop/web/, which ships inside the app. The desktop app serves these
   files itself; it never loads the website.                           */
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const OUT = path.resolve(__dirname, "..", "web");

if (!fs.existsSync(path.join(ROOT, "node_modules", "esbuild"))) {
  execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", ["install", "--no-audit", "--no-fund"], { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" });
}
execFileSync(process.execPath, [path.join(ROOT, "tools", "build.js")], { cwd: ROOT, stdio: "inherit" });

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, "dist"), OUT, { recursive: true });
/* the service worker is for the website only */
fs.rmSync(path.join(OUT, "sw.js"), { force: true });
console.log("[lumina-desktop:tauri] web UI copied to " + path.relative(process.cwd(), OUT));
