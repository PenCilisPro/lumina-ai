/* Lumina AI — Settings → Connectors (server/connectors.js).
   Connect GitHub (a personal access token), Google Workspace (Google
   sign-in) or any remote MCP server. Tokens go straight to the server,
   which encrypts them; this page never keeps them. Chat then sends
   `connectors: true` while at least one connection exists (the flag is
   cached in localStorage "lumina.connectors.v1").                     */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const K_HAS = "lumina.connectors.v1";
  const URL_API = "/api/connectors";
  const esc = function (s) { return LM.ui && LM.ui.escapeHtml ? LM.ui.escapeHtml(String(s || "")) : String(s || "").replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };

  function remember(list) {
    try { localStorage.setItem(K_HAS, list && list.length ? "1" : ""); } catch (e) { /* ignore */ }
  }

  async function call(method, query, body) {
    const session = LM.auth && (await LM.auth.getSession());
    if (!session) throw new Error("Sign in to use connectors.");
    const res = await fetch(URL_API + (query || ""), {
      method: method,
      headers: Object.assign({ Authorization: "Bearer " + session.access_token }, body ? { "Content-Type": "application/json" } : {}),
      body: body ? JSON.stringify(body) : undefined
    });
    let j = null;
    try { j = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok) {
      const e = new Error((j && j.error && j.error.message) || "Request failed (" + res.status + ").");
      e.code = j && j.error && j.error.code;
      throw e;
    }
    return j || {};
  }

  const ICON = {
    github: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z"/></svg>',
    google: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.66-.22-2.45H12v4.63h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.56-5.17 3.56-8.8Z"/><path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.9l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.28v3.1A12 12 0 0 0 12 24Z"/><path fill="#FBBC05" d="M5.29 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.28a12 12 0 0 0 0 10.8l4.01-3.1Z"/><path fill="#EA4335" d="M12 4.75c1.76 0 3.34.6 4.59 1.8l3.44-3.44A11.98 11.98 0 0 0 1.28 6.6l4.01 3.1C6.23 6.86 8.88 4.75 12 4.75Z"/></svg>',
    mcp: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg>'
  };

  let state = { enabled: false, google: false, connectors: [] };
  let root = null;

  function row(kind, title, desc, control) {
    return '<div class="setting-row conn-row"><div class="conn-ico">' + ICON[kind] + '</div><div class="info"><h3>' + title + '</h3><p>' + desc + '</p></div>' +
      '<div class="setting-control">' + control + '</div></div>';
  }
  function connected(kind) { return state.connectors.find(function (c) { return c.kind === kind; }); }

  function render() {
    if (!root) return;
    if (!state.enabled) {
      root.innerHTML = '<div class="set-group"><div class="setting-row"><div class="info"><h3>Not available yet</h3><p>' +
        esc(state.reason || "Connectors aren't turned on for this server yet.") + '</p></div></div></div>';
      return;
    }
    const gh = connected("github");
    const go = connected("google");
    const mcps = state.connectors.filter(function (c) { return c.kind === "mcp"; });
    let html = '<div class="set-group">';
    html += row("github", "GitHub",
      gh ? "Connected as <strong>" + esc(gh.account) + "</strong>. Lumina can read your repositories, issues and pull requests. It can't change anything."
         : 'Paste a <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">fine-grained personal access token</a> with read-only access to the repositories you choose.',
      gh ? '<button type="button" class="btn" data-remove="' + esc(gh.id) + '">Disconnect</button>' : "");
    if (!gh) {
      html += '<div class="setting-row column conn-form" data-form="github"><input type="password" autocomplete="off" spellcheck="false" placeholder="github_pat_…" aria-label="GitHub token">' +
        '<button type="button" class="btn btn-primary" data-add="github">Connect GitHub</button></div>';
    }
    html += row("google", "Google Workspace",
      go ? "Connected as <strong>" + esc(go.account) + "</strong>. Lumina can search and read your Gmail, Drive and Calendar. It can't send, edit or delete anything."
         : state.google ? "Sign in with Google to let Lumina read your Gmail, Drive files and Calendar when you ask. Read-only." : "Google isn't set up on this server yet.",
      go ? '<button type="button" class="btn" data-remove="' + esc(go.id) + '">Disconnect</button>'
         : state.google ? '<button type="button" class="btn btn-primary" data-add="google">Connect</button>' : "");
    html += "</div>";

    html += '<h3 class="conn-sub">Custom MCP servers</h3><div class="set-group">';
    mcps.forEach(function (m) {
      html += row("mcp", esc(m.label), esc(m.url) + (m.account ? " · " + esc(m.account) : ""),
        '<button type="button" class="btn" data-remove="' + esc(m.id) + '">Remove</button>');
    });
    html += '<div class="setting-row column conn-form" data-form="mcp">' +
      '<div class="info"><h3>Add a server</h3><p>Any remote MCP server that speaks Streamable HTTP. Lumina can use <strong>every</strong> tool it offers without asking, including ones that change things, so only add servers you trust.</p></div>' +
      '<input type="text" data-f="url" inputmode="url" spellcheck="false" placeholder="https://example.com/mcp" aria-label="Server URL">' +
      '<input type="text" data-f="label" maxlength="60" placeholder="Name (optional)" aria-label="Name">' +
      '<input type="password" data-f="token" autocomplete="off" placeholder="Bearer token (optional)" aria-label="Token">' +
      '<button type="button" class="btn btn-primary" data-add="mcp">Add server</button></div>';
    html += "</div>";
    html += '<p class="section-desc conn-note">Connectors work in chat on the website and the desktop app. Lumina uses them only when a question needs them, and tells you which service it used. Tokens are encrypted on the server and are never shown again.</p>';
    root.innerHTML = html;
  }

  async function load() {
    try {
      const j = await call("GET");
      state = { enabled: !!j.enabled, google: !!j.google, connectors: j.connectors || [] };
    } catch (e) {
      state = { enabled: false, connectors: [], reason: e.message };
    }
    remember(state.connectors);
    render();
    updateSummary();
  }

  function updateSummary() {
    const v = document.getElementById("val-connectors");
    if (v) v.textContent = state.connectors.length ? String(state.connectors.length) : "";
  }

  async function onClick(e) {
    const add = e.target.closest("[data-add]");
    const rm = e.target.closest("[data-remove]");
    if (!add && !rm) return;
    const btn = add || rm;
    btn.disabled = true;
    try {
      if (rm) {
        const ok = await LM.ui.modal.confirm({ title: "Disconnect?", body: "Lumina will stop using this service and forget its token.", confirmLabel: "Disconnect", danger: true });
        if (!ok) return;
        await call("DELETE", "?id=" + encodeURIComponent(rm.getAttribute("data-remove")));
        LM.ui.toast("Disconnected.", "ok");
      } else {
        const kind = add.getAttribute("data-add");
        if (kind === "google") {
          /* open the tab first (popup blockers), then point it at Google */
          const w = window.open("", "_blank");
          const j = await call("POST", "", { kind: "google" });
          if (w) w.location.href = j.url; else location.href = j.url;
          return;
        }
        const form = root.querySelector('[data-form="' + kind + '"]');
        const val = function (f) { const i = f ? form.querySelector('[data-f="' + f + '"]') : form.querySelector("input"); return i ? i.value.trim() : ""; };
        if (kind === "github") await call("POST", "", { kind: "github", token: val() });
        else await call("POST", "", { kind: "mcp", url: val("url"), label: val("label"), token: val("token") });
        LM.ui.toast("Connected.", "ok");
      }
      await load();
    } catch (err) {
      LM.ui.toast(err.message || "Something went wrong.", "error");
    } finally {
      btn.disabled = false;
    }
  }

  function init(el) {
    root = el;
    if (!root) return;
    root.addEventListener("click", onClick);
    load();
    /* coming back from the Google tab */
    window.addEventListener("focus", function () { if (state.enabled) load(); });
    window.addEventListener("message", function (e) { if (e.data === "lumina-connectors") load(); });
  }

  LM.connectors = {
    init: init,
    /* chat: send `connectors: true` only while something is connected */
    active: function () { try { return localStorage.getItem(K_HAS) === "1"; } catch (e) { return false; } }
  };
})();
