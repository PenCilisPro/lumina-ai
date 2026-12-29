/* Lumina desktop — updates, with a button.

   The installed Windows app (the .exe installer) and the Linux AppImage
   update through electron-updater: Lumina checks GitHub Releases at
   launch and every 5 minutes and downloads a newer version in the
   background. Then:
     - while the window is open, it waits for you to press
       "Restart to update" (Settings → About, or the button in the
       top right corner), and installs on its own the next time you quit;
     - while Lumina is only in the tray (window closed, background mode),
       it restarts into the new version as soon as nothing is running,
       so a computer that takes work from your phone keeps up to date.
   The .zip build, macOS (unsigned) and other Linux builds can't replace
   themselves: Lumina still checks latest.yml and offers the download page.

   createUpdates() takes everything it touches as arguments, so the logic
   is tested without Electron (test/desktop-updates.test.js).          */
"use strict";

const RELEASES_PAGE = "https://github.com/PenCilisPro/lumina-ai/releases/latest";
const FEED = "https://github.com/PenCilisPro/lumina-ai/releases/latest/download/latest.yml";
const CHECK_MS = 5 * 60 * 1000;

/* -1, 0 or 1 for dotted versions like 3.6.141 (pre-release tags ignored) */
function compareVersions(a, b) {
  const pa = String(a || "0").split("-")[0].split(".").map(function (n) { return parseInt(n, 10) || 0; });
  const pb = String(b || "0").split("-")[0].split(".").map(function (n) { return parseInt(n, 10) || 0; });
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

/* "version: 3.6.150" from electron-builder's latest.yml */
function versionFromYml(text) {
  const m = /^version:\s*['"]?([0-9][0-9A-Za-z.+-]*)/m.exec(String(text || ""));
  return m ? m[1] : "";
}

/* How this copy of Lumina can be updated:
   "auto"   installer / AppImage: electron-updater replaces it
   "manual" .zip, macOS, plain Linux: we can only point to the download
   "dev"    npm start                                                   */
function installKind(o) {
  if (!o.isPackaged) return "dev";
  if (o.platform === "win32") return o.hasUninstaller ? "auto" : "manual";
  if (o.platform === "linux") return o.appImage ? "auto" : "manual";
  return "manual";
}

function errText(e) {
  const s = String(e && e.message || e || "");
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ERR_INTERNET|net::|offline|EAI_AGAIN/i.test(s)) return "Couldn't reach GitHub. Check your connection.";
  return s.split("\n")[0].slice(0, 200) || "Update check failed.";
}

/* o: {
     version        this app's version
     kind           installKind()
     autoUpdater    electron-updater's autoUpdater (kind "auto" only)
     fetchText(url) -> Promise<string>        (kind "manual")
     openUrl(url)
     isBusy()       -> Promise<bool>  a command running or a reply streaming
     isWindowOpen() -> bool
     beforeInstall()                  stop commands, hide the cursor
     onChange(status)
     setTimeout, setInterval, now     (tests pass fakes)
   } */
function createUpdates(o) {
  const st = {
    version: o.version,
    kind: o.kind,
    state: "idle",        /* idle | checking | latest | available | downloading | ready | error */
    latest: "",           /* the newer version, once known */
    percent: 0,
    checkedAt: 0,
    error: "",
    downloadUrl: RELEASES_PAGE
  };
  const setT = o.setTimeout || setTimeout;
  const setI = o.setInterval || setInterval;
  const now = o.now || Date.now;
  let installing = false;
  let checking = null;

  function status() { return Object.assign({}, st); }
  function set(patch) { Object.assign(st, patch); if (o.onChange) o.onChange(status()); }

  const au = o.kind === "auto" ? o.autoUpdater : null;
  if (au) {
    au.autoDownload = true;
    au.autoInstallOnAppQuit = true;    /* quitting Lumina installs a downloaded update */
    au.on("checking-for-update", function () { if (st.state !== "downloading" && st.state !== "ready") set({ state: "checking", error: "" }); });
    au.on("update-available", function (info) { if (st.state !== "ready") set({ state: "downloading", latest: (info && info.version) || "", percent: 0, error: "" }); });
    au.on("update-not-available", function () { if (st.state !== "ready") set({ state: "latest", latest: "", checkedAt: now(), error: "" }); });
    au.on("download-progress", function (p) { if (st.state !== "ready") set({ state: "downloading", percent: Math.max(0, Math.min(100, Math.round((p && p.percent) || 0))) }); });
    au.on("update-downloaded", function (info) {
      set({ state: "ready", latest: (info && info.version) || st.latest, percent: 100, checkedAt: now(), error: "" });
      /* window closed (tray / background mode): nobody will see the button */
      if (!o.isWindowOpen()) installWhenIdle();
    });
    au.on("error", function (e) { if (st.state !== "ready") set({ state: "error", error: errText(e), checkedAt: now() }); });
  }

  async function check() {
    if (o.kind === "dev") { set({ state: "error", error: "Updates work in the installed app, not in a development run." }); return status(); }
    if (st.state === "ready" || st.state === "downloading") return status();
    if (checking) return checking;
    checking = (async function () {
      set({ state: "checking", error: "" });
      try {
        if (au) {
          await au.checkForUpdates();
          /* the events above set the state; if none came (already newest), settle it */
          if (st.state === "checking") set({ state: "latest", checkedAt: now() });
        } else {
          const v = versionFromYml(await o.fetchText(FEED));
          if (!v) throw new Error("The release doesn't say which version it is.");
          set(compareVersions(v, o.version) > 0
            ? { state: "available", latest: v, checkedAt: now() }
            : { state: "latest", latest: "", checkedAt: now() });
        }
      } catch (e) {
        if (st.state !== "ready" && st.state !== "downloading") set({ state: "error", error: errText(e), checkedAt: now() });
      } finally {
        checking = null;
      }
      return status();
    })();
    return checking;
  }

  function doInstall() {
    if (installing) return;
    installing = true;
    try { if (o.beforeInstall) o.beforeInstall(); } catch (e) { /* ignore */ }
    au.quitAndInstall(true, true);     /* silent installer, reopen Lumina */
  }

  /* tray only: wait until nothing is running, then restart into the update */
  function installWhenIdle() {
    (async function tryInstall() {
      if (installing || st.state !== "ready") return;
      if (o.isWindowOpen()) return;                /* the button takes over */
      let busy = true;
      try { busy = await o.isBusy(); } catch (e) { busy = false; }
      if (busy) return setT(tryInstall, 5000);
      doInstall();
    })();
  }

  /* the button. { force } skips the "something is running" question */
  async function install(opts) {
    if (!au || st.state !== "ready") return { ok: false, reason: "not-ready" };
    if (!(opts && opts.force)) {
      let busy = false;
      try { busy = await o.isBusy(); } catch (e) { busy = false; }
      if (busy) return { ok: false, reason: "busy" };
    }
    doInstall();
    return { ok: true };
  }

  function openDownload() { o.openUrl(st.downloadUrl); return true; }

  /* the window was closed into the tray with an update waiting */
  function windowHidden() { if (st.state === "ready") installWhenIdle(); }

  function start() {
    if (o.kind === "dev") return;
    setT(function () { check(); }, 3000);
    setI(function () { check(); }, CHECK_MS);
  }

  return { status: status, check: check, install: install, openDownload: openDownload, windowHidden: windowHidden, start: start };
}

module.exports = { createUpdates, compareVersions, versionFromYml, installKind, RELEASES_PAGE, FEED, CHECK_MS };
