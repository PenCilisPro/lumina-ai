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
        updateSummaries();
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
      options: [{ value: "auto", label: "Auto (browser language)" }].concat(Object.keys(L).sort(function (a, b) {
        return L[a][1].localeCompare(L[b][1], "en");
      }).map(function (c) {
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

  /* Notifications for finished replies (js/replies.js). On an iPhone the
     browser only offers them to the Home Screen app. */
  function initReplyNotify() {
    const R = LM.replies, row = $("row-reply-notify"), box = $("chk-reply-notify"), help = $("reply-notify-help");
    if (!R || !row) return;
    function paint() {
      const st = R.pushStatus();
      row.hidden = st === "unsupported";
      box.disabled = st === "ios-install" || st === "denied";
      box.checked = R.pushOn();
      if (st === "ios-install") help.textContent = "To get these on iPhone, add Lumina to your Home Screen (Share, then Add to Home Screen) and open it from there.";
      if (st === "denied") help.textContent = "Notifications are blocked for Lumina. Allow them in your browser or system settings first.";
    }
    paint();
    box.addEventListener("change", function () {
      const want = box.checked;
      box.disabled = true;
      R.setPush(want).then(function (on) {
        if (on === want) savedToast();
      }).catch(function (e) { ui.toast(e.message || "Couldn't turn on notifications.", "error"); }).then(paint);
    });
  }

  /* ---------------- population ---------------- */

  function populate() {
    const s = settings();

    markOptionGroup("theme-options", "data-theme", s.appearance.theme);
    markOptionGroup("accent-options", "data-accent", s.appearance.accent);

    $("chk-legacy-models").checked = !!s.ai.showLegacyModels;
    $("txt-system-prompt").value = s.ai.systemPrompt;
    DD["dd-response-length"].set(s.ai.responseLength);

    $("about-version").textContent = "Beta " + (LM.config.version || "");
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
      updateSummaries();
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
      /* Lumina Code sessions are stored apart (js/code.js); they go too */
      try {
        ["lumina.code.sessions.v1", "lumina.code.active.v1", "lumina.code.session.v1"].forEach(function (k) { localStorage.removeItem(k); });
      } catch (e) { /* storage blocked */ }
      ui.toast("All conversations deleted.", "ok");
    });
  }

  /* ---------------- phone pages ----------------
     On phones the page is a grouped list; each row opens one section as
     its own page. The hash is the route ("" = list, "#sec-ai" = AI), so
     the browser back button and the iOS back swipe work as expected.  */

  const phone = window.matchMedia("(max-width: 860px)");
  const ROOT_TITLE = "Settings";
  let pushed = false;   // did we navigate inside this page (so back = history.back)?

  /* Plugins, skills and connectors have a page of their own now; links and
     bookmarks to the old sections open the right part of it. */
  function moved() {
    const show = /[?&]market=(connectors|skills|plugins)/.exec(location.search);
    const to = {
      "#sec-marketplace": show ? "?show=" + show[1] : "",
      "#sec-skills": "?tab=installed&type=skills",
      "#sec-connectors": "?tab=installed&type=connectors"
    }[location.hash];
    if (to === undefined) return false;
    location.replace("marketplace.html" + to);
    return true;
  }

  function route() {
    if (moved()) return;
    let id = location.hash.slice(1);
    let sec = id && document.getElementById(id);
    let valid = sec && sec.classList.contains("settings-section") && !sec.hidden;
    /* desktop: always exactly one page open, so a bare URL opens General */
    if (!valid && !phone.matches) { id = "sec-general"; sec = $(id); valid = !!sec; }
    document.querySelectorAll(".settings-section").forEach(function (x) { x.classList.toggle("is-current", x === sec && valid); });
    document.body.dataset.page = valid ? id : "root";
    /* the sidebar follows the page */
    document.querySelectorAll(".settings-nav a[href^='#']").forEach(function (a) {
      const on = valid && a.getAttribute("href") === "#" + id;
      a.classList.toggle("active", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });

    const left = $("set-left"), right = $("set-right"), title = $("set-title");
    if (valid && phone.matches) {
      const h2 = sec.querySelector("h2");
      title.textContent = h2 ? h2.textContent : ROOT_TITLE;
      left.href = "#";
      left.setAttribute("aria-label", "Back");
      left.querySelector("use").setAttribute("href", "#i-chev-l");
      right.hidden = true;
    } else {
      title.textContent = ROOT_TITLE;
      left.href = "index.html";
      left.setAttribute("aria-label", "Close");
      left.querySelector("use").setAttribute("href", "#i-close");
      right.hidden = false;
    }
    window.scrollTo(0, 0);
    const main = document.querySelector(".settings-main");
    if (main) main.scrollTop = 0;
  }

  function bindPages() {
    $("set-left").addEventListener("click", function (e) {
      if (document.body.dataset.page === "root") return;   // Close: follow the link
      e.preventDefault();
      if (pushed) history.back();
      else { history.replaceState(null, "", location.pathname + location.search); route(); }
    });
    document.addEventListener("click", function (e) {
      const a = e.target.closest('a[href^="#sec-"]');
      if (a) pushed = true;
    });
    window.addEventListener("hashchange", route);
    if (phone.addEventListener) phone.addEventListener("change", route);
    route();
    /* the account section un-hides once the session loads */
    ["sec-account", "sec-computer", "sec-memory"].forEach(function (id) {
      const el = $(id);
      if (el && window.MutationObserver) {
        new MutationObserver(route).observe(el, { attributes: true, attributeFilter: ["hidden"] });
      }
    });
  }

  /* the grey value on the right of each list row */
  function updateSummaries() {
    const s = settings();
    const L = LM.i18n.LANGS, lang = LM.i18n.saved();
    const t = function (x) { return LM.i18n.t ? LM.i18n.t(x) : x; };
    $("val-general").textContent = lang === "auto" || !L[lang] ? t("Auto") : L[lang][0];
    const th = (LM.themes.THEMES || []).find(function (x) { return x.id === s.appearance.theme; });
    $("val-appearance").textContent = th ? t(th.name) : "";
    const len = s.ai.responseLength || "balanced";
    $("val-ai").textContent = t(len.charAt(0).toUpperCase() + len.slice(1));
    $("val-about").textContent = "Beta " + (LM.config.version || "");
    if (!$("nav-about").textContent) $("nav-about").textContent = LM.config.version || "";
  }

  function init() {
    if (moved()) return;
    buildDropdowns();
    initReplyNotify();
    bindAppearance();
    bindAI();
    bindChat();
    populate();
    updateSummaries();
    bindPages();
    LM.themes.apply();
  }

  LM.settings = { init: init, populate: populate };
})();
