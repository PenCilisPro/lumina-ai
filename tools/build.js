#!/usr/bin/env node
/* Lumina AI — production build (run by Vercel: `npm run build`).
   Copies the static site into dist/ and, in every page, replaces each run
   of consecutive <script src="js/…"> tags and each run of consecutive
   <link rel="stylesheet" href="css/…"> tags with one minified bundle named
   by its content hash (js/b-<hash>.js, css/b-<hash>.css). Pages that load
   the same files share the same bundle. Hashed bundles never change, so
   they are served with a one-year immutable cache (vercel.json).
   Source files are left untouched: the repo still runs unbundled locally
   (`npm start`), and no rebuild is needed while editing.               */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const esbuild = require("esbuild");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "dist");
const COPY = ["assets", "js", "css", "manifest.webmanifest"];
const PAGES = fs.readdirSync(ROOT).filter((f) => f.endsWith(".html"));

const SCRIPT = /^\s*<script src="(js\/[^"]+\.js)"><\/script>\s*$/;
const STYLE = /^\s*<link rel="stylesheet" href="(css\/[^"]+\.css)">\s*$/;

const hash = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 10);
const bundles = new Map(); /* output path -> true */
let bytesIn = 0;
let bytesOut = 0;

/* LUMINA_RUNNER_URL (Vercel env) -> LUMINA_CONFIG.runnerUrl, so the web
   Code tab uses your VM (runner/SETUP.md). Only https addresses. */
const RUNNER_URL = String(process.env.LUMINA_RUNNER_URL || "").trim().replace(/\/+$/, "");
if (RUNNER_URL && !/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(RUNNER_URL)) {
  throw new Error("LUMINA_RUNNER_URL must be an https address with no path, like https://1-2-3-4.sslip.io");
}
function readSource(f) {
  let src = fs.readFileSync(path.join(ROOT, f), "utf8");
  if (f === "js/config.js" && RUNNER_URL) {
    const n = src.split('runnerUrl: ""').length - 1;
    if (n !== 1) throw new Error("js/config.js: expected one runnerUrl: \"\" line, found " + n);
    src = src.replace('runnerUrl: ""', "runnerUrl: " + JSON.stringify(RUNNER_URL));
  }
  return src;
}

function bundle(kind, files) {
  /* classic scripts: concatenation keeps their shared global scope exactly
     as separate <script> tags would; each is minified on its own first */
  const parts = files.map((f) => {
    const src = readSource(f);
    bytesIn += src.length;
    const r = esbuild.transformSync(src, {
      loader: kind,
      minify: true,
      target: kind === "js" ? "es2019" : ["safari14", "chrome90", "firefox90"],
      legalComments: "none"
    });
    return r.code.trim();
  });
  const code = kind === "js" ? parts.map((p) => p.replace(/;?$/, ";")).join("\n") : parts.join("\n");
  const rel = kind + "/b-" + hash(code) + "." + kind;
  if (!bundles.has(rel)) {
    fs.writeFileSync(path.join(OUT, rel), code + "\n");
    bundles.set(rel, true);
    bytesOut += code.length;
  }
  return rel;
}

function rewrite(html) {
  const lines = html.split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const kind = SCRIPT.test(lines[i]) ? "js" : STYLE.test(lines[i]) ? "css" : null;
    if (!kind) { out.push(lines[i++]); continue; }
    const re = kind === "js" ? SCRIPT : STYLE;
    const indent = lines[i].match(/^\s*/)[0];
    const files = [];
    while (i < lines.length && re.test(lines[i])) files.push(lines[i++].match(re)[1]);
    const rel = bundle(kind, files);
    out.push(indent + (kind === "js"
      ? '<script src="' + rel + '"></script>'
      : '<link rel="stylesheet" href="' + rel + '">'));
  }
  return out.join("\n");
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT);
for (const item of COPY) fs.cpSync(path.join(ROOT, item), path.join(OUT, item), { recursive: true });
fs.writeFileSync(path.join(OUT, "js/config.js"), readSource("js/config.js"));

for (const page of PAGES) {
  fs.writeFileSync(path.join(OUT, page), rewrite(fs.readFileSync(path.join(ROOT, page), "utf8")));
}

/* service worker: precache the bundles instead of the source files, and
   take a new cache version whenever any bundle changes */
const sources = new Set();
for (const page of PAGES) {
  const html = fs.readFileSync(path.join(ROOT, page), "utf8");
  for (const m of html.matchAll(/(?:src|href)="((?:js|css)\/[^"]+)"/g)) sources.add("/" + m[1]);
}
let sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
const shellMatch = sw.match(/const SHELL = \[([\s\S]*?)\];/);
if (!shellMatch) throw new Error("sw.js: SHELL list not found");
const keep = [...shellMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).filter((p) => !sources.has(p));
const shell = keep.concat([...bundles.keys()].map((b) => "/" + b));
sw = sw.replace(shellMatch[0], "const SHELL = " + JSON.stringify(shell) + ";");
sw = sw.replace(/const VERSION = "[^"]*";/, 'const VERSION = "lumina-' + hash(shell.join()) + '";');
fs.writeFileSync(path.join(OUT, "sw.js"), sw);

const kb = (n) => (n / 1024).toFixed(0) + " KB";
if (RUNNER_URL) console.log("Lumina Code runner: " + RUNNER_URL);
console.log("built " + PAGES.length + " pages, " + bundles.size + " bundles: " + kb(bytesIn) + " source -> " + kb(bytesOut) + " minified");
