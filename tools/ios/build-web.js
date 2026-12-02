/* Lumina AI — copies the static frontend into www/ for the iOS app.
   Capacitor bundles www/ inside the app; the server code (api/, server/),
   migrations, docs and tooling stay out of it.
   Run: npm run ios:web   (then npx cap sync ios)                       */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const OUT = path.join(ROOT, "www");
const INCLUDE = [
  "index.html", "landing.html", "login.html", "settings.html", "changelog.html",
  "manifest.webmanifest", "css", "js", "assets"
];

const cfg = fs.readFileSync(path.join(ROOT, "js", "config.js"), "utf8");
const m = cfg.match(/nativeOrigin:\s*"([^"]*)"/);
if (!m || !/^https:\/\/[^/]+$/.test(m[1].replace(/\/+$/, ""))) {
  console.error("js/config.js -> backend.nativeOrigin must be your deployed https:// site (e.g. \"https://lumina.example.com\").");
  console.error("Without it the iOS app cannot reach the server.");
  process.exit(1);
}

fs.rmSync(OUT, { recursive: true, force: true });
for (const item of INCLUDE) {
  fs.cpSync(path.join(ROOT, item), path.join(OUT, item), { recursive: true });
}
console.log("www/ built for iOS (backend: " + m[1] + ")");
