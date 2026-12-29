/* Lumina AI — Settings → Background & remote.

   In the desktop app: this computer's background mode (take work from the
   phone, keep running in the tray, start at login), its name and the
   folders it allows (desktop/lib/remote, through window.luminaDesktop.remote).
   Everywhere: the list of your computers, online or not, with Remove.   */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const ONLINE_MS = 45000;
  const B = window.luminaDesktop && window.luminaDesktop.remote;
  function $(id) { return document.getElementById(id); }
  function esc(s) { return LM.ui.escapeHtml(String(s == null ? "" : s)); }
  function errText(e) { return String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""); }
  function toast(t) { if (LM.ui && LM.ui.toast) LM.ui.toast(t); }

  const LINES = {
    off: "Off. Turn on “Take work from my phone” to use this computer from your phone.",
    online: "Ready. Your phone and the web can send work here.",
    working: "Working on a task from your phone.",
    "signed-out": "Sign in to Lumina on this computer.",
    error: "Stopped."
  };

  /* ---------------- this computer (desktop app only) ---------------- */

  function paintHere(st) {
    if (!st) return;
    const s = $("pc-status");
    s.className = "pc-status is-" + (st.state === "working" && st.waiting ? "waiting" : st.state);
    $("pc-status-text").textContent = !st.available ? "Background mode isn't available in this build."
      : st.state === "working" && st.waiting ? "Waiting for your OK on your phone."
      : st.state === "working" && st.task ? "Working in " + st.task.folder + ": " + st.task.prompt
      : (LINES[st.state] || LINES.off) + (st.error && st.state === "error" ? " " + st.error : "");
    $("chk-pc-enabled").checked = !!st.enabled;
    if (st.tray !== undefined) $("chk-pc-tray").checked = !!st.tray;
    $("chk-pc-tray").disabled = st.trayAvailable === false;
    if (st.loginStart !== undefined) $("chk-pc-login").checked = !!st.loginStart;
    if (st.loginStartAvailable === false) $("row-pc-login").hidden = true;
    const name = $("txt-pc-name");
    if (document.activeElement !== name) name.value = st.deviceName || "";
    const list = st.folders || [];
    $("pc-folders").innerHTML = list.length ? list.map(function (f) {
      return '<div class="setting-row pc-folder"><div class="info"><h3>' + esc(f.name) + "</h3><p>" + esc(f.path) + "</p></div>" +
        '<div class="setting-control"><button type="button" class="btn btn-ghost" data-rm="' + esc(f.id) + '">Remove</button></div></div>';
    }).join("") : '<div class="setting-row"><div class="info"><p>No folders yet. Your phone can\'t open anything on this computer until you add one.</p></div></div>';
    const v = $("val-computer");
    if (v) v.textContent = st.enabled ? (st.state === "online" || st.state === "working" ? "On" : "On, not connected") : "Off";
  }

  async function refreshHere() { try { paintHere(await B.status()); } catch (e) { /* ignore */ } }

  function bindHere() {
    $("pc-here").hidden = false;
    $("pc-how").hidden = true;
    B.onStatus(function () { refreshHere(); loadDevices(); });
    if (B.onOpenSettings) B.onOpenSettings(function () { location.hash = "#sec-computer"; });
    $("chk-pc-enabled").addEventListener("change", async function (e) {
      try {
        if (e.target.checked) {
          const st = await B.status();
          if (!(st.folders || []).length) toast("Add a folder too, so your phone has somewhere to work.");
        }
        paintHere(Object.assign(await B.status(), await B.setEnabled(e.target.checked)));
      } catch (err) { e.target.checked = !e.target.checked; toast(errText(err)); }
    });
    $("chk-pc-tray").addEventListener("change", async function (e) {
      try { await B.setTray(e.target.checked); } catch (err) { e.target.checked = !e.target.checked; toast(errText(err)); }
    });
    $("chk-pc-login").addEventListener("change", async function (e) {
      try { await B.setLoginStart(e.target.checked); } catch (err) { e.target.checked = !e.target.checked; toast(errText(err)); }
    });
    $("txt-pc-name").addEventListener("change", async function (e) {
      try { await B.setName(e.target.value); toast("Name saved."); } catch (err) { toast(errText(err)); }
    });
    $("btn-pc-add").addEventListener("click", async function () {
      try {
        const f = await B.addFolder();
        if (f) toast("Your phone can now send work to " + f.name + ".");
        refreshHere();
      } catch (err) { toast(errText(err)); }
    });
    $("pc-folders").addEventListener("click", async function (e) {
      const b = e.target.closest("[data-rm]");
      if (!b) return;
      try { await B.removeFolder(b.dataset.rm); refreshHere(); } catch (err) { toast(errText(err)); }
    });
    refreshHere();
  }

  /* ---------------- your computers (every Lumina) ---------------- */

  async function loadDevices() {
    const box = $("pc-devices");
    if (!box || !LM.auth || !LM.auth.isConfigured || !LM.auth.isConfigured()) return;
    const session = await LM.auth.getSession();
    if (!session) return;
    const r = await (await LM.auth.getClient()).from("lumina_devices").select("id,name,kind,platform,folders,accepting,last_seen").order("last_seen", { ascending: false });
    if (r.error) {
      box.innerHTML = '<div class="setting-row"><div class="info"><p>' +
        esc(/lumina_devices|relation|schema cache/i.test(r.error.message || "") ? "Remote work isn't set up on this Lumina server yet." : r.error.message) + "</p></div></div>";
      return;
    }
    const list = r.data || [];
    let here = "";
    if (B) { try { here = (await B.status()).deviceId || ""; } catch (e) { /* ignore */ } }
    box.innerHTML = list.length ? list.map(function (d) {
      const on = d.accepting && Date.now() - Date.parse(d.last_seen) < ONLINE_MS;
      const n = (d.folders || []).length;
      const state = on ? "Online" : d.accepting ? "Offline" : "Paused";
      return '<div class="setting-row"><div class="info"><h3><span class="pc-dot ' + (on ? "is-on" : "") + '"></span>' + esc(d.name) +
        (d.id === here ? ' <span class="pc-tag">this computer</span>' : "") + "</h3><p>" + state + " · " +
        (d.kind === "cli" ? "terminal" : "desktop app") + " · " + n + (n === 1 ? " folder" : " folders") + "</p></div>" +
        '<div class="setting-control"><button type="button" class="btn btn-ghost" data-forget="' + esc(d.id) + '">Remove</button></div></div>';
    }).join("") : '<div class="setting-row"><div class="info"><p>None yet.</p></div></div>';
  }

  function bindDevices() {
    $("pc-devices").addEventListener("click", async function (e) {
      const b = e.target.closest("[data-forget]");
      if (!b) return;
      const ok = await LM.ui.modal.confirm({
        title: "Remove this computer?",
        body: "It stops taking work from your phone, and its task history here is deleted. You can turn it back on from that computer.",
        confirmLabel: "Remove", danger: true
      });
      if (!ok) return;
      let here = "";
      if (B) { try { here = (await B.status()).deviceId || ""; } catch (err) { /* ignore */ } }
      if (B && b.dataset.forget === here) { await B.forget(); refreshHere(); }
      else {
        const r = await (await LM.auth.getClient()).from("lumina_devices").delete().eq("id", b.dataset.forget);
        if (r.error) { toast(r.error.message); return; }
      }
      loadDevices();
    });
    loadDevices();
    setInterval(function () { if (!document.hidden && location.hash === "#sec-computer") loadDevices(); }, 15000);
  }

  function init() {
    if (!$("sec-computer")) return;
    if (B) bindHere();
    bindDevices();
  }

  LM.computerSettings = { refresh: function () { if (B) refreshHere(); return loadDevices(); } };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else setTimeout(init, 0);
})();
