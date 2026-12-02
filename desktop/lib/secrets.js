/* Tokens (GitHub, Google) kept on this computer only, encrypted with the
   OS keychain through Electron's safeStorage (DPAPI on Windows). They are
   never sent to the renderer, the Lumina backend or the model.        */
"use strict";
const { safeStorage } = require("electron");
const fs = require("fs");
const path = require("path");

let file = null;
let data = {};

function init(dir) {
  file = path.join(dir, "secrets.json");
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    Object.keys(raw).forEach(function (k) {
      try {
        data[k] = safeStorage.isEncryptionAvailable()
          ? safeStorage.decryptString(Buffer.from(raw[k], "base64"))
          : Buffer.from(raw[k], "base64").toString("utf8");
      } catch (e) { /* unreadable entry: drop it */ }
    });
  } catch (e) { data = {}; }
}

function persist() {
  const out = {};
  Object.keys(data).forEach(function (k) {
    if (!data[k]) return;
    out[k] = (safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(data[k])
      : Buffer.from(data[k], "utf8")).toString("base64");
  });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out), { mode: 0o600 });
}

function get(k) { return data[k] || ""; }
function set(k, v) { if (v) data[k] = v; else delete data[k]; persist(); }

module.exports = { init: init, get: get, set: set };
