/* Lumina AI — desktop app updates (desktop/lib/updates.js, through
   window.luminaDesktop.updates). On the website this does nothing.

   Settings → About → Updates: this version, "Check for updates", the
   download's progress and "Restart to update" once it's ready. The .zip
   build, macOS and plain Linux get "Download" (the releases page).
   Every page: a small "Update" button in the top right corner while an
   update is ready (or, for the .zip, "Download" while one is out). One
   press updates. It sits in the page's own top bar, so it never covers
   anything; pages without one get it fixed in the corner.             */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const U = window.luminaDesktop && window.luminaDesktop.updates;
  const TYPED_KEY = "lumina.typed.v1";          /* unsent text, kept over the restart */
  const BOXES = ["composer-input", "code-input", "bot-input"];
  function $(id) { return document.getElementById(id); }
  function t(s, vars) {
    if (LM.i18n && LM.i18n.t) return LM.i18n.t(s, vars);
    return s.replace(/\{(\w+)\}/g, function (all, k) { return vars && k in vars ? vars[k] : all; });
  }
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
    let leaving = false;                           /* Lumina is about to close */
    if (btn) btn.disabled = true;
    if (kind === "install") { keepTyped(); paint(last); }
    try {
      if (kind === "check") paint(await U.check());
      else if (kind === "download") await U.download();
      else if (kind === "install") {
        let r = await U.install({ force: false });
        if (!r.ok && r.reason === "busy") {
          const why = t("Lumina is still working: a command is running or a reply is coming in. Restarting stops it.");
          /* the sign-in and plain text pages don't load Lumina's own dialog */
          const ok = LM.ui && LM.ui.modal ? await LM.ui.modal.confirm({
            title: t("Restart now?"), body: why, confirmLabel: t("Restart anyway"), danger: true
          }) : window.confirm(t("Restart now?") + "\n\n" + why);
          if (!ok) return;
          r = await U.install({ force: true });
        }
        leaving = r.ok;
        if (!r.ok && r.reason === "not-ready") toast(t("The update isn't ready yet."), "warn");
      }
    } catch (e) { toast(errText(e), "error"); }
    finally {
      if (!leaving) {
        if (kind === "install") forgetTyped();
        if (btn) { btn.disabled = false; paint(last); }
      }
    }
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

  /* ---------------- the corner button ---------------- */

  /* where the button goes, and what it goes before: the first of these that
     is showing. The side pane, when open, is what reaches the corner. */
  const BARS = [
    ["#side-pane", null],
    [".topbar-right", null],                       /* index.html: Lumina, Lumina Code, Lumina Bot */
    [".set-bar", ".set-bar-x"],
    [".set-top", "#set-right"],
    [".mk-head-end", ".mk-close"],
    [".landing-nav-actions", null]
  ];
  let corner = null;

  function place() {
    if (!corner) return;
    const found = BARS.map(function (b) { return [document.querySelector(b[0]), b[1]]; }).filter(function (b) { return b[0]; });
    const at = found.find(function (b) { return getComputedStyle(b[0]).display !== "none"; }) || found[0];
    const bar = at ? at[0] : document.body;
    const before = at && at[1] ? bar.querySelector(at[1]) : bar.firstElementChild;
    if (corner.parentNode === bar && (before === corner || corner.nextElementSibling === before)) return;
    corner.classList.toggle("is-fixed", !at);
    bar.insertBefore(corner, before);
  }

  function paintCorner(st) {
    /* the .zip looks again every few minutes: that mustn't blink the button away */
    const known = st.kind === "manual" && st.latest && (st.state === "checking" || st.state === "error");
    const show = st.state === "ready" || st.state === "available" || known;
    if (!corner) {
      if (!show) return;
      /* the box says it to screen readers when the button appears */
      corner = document.createElement("span");
      corner.className = "upd-corner";
      corner.setAttribute("role", "status");
      place();
      window.addEventListener("resize", place);
      const pane = $("side-pane");                 /* opened or closed */
      if (pane) new MutationObserver(place).observe(pane, { attributes: true, attributeFilter: ["hidden"] });
    }
    corner.hidden = !show;
    if (!show) { corner.textContent = ""; return; }
    let b = corner.firstElementChild;
    if (!b) {
      b = document.createElement("button");
      b.type = "button";
      b.id = "upd-corner-btn";
      b.className = "upd-corner-btn";
      b.innerHTML = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="m7 10.5 5 5 5-5"/><path d="M5 20h14"/></svg><span></span>';
      b.addEventListener("click", function () { act(b.dataset.act, b); });
      corner.appendChild(b);
    }
    const ready = st.state === "ready";
    b.dataset.act = ready ? "install" : "download";
    b.lastElementChild.textContent = t(b.disabled && ready ? "Updating…" : ready ? "Update" : "Download");
    b.title = t(ready ? "Restart Lumina to update to {version}" : "Download Lumina {version}", { version: st.latest });
  }

  /* Updating restarts Lumina, which would lose a message you haven't sent. */
  function keepTyped() {
    const kept = {};
    BOXES.forEach(function (id) { const el = $(id); if (el && el.value.trim()) kept[id] = el.value; });
    try {
      if (Object.keys(kept).length) localStorage.setItem(TYPED_KEY, JSON.stringify(kept));
    } catch (e) { /* storage full or blocked */ }
  }
  function forgetTyped() { try { localStorage.removeItem(TYPED_KEY); } catch (e) { /* blocked */ } }
  function giveBackTyped() {
    if (!$(BOXES[0])) return;                      /* only the main window has the boxes */
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(TYPED_KEY)); } catch (e) { /* nothing kept */ }
    forgetTyped();
    if (kept) BOXES.forEach(function (id) {
      const el = $(id);
      if (!el || !kept[id] || el.value) return;
      el.value = kept[id];
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function paint(st) {
    if (!st) return;
    last = st;
    paintSettings(st, describe(st));
    paintCorner(st);
  }

  function init() {
    if (!U) return;
    document.documentElement.classList.add("has-updates");
    const btn = $("btn-upd");
    if (btn) btn.addEventListener("click", function () { act(btn.dataset.act, btn); });
    const page = $("btn-upd-page");
    if (page) page.addEventListener("click", function () { act("download", page); });
    giveBackTyped();
    document.addEventListener("lumina:i18n", function () { paint(last); });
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
