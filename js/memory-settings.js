/* Lumina AI — Settings → Memory.
   Shows what Lumina remembers about the signed-in user (table
   lumina_memories, supabase/migrations/*_lumina_memories.sql), lets them
   add, edit and delete it, and turns memory on or off for the account
   (user_metadata.lumina_memory; the chat server reads the same switch).

   The page stays hidden until it is signed in and the table answers, so
   it never shows on a server where the migration hasn't run.           */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const TABLE = "lumina_memories";
  const MAX = 300;
  const $ = function (id) { return document.getElementById(id); };
  const t = function (s) { return LM.i18n && LM.i18n.t ? LM.i18n.t(s) : s; };

  let client = null;
  let rows = [];
  let editing = null;   /* id of the row being edited */

  function toast(msg, kind) { if (LM.ui && LM.ui.toast) LM.ui.toast(msg, kind || "ok"); }
  function esc(s) { return LM.ui.escapeHtml(String(s == null ? "" : s)); }

  function show(on) {
    document.querySelectorAll("[data-memory-only]").forEach(function (el) { el.hidden = !on; });
  }

  function missingTable(err) {
    const m = String((err && (err.code + " " + err.message)) || "");
    return /PGRST205|42P01|does not exist|Could not find the table/i.test(m);
  }

  function setSummary(on) {
    const v = $("val-memory");
    if (v) v.textContent = t(on ? "On" : "Off");
  }

  function render() {
    const list = $("mem-list");
    $("mem-count").textContent = rows.length ? "· " + rows.length : "";
    $("mem-empty").hidden = rows.length > 0;
    $("btn-clear-memory").disabled = rows.length === 0;
    list.innerHTML = rows.map(function (r) {
      if (r.id === editing) {
        return '<li class="mem-item editing" data-id="' + esc(r.id) + '">' +
          '<input type="text" class="mem-edit" maxlength="' + MAX + '" value="' + esc(r.content) + '" aria-label="' + esc(t("Edit memory")) + '">' +
          '<div class="mem-actions">' +
            '<button type="button" class="btn btn-ghost" data-act="cancel">' + esc(t("Cancel")) + "</button>" +
            '<button type="button" class="btn" data-act="save">' + esc(t("Save")) + "</button>" +
          "</div></li>";
      }
      return '<li class="mem-item" data-id="' + esc(r.id) + '">' +
        '<span class="mem-text">' + esc(r.content) + "</span>" +
        '<div class="mem-actions">' +
          '<button type="button" class="btn btn-ghost" data-act="edit" aria-label="' + esc(t("Edit")) + '">' + esc(t("Edit")) + "</button>" +
          '<button type="button" class="btn btn-ghost" data-act="delete" aria-label="' + esc(t("Delete")) + '">' + esc(t("Delete")) + "</button>" +
        "</div></li>";
    }).join("");
    const input = list.querySelector(".mem-edit");
    if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }

  async function load() {
    const res = await client.from(TABLE).select("id,content,source,created_at").order("created_at", { ascending: false }).limit(200);
    if (res.error) throw res.error;
    rows = res.data || [];
  }

  async function add(text) {
    text = String(text || "").replace(/\s+/g, " ").trim();
    if (!text) return false;
    const res = await client.from(TABLE).insert({ content: text.slice(0, MAX), source: "user" }).select("id,content,source,created_at").single();
    if (res.error) {
      toast(/memory full/i.test(res.error.message || "") ? t("Memory is full. Delete some memories first.") : t("Couldn't save that memory."), "error");
      return false;
    }
    rows.unshift(res.data);
    render();
    return true;
  }

  async function save(id, text) {
    text = String(text || "").replace(/\s+/g, " ").trim().slice(0, MAX);
    if (!text) return remove(id);
    const res = await client.from(TABLE).update({ content: text }).eq("id", id);
    if (res.error) { toast(t("Couldn't save that change."), "error"); return; }
    rows.forEach(function (r) { if (r.id === id) r.content = text; });
    editing = null;
    render();
    toast(t("Memory updated."));
  }

  async function remove(id) {
    const res = await client.from(TABLE).delete().eq("id", id);
    if (res.error) { toast(t("Couldn't delete that memory."), "error"); return; }
    rows = rows.filter(function (r) { return r.id !== id; });
    if (editing === id) editing = null;
    render();
    toast(t("Memory deleted."));
  }

  async function clearAll() {
    const ok = await LM.ui.modal.confirm({
      title: t("Delete all memories?"),
      body: t("Lumina will forget everything it saved about you, on every device. Your chats stay. This can't be undone."),
      confirmLabel: t("Delete all"),
      danger: true
    });
    if (!ok) return;
    const ids = rows.map(function (r) { return r.id; });
    const res = await client.from(TABLE).delete().in("id", ids);
    if (res.error) { toast(t("Couldn't delete your memories."), "error"); return; }
    rows = [];
    editing = null;
    render();
    toast(t("All memories deleted."));
  }

  async function setEnabled(on) {
    const box = $("chk-memory");
    box.disabled = true;
    try {
      const res = await client.auth.updateUser({ data: { lumina_memory: !!on } });
      if (res.error) throw res.error;
      setSummary(on);
      toast(on ? t("Memory is on.") : t("Memory is off. Lumina won't use or save memories."));
    } catch (e) {
      box.checked = !on;
      toast(t("Couldn't change the memory setting."), "error");
    } finally {
      box.disabled = false;
    }
  }

  function bind() {
    $("chk-memory").addEventListener("change", function () { setEnabled(this.checked); });
    $("mem-add").addEventListener("submit", async function (e) {
      e.preventDefault();
      const input = $("mem-new");
      if (await add(input.value)) { input.value = ""; toast(t("Saved to memory.")); }
    });
    $("btn-clear-memory").addEventListener("click", clearAll);
    $("mem-list").addEventListener("click", function (e) {
      const btn = e.target.closest("button[data-act]");
      if (!btn) return;
      const li = btn.closest(".mem-item");
      const id = li && li.getAttribute("data-id");
      if (!id) return;
      const act = btn.getAttribute("data-act");
      if (act === "edit") { editing = id; render(); }
      else if (act === "cancel") { editing = null; render(); }
      else if (act === "save") save(id, li.querySelector(".mem-edit").value);
      else if (act === "delete") remove(id);
    });
    $("mem-list").addEventListener("keydown", function (e) {
      if (!e.target.classList.contains("mem-edit")) return;
      const id = e.target.closest(".mem-item").getAttribute("data-id");
      if (e.key === "Enter") { e.preventDefault(); save(id, e.target.value); }
      else if (e.key === "Escape") { editing = null; render(); }
    });
  }

  async function init() {
    if (!$("sec-memory") || !LM.auth || !LM.auth.isConfigured()) return;
    try {
      client = await LM.auth.getClient();
      const session = client && (await client.auth.getSession()).data.session;
      if (!session) return;
      await load();
      const meta = session.user && session.user.user_metadata || {};
      const on = meta.lumina_memory !== false;
      $("chk-memory").checked = on;
      setSummary(on);
      bind();
      render();
      show(true);
    } catch (e) {
      if (!missingTable(e)) console.warn("[lumina] memory settings unavailable:", e && e.message || e);
      show(false);
    }
  }

  LM.memorySettings = { init: init };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
