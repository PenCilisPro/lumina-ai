/* Lumina AI — Settings → Connectors (server/connectors.js).
   Like Claude: pick a service, click Connect, sign in on the service's own
   page in a popup, and you're back with it connected. GitHub, Google
   Workspace, a catalog of services with their own MCP servers, or any
   custom MCP server URL. Chat then sends `connectors: true` while at
   least one connection exists (cached in localStorage
   "lumina.connectors.v1").                                            */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const K_HAS = "lumina.connectors.v1";
  const URL_API = "/api/connectors";
  const esc = function (s) { return LM.ui.escapeHtml(String(s == null ? "" : s)); };
  const desktop = !!window.luminaDesktop;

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
    if (!res.ok) throw new Error((j && j.error && j.error.message) || "Request failed (" + res.status + ").");
    return j || {};
  }

  const SVG = {
    github: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z"/></svg>',
    google: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.66-.22-2.45H12v4.63h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.56-5.17 3.56-8.8Z"/><path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.9l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.28v3.1A12 12 0 0 0 12 24Z"/><path fill="#FBBC05" d="M5.29 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.28a12 12 0 0 0 0 10.8l4.01-3.1Z"/><path fill="#EA4335" d="M12 4.75c1.76 0 3.34.6 4.59 1.8l3.44-3.44A11.98 11.98 0 0 0 1.28 6.6l4.01 3.1C6.23 6.86 8.88 4.75 12 4.75Z"/></svg>',
    plug: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'
  };
  function icon(kind, item) {
    if (kind === "github" || kind === "google") return '<span class="cn-ico">' + SVG[kind] + "</span>";
    if (item && item.color) return '<span class="cn-ico cn-mono" style="--c:' + esc(item.color) + '">' + esc(item.label.charAt(0)) + "</span>";
    return '<span class="cn-ico">' + SVG.plug + "</span>";
  }

  let state = { enabled: false, connectors: [], catalog: [] };
  let root = null;
  let open = ""; /* which inline form is open: "github-token" | "custom" */

  function connectedFor(kind, url) {
    return state.connectors.find(function (c) { return c.kind === kind && (kind !== "mcp" || c.url === url); });
  }

  /* the services you can add, Claude-style cards */
  function directory() {
    const items = [
      { key: "github", kind: "github", label: "GitHub", desc: "Repositories, issues and pull requests",
        note: state.github === "oauth" ? "" : "Connect with a token" },
      { key: "google", kind: "google", label: "Google Workspace", desc: "Gmail, Drive and Calendar",
        off: !state.google ? "Not set up on this server yet" : "" }
    ].concat((state.catalog || []).map(function (c) {
      return { key: c.id, kind: "mcp", url: c.url, label: c.label, desc: c.desc, color: c.color };
    }));
    return items.filter(function (it) { return !connectedFor(it.kind, it.url); });
  }

  function render() {
    if (!root) return;
    if (!state.enabled) {
      root.innerHTML = '<div class="set-group"><div class="setting-row"><div class="info"><h3>Not available</h3><p>' +
        esc(state.reason || "Connectors aren't turned on for this server yet.") + "</p></div></div></div>";
      return;
    }
    let html = "";

    if (state.connectors.length) {
      html += '<h3 class="cn-sub">Connected</h3><div class="set-group">';
      state.connectors.forEach(function (c) {
        const cat = (state.catalog || []).find(function (x) { return x.url === c.url; });
        const sub = c.kind === "github" ? (c.account ? "@" + c.account : "") + " · read-only"
          : c.kind === "google" ? c.account + " · read-only"
          : c.account + (c.allow_actions ? " · actions allowed" : " · actions off");
        html += '<div class="setting-row cn-row">' + icon(c.kind, cat || (c.kind === "mcp" ? null : c)) +
          '<div class="info"><h3>' + esc(c.label) + '</h3><p>' + esc(sub) + "</p></div>" +
          '<div class="setting-control cn-ctl">' +
          (c.kind === "mcp" ? '<label class="cn-allow" title="Let Lumina use tools that change things"><input type="checkbox" data-actions="' + esc(c.id) + '"' + (c.allow_actions ? " checked" : "") + '> Allow actions</label>' : "") +
          '<button type="button" class="btn" data-remove="' + esc(c.id) + '">Disconnect</button></div></div>';
      });
      html += "</div>";
    }

    const dir = directory();
    html += '<h3 class="cn-sub">' + (state.connectors.length ? "Add more" : "Connect a service") + '</h3><div class="cn-grid">';
    dir.forEach(function (it) {
      html += '<div class="cn-card">' + icon(it.kind, it) +
        '<div class="cn-text"><strong>' + esc(it.label) + "</strong><span>" + esc(it.off || it.desc) + "</span></div>" +
        '<button type="button" class="btn btn-primary cn-go" ' + (it.off ? "disabled " : "") +
        'data-connect="' + esc(it.kind) + '" data-url="' + esc(it.url || "") + '" data-label="' + esc(it.label) + '">Connect</button></div>';
    });
    html += '<div class="cn-card cn-custom"><span class="cn-ico">' + SVG.plus + '</span><div class="cn-text"><strong>Custom connector</strong><span>Any remote MCP server URL</span></div>' +
      '<button type="button" class="btn cn-go" data-open="custom">Add</button></div>';
    html += "</div>";

    if (open === "github-token") {
      html += '<div class="set-group cn-form"><div class="setting-row column"><div class="info"><h3>Connect GitHub with a token</h3>' +
        '<p>Create a <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">fine-grained token</a> with read-only access to the repositories you want, then paste it here.</p></div>' +
        '<input type="password" data-f="token" autocomplete="off" spellcheck="false" placeholder="github_pat_…" aria-label="GitHub token">' +
        '<div class="cn-actions"><button type="button" class="btn btn-primary" data-submit="github">Connect</button><button type="button" class="btn btn-ghost" data-open="">Cancel</button></div></div></div>';
    }
    if (open === "custom") {
      html += '<div class="set-group cn-form"><div class="setting-row column"><div class="info"><h3>Custom connector</h3>' +
        "<p>Paste the server's URL. If it needs you to sign in, its sign-in page opens next. Lumina supports remote MCP servers that use Streamable HTTP.</p></div>" +
        '<input type="text" data-f="url" inputmode="url" spellcheck="false" placeholder="https://example.com/mcp" aria-label="Server URL">' +
        '<input type="text" data-f="label" maxlength="60" placeholder="Name (optional)" aria-label="Name">' +
        '<details class="cn-adv"><summary>Use a token instead of signing in</summary><input type="password" data-f="token" autocomplete="off" placeholder="Bearer token" aria-label="Token"></details>' +
        '<div class="cn-actions"><button type="button" class="btn btn-primary" data-submit="custom">Connect</button><button type="button" class="btn btn-ghost" data-open="">Cancel</button></div></div></div>';
    }

    html += '<p class="section-desc cn-note">Lumina uses connectors in chat only when a question needs them, and tells you which one it used. ' +
      "GitHub and Google are read-only. Other services offer only the tools they mark read-only unless you turn on <strong>Allow actions</strong>; then Lumina can make changes there without asking each time. " +
      "Sign-ins are encrypted on the server. Works on the website and in the desktop app.</p>";
    root.innerHTML = html;
    const first = root.querySelector(".cn-form input");
    if (first) first.focus();
  }

  async function load() {
    try {
      const j = await call("GET");
      state = { enabled: !!j.enabled, google: !!j.google, github: j.github || "token", catalog: j.catalog || [], connectors: j.connectors || [] };
    } catch (e) {
      state = { enabled: false, connectors: [], catalog: [], reason: e.message };
    }
    try { localStorage.setItem(K_HAS, state.connectors.length ? "1" : ""); } catch (e) { /* ignore */ }
    render();
    const v = document.getElementById("val-connectors");
    if (v) v.textContent = state.connectors.length ? String(state.connectors.length) : "";
  }

  /* Opens the service's sign-in page. The popup is opened before the
     request so browsers don't block it; the desktop app sends it to the
     system browser instead, and the list refreshes when you come back. */
  async function signIn(body) {
    const popup = desktop ? null : window.open("", "lumina-connect", "popup,width=520,height=720");
    if (popup) { try { popup.document.write("<p style='font:15px system-ui;padding:24px'>Opening sign-in…</p>"); } catch (e) { /* ignore */ } }
    let j;
    try { j = await call("POST", "", body); }
    catch (e) { if (popup) popup.close(); throw e; }
    if (!j.url) { if (popup) popup.close(); return j; }
    if (popup) {
      popup.location.href = j.url;
      const t = setInterval(function () { if (popup.closed) { clearInterval(t); load(); } }, 700);
    } else if (desktop) {
      window.open(j.url, "_blank");
      LM.ui.toast("Finish signing in in your browser, then come back.", "ok");
    } else {
      location.href = j.url;
    }
    return j;
  }

  async function onClick(e) {
    const t = e.target.closest("[data-connect],[data-remove],[data-open],[data-submit]");
    if (!t) return;
    if (t.hasAttribute("data-open")) { open = t.getAttribute("data-open"); render(); return; }
    t.disabled = true;
    try {
      if (t.hasAttribute("data-remove")) {
        const ok = await LM.ui.modal.confirm({ title: "Disconnect?", body: "Lumina will stop using this service and forget its sign-in.", confirmLabel: "Disconnect", danger: true });
        if (!ok) return;
        await call("DELETE", "?id=" + encodeURIComponent(t.getAttribute("data-remove")));
        LM.ui.toast("Disconnected.", "ok");
        await load();
        return;
      }
      if (t.hasAttribute("data-connect")) {
        const kind = t.getAttribute("data-connect");
        if (kind === "github" && state.github !== "oauth") { open = "github-token"; render(); return; }
        const j = await signIn(kind === "mcp" ? { kind: "mcp", url: t.getAttribute("data-url"), label: t.getAttribute("data-label") } : { kind: kind });
        if (j.connector) { LM.ui.toast(j.connector.label + " connected.", "ok"); await load(); }
        return;
      }
      const form = root.querySelector(".cn-form");
      const val = function (f) { const i = form.querySelector('[data-f="' + f + '"]'); return i ? i.value.trim() : ""; };
      const kind = t.getAttribute("data-submit");
      let j;
      if (kind === "github") j = await call("POST", "", { kind: "github", token: val("token") });
      else {
        if (!val("url")) throw new Error("Paste the server's URL first.");
        j = await signIn({ kind: "mcp", url: val("url"), label: val("label"), token: val("token") });
      }
      open = "";
      if (j.connector) { LM.ui.toast(j.connector.label + " connected.", "ok"); await load(); }
    } catch (err) {
      LM.ui.toast(err.message || "Something went wrong.", "error");
    } finally {
      t.disabled = false;
    }
  }

  async function onChange(e) {
    const box = e.target.closest("[data-actions]");
    if (!box) return;
    const on = box.checked;
    if (on) {
      const ok = await LM.ui.modal.confirm({
        title: "Allow actions?",
        body: "Lumina will be able to use every tool this service offers, including ones that create, change or delete things, without asking each time. Something Lumina reads (an email, a page, an issue) could try to trick it into doing that. Only allow this for services you trust.",
        confirmLabel: "Allow actions", danger: true
      });
      if (!ok) { box.checked = false; return; }
    }
    try { await call("PATCH", "?id=" + encodeURIComponent(box.getAttribute("data-actions")), { allow_actions: on }); await load(); }
    catch (err) { box.checked = !on; LM.ui.toast(err.message, "error"); }
  }

  function init(el) {
    root = el;
    if (!root) return;
    root.addEventListener("click", onClick);
    root.addEventListener("change", onChange);
    load();
    window.addEventListener("message", function (e) { if (e.origin === location.origin && e.data === "lumina-connectors") load(); });
    /* desktop: back from the system browser */
    window.addEventListener("focus", function () { if (state.enabled && desktop) load(); });
  }

  LM.connectors = {
    init: init,
    active: function () { try { return localStorage.getItem(K_HAS) === "1"; } catch (e) { return false; } }
  };
})();
