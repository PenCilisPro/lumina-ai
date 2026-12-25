/* Lumina AI — side pane (right of Lumina and Lumina Code).
   Shows what the next request would send, split by kind, the way a
   terminal agent's /context does, which connectors are on, and the side
   panels of plugins that are on (desktop app, js/plugins.js).
   Desktop widths only; toggled from the top bar and remembered in
   localStorage "lumina.sidepane.v1". Numbers come from LM.context and
   are estimates, so they are shown with "≈".                          */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const K_OPEN = "lumina.sidepane.v1";
  const esc = function (s) { return LM.ui.escapeHtml(String(s == null ? "" : s)); };
  const tr = function (s) { return LM.i18n && LM.i18n.t ? LM.i18n.t(s) : s; };

  const KINDS = [
    { key: "messages", label: "Messages", color: "var(--accent-primary)" },
    { key: "attachments", label: "Attachments", color: "#e0823d" },
    { key: "tools", label: "Tools", color: "#8b7cf6" },
    { key: "skill", label: "Skill", color: "#3fae8c" },
    { key: "system", label: "System prompt", color: "var(--text-muted)" }
  ];

  let el = null, btn = null, timer = 0, connFetched = false, asked = false;

  function view() { return document.body.dataset.view || "chat"; }
  function shown() { const v = view(); return v === "chat" || v === "code"; }
  function isOpen() { try { return localStorage.getItem(K_OPEN) !== "0"; } catch (e) { return true; } }

  function estimate() {
    try {
      if (view() === "code" && LM.code && LM.code.contextEstimate && LM.code.session) return LM.code.contextEstimate();
      if (view() === "chat" && LM.chat && LM.chat.contextEstimate) return LM.chat.contextEstimate();
    } catch (e) { /* not ready yet */ }
    return null;
  }

  function pctOf(n, win) { return win ? (n / win) * 100 : 0; }

  function contextHtml(c) {
    if (!c) return '<p class="sp-empty">' + esc(tr("Nothing to measure yet.")) + "</p>";
    const f = LM.context.fmtTokens, p = LM.context.fmtPct;
    const free = Math.max(0, c.window - c.tokens);
    const tools = view() === "code" ? "Tools" : "Connector tools";
    let bar = "", rows = "";
    KINDS.forEach(function (k) {
      const n = c.parts ? c.parts[k.key] : 0;
      if (!n) return;
      const w = pctOf(n, c.window);
      bar += '<i style="width:' + Math.max(w, 0.6) + "%;background:" + k.color + '"></i>';
      rows += '<li><span class="sp-dot" style="background:' + k.color + '"></span><span class="sp-k">' +
        esc(tr(k.key === "tools" ? tools : k.label)) + '</span><span class="sp-n">' + f(n) + '</span><span class="sp-p">' + p(w) + "</span></li>";
    });
    rows += '<li class="sp-free"><span class="sp-dot"></span><span class="sp-k">' + esc(tr("Free space")) +
      '</span><span class="sp-n">' + f(free) + '</span><span class="sp-p">' + p(pctOf(free, c.window)) + "</span></li>";
    return '<div class="sp-sum"><b>≈' + p(c.pct) + " " + esc(tr("used")) + '</b><span>' + f(c.tokens) + " / " + f(c.window) + "</span></div>" +
      '<div class="sp-bar" role="img" aria-label="' + esc(p(c.pct) + " of the context window used") + '">' + bar + "</div>" +
      '<ul class="sp-rows">' + rows + "</ul>" +
      (c.dropped ? '<p class="sp-note">' + esc(tr("Oldest {n} messages are no longer sent.").replace("{n}", c.dropped)) + "</p>" : "") +
      '<p class="sp-note">' + esc(tr("Estimated: about 4 characters per token.")) + "</p>";
  }

  function connectorsHtml() {
    const C = LM.connectors;
    if (!C || !connFetched) return '<p class="sp-empty">' + esc(tr("Loading…")) + "</p>";
    if (C.signedOut()) return '<p class="sp-empty">' + esc(tr("Sign in to use connectors.")) + "</p>";
    const list = C.list();
    if (!list.length) {
      return '<p class="sp-empty">' + esc(tr("Nothing connected yet.")) + '</p><a class="sp-link" href="marketplace.html?show=connectors">' + esc(tr("Browse the marketplace")) + "</a>";
    }
    return '<ul class="sp-conn">' + list.map(function (c) {
      return '<li title="' + esc(c.account || "") + '">' + C.iconHtml(c) + '<span data-no-i18n>' + esc(c.label) + "</span></li>";
    }).join("") + '</ul><a class="sp-link" href="marketplace.html?tab=installed&amp;type=connectors">' + esc(tr("Manage connectors")) + "</a>";
  }

  function render() {
    if (!el) return;
    /* a new chat is a clean page: the pane has nothing to say yet, so it waits
       for the first message unless it's asked for */
    const chat = document.getElementById("view-chat");
    const blank = view() === "chat" && !!chat && chat.classList.contains("is-empty");
    if (!blank) asked = false;
    const visible = shown() && (blank ? asked : isOpen());
    el.hidden = !visible;
    document.body.classList.toggle("sp-open", visible);
    if (btn) {
      btn.hidden = !shown();
      btn.setAttribute("aria-expanded", visible ? "true" : "false");
      btn.title = tr(visible ? "Hide context pane" : "Show context pane");
    }
    if (!visible) return;
    el.querySelector("[data-sp-ctx]").innerHTML = contextHtml(estimate());
    el.querySelector("[data-sp-conn]").innerHTML = connectorsHtml();
    /* plugin panels (desktop app): sealed iframes, kept between renders */
    const pl = el.querySelector("[data-sp-plugins]");
    if (pl && LM.plugins) LM.plugins.renderPanels(pl);
  }

  /* streaming changes the DOM many times a second: settle first */
  function soon() { clearTimeout(timer); timer = setTimeout(render, 250); }

  function init() {
    el = document.getElementById("side-pane");
    btn = document.getElementById("side-pane-btn");
    if (!el) return;
    if (btn) btn.addEventListener("click", function () {
      const to = el.hidden;
      asked = to;
      try { localStorage.setItem(K_OPEN, to ? "1" : "0"); } catch (e) { /* ignore */ }
      render();
    });
    /* chat or session changes, view switches, model/skill changes */
    const obs = new MutationObserver(soon);
    ["messages", "code-output", "model-dd", "code-model", "skill-chip", "code-skill-chip"].forEach(function (id) {
      const n = document.getElementById(id);
      if (n) obs.observe(n, { childList: true, subtree: true, characterData: true, attributes: id.indexOf("chip") >= 0 });
    });
    new MutationObserver(render).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
    const chat = document.getElementById("view-chat");
    if (chat) new MutationObserver(render).observe(chat, { attributes: true, attributeFilter: ["class"] });
    if (LM.connectors) {
      LM.connectors.onChange(function () { connFetched = true; soon(); });
      LM.connectors.refresh();
      /* back from the Marketplace in another tab */
      document.addEventListener("visibilitychange", function () { if (!document.hidden) LM.connectors.refresh(); });
    }
    if (LM.plugins) LM.plugins.onChange(render);
    render();
  }

  LM.sidepane = { init: init, refresh: soon };
})();
