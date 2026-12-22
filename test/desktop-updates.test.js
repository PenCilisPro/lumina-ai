/* The desktop app's update button (desktop/lib/updates.js): what each kind
   of install can do, the states the button shows, waiting for "Restart to
   update" while the window is open, installing by itself from the tray
   once nothing runs, and the .zip's check of latest.yml. electron-updater
   is faked with an EventEmitter. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { EventEmitter } = require("node:events");

const U = require(path.join(__dirname, "..", "desktop", "lib", "updates.js"));

function fakeUpdater(script) {
  const au = new EventEmitter();
  au.installs = [];
  au.checkForUpdates = async function () { if (script) script(au); return {}; };
  au.quitAndInstall = function (silent, reopen) { au.installs.push([silent, reopen]); };
  return au;
}

function make(over) {
  const timers = [];
  const changes = [];
  const o = Object.assign({
    version: "3.6.141",
    kind: "auto",
    openUrl: function (u) { o.opened = u; },
    isBusy: async function () { return false; },
    isWindowOpen: function () { return true; },
    beforeInstall: function () { o.prepared = (o.prepared || 0) + 1; },
    onChange: function (st) { changes.push(st.state); },
    setTimeout: function (fn) { timers.push(fn); },
    setInterval: function () {},
    now: function () { return 1000; }
  }, over);
  const u = U.createUpdates(o);
  return { u, o, timers, changes };
}

const tick = () => new Promise((r) => setImmediate(r));

test("compareVersions and versionFromYml", function () {
  assert.equal(U.compareVersions("3.6.150", "3.6.141"), 1);
  assert.equal(U.compareVersions("3.6.141", "3.6.141"), 0);
  assert.equal(U.compareVersions("3.6.9", "3.6.10"), -1);
  assert.equal(U.compareVersions("3.7.0", "3.6.999"), 1);
  assert.equal(U.versionFromYml("version: 3.6.150\nfiles:\n  - url: x.exe\n"), "3.6.150");
  assert.equal(U.versionFromYml("version: '3.6.2'\n"), "3.6.2");
  assert.equal(U.versionFromYml("nope"), "");
});

test("installKind: installer and AppImage update themselves, the .zip and macOS don't", function () {
  assert.equal(U.installKind({ isPackaged: false, platform: "win32", hasUninstaller: true }), "dev");
  assert.equal(U.installKind({ isPackaged: true, platform: "win32", hasUninstaller: true }), "auto");
  assert.equal(U.installKind({ isPackaged: true, platform: "win32", hasUninstaller: false }), "manual");
  assert.equal(U.installKind({ isPackaged: true, platform: "linux", appImage: true }), "auto");
  assert.equal(U.installKind({ isPackaged: true, platform: "linux", appImage: false }), "manual");
  assert.equal(U.installKind({ isPackaged: true, platform: "darwin" }), "manual");
});

test("check with nothing new: latest", async function () {
  const au = fakeUpdater(function (a) { a.emit("checking-for-update"); a.emit("update-not-available", { version: "3.6.141" }); });
  const { u } = make({ autoUpdater: au });
  const st = await u.check();
  assert.equal(st.state, "latest");
  assert.equal(st.checkedAt, 1000);
  assert.equal(au.autoDownload, true);
  assert.equal(au.autoInstallOnAppQuit, true);
});

test("window open: downloads, shows progress, then waits for the button", async function () {
  const au = fakeUpdater(function (a) {
    a.emit("update-available", { version: "3.6.150" });
    a.emit("download-progress", { percent: 42.4 });
  });
  const { u, o, changes } = make({ autoUpdater: au });
  let st = await u.check();
  assert.equal(st.state, "downloading");
  assert.equal(st.latest, "3.6.150");
  assert.equal(st.percent, 42);
  au.emit("update-downloaded", { version: "3.6.150" });
  await tick();
  assert.equal(u.status().state, "ready");
  assert.equal(au.installs.length, 0, "no restart without the button while the window is open");
  assert.ok(changes.indexOf("ready") >= 0);
  /* a check while ready changes nothing */
  st = await u.check();
  assert.equal(st.state, "ready");
  const r = await u.install({ force: false });
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(au.installs, [[true, true]]);
  assert.equal(o.prepared, 1);
});

test("the button asks first while something is running, and force goes ahead", async function () {
  const au = fakeUpdater();
  const { u } = make({ autoUpdater: au, isBusy: async function () { return true; } });
  au.emit("update-downloaded", { version: "3.6.150" });
  assert.deepEqual(await u.install({ force: false }), { ok: false, reason: "busy" });
  assert.equal(au.installs.length, 0);
  assert.deepEqual(await u.install({ force: true }), { ok: true });
  assert.equal(au.installs.length, 1);
});

test("install before anything is downloaded does nothing", async function () {
  const au = fakeUpdater();
  const { u } = make({ autoUpdater: au });
  assert.deepEqual(await u.install({}), { ok: false, reason: "not-ready" });
  assert.equal(au.installs.length, 0);
});

test("tray only: installs by itself once nothing is running", async function () {
  const au = fakeUpdater();
  let busy = true;
  const { u, timers } = make({ autoUpdater: au, isWindowOpen: function () { return false; }, isBusy: async function () { return busy; } });
  au.emit("update-downloaded", { version: "3.6.150" });
  await tick();
  assert.equal(au.installs.length, 0, "waits while busy");
  assert.equal(timers.length, 1);
  busy = false;
  timers.shift()();
  await tick();
  assert.equal(au.installs.length, 1);
  assert.equal(u.status().state, "ready");
});

test("closing the window into the tray with an update waiting installs it", async function () {
  const au = fakeUpdater();
  let open = true;
  const { u } = make({ autoUpdater: au, isWindowOpen: function () { return open; } });
  au.emit("update-downloaded", { version: "3.6.150" });
  await tick();
  assert.equal(au.installs.length, 0);
  open = false;
  u.windowHidden();
  await tick();
  assert.equal(au.installs.length, 1);
});

test("an update error shows a short message, offline in plain words", async function () {
  const au = fakeUpdater();
  au.checkForUpdates = async function () { throw new Error("net::ERR_INTERNET_DISCONNECTED"); };
  const { u } = make({ autoUpdater: au });
  const st = await u.check();
  assert.equal(st.state, "error");
  assert.equal(st.error, "Couldn't reach GitHub. Check your connection.");
});

test(".zip build: reads latest.yml and offers the download page", async function () {
  const fetched = [];
  const { u, o } = make({ kind: "manual", fetchText: async function (url) { fetched.push(url); return "version: 3.6.150\n"; } });
  const st = await u.check();
  assert.deepEqual(fetched, [U.FEED]);
  assert.equal(st.state, "available");
  assert.equal(st.latest, "3.6.150");
  assert.deepEqual(await u.install({ force: true }), { ok: false, reason: "not-ready" });
  u.openDownload();
  assert.equal(o.opened, U.RELEASES_PAGE);
});

test(".zip build already newest: latest", async function () {
  const { u } = make({ kind: "manual", fetchText: async function () { return "version: 3.6.141\n"; } });
  assert.equal((await u.check()).state, "latest");
});

test("development run: no checks scheduled, check explains", async function () {
  let scheduled = 0;
  const { u } = make({ kind: "dev", setTimeout: function () { scheduled++; }, setInterval: function () { scheduled++; } });
  u.start();
  assert.equal(scheduled, 0);
  const st = await u.check();
  assert.equal(st.state, "error");
  assert.match(st.error, /installed app/);
});

/* ---------------- the button in the top right corner (js/updates.js) ---------------- */

const fs = require("node:fs");
const vm = require("node:vm");
const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("every page the desktop app opens can show the update button", function () {
  ["index", "settings", "marketplace", "login", "landing", "changelog", "privacy", "terms"].forEach(function (p) {
    assert.match(read(p + ".html"), /<script src="js\/updates\.js"><\/script>/, p);
  });
});

test("the button's words are in every language", function () {
  const words = ["Update", "Download", "Updating…", "Restart Lumina to update to {version}", "Download Lumina {version}", "Restart now?", "Restart anyway",
    "Lumina is still working: a command is running or a reply is coming in. Restarting stops it.", "The update isn't ready yet."];
  const js = read("js/updates.js"), packs = fs.readdirSync(path.join(ROOT, "js/i18n"));
  assert.equal(packs.length, 16);
  words.forEach(function (w) { assert.ok(js.includes('"' + w + '"'), "not used any more: " + w); });
  packs.forEach(function (f) {
    vm.runInNewContext(read("js/i18n/" + f), { LM: { i18n: { register: function (lang, dict) {
      words.forEach(function (w) { assert.ok(dict[w], lang + ": " + w); });
    } } } });
  });
});

test("the website shows none of it: without the desktop app the page isn't touched", function () {
  const document = new Proxy({ readyState: "complete" }, { get: function (o, k) { if (k in o) return o[k]; throw new Error("touched document." + String(k)); } });
  const later = [];
  vm.runInNewContext(read("js/updates.js"), { window: { LM: {} }, LM: {}, document: document, setTimeout: function (fn) { later.push(fn); } });
  assert.equal(later.length, 1);
  later[0]();
});
