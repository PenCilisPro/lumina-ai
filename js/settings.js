/* Lumina AI — Settings page logic: binds the controls on settings.html to
   persisted settings. Kept to what ChatGPT and Claude also offer;
   everything else stays at its default (see PINNED in js/storage.js). */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const ui = LM.ui;
  const $ = function (id) { return document.getElementById(id); };

  const DD = {}; // dropdown handles by mount id

  function settings() { return LM.storage.getSettings(); }

  function savedToast() { ui.toast("Settings saved.", "ok"); }

  function createDropdown(id, options, section, key, onChange) {
    DD[id] = ui.dropdown($(id), {
      options: options,
      value: settings()[section][key],
      align: "right",
      onChange: function (v) {
        const patch = {};
        patch[key] = v;
        LM.storage.updateSection(section, patch);
        if (onChange) onChange(v);
        savedToast();
      }
    });
  }

  /* ---------------- creation ---------------- */

  function buildDropdowns() {
    /* interface language: lives in localStorage "lumina.lang" (js/i18n.js),
       not in settings, so the login page can read it too */
    const L = LM.i18n.LANGS;
    DD["dd-ui-language"] = ui.dropdown($("dd-ui-language"), {
      options: [{ value: "auto", label: "Auto (browser language)" }].concat(Object.keys(L).map(function (c) {
        return { value: c, label: L[c][0], desc: c === "en" ? "" : L[c][1] };
      })),
      value: LM.i18n.saved(),
      align: "right",
      onChange: function (v) { LM.i18n.setLanguage(v); }
    });

    createDropdown("dd-response-length", [
      { value: "concise", label: "Concise" },
      { value: "balanced", label: "Balanced" },
      { value: "detailed", label: "Detailed" }
    ], "ai", "responseLength");
  }

  /* ---------------- population ---------------- */

  function populate() {
    const s = settings();

    markOptionGroup("theme-options", "data-theme", s.appearance.theme);
    markOptionGroup("accent-options", "data-accent", s.appearance.accent);

    $("chk-legacy-models").checked = !!s.ai.showLegacyModels;
    $("txt-system-prompt").value = s.ai.systemPrompt;
    DD["dd-response-length"].set(s.ai.responseLength);

    $("about-version").textContent = "Beta " + (LM.config.version || "1.8");
  }

  function markOptionGroup(groupId, attr, value) {
    const group = $(groupId);
    if (!group) return;
    group.querySelectorAll("[" + attr + "]").forEach(function (btn) {
      btn.classList.toggle("selected", btn.getAttribute(attr) === value);
      btn.setAttribute("aria-pressed", btn.getAttribute(attr) === value ? "true" : "false");
    });
  }

  /* ---------------- binding ---------------- */

  function bindAppearance() {
    $("theme-options").addEventListener("click", function (e) {
      const btn = e.target.closest("[data-theme]");
      if (!btn) return;
      LM.themes.set({ theme: btn.dataset.theme });
      markOptionGroup("theme-options", "data-theme", btn.dataset.theme);
      savedToast();
    });
    $("accent-options").addEventListener("click", function (e) {
      const btn = e.target.closest("[data-accent]");
      if (!btn) return;
      LM.themes.set({ accent: btn.dataset.accent });
      markOptionGroup("accent-options", "data-accent", btn.dataset.accent);
      savedToast();
    });
  }

  function bindAI() {
    $("chk-legacy-models").addEventListener("change", function () {
      const patch = { showLegacyModels: this.checked };
      /* turning it off: a legacy default model falls back to the standard default */
      if (!this.checked && (LM.config.legacyModels || []).indexOf(settings().ai.defaultModel) >= 0) {
        patch.defaultModel = LM.config.defaults.model;
      }
      LM.storage.updateSection("ai", patch);
      savedToast();
    });
    $("txt-system-prompt").addEventListener("change", function () {
      LM.storage.updateSection("ai", { systemPrompt: this.value });
      savedToast();
    });
  }

  function bindChat() {
    $("btn-clear-chats").addEventListener("click", async function () {
      const count = LM.storage.listConversations().length;
      const ok = await ui.modal.confirm({
        title: "Delete all conversations?",
        body: count + " conversation(s) will be permanently deleted from this device and your account. This cannot be undone.",
        confirmLabel: "Delete all",
        danger: true
      });
      if (!ok) return;
      LM.storage.clearAllConversations();
      ui.toast("All conversations deleted.", "ok");
    });
  }

  function bindNav() {
    document.querySelectorAll(".settings-nav a").forEach(function (a) {
      a.addEventListener("click", function () {
        document.querySelectorAll(".settings-nav a").forEach(function (x) { x.classList.remove("active"); });
        a.classList.add("active");
      });
    });
  }

  function init() {
    buildDropdowns();
    bindAppearance();
    bindAI();
    bindChat();
    bindNav();
    populate();
    LM.themes.apply();
  }

  LM.settings = { init: init, populate: populate };
})();
