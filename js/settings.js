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

  /* ---------------- skills ---------------- */

  const SRC_LABEL = { browser: "", lumina: "", uploaded: "", claude: "Claude Code", codex: "Codex", agents: "~/.agents", project: "Project" };

  async function renderSkills() {
    const list = await LM.skills.list();
    const box = $("skill-list");
    const esc = ui.escapeHtml;
    $("val-skills").textContent = list.length ? String(list.length) : "";
    if (!list.length) {
      box.innerHTML = '<div class="setting-row"><div class="info"><p>No skills yet. Install one above.</p></div></div>';
      return;
    }
    box.innerHTML = list.map(function (k) {
      const tag = SRC_LABEL[k.source] || "";
      const own = k.source === "browser" || k.source === "lumina";
      return '<div class="setting-row">' +
        '<div class="info"><h3>' + esc(k.name) + (tag ? ' <span class="skill-tag">' + esc(tag) + "</span>" : "") + "</h3>" +
        "<p>" + esc(String(k.description || "No description.").slice(0, 300)) + "</p></div>" +
        '<div class="setting-control">' + (own
          ? '<button type="button" class="btn" data-remove-skill="' + esc(k.name) + '">Remove</button>'
          : '<span class="skill-note" title="' + esc(k.dir || "") + '">Managed by ' + esc(tag) + "</span>") +
        "</div></div>";
    }).join("");
  }

  function installed(r) {
    const names = r.installed.map(function (x) { return x.name; });
    ui.toast("Installed " + names.join(", ") + ".", "ok");
    $("skill-choose").hidden = true;
    renderSkills();
  }

  async function runInstall(src, all) {
    const btn = $("skill-install-btn");
    btn.disabled = true;
    btn.textContent = "Installing…";
    try {
      const r = await LM.skills.install(src, all);
      if (!r.ok && r.choose) {
        const box = $("skill-choose");
        box.innerHTML = "<p>This repository has " + r.choose.length + " skills. Pick one, or install them all.</p>" +
          '<div class="skill-choose-list">' + r.choose.map(function (c) {
            return '<button type="button" class="option-btn" data-install="' + ui.escapeHtml(c.path) + '">' + ui.escapeHtml(c.name) + "</button>";
          }).join("") +
          '<button type="button" class="option-btn selected" data-install-all="' + ui.escapeHtml(src) + '">Install all ' + r.choose.length + "</button></div>";
        box.hidden = false;
      } else {
        installed(r);
        $("skill-src").value = "";
      }
    } catch (e) {
      ui.toast(cleanErr(e), "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Install";
    }
  }

  function cleanErr(e) { return String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""); }

  async function saveText(text, fallback) {
    try { installed({ installed: [await LM.skills.installText(text, fallback)] }); return true; }
    catch (e) { ui.toast(cleanErr(e), "error"); return false; }
  }

  function bindSkills() {
    $("skills-where").textContent = LM.skills.desktop
      ? "Saved on this computer, where Lumina Code can use them too, scripts included. Skills already in ~/.claude/skills or ~/.codex/skills show up here."
      : "Saved in this browser. In a browser a skill is its instructions only; scripts that come with it don't run here.";
    $("skill-install-form").addEventListener("submit", function (e) {
      e.preventDefault();
      const v = $("skill-src").value.trim();
      if (!v) { $("skill-src").focus(); return; }
      runInstall(v, false);
    });
    $("skill-choose").addEventListener("click", function (e) {
      const one = e.target.closest("[data-install]");
      const all = e.target.closest("[data-install-all]");
      if (one) runInstall(one.dataset.install, false);
      else if (all) runInstall(all.dataset.installAll, true);
    });
    $("skill-upload-btn").addEventListener("click", function () { $("skill-file").click(); });
    $("skill-file").addEventListener("change", function () {
      const f = this.files && this.files[0];
      this.value = "";
      if (!f) return;
      if (f.size > 200000) { ui.toast("That file is too big for a SKILL.md.", "error"); return; }
      f.text().then(function (t) { saveText(t, f.name.replace(/\.md$/i, "").replace(/^SKILL$/i, "")); });
    });
    $("skill-save-btn").addEventListener("click", function () {
      const t = $("skill-text").value;
      if (!t.trim()) { $("skill-text").focus(); return; }
      saveText(t, "").then(function (ok) { if (ok) $("skill-text").value = ""; });
    });
    $("skill-list").addEventListener("click", async function (e) {
      const b = e.target.closest("[data-remove-skill]");
      if (!b) return;
      const name = b.dataset.removeSkill;
      const ok = await ui.modal.confirm({ title: "Remove " + name + "?", body: "Lumina won't use this skill anymore.", confirmLabel: "Remove", danger: true });
      if (!ok) return;
      const r = await LM.skills.remove(name);
      if (!r.ok) ui.toast(r.error, "error");
      renderSkills();
    });
    renderSkills();
  }

  /* ---------------- phone pages ----------------
     On phones the page is a grouped list; each row opens one section as
     its own page. The hash is the route ("" = list, "#sec-ai" = AI), so
     the browser back button and the iOS back swipe work as expected.  */

  const phone = window.matchMedia("(max-width: 860px)");
  const ROOT_TITLE = "Settings";
  let pushed = false;   // did we navigate inside this page (so back = history.back)?

  const embedded = document.documentElement.classList.contains("embedded");

  /* in the floating panel: one section at a time, like a desktop app */
  function routeEmbedded() {
    let id = location.hash.slice(1);
    let sec = id && document.getElementById(id);
    if (!sec || !sec.classList.contains("settings-section") || sec.hidden) { id = "sec-general"; sec = $(id); }
    document.querySelectorAll(".settings-section").forEach(function (x) { x.classList.toggle("is-current", x === sec); });
    document.querySelectorAll(".settings-nav nav a").forEach(function (a) { a.classList.toggle("active", a.getAttribute("href") === "#" + id); });
    document.querySelector(".settings-main").scrollTop = 0;
  }

  function closePanel() { window.parent.postMessage({ lumina: "settings-close" }, location.origin); }

  function bindEmbedded() {
    $("sf-close").addEventListener("click", closePanel);
    /* capture: decide before a dropdown or dialog handles Escape itself */
    window.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      const busy = document.querySelector('[aria-expanded="true"]') ||
        Array.prototype.some.call(document.querySelectorAll(".modal-backdrop"), function (m) { return !m.hidden; });
      if (!busy) { e.preventDefault(); closePanel(); }
    }, true);
    window.addEventListener("hashchange", routeEmbedded);
    routeEmbedded();
    $("sf-close").focus({ preventScroll: true });   /* so Esc reaches this page */
    const acct = $("sec-account");
    if (acct && window.MutationObserver) new MutationObserver(routeEmbedded).observe(acct, { attributes: true, attributeFilter: ["hidden"] });
  }

  function route() {
    const id = location.hash.slice(1);
    const sec = id && document.getElementById(id);
    const valid = sec && sec.classList.contains("settings-section") && !sec.hidden;
    document.querySelectorAll(".settings-section").forEach(function (x) { x.classList.toggle("is-current", x === sec && valid); });
    document.body.dataset.page = valid ? id : "root";

    const left = $("set-left"), right = $("set-right"), title = $("set-title");
    if (valid) {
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
    if (phone.matches) window.scrollTo(0, 0);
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
    route();
    /* the account section un-hides once the session loads */
    const acct = $("sec-account");
    if (acct && window.MutationObserver) {
      new MutationObserver(route).observe(acct, { attributes: true, attributeFilter: ["hidden"] });
    }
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
    bindSkills();
    bindNav();
    populate();
    updateSummaries();
    if (embedded) bindEmbedded(); else bindPages();
    LM.themes.apply();
  }

  LM.settings = { init: init, populate: populate };
})();
