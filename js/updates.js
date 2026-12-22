/* Lumina AI — desktop app updates (desktop/lib/updates.js, through
   window.luminaDesktop.updates). On the website this does nothing.

   Settings → About → Updates: this version, "Check for updates", the
   download's progress and "Restart to update" once it's ready. The .zip
   build, macOS and plain Linux get "Download" (the releases page).
   Main window: a small banner at the bottom of the sidebar when an
   update is ready (or, for the .zip, out), with the same button.      */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const U = window.luminaDesktop && window.luminaDesktop.updates;
  const HIDE_KEY = "lumina.update.hidden.v1";   /* the banner version you closed */
  function $(id) { return document.getElementById(id); }
  function t(s) { return LM.i18n && LM.i18n.t ? LM.i18n.t(s) : s; }
  function toast(s, kind) { if (LM.ui && LM.ui.toast) LM.ui.toast(s, kind); }
  function errText(e) { return String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""); }

  let last = null;

  function when(ts) {
    if (!ts) return "";
    if (LM.ui && LM.ui.timeAgo) { try { return LM.ui.timeAgo(ts); } catch (e) { /* fall through */ } }
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  /* one line about where things stand, and which button to show */
  function describe(st) {
    const v = st.latest || "";
    switch (st.state) {
      case "checking": return { line: t("Checking for updates…"), button: null };
      case "downloading": return { line: t("Downloading Lumina") + " " + v + "… " + (st.percent || 0) + "%", button: null, progress: st.percent || 0 };
      case "ready": return { line: t("Lumina") + " " + v + " " + t("is ready. Restart to finish updating."), button: "install" };
      case "available": return { line: t("Lumina") + " " + v + " " + t("is out. This copy can't update itself, so download the new version."), button: "download" };
      case "latest": return { line: t("You have the latest version.") + (st.checkedAt ? " " + t("Checked") + " " + when(st.checkedAt) + "." : ""), button: "check" };
      case "error": return { line: st.error || t("Update check failed."), button: st.kind === "dev" ? null : "check", bad: true };
      default:
        if (st.kind === "off") return { line: t("Updates are turned off in this copy."), button: "download" };
        if (st.kind === "dev") return { line: t("Updates work in the installed app, not in a development run."), button: null };
        return { line: st.kind === "manual" ? t("This copy (the .zip) can't update itself. Lumina checks for new versions and links you to the download.") : t("Lumina checks for updates every few minutes and downloads them in the background."), button: "check" };
    }
  }

  const LABEL = { check: "Check for updates", install: "Restart to update", download: "Download" };

  async function act(kind, btn) {
    if (btn) btn.disabled = true;
    try {
      if (kind === "check") paint(await U.check());
      else if (kind === "download") await U.download();
      else if (kind === "install") {
        let r = await U.install({ force: false });
        if (!r.ok && r.reason === "busy") {
          const ok = await LM.ui.modal.confirm({
            title: t("Restart now?"),
            body: t("Lumina is still working: a command is running or a reply is coming in. Restarting stops it."),
            confirmLabel: t("Restart anyway"), danger: true
          });
          if (!ok) return;
          r = await U.install({ force: true });
        }
        if (!r.ok && r.reason === "not-ready") toast(t("The update isn't ready yet."), "warn");
      }
    } catch (e) { toast(errText(e), "error"); }
    finally { if (btn) btn.disabled = false; }
  }

  /* ---------------- Settings → About → Updates ---------------- */

  function paintSettings(st, d) {
    const box = $("upd-box");
    if (!box) return;
    box.hidden = false;
    $("upd-version").textContent = t("Lumina") + " " + (st.version || "");
    const line = $("upd-line");
    line.textContent = d.line;
    line.classList.toggle("is-bad", !!d.bad);
    const bar = $("upd-progress");
    bar.hidden = d.progress === undefined;
    if (d.progress !== undefined) bar.firstElementChild.style.width = d.progress + "%";
    const b = $("btn-upd");
    b.hidden = !d.button;
    if (d.button) {
      b.dataset.act = d.button;
      b.textContent = t(LABEL[d.button]);
      b.className = "btn" + (d.button === "install" ? " btn-primary" : "");
    }
    const note = $("upd-note-text");
    if (note && st.kind === "manual") note.textContent = t("This copy can't replace itself. Install Lumina with the .exe installer and it keeps itself up to date.");
    const dl = $("btn-upd-page");
    dl.hidden = d.button === "download";
    const val = $("val-about");
    if (val && st.state === "ready") val.textContent = t("Update ready");
    /* the same in the settings sidebar: the version, or that one is waiting */
    const nav = $("nav-about");
    if (nav) {
      const news = st.state === "ready" || st.state === "available";
      nav.textContent = news ? t(st.state === "ready" ? "Update ready" : "New version") : st.version || nav.textContent;
      nav.classList.toggle("is-new", news);
    }
  }

  /* ---------------- the sidebar banner ---------------- */

  function paintBanner(st) {
    const el = $("upd-banner");
    if (!el) return;
    const show = (st.state === "ready" || st.state === "available") && sessionStorage.getItem(HIDE_KEY) !== st.latest;
    el.hidden = !show;
    if (!show) return;
    $("upd-banner-text").textContent = st.state === "ready"
      ? t("Lumina") + " " + st.latest + " " + t("is ready")
      : t("Lumina") + " " + st.latest + " " + t("is out");
    const b = $("upd-banner-btn");
    b.dataset.act = st.state === "ready" ? "install" : "download";
    b.textContent = t(st.state === "ready" ? "Restart to update" : "Download");
  }

  function paint(st) {
    if (!st) return;
    const was = last;
    last = st;
    paintSettings(st, describe(st));
    paintBanner(st);
    /* say it once when a download finishes while you're in the app */
    if (st.state === "ready" && was && was.state !== "ready" && !$("upd-banner")) toast(t("Lumina") + " " + st.latest + " " + t("is ready. Restart to update."), "ok");
  }

  function init() {
    if (!U) return;
    document.documentElement.classList.add("has-updates");
    const btn = $("btn-upd");
    if (btn) btn.addEventListener("click", function () { act(btn.dataset.act, btn); });
    const page = $("btn-upd-page");
    if (page) page.addEventListener("click", function () { act("download", page); });
    const bb = $("upd-banner-btn");
    if (bb) bb.addEventListener("click", function () { act(bb.dataset.act, bb); });
    const close = $("upd-banner-close");
    if (close) close.addEventListener("click", function () {
      if (last) sessionStorage.setItem(HIDE_KEY, last.latest || "");
      $("upd-banner").hidden = true;
    });
    U.onStatus(paint);
    if (U.onOpenSettings) U.onOpenSettings(function () {
      if (/settings\.html$/.test(location.pathname)) location.hash = "#sec-about";
      else location.href = "settings.html#sec-about";
    });
    U.status().then(paint).catch(function () { /* ignore */ });
  }

  LM.updates = { refresh: function () { return U ? U.status().then(paint) : Promise.resolve(); }, describe: describe };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else setTimeout(init, 0);
})();
