/* Lumina Code in the background — this computer's own settings.
   Kept in one JSON file on this computer (desktop: the app's userData
   folder; CLI: ~/.lumina/remote.json). The relay only ever sees each
   allowed folder's id, name and path; a task from another device names
   a folder id, and the real path always comes from this file, never from
   the request. A folder that is no longer in the list can't be used.   */
"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const MAX_FOLDERS = 30;

function defaults() {
  return {
    enabled: false,          /* accept work from other devices */
    deviceId: "",            /* this computer's row in lumina_devices */
    deviceName: "",
    folders: []              /* [{ id, name, path }] */
  };
}

function load(file) {
  let c = defaults();
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    if (j && typeof j === "object") c = Object.assign(c, j);
  } catch (e) { /* first run */ }
  if (!Array.isArray(c.folders)) c.folders = [];
  c.folders = c.folders.filter(function (f) { return f && typeof f.id === "string" && typeof f.path === "string"; });
  c.enabled = !!c.enabled;
  return c;
}

function save(file, c) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(c, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
  return c;
}

/* the same folder written two ways (C:\Dev vs c:/dev/) is one folder */
function samePath(a, b) {
  const na = path.resolve(a), nb = path.resolve(b);
  return process.platform === "win32" || /^[a-z]:/i.test(na) ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch (e) { return false; }
}

/* a root like C:\ or / or the home folder itself gives a task the whole disk */
function tooBroad(p) {
  const r = path.resolve(p);
  if (path.parse(r).root === r) return "a whole drive";
  if (samePath(r, os.homedir())) return "your whole home folder";
  return "";
}

function add(c, dir, name) {
  const full = path.resolve(String(dir || ""));
  if (!isDir(full)) throw new Error("Not a folder: " + full);
  const broad = tooBroad(full);
  if (broad) throw new Error("Pick a project folder, not " + broad + ".");
  const had = c.folders.find(function (f) { return samePath(f.path, full); });
  if (had) return had;
  if (c.folders.length >= MAX_FOLDERS) throw new Error("You can allow up to " + MAX_FOLDERS + " folders.");
  const f = { id: crypto.randomBytes(8).toString("hex"), name: String(name || path.basename(full) || full).slice(0, 60), path: full };
  c.folders.push(f);
  return f;
}

function remove(c, idOrPath) {
  const before = c.folders.length;
  c.folders = c.folders.filter(function (f) { return f.id !== idOrPath && !samePath(f.path, String(idOrPath || "")); });
  return c.folders.length < before;
}

/* the only way a remote task gets a working directory */
function resolve(c, folderId) {
  const f = c.folders.find(function (x) { return x.id === String(folderId || ""); });
  if (!f) return { error: "That folder isn't on this computer's allowed list any more." };
  if (!isDir(f.path)) return { error: "The folder " + f.path + " no longer exists on this computer." };
  return { folder: f, cwd: path.resolve(f.path) };
}

/* what other devices see */
function publicList(c) {
  return c.folders.map(function (f) { return { id: f.id, name: f.name, path: f.path }; });
}

module.exports = { defaults: defaults, load: load, save: save, add: add, remove: remove, resolve: resolve, publicList: publicList, tooBroad: tooBroad, samePath: samePath };
