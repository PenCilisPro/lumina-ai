/* Lumina AI — side pane (right of Lumina and Lumina Code).
   Shows what the next request would send, split by kind, the way a
   terminal agent's /context does (the small ring in every message box opens
   the same list, LM.sidepane.ring), which connectors are on, and the side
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
    { key: "summary", label: "Summary", color: "#d668a8" },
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

  function contextHtml(c, tools) {
    if (!c) return '<p class="sp-empty">' + esc(tr("Nothing to measure yet.")) + "</p>";
    const f = LM.context.fmtTokens, p = LM.context.fmtPct;
    const free = Math.max(0, c.window - c.tokens);
    tools = tools || (view() === "code" ? "Tools" : "Connector tools");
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
    return '<div class="sp-sum"><b>' + (c.pct < 1 ? "" : "≈") + p(c.pct) + " " + esc(tr("used")) + '</b><span>' + f(c.tokens) + " / " + f(c.window) + "</span></div>" +
      '<div class="sp-bar" role="img" aria-label="' + esc(p(c.pct) + " of the context window used") + '">' + bar + "</div>" +
      '<ul class="sp-rows">' + rows + "</ul>" +
      (c.dropped ? '<p class="sp-note">' + esc(tr("Oldest {n} messages are no longer sent.").replace("{n}", c.dropped)) + "</p>" : "") +
      '<p class="sp-note">' + esc(tr("Counted from the letters, so it's an estimate.")) + "</p>";
  }

  /* ---------------- the ring in the message box ----------------
     o: { host: where the panel hangs (the composer's box), estimate(), compact(),
          busy(), tools: what the tools row is called }
     -> { paint } : a small ring that fills up; a tap shows what fills it. */
  const R = 7, AROUND = 2 * Math.PI * R;
  let openPanel = null;      /* one at a time */
  function ring(mount, o) {
    mount.innerHTML = '<button type="button" class="ctx-ring" aria-haspopup="dialog" aria-expanded="false" hidden data-no-i18n>' +
      '<svg viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="' + R + '"/><circle class="ctx-ring-on" cx="9" cy="9" r="' + R + '" stroke-dasharray="' + AROUND + '"/></svg><span></span></button>';
    const b = mount.firstChild, on = b.querySelector(".ctx-ring-on"), text = b.querySelector("span");
    let panel = null, soonPaint = 0;
    function draw() {
      if (!panel) return;
      const c = o.estimate(), small = !c || c.parts.messages + c.parts.attachments + c.parts.summary < LM.context.COMPACT_FROM;
      panel.innerHTML = '<div class="ctx-head"><h3>' + esc(tr("Context window")) + '</h3><button type="button" class="ctx-x" aria-label="' + esc(tr("Close")) + '">×</button></div>' +
        contextHtml(c, o.tools) +
        '<div class="ctx-foot"><button type="button" class="btn btn-primary ctx-compact"' + (small || o.busy() ? " disabled" : "") + ">" + esc(tr("Compact chat")) + "</button>" +
        "<p>" + esc(tr(small ? "Nothing to compact yet." : "Swaps the older messages for a summary. You can also type /compact.")) + "</p></div>";
    }
    function close(focus) {
      if (!panel) return;
      panel.remove(); panel = null; openPanel = null;
      b.setAttribute("aria-expanded", "false");
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", esckey, true);
      if (focus) b.focus();
    }
    function outside(e) { if (panel && !panel.contains(e.target) && !b.contains(e.target)) close(); }
    function esckey(e) { if (e.key === "Escape") { e.stopPropagation(); close(true); } }
    b.addEventListener("click", function () {
      if (panel) { close(); return; }
      if (openPanel) openPanel();
      panel = document.createElement("div");
      panel.className = "ctx-panel";
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-label", tr("Context window"));
      panel.setAttribute("data-no-i18n", "");
      panel.addEventListener("click", function (e) {
        if (e.target.closest(".ctx-x")) close(true);
        else if (e.target.closest(".ctx-compact")) { close(); o.compact(); }
      });
      o.host.appendChild(panel);
      openPanel = close;
      draw();
      b.setAttribute("aria-expanded", "true");
      document.addEventListener("pointerdown", outside, true);
      document.addEventListener("keydown", esckey, true);
    });
    function paint() {
      const c = o.estimate();
      b.hidden = !c || !c.sent;
      if (b.hidden) { close(); return; }
      const p = Math.max(c.pct, 1.5);
      on.style.strokeDashoffset = String(AROUND * (1 - p / 100));
      b.dataset.level = c.dropped || c.pct >= 90 ? "full" : c.pct >= 70 ? "high" : "";
      text.textContent = LM.context.fmtPct(c.pct);
      const say = tr("{p} of the context window used. Show what fills it").replace("{p}", LM.context.fmtPct(c.pct));
      b.title = say;
      b.setAttribute("aria-label", say);
      draw();
    }
    return { paint: function () { clearTimeout(soonPaint); soonPaint = setTimeout(paint, 200); }, close: close };
  }

  /* the line a compacted chat shows where the summary took over */
  function markHtml(m) {
    const f = LM.context.fmtTokens;
    return '<div class="ctx-mark" data-no-i18n><p><span>' + esc(tr("Chat compacted")) + (m.was ? " · ≈" + f(m.was) + " → ≈" + f(m.now) + " " + esc(tr("tokens")) : "") + "</span></p>" +
      "<details><summary>" + esc(tr("Show the summary")) + '</summary><div class="ctx-sum msg-content">' + LM.markdown.render(m.content) + "</div></details></div>";
  }
  function workingHtml() {
    return '<div class="ctx-mark is-working" data-no-i18n role="status"><p><span>' + esc(tr("Compacting this chat…")) + '</span></p><button type="button" class="ctx-stop" data-action="stop">' + esc(tr("Stop")) + "</button></div>";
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

  LM.sidepane = { init: init, refresh: soon, ring: ring, markHtml: markHtml, workingHtml: workingHtml };
})();
