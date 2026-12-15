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
    if (!res.ok) {
      const err = new Error((j && j.error && j.error.message) || "Request failed (" + res.status + ").");
      err.code = j && j.error && j.error.code;
      throw err;
    }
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
    const brand = item && LM.brandIcons ? LM.brandIcons.mark(item.key || item.id) : "";
    if (brand) return '<span class="cn-ico cn-brand">' + brand + "</span>";
    if (item && item.color) return '<span class="cn-ico cn-mono" style="--c:' + esc(item.color) + '">' + esc(item.label.charAt(0)) + "</span>";
    return '<span class="cn-ico">' + SVG.plug + "</span>";
  }

  const CATS = [
    { id: "dev", label: "Developer tools" },
    { id: "productivity", label: "Files & notes" },
    { id: "pm", label: "Project management" },
    { id: "comms", label: "Communication" },
    { id: "design", label: "Design & content" },
    { id: "data", label: "Analytics & data" },
    { id: "business", label: "Business & payments" },
    { id: "search", label: "Search & knowledge" }
  ];

  let state = { enabled: false, connectors: [], catalog: [] };
  let roots = [];     /* { el, mode: "manage" | "browse" } */
  let setupLink = ""; /* the page opened for the app being set up */
  let open = "";      /* "" | "github-token" | "custom" | "setup:<key>" */
  let query = "";     /* the search box */
  let filter = "all"; /* the category chip */
  let customUrl = "", customLabel = "";

  function browseRoot() { const r = roots.filter(function (x) { return x.mode === "browse"; })[0]; return r ? r.el : null; }

  function connectedFor(kind, url) {
    return state.connectors.find(function (c) { return c.kind === kind && (kind !== "mcp" || c.url === url); });
  }

  /* the services you can add, Claude-style cards */
  function directory() {
    const items = [
      { key: "github", kind: "github", cat: "dev", label: "GitHub", desc: "Repositories, issues and pull requests",
        app: state.github !== "oauth" },
      { key: "google", kind: "google", cat: "productivity", label: "Google Workspace", desc: "Gmail, Drive and Calendar",
        app: !state.google }
    ].concat((state.catalog || []).map(function (c) {
      return { key: c.id, kind: "mcp", url: c.url, cat: c.cat || "dev", label: c.label, desc: c.desc, color: c.color, app: !!c.app, open: !!c.open };
    }));
    items.forEach(function (it) { it.connected = !!connectedFor(it.kind, it.url); });
    return items;
  }
  function itemByKey(key) {
    return directory().find(function (it) { return it.key === key; }) || null;
  }

  /* ---------------- setup guides (services that need your own app) ---------------- */

  function redirect() { return state.redirect_uri || (location.origin + "/api/connectors/callback"); }
  function siteOrigin() { try { return new URL(redirect()).origin; } catch (e) { return location.origin; } }
  const SECRET_LINE = "Copy the client ID and generate a client secret, then paste both below.";

  function guideFor(key) {
    const it = itemByKey(key) || { label: key === "custom" ? "this service" : key };
    const name = it.label;
    const tag = Math.random().toString(36).slice(2, 6);
    const g = {
      github: {
        title: "Create a GitHub App",
        intro: "GitHub needs an app of yours so Lumina can sign in as you. The link below fills in the form with read-only permissions, and Lumina only ever gets what the app is allowed to see.",
        link: "https://github.com/settings/apps/new?name=" + encodeURIComponent("Lumina " + tag) + "&url=" + encodeURIComponent(siteOrigin()) +
          "&callback_urls[]=" + encodeURIComponent(redirect()) + "&public=false&webhook_active=false&contents=read&issues=read&pull_requests=read&actions=read",
        linkText: "Open GitHub with the form filled in",
        short: "Press Create GitHub App, then Generate a new client secret, install the app on your repositories, and paste the client ID and secret here.",
        steps: [
          "Check the form is filled in, then press Create GitHub App.",
          "On the next page, press Generate a new client secret. " + SECRET_LINE,
          "Choose Install App in the left menu and install it on the repositories you want Lumina to read."
        ],
        token: true
      },
      google: {
        title: "Create a Google OAuth client",
        intro: "Google needs an OAuth client from your own Google Cloud project. It takes about five minutes and is free.",
        link: "https://console.cloud.google.com/apis/credentials/oauthclient",
        linkText: "Open Google Cloud credentials",
        steps: [
          "Create or pick a project, then turn on the Gmail API, Google Drive API and Google Calendar API (APIs & Services → Library).",
          "Set up the OAuth consent screen: choose External, and add your own Google address as a test user.",
          "Create credentials → OAuth client ID → Web application, and add the redirect URL below as an Authorized redirect URI.",
          SECRET_LINE
        ],
        note: "While the consent screen is in Testing, Google ends the sign-in after 7 days and you reconnect. Publishing the app removes that."
      },
      slack: {
        title: "Create a Slack app",
        intro: "Slack only lets apps you create (or your workspace approves) use its MCP server.",
        link: "https://api.slack.com/apps?new_app=1",
        linkText: "Open Slack app setup",
        steps: [
          "Create New App → From scratch, and pick your workspace.",
          "OAuth & Permissions → Redirect URLs → add the redirect URL below.",
          "Add the user token scopes you want Lumina to use, then install the app to your workspace.",
          "Basic Information → App Credentials. " + SECRET_LINE
        ]
      },
      asana: {
        title: "Create an Asana app",
        intro: "Asana doesn't let new apps register themselves, so create one in its developer console.",
        link: "https://app.asana.com/0/my-apps",
        linkText: "Open Asana developer console",
        steps: [
          "Create new app and give it a name.",
          "OAuth → Redirect URLs → add the redirect URL below. Turn on MCP access if the console offers it.",
          "Open the app's OAuth page. " + SECRET_LINE
        ]
      },
      box: {
        title: "Create a Box app",
        intro: "Box doesn't let new apps register themselves, so create one in its developer console.",
        link: "https://app.box.com/developers/console",
        linkText: "Open Box developer console",
        steps: [
          "Create Platform App → Custom App → User Authentication (OAuth 2.0).",
          "Configuration → OAuth 2.0 Redirect URI → add the redirect URL below.",
          "In the same Configuration page. " + SECRET_LINE
        ]
      },
      hubspot: {
        title: "Create a HubSpot app",
        intro: "HubSpot doesn't let new apps register themselves, so create one in a HubSpot developer account.",
        link: "https://developers.hubspot.com/",
        linkText: "Open HubSpot developers",
        steps: [
          "Create an app (choose the MCP auth app type if it's offered).",
          "Auth tab → Redirect URL → add the redirect URL below, and add the scopes you want.",
          "In the same Auth tab. " + SECRET_LINE
        ]
      },
      firestore: {
        title: "Create a Google OAuth client for Firebase",
        intro: "Firebase's hosted MCP server covers Firestore only (Auth, Storage, Hosting and the rest aren't offered remotely), and Google doesn't let new apps register themselves. Use a Google Cloud project that has your Firestore database.",
        link: "https://console.cloud.google.com/apis/credentials/oauthclient",
        linkText: "Open Google Cloud credentials",
        steps: [
          "Pick the project that holds your Firestore database, then enable the Firestore API and the Firestore MCP API (APIs & Services → Library).",
          "Set up the OAuth consent screen: choose External, and add your own Google address as a test user.",
          "Create credentials → OAuth client ID → Web application, and add the redirect URL below as an Authorized redirect URI.",
          SECRET_LINE
        ],
        note: "Your Google account needs a Firestore IAM role (for example Cloud Datastore Viewer) on the project, and only Native mode databases work. While the consent screen is in Testing, Google ends the sign-in after 7 days."
      },
      custom: {
        title: "Create an app on " + (customLabel || "the service"),
        intro: "This server doesn't let new apps register themselves, so it needs an OAuth app of yours.",
        link: "",
        linkText: "",
        steps: [
          "Open the service's developer settings and create an OAuth app.",
          "Add the redirect URL below as an allowed redirect.",
          SECRET_LINE
        ]
      }
    }[key] || null;
    if (!g) return null;
    g.name = name;
    g.key = key;
    return g;
  }

  /* the same steps, handed to Lumina Code to do with your mouse and keyboard */
  function agentTask(g) {
    return "Help me connect " + g.name + " to Lumina by creating its OAuth app.\n" +
      (g.link ? "Open this page in my browser: " + g.link + "\n" : "") +
      "I'm normally signed in there. If a sign-in, captcha or payment prompt appears, stop and tell me instead of continuing.\n" +
      "Steps:\n" + g.steps.map(function (st, i) { return (i + 1) + ". " + st; }).join("\n") + "\n" +
      "Use exactly this redirect/callback URL: " + redirect() + "\n" +
      "When you have the client ID and client secret, switch back to the Lumina window, open Settings → Connectors, press Set up on " + g.name +
      ", type both into the form there and press Connect. Don't repeat the secret in this chat and don't save it to any file.";
  }

  /* ---------------- render ---------------- */

  function cardHtml(it) {
    const tagText = it.connected ? "Connected" : it.app ? "Needs an app" : it.open ? "No sign-in" : "";
    return '<div class="cn-card">' + icon(it.kind, it) +
      '<div class="cn-text"><strong>' + esc(it.label) + (tagText ? ' <em class="cn-tag' + (it.connected ? " cn-on" : "") + '">' + esc(tagText) + "</em>" : "") +
      "</strong><span>" + esc(it.desc) + "</span></div>" +
      (it.connected ? '<a class="btn cn-go" href="#sec-connectors">Manage</a>'
        : '<button type="button" class="btn ' + (it.app ? "" : "btn-primary ") + 'cn-go" data-connect="' + esc(it.key) + '">' + (it.app ? "Set up" : "Connect") + "</button>") + "</div>";
  }

  function renderList() {
    const br = browseRoot();
    const el = br && br.querySelector("#cn-list");
    if (!el) return;
    const q = query.trim().toLowerCase();
    const all = directory().filter(function (it) {
      return (filter === "all" || it.cat === filter) &&
        (!q || (it.label + " " + it.desc).toLowerCase().indexOf(q) >= 0);
    });
    let html = "";
    CATS.forEach(function (c) {
      const here = all.filter(function (it) { return it.cat === c.id; });
      if (!here.length) return;
      html += '<h3 class="cn-sub">' + esc(c.label) + ' <span class="cn-count">' + here.length + "</span></h3><div class=\"cn-grid\">" + here.map(cardHtml).join("") + "</div>";
    });
    if (!html) html = '<p class="section-desc cn-empty">Nothing matches “' + esc(query) + '”. Try the custom connector below.</p>';
    const showCustom = filter === "all" && (!q || "custom mcp server".indexOf(q) >= 0);
    if (showCustom) {
      html += '<h3 class="cn-sub">Anything else</h3><div class="cn-grid"><div class="cn-card cn-custom"><span class="cn-ico">' + SVG.plus +
        '</span><div class="cn-text"><strong>Custom connector</strong><span>Any remote MCP server URL</span></div>' +
        '<button type="button" class="btn cn-go" data-open="custom">Add</button></div></div>';
    }
    el.innerHTML = html;
  }

  function panelHtml() {
    if (open === "github-token") {
      return '<div class="set-group cn-form"><div class="setting-row column"><div class="info"><h3>Connect GitHub with a token</h3>' +
        '<p>Create a <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">fine-grained token</a> with read-only access to the repositories you want, then paste it here.</p></div>' +
        '<input type="password" data-f="token" autocomplete="off" spellcheck="false" placeholder="github_pat_…" aria-label="GitHub token">' +
        '<div class="cn-actions"><button type="button" class="btn btn-primary" data-submit="github">Connect</button><button type="button" class="btn btn-ghost" data-open="">Cancel</button></div></div></div>';
    }
    if (open === "custom") {
      return '<div class="set-group cn-form"><div class="setting-row column"><div class="info"><h3>Custom connector</h3>' +
        "<p>Paste the server's URL. If it needs you to sign in, its sign-in page opens next. Lumina supports remote MCP servers that use Streamable HTTP.</p></div>" +
        '<input type="text" data-f="url" inputmode="url" spellcheck="false" placeholder="https://example.com/mcp" aria-label="Server URL">' +
        '<input type="text" data-f="label" maxlength="60" placeholder="Name (optional)" aria-label="Name">' +
        '<details class="cn-adv"><summary>Use a token instead of signing in</summary><input type="password" data-f="token" autocomplete="off" placeholder="Bearer token" aria-label="Token"></details>' +
        '<div class="cn-actions"><button type="button" class="btn btn-primary" data-submit="custom">Connect</button><button type="button" class="btn btn-ghost" data-open="">Cancel</button></div></div></div>';
    }
    if (open.indexOf("setup:") === 0) {
      const key = open.slice(6);
      const g = guideFor(key);
      if (!g) return "";
      const it = itemByKey(key) || (key === "custom" ? { kind: "mcp", label: customLabel || "Custom" } : { kind: "mcp", label: g.name });
      const short = g.short || "Create the app there and add the redirect URL (under Steps), then paste its client ID and secret here.";
      return '<div class="set-group cn-form cn-setup"><div class="setting-row column">' +
        '<div class="cn-head">' + icon(it.kind, it) + '<div class="info"><h3>Finish connecting ' + esc(g.name) + "</h3><p>" +
        (g.link ? esc(g.name) + " opened in a new tab. " : "") + esc(short) + "</p></div></div>" +
        '<input type="text" data-f="client_id" autocomplete="off" spellcheck="false" placeholder="Client ID" aria-label="Client ID">' +
        '<input type="password" data-f="client_secret" autocomplete="off" spellcheck="false" placeholder="Client secret" aria-label="Client secret">' +
        '<div class="cn-actions"><button type="button" class="btn btn-primary" data-submit="app:' + esc(key) + '">Connect</button>' +
        ((setupLink || g.link) ? '<a class="btn" href="' + esc(setupLink || g.link) + '" target="_blank" rel="noopener">Reopen ' + esc(g.name) + "</a>" : "") +
        (g.token ? '<button type="button" class="btn" data-open="github-token">Use a token instead</button>' : "") +
        '<button type="button" class="btn btn-ghost" data-open="">Cancel</button></div>' +
        '<details class="cn-adv"><summary>Steps, redirect URL and other ways</summary>' +
        '<ol class="cn-steps">' + g.steps.map(function (st) { return "<li>" + esc(st) + "</li>"; }).join("") + "</ol>" +
        '<div class="cn-copy"><span>Redirect URL</span><code>' + esc(redirect()) + '</code><button type="button" class="btn" data-copy>Copy</button></div>' +
        (g.note ? '<p class="cn-warn">' + esc(g.note) + "</p>" : "") +
        (desktop ? '<div class="cn-actions"><button type="button" class="btn" data-agent="' + esc(key) + '">Do it for me on this computer</button></div>' +
          '<p class="cn-hint">Opens Lumina Code with this task ready (nothing runs until you press Enter). It uses your mouse and keyboard, and will be able to see the secret on screen.</p>' : "") +
        "</details></div></div>";
    }
    return "";
  }

  function connectedHtml() {
    let html = '<h3 class="cn-sub">Connected <span class="cn-count">' + state.connectors.length + '</span></h3><div class="set-group">';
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
    return html + "</div>";
  }

  function renderRoot(r) {
    const root = r.el;
    if (!state.enabled) {
      root.innerHTML = '<div class="set-group"><div class="setting-row"><div class="info"><h3>Not available</h3><p>' +
        esc(state.reason || "Connectors aren't turned on for this server yet.") + "</p></div></div></div>";
      return;
    }
    if (r.mode === "manage") {
      root.innerHTML = (state.connectors.length ? connectedHtml()
        : '<div class="set-group"><div class="setting-row"><div class="info"><h3>Nothing connected yet</h3><p>Find GitHub, Google Workspace, Notion, Linear and more in the marketplace.</p></div></div></div>') +
        '<div class="cn-actions cn-browse"><a class="btn btn-primary" href="#sec-marketplace">Browse connectors</a></div>' +
        '<p class="section-desc cn-note">Lumina uses connectors in chat only when a question needs them, and tells you which one it used. ' +
        "GitHub and Google are read-only. Other services offer only the tools they mark read-only unless you turn on <strong>Allow actions</strong>; then Lumina can make changes there without asking each time.</p>";
      return;
    }
    let html = '<div id="cn-panel">' + panelHtml() + "</div>";
    const chip = function (id, label) {
      return '<button type="button" class="cn-chip' + (filter === id ? " on" : "") + '" data-filter="' + id + '">' + esc(label) + "</button>";
    };
    html += '<div class="cn-bar"><input type="search" id="cn-search" placeholder="Search connectors" aria-label="Search connectors" value="' + esc(query) + '" autocomplete="off">' +
      '<div class="cn-chips">' + chip("all", "All") + CATS.map(function (c) { return chip(c.id, c.label); }).join("") + "</div></div>";
    html += '<div id="cn-list"></div>';
    html += '<p class="section-desc cn-note">“Needs an app” services don\'t let apps sign themselves up. Pressing Set up opens the service\'s own page right away; the secret you paste back is encrypted on the server. Works on the website and in the desktop app.</p>';
    root.innerHTML = html;
    renderList();
    const first = root.querySelector(".cn-form input");
    if (first) { first.focus(); }
    const panel = root.querySelector(".cn-form");
    if (panel && panel.scrollIntoView) panel.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function render() { roots.forEach(renderRoot); }

  async function load() {
    try {
      const j = await call("GET");
      state = { enabled: !!j.enabled, google: !!j.google, github: j.github || "token", catalog: j.catalog || [], connectors: j.connectors || [], redirect_uri: j.redirect_uri || "" };
    } catch (e) {
      state = { enabled: false, connectors: [], catalog: [], reason: e.message };
    }
    try { localStorage.setItem(K_HAS, state.connectors.length ? "1" : ""); } catch (e) { /* ignore */ }
    render();
    const v = document.getElementById("val-connectors");
    if (v) v.textContent = state.connectors.length ? String(state.connectors.length) : "";
    listeners.forEach(function (fn) { try { fn(state); } catch (e) { /* ignore */ } });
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
    const f = e.target.closest("[data-filter]");
    if (f) { filter = f.getAttribute("data-filter"); render(); return; }
    if (e.target.closest("[data-copy]")) {
      try { await navigator.clipboard.writeText(redirect()); LM.ui.toast("Redirect URL copied.", "ok"); }
      catch (err) { LM.ui.toast("Select the URL and copy it.", "error"); }
      return;
    }
    const ag = e.target.closest("[data-agent]");
    if (ag) {
      const g = guideFor(ag.getAttribute("data-agent"));
      if (!g) return;
      try { sessionStorage.setItem("lumina.handoff.code", agentTask(g)); } catch (err) { LM.ui.toast("Couldn't hand the task over.", "error"); return; }
      location.href = "index.html";
      return;
    }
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
        const it = itemByKey(t.getAttribute("data-connect"));
        if (!it) return;
        /* needs an app of your own: open the service's page right now (still inside the
           click, so the browser allows it), and leave a small paste form behind */
        if (it.app) {
          const g = guideFor(it.key);
          setupLink = g && g.link || "";
          open = "setup:" + it.key;
          if (setupLink) {
            const w = window.open(setupLink, "_blank");
            if (w) { try { w.opener = null; } catch (err) { /* ignore */ } }
            else LM.ui.toast("Your browser blocked the new tab. Use “Reopen” below.", "error");
            /* GitHub's link already carries the redirect URL; the others ask for it */
            if (it.key !== "github" && navigator.clipboard) navigator.clipboard.writeText(redirect()).then(function () { LM.ui.toast("Redirect URL copied. Paste it where the app asks for one.", "ok"); }, function () {});
          }
          render();
          return;
        }
        const j = await signIn(it.kind === "mcp" ? { kind: "mcp", url: it.url, label: it.label } : { kind: it.kind });
        if (j.connector) { LM.ui.toast(j.connector.label + " connected.", "ok"); await load(); }
        return;
      }
      const form = browseRoot().querySelector(".cn-form");
      const val = function (name) { const i = form.querySelector('[data-f="' + name + '"]'); return i ? i.value.trim() : ""; };
      const kind = t.getAttribute("data-submit");
      let j;
      if (kind === "github") j = await call("POST", "", { kind: "github", token: val("token") });
      else if (kind.indexOf("app:") === 0) {
        const key = kind.slice(4);
        if (!val("client_id") || !val("client_secret")) throw new Error("Paste both the client ID and the client secret.");
        const app = { client_id: val("client_id"), client_secret: val("client_secret") };
        const it = itemByKey(key);
        if (key === "github" || key === "google") j = await signIn({ kind: key, app: app });
        else j = await signIn({ kind: "mcp", url: it ? it.url : customUrl, label: it ? it.label : customLabel, app: app });
      } else {
        if (!val("url")) throw new Error("Paste the server's URL first.");
        customUrl = val("url");
        customLabel = val("label");
        try { j = await signIn({ kind: "mcp", url: customUrl, label: customLabel, token: val("token") }); }
        catch (err) {
          /* it doesn't let apps register: walk through making one */
          if (err.code === "app_required") { open = "setup:custom"; setupLink = ""; render(); LM.ui.toast(err.message, "error"); return; }
          throw err;
        }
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

  /* the main page's side pane: who to tell when the list changes */
  const listeners = [];
  let pending = null;
  function fetchList() {
    if (!pending) pending = load().finally(function () { pending = null; });
    return pending;
  }

  let started = false;
  function mount(el, mode) {
    if (!el) return;
    roots.push({ el: el, mode: mode });
    el.addEventListener("click", onClick);
    el.addEventListener("change", onChange);
    el.addEventListener("input", function (e) {
      if (e.target.id === "cn-search") { query = e.target.value; renderList(); }
    });
    if (!started) {
      started = true;
      window.addEventListener("message", function (e) { if (e.origin === location.origin && e.data === "lumina-connectors") load(); });
      /* desktop: back from the system browser */
      window.addEventListener("focus", function () { if (state.enabled && desktop) load(); });
      load();
    } else render();
  }
  /* Settings → Connectors: what is connected */
  function init(el) { mount(el, "manage"); }
  /* Settings → Marketplace: find and connect services */
  function initBrowse(el) { mount(el, "browse"); }

  LM.connectors = {
    init: init,
    initBrowse: initBrowse,
    /* Marketplace → Plugins: show one service (a plugin suggested it) */
    focus: function (text) { query = String(text || ""); filter = "all"; render(); },
    /* is a catalog id ("linear") or a server URL connected? */
    isConnected: function (idOrUrl) {
      const it = directory().find(function (x) { return x.key === idOrUrl || x.url === idOrUrl; });
      return !!(it && it.connected);
    },
    /* side pane (index.html) */
    refresh: fetchList,
    list: function () { return state.connectors.slice(); },
    signedOut: function () { return !state.enabled && /sign in/i.test(state.reason || ""); },
    iconHtml: function (c) {
      const cat = (state.catalog || []).find(function (x) { return x.url === c.url; });
      return icon(c.kind, cat || (c.kind === "mcp" ? null : c));
    },
    onChange: function (fn) { listeners.push(fn); },
    active: function () { try { return localStorage.getItem(K_HAS) === "1"; } catch (e) { return false; } }
  };
})();
