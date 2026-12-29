/* Lumina AI — account: plan, usage, the account menu, and the Usage /
   Plans / Keyboard shortcuts sheets.

   The plan comes from GET /api/usage (the server reads it from the
   Supabase account, so it can't be faked from the browser). Everything
   here is UI: the backend enforces the same rules from js/plans.js.

   LM.account.state      { plan, local, used, limit, resetsAt, email, loaded }
   LM.account.canModel(chatModelName | backendId)
   LM.account.canSpace("chat" | "code" | "bot")
   LM.account.upgrade(reason?)   opens the Plans sheet
   document event "lumina:plan"  fired whenever state changes          */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const P = LM.plans;
  const esc = function (s) { return LM.ui.escapeHtml(s); };
  const t = function (k, v) { return LM.i18n.t(k, v); };
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const MOD = isMac ? "⌘" : "Ctrl";

  const state = {
    plan: "free", local: false, used: null, limit: null,
    resetsAt: P.nextReset(), email: "", name: "", loaded: false
  };

  const SVG = function (d) {
    return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
  };
  const ICON = {
    gear: '<svg class="icon" aria-hidden="true"><use href="#i-gear"/></svg>',
    keys: SVG('<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>'),
    gauge: SVG('<path d="M12 14l4-4"/><path d="M3.3 19a10 10 0 1 1 17.4 0"/>'),
    up: SVG('<circle cx="12" cy="12" r="9"/><path d="m8 12 4-4 4 4"/><path d="M12 16V8"/>'),
    install: SVG('<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>'),
    market: SVG('<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>'),
    out: '<svg class="icon" aria-hidden="true"><use href="#i-logout"/></svg>',
    close: '<svg class="icon" aria-hidden="true"><use href="#i-close"/></svg>',
    lock: SVG('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
    check: SVG('<path d="m5 12 5 5 9-10"/>')
  };

  /* ---------------- plan state ---------------- */

  function modelIdFor(name) {
    const m = LM.config.models || {};
    if (Object.prototype.hasOwnProperty.call(m, name)) return m[name];
    return name; /* already a backend id (Lumina Code models) */
  }

  /* until the plan has loaded nothing is locked: no flash of padlocks,
     and the server still enforces the real rule */
  function canModel(nameOrId) { return !state.loaded || P.canUseModel(state.plan, modelIdFor(nameOrId)); }
  function canSpace(space) { return !state.loaded || P.canUseSpace(state.plan, space); }

  function usageUrl() {
    const cfg = LM.config.backend || {};
    if (cfg.usageUrl) return cfg.usageUrl;
    return (cfg.chatUrl || "/api/chat").replace(/\/chat\/?$/, "/usage");
  }

  async function token() {
    try {
      if (!LM.auth || !LM.auth.isConfigured()) return "";
      const s = await LM.auth.getSession();
      return s && s.access_token ? s.access_token : "";
    } catch (e) { return ""; }
  }

  async function sessionUser() {
    try {
      if (!LM.auth || !LM.auth.isConfigured()) return null;
      const s = await LM.auth.getSession();
      return s && s.user ? s.user : null;
    } catch (e) { return null; }
  }

  function emit() {
    document.dispatchEvent(new CustomEvent("lumina:plan", { detail: state }));
    renderFooter();
    renderMenu();
  }

  async function refresh() {
    const user = await sessionUser();
    if (user) {
      state.email = user.email || "";
      const meta = user.user_metadata || {};
      state.realName = meta.full_name || meta.name || "";
      state.name = meta.full_name || meta.name || (state.email ? state.email.split("@")[0] : "");
      state.plan = P.normalize(user.app_metadata && user.app_metadata.plan);
    } else if (!LM.auth || !LM.auth.isConfigured()) {
      /* no accounts configured: a private, local install — nothing is gated */
      state.local = true;
      state.plan = "ultra";
    }
    try {
      const t = await token();
      const res = await fetch(usageUrl(), {
        headers: t ? { Authorization: "Bearer " + t } : {},
        cache: "no-store"
      });
      if (res.ok) {
        const d = await res.json();
        state.plan = P.normalize(d.plan);
        state.local = !!d.local;
        state.used = typeof d.used === "number" ? d.used : null;
        state.limit = typeof d.limit === "number" ? d.limit : null;
        state.resetsAt = d.resetsAt || P.nextReset();
        if (d.windows && LM.context) { LM.context.learn(d.windows); if (LM.sidepane) LM.sidepane.refresh(); }
        if (d.email && !state.email) state.email = d.email;
        if (!state.name && state.email) state.name = state.email.split("@")[0];
      }
    } catch (e) { /* static hosting / offline: keep what the session says */ }
    state.loaded = true;
    emit();
  }

  /* spend a sent message's cost locally so the meter moves without a round trip */
  /* answered === false: the reply failed, and the server hands its units
     back, so re-read the real count instead of adding to it */
  function noteMessage(modelId, answered) {
    if (answered === false) { refresh(); return; }
    if (typeof state.used === "number") {
      state.used += P.costOf(modelId);
      renderMenu();
      document.dispatchEvent(new CustomEvent("lumina:usage", { detail: state }));
    }
  }

  /* ---------------- sheets (native <dialog>) ---------------- */

  let sheet = null;

  function openSheet(title, bodyHtml, cls) {
    if (!sheet) {
      sheet = document.createElement("dialog");
      sheet.className = "acct-sheet";
      sheet.addEventListener("click", function (e) { if (e.target === sheet) sheet.close(); });
      sheet.addEventListener("close", function () { document.body.classList.remove("sheet-open"); });
      document.body.appendChild(sheet);
    }
    sheet.className = "acct-sheet" + (cls ? " " + cls : "");
    sheet.innerHTML =
      '<div class="sheet-inner">' +
        '<div class="sheet-head"><h2 class="sheet-title">' + esc(title) + "</h2>" +
          '<button type="button" class="icon-btn sheet-close" aria-label="Close">' + ICON.close + "</button></div>" +
        '<div class="sheet-body">' + bodyHtml + "</div>" +
      "</div>";
    sheet.querySelector(".sheet-close").addEventListener("click", function () { sheet.close(); });
    if (!sheet.open) sheet.showModal();
    document.body.classList.add("sheet-open");
    return sheet;
  }

  function resetText() {
    const total = Math.max(1, Math.ceil((state.resetsAt - Date.now()) / 60000));
    const h = Math.floor(total / 60);
    const m = total % 60;
    return h ? t("{h} h", { h: h }) + (m ? " " + t("{m} min", { m: m }) : "") : t("{m} min", { m: m });
  }

  function usedPct() {
    if (typeof state.used !== "number" || typeof state.limit !== "number" || !state.limit) return null;
    return Math.min(100, Math.round((state.used / state.limit) * 100));
  }

  function meter(label, pct, cls) {
    return '<div class="usage-bar' + (cls ? " " + cls : "") + (pct >= 90 ? " warn" : "") + '" role="meter" aria-label="' + esc(label) +
      '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(pct) + '"><span style="width:' + pct + '%"></span></div>';
  }

  /* context window of whatever is open: the chat, or the Lumina Code session */
  function contextHtml() {
    const view = document.body.dataset.view || "chat";
    const src = view === "code" ? LM.code : view === "chat" ? LM.chat : null;
    if (!src || !src.contextEstimate || !LM.context) return "";
    const c = src.contextEstimate();
    const C = LM.context;
    return (
      '<section class="usage-block">' +
        '<div class="usage-head"><h3>Context window</h3><span>' + (view === "code" ? "This Lumina Code session" : "This chat") + "</span></div>" +
        '<p class="usage-big"><b>' + (c.tokens ? "≈" + esc(C.fmtPct(c.pct)) : "0%") + "</b> " +
          esc(t("used of {n} tokens", { n: C.fmtTokens(c.window) })) + "</p>" +
        meter("Context window used", c.tokens ? Math.max(1.5, c.pct) : 0, "ctx") +
        '<p class="usage-reset">' +
          (c.dropped
            ? esc((c.dropped === 1 ? t("The oldest message is no longer sent. Lumina reads the last {sent}.", { sent: c.sent }) : t("The {n} oldest messages are no longer sent. Lumina reads the last {sent}.", { n: c.dropped, sent: c.sent })))
            : esc(t("Lumina reads this whole chat with every message. Type /compact to shorten it."))) +
        "</p>" +
      "</section>"
    );
  }

  /* what each model costs, cheapest first — chat models, then Lumina Code */
  function costHtml() {
    const rows = [];
    const add = function (name, id) { rows.push([name, P.costOf(id)]); };
    const chat = LM.config.models || {};
    Object.keys(chat).forEach(function (n) { add(n, chat[n]); });
    const code = LM.config.codeModels || {};
    Object.keys(code).forEach(function (k) { add(code[k].name, code[k].id); });
    rows.sort(function (a, b) { return a[1] - b[1]; });
    return (
      '<section class="usage-block">' +
        '<div class="usage-head"><h3>' + esc(t("Usage per message")) + "</h3></div>" +
        '<ul class="usage-costs">' + rows.map(function (r) {
          return "<li><span>" + esc(r[0]) + "</span><b>" + esc(t("{n}× usage", { n: r[1] })) + "</b></li>";
        }).join("") + "</ul>" +
        '<p class="usage-reset">' + esc(t("Bigger models use your daily limit faster.")) + "</p>" +
      "</section>"
    );
  }

  function usageHtml() {
    const plan = P.PLANS[state.plan];
    if (state.local) {
      return '<p class="sheet-lead">This is a private Lumina install without accounts, so messages are not metered.</p>' + contextHtml();
    }
    const pct = usedPct();
    return (
      '<section class="usage-block">' +
        '<div class="usage-head"><h3>' + esc(t("Daily usage")) + '</h3><span class="plan-chip plan-' + state.plan + '">' + esc(plan.label) + "</span></div>" +
        '<p class="usage-big"><b>' + (pct === null ? "–" : pct + "%") + "</b> used today</p>" +
        meter("Daily usage", pct || 0) +
        '<p class="usage-reset">' + (pct === null ? esc(t("Usage isn't being tracked yet.")) + " " : "") +
          esc(t("Resets in {time} (00:00 UTC). Chat, Lumina Code and Lumina Bot share this limit.", { time: resetText() })) + "</p>" +
      "</section>" +
      costHtml() +
      contextHtml() +
      (state.plan !== "ultra"
        ? '<button type="button" class="btn btn-primary sheet-cta" data-open-plans>Get a higher limit</button>'
        : "")
    );
  }

  function openUsage() {
    const s = openSheet("Usage", usageHtml(), "sheet-usage");
    const b = s.querySelector("[data-open-plans]");
    if (b) b.addEventListener("click", function () { openPlans(); });
    refresh().then(function () {
      if (s.open && s.classList.contains("sheet-usage")) {
        s.querySelector(".sheet-body").innerHTML = usageHtml();
        const b2 = s.querySelector("[data-open-plans]");
        if (b2) b2.addEventListener("click", function () { openPlans(); });
      }
    });
  }

  function planCta(key) {
    const cur = P.ORDER.indexOf(state.plan);
    const idx = P.ORDER.indexOf(key);
    if (key === state.plan) return '<span class="plan-current">Your plan</span>';
    if (idx < cur || key === "free") return "";
    const url = ((LM.config.billing || {}).checkout || {})[key];
    if (url) {
      return '<a class="btn btn-primary plan-cta" href="' + esc(url) + '" target="_blank" rel="noopener">' +
        esc(t("Upgrade to {plan}", { plan: P.PLANS[key].label })) + "</a>";
    }
    return '<button type="button" class="btn plan-cta" disabled>Checkout opens soon</button>';
  }

  function openPlans(reason) {
    const cards = P.ORDER.map(function (k) {
      const p = P.PLANS[k];
      return '<article class="plan-card' + (k === state.plan ? " is-current" : "") + (k === "pro" ? " is-pick" : "") + '">' +
        '<h3 class="plan-name">' + esc(p.label) + "</h3>" +
        '<p class="plan-price"><b>$' + p.price + "</b><span>" + (p.price ? "/ month" : "forever") + "</span></p>" +
        '<p class="plan-tag">' + esc(p.tagline) + "</p>" +
        planCta(k) +
        '<ul class="plan-perks">' + p.perks.map(function (x) { return "<li>" + ICON.check + esc(x) + "</li>"; }).join("") + "</ul>" +
      "</article>";
    }).join("");
    openSheet("Plans", (reason ? '<p class="sheet-reason">' + ICON.lock + "<span>" + esc(reason) + "</span></p>" : "") +
      '<div class="plan-grid">' + cards + "</div>" +
      '<p class="plan-foot">Prices in USD, billed monthly. Daily limits reset at 00:00 UTC.</p>', "sheet-plans");
  }

  function shortcutRow(keys, label) {
    return "<li><span>" + esc(label) + '</span><span class="kbds">' +
      keys.map(function (k) { return "<kbd>" + esc(k) + "</kbd>"; }).join("") + "</span></li>";
  }

  function openShortcuts() {
    openSheet("Keyboard shortcuts",
      '<ul class="shortcut-list">' +
        shortcutRow([MOD, "⇧", "O"], "New chat") +
        shortcutRow([MOD, "K"], "Search chats") +
        shortcutRow([MOD, "⇧", "S"], "Show or hide the sidebar") +
        shortcutRow([MOD, "J"], "Switch between Chat and Lumina Code") +
        shortcutRow([MOD, "U"], "Add photos and files") +
        shortcutRow([MOD, ","], "Settings") +
        shortcutRow([MOD, "/"], "Keyboard shortcuts") +
        shortcutRow(["Enter"], "Send message") +
        shortcutRow(["⇧", "Enter"], "New line") +
        shortcutRow(["Esc"], "Stop a response or close a menu") +
      "</ul>", "sheet-keys");
  }

  /* ---------------- account menu ---------------- */

  let menu = null;
  let trigger = null;

  function item(action, icon, label, kbd, extra) {
    return '<button type="button" role="menuitem" class="acct-item" data-act="' + action + '"' + (extra || "") + ">" +
      icon + "<span>" + esc(label) + "</span>" + (kbd ? '<kbd class="acct-kbd">' + esc(kbd) + "</kbd>" : "") + "</button>";
  }

  function renderMenu() {
    if (!menu) return;
    const signedIn = !!state.email;
    menu.innerHTML =
      '<p class="acct-email">' + esc(state.email || (state.local ? "Local workspace" : "Lumina")) + "</p>" +
      (usedPct() !== null
        ? '<button type="button" class="acct-usage" data-act="usage"><span>Usage today</span><b>' + usedPct() + "%</b>" +
          meter("Daily usage", usedPct(), "mini") + "</button>"
        : "") +
      item("settings", ICON.gear, "Settings", MOD + "+,") +
      item("market", ICON.market, "Marketplace") +
      item("shortcuts", ICON.keys, "Keyboard shortcuts", MOD + "+/") +
      item("usage", ICON.gauge, "Usage") +
      '<div class="acct-sep" role="separator"></div>' +
      (state.plan !== "ultra" && !state.local ? item("plans", ICON.up, "Upgrade plan") : item("plans", ICON.up, "Plans")) +
      item("install", ICON.install, "Install app", "", " data-install-app hidden") +
      (signedIn ? '<div class="acct-sep" role="separator"></div>' + item("logout", ICON.out, "Log out") : "");
    if (LM.pwa && LM.pwa.refresh) LM.pwa.refresh();
  }

  function setMenu(open) {
    if (!menu) return;
    const isOpen = !menu.hidden;
    if (open === isOpen) return;
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
    trigger.classList.toggle("open", open);
    if (open) {
      menu.hidden = false;
      requestAnimationFrame(function () { menu.classList.add("in"); });
      const first = menu.querySelector(".acct-usage, .acct-item:not([hidden])");
      if (first) first.focus({ preventScroll: true });
    } else {
      menu.classList.remove("in");
      menu.hidden = true;
    }
  }

  function run(act) {
    setMenu(false);
    if (act !== "settings" && act !== "market" && act !== "logout" && LM.app && LM.app.closeDrawer) LM.app.closeDrawer();
    if (act === "settings") location.href = "settings.html";
    else if (act === "market") location.href = "marketplace.html";
    else if (act === "shortcuts") openShortcuts();
    else if (act === "usage") openUsage();
    else if (act === "plans") openPlans();
    else if (act === "logout" && LM.auth) LM.auth.signOut().catch(function (e) { console.error(e); });
  }

  function renderFooter() {
    const name = document.querySelector("[data-acct-name]");
    const plan = document.querySelector("[data-acct-plan]");
    const av = document.querySelector("[data-acct-avatar]");
    const label = state.name || (state.local ? "Local workspace" : "Lumina");
    if (name) name.textContent = label;
    if (plan) plan.textContent = state.local ? "" : P.PLANS[state.plan].label;
    if (av) av.textContent = label.charAt(0).toUpperCase();
  }

  function initMenu() {
    trigger = document.getElementById("acct-btn");
    menu = document.getElementById("acct-menu");
    if (!trigger || !menu) return;
    renderMenu();
    trigger.addEventListener("click", function () { setMenu(menu.hidden); });
    menu.addEventListener("click", function (e) {
      const b = e.target.closest("[data-act]");
      if (b && b.dataset.act !== "install") run(b.dataset.act);
      else if (b) setMenu(false);
    });
    menu.addEventListener("keydown", function (e) {
      const items = Array.prototype.slice.call(menu.querySelectorAll(".acct-usage, .acct-item:not([hidden])"));
      const i = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const n = items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length];
        if (n) n.focus();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setMenu(false);
        trigger.focus();
      } else if (e.key === "Tab") {
        setMenu(false);
      }
    });
    document.addEventListener("pointerdown", function (e) {
      if (!menu.hidden && !menu.contains(e.target) && !trigger.contains(e.target)) setMenu(false);
    });

    document.addEventListener("keydown", function (e) {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      if (e.key === ",") { e.preventDefault(); location.href = "settings.html"; }
      else if (e.key === "/") { e.preventDefault(); openShortcuts(); }
    });
  }

  function init(ready) {
    initMenu();
    renderFooter();
    Promise.resolve(ready).catch(function () { return null; }).then(refresh);
    /* keep the meter honest across tabs and long sessions */
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") refresh();
    });
  }

  LM.account = {
    state: state,
    init: init,
    refresh: refresh,
    canModel: canModel,
    canSpace: canSpace,
    noteMessage: noteMessage,
    usedPct: usedPct,
    upgrade: openPlans,
    openUsage: openUsage,
    openShortcuts: openShortcuts
  };
})();
