/* Lumina AI — Lumina Code view: a Claude Code–style terminal session.
   Exclusive models: "lumina-code" (agentic coding) and "lumina-guard"
   (cybersecurity). Both are routed by server/server.js; the upstream
   base models are an implementation detail never shown in the UI. */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const ui = LM.ui;
  /* sessions live apart from chat conversations (js/storage.js): their
     own key, their own sidebar list, and they are not synced to the
     account. K_LEGACY held the single session from before there was a
     history; it is moved into the list once, then removed.             */
  const K_SESSIONS = "lumina.code.sessions.v1";
  const K_ACTIVE = "lumina.code.active.v1";
  const K_LEGACY = "lumina.code.session.v1";
  const MAX_SESSIONS = 100;   // oldest unpinned ones go first
  /* per session; agent sessions in the desktop app hold tool steps too */
  const DESKTOP = !!(LM.agent && LM.agent.available());
  const MAX_MESSAGES = DESKTOP ? 400 : 60;

  const code = {
    visible: false,
    generating: false,
    controller: null,
    session: null,
    history: [],
    histIdx: -1
  };

  let els = {};
  let streamQueued = false;

  function settings() { return LM.storage.getSettings(); }

  const COMMANDS = [
    { cmd: "/model", args: "[name]", desc: "Switch model, or list them" },
    { cmd: "/clear", args: "", desc: "Start a new session" },
    { cmd: "/help", args: "", desc: "Show commands and shortcuts" }
  ].concat(DESKTOP ? [
    { cmd: "/folder", args: "", desc: "Choose the project folder" },
    { cmd: "/cd", args: "<path>", desc: "Change the project folder" },
    { cmd: "/permissions", args: "[ask|edits|auto]", desc: "Permission mode (Shift+Tab cycles)" },
    { cmd: "/github", args: "[login|logout|status]", desc: "Connect GitHub" },
    { cmd: "/google", args: "[setup|login|logout|status]", desc: "Connect Google Workspace" },
    { cmd: "/mcp", args: "[add|remove|restart|token] …", desc: "Connect MCP servers (GitHub, Google Workspace, any other)" },
    { cmd: "/skills", args: "[install|remove|folder] …", desc: "Install skills (Claude Code / Codex SKILL.md format)" },
    { cmd: "/open", args: "[path]", desc: "Open the folder or a file" }
  ] : []);

  function models() { return LM.config.codeModels; }
  function activeKey() {
    const k = settings().code.model;
    return Object.prototype.hasOwnProperty.call(models(), k) ? k : Object.keys(models())[0];
  }
  function activeModel() { return models()[activeKey()]; }
  function activeModelId() { return activeModel().id; }
  function activeModelName() { return activeModel().name; }

  /* "guard", "Lumina Guard", "lumina-guard" all resolve to "guard" */
  function resolveModel(q) {
    q = String(q || "").toLowerCase().replace(/^lumina[\s-]*/, "").trim();
    if (!q) return null;
    return Object.keys(models()).find(function (k) {
      const m = models()[k];
      return k === q || m.id === "lumina-" + q ||
        m.name.toLowerCase().replace(/^lumina\s*/, "").indexOf(q) === 0;
    }) || null;
  }

  /* ---------------- session persistence ---------------- */

  let sessions = [];

  function blank() {
    const now = Date.now();
    return { id: "code-" + ui.uid(), title: "New session", pinned: false, createdAt: now, updatedAt: now, messages: [] };
  }

  function persistAll() {
    try {
      const list = DESKTOP ? sessions.map(function (x) {
        return Object.assign({}, x, { messages: LM.agent.stripForStorage(x.messages) });
      }) : sessions;
      localStorage.setItem(K_SESSIONS, JSON.stringify(list));
      localStorage.setItem(K_ACTIVE, code.session ? code.session.id : "");
    } catch (e) { /* storage full — sessions stay in memory */ }
  }

  function loadAll() {
    try {
      const list = JSON.parse(localStorage.getItem(K_SESSIONS) || "[]");
      sessions = Array.isArray(list) ? list.filter(function (x) { return x && x.id && Array.isArray(x.messages); }) : [];
    } catch (e) { sessions = []; }
    try {
      const old = JSON.parse(localStorage.getItem(K_LEGACY) || "null");
      if (old && Array.isArray(old.messages) && old.messages.length) {
        const s = blank();
        s.messages = old.messages;
        s.title = titleFor(s);
        sessions.push(s);
        localStorage.setItem(K_ACTIVE, s.id);
      }
      localStorage.removeItem(K_LEGACY);
    } catch (e) { /* ignore */ }
    let active = "";
    try { active = localStorage.getItem(K_ACTIVE) || ""; } catch (e) { /* ignore */ }
    code.session = sessions.find(function (x) { return x.id === active; }) || blank();
    persistAll();
  }

  function titleFor(s) {
    const first = s.messages.find(function (m) { return m.role === "user"; });
    if (!first) return "New session";
    const text = first.content || (first.attachments && first.attachments[0] && first.attachments[0].name) || "";
    return text ? LM.markdown.titleFrom(text, 48) : "New session";
  }

  function rememberPrompts() {
    code.history = code.session.messages
      .filter(function (m) { return m.role === "user" && !m.toolResult; })
      .map(function (m) { return m.content; })
      .filter(Boolean);
  }

  /* a session is only listed once it has a message, like a new chat */
  function save(s) {
    s = s || code.session;
    if (!s.messages.length) return;
    if (s.messages.length > MAX_MESSAGES) s.messages = s.messages.slice(-MAX_MESSAGES);
    if (s.title === "New session" && settings().chat.autoName !== false) s.title = titleFor(s);
    s.updatedAt = Date.now();
    if (sessions.indexOf(s) < 0) sessions.push(s);
    if (sessions.length > MAX_SESSIONS) {
      const drop = sessions.filter(function (x) { return !x.pinned && x !== code.session; })
        .sort(function (a, b) { return a.updatedAt - b.updatedAt; })
        .slice(0, sessions.length - MAX_SESSIONS);
      drop.forEach(function (x) { forget(x); });
    }
    persistAll();
    if (s === code.session) refreshContext();
    if (LM.app && LM.app.refreshSidebar) LM.app.refreshSidebar();
  }

  function forget(s) {
    const ids = [];
    s.messages.forEach(function (m) { (m.attachments || []).forEach(function (a) { ids.push(a.id); }); });
    if (ids.length) LM.attach.removeStored(ids);
    sessions = sessions.filter(function (x) { return x !== s; });
  }

  /* draw the current session into the terminal from scratch */
  function replay() {
    els.output.innerHTML = "";
    code.session.messages.forEach(function (m) {
      if (m.toolResult) return;
      if (m.role === "user") appendUser(m.content, m);
      else if (m.role === "assistant") appendAssistant(m);
    });
    renderWelcome();
    refreshContext();
    scrollBottom();
  }

  function show(s) {
    /* a reply still streaming keeps going into its own session */
    if (code.generating) stop();
    code.session = s;
    code.histIdx = -1;
    rememberPrompts();
    persistAll();
    replay();
    if (LM.app && LM.app.refreshSidebar) LM.app.refreshSidebar();
    if (LM.app && LM.app.closeDrawer) LM.app.closeDrawer();
    if (code.visible && !(LM.device && LM.device.mobile)) els.input.focus();
  }

  function newSession() {
    if (!code.session.messages.length) { show(code.session); return; }
    show(blank());
  }

  /* the sidebar reads and edits sessions through this, the way it uses
     LM.storage for chat conversations */
  code.sessions = {
    list: function () {
      return sessions.slice().sort(function (a, b) {
        if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt - a.updatedAt;
      });
    },
    get: function (id) { return sessions.find(function (x) { return x.id === id; }) || null; },
    save: function (s) { persistAll(); if (LM.app) LM.app.refreshSidebar(); return s; },
    remove: function (id) {
      const s = code.sessions.get(id);
      if (!s) return;
      forget(s);
      if (code.session === s) { code.session = blank(); show(code.session); }
      persistAll();
    },
    isActive: function (id) { return !!code.session && code.session.id === id; },
    open: function (id) { const s = code.sessions.get(id); if (s) show(s); },
    fresh: newSession
  };

  /* ---------------- rendering ---------------- */

  function esc(s) { return ui.escapeHtml(s); }

  function scrollBottom() {
    els.output.scrollTop = els.output.scrollHeight;
  }

  function sysLine(text) {
    const div = document.createElement("div");
    div.className = "term-sys";
    div.innerHTML = '<span class="term-sys-icon">ℹ</span> ' + esc(text);
    els.output.appendChild(div);
    scrollBottom();
    return div;
  }

  function appendUser(text, msg) {
    const w = els.output.querySelector(".term-welcome");
    if (w) w.remove();
    const div = document.createElement("div");
    div.className = "term-user";
    div.innerHTML =
      '<span class="term-prompt">❯</span>' +
      '<span class="term-user-text">' + esc(text || "") +
        (msg && msg.attachments ? LM.attach.renderInMessage(msg) : "") +
      "</span>";
    els.output.appendChild(div);
    scrollBottom();
    return div;
  }

  function appendAssistant(msg) {
    const div = document.createElement("div");
    div.className = "term-msg";
    div.innerHTML = '<div class="term-msg-content"></div>';
    els.output.appendChild(div);
    renderInto(div, msg);
    scrollBottom();
    return div;
  }

  function buildInner(msg) {
    let html = "";

    if (msg.reasoning) {
      const open = msg.streaming && !msg.content ? " open" : "";
      const label = msg.content
        ? "Thought for " + Math.max(1, Math.round((msg.thinkMs || 0) / 1000)) + "s"
        : "Thinking…";
      html +=
        '<details class="term-think"' + open + ">" +
          "<summary>✻ " + esc(label) + "</summary>" +
          '<div class="term-think-body">' + esc(msg.reasoning) + "</div>" +
        "</details>";
    }

    if (msg.streaming && !msg.content && !msg.reasoning) {
      html += '<div class="term-thinking">✻ Thinking<span class="dots"><span>.</span><span>.</span><span>.</span></span></div>';
    }

    if (msg.content) {
      html += LM.markdown.render(msg.content);
      if (msg.streaming) html += '<span class="stream-cursor" aria-hidden="true"></span>';
    }

    if (msg.tools && msg.tools.length) html += LM.agent.renderTools(msg.tools);
    if (msg.agent && msg.streaming && msg.content && /<tool_call>/.test(msg.raw || "")) {
      html += '<div class="term-thinking">✻ Preparing tool call<span class="dots"><span>.</span><span>.</span><span>.</span></span></div>';
    }

    if (msg.stopped && !msg.streaming && !msg.error) {
      html += '<div class="term-sys">✻ Interrupted by user</div>';
    }

    if (msg.error) {
      html += '<div class="term-error">✗ ' + esc(msg.error.title) +
        (msg.error.detail ? " — " + esc(msg.error.detail) : "") + "</div>";
    }

    return html;
  }

  function renderInto(el, msg) {
    el.querySelector(".term-msg-content").innerHTML = buildInner(msg);
    scrollBottom();
  }

  function schedule(el, msg) {
    if (streamQueued) return;
    streamQueued = true;
    const render = function () {
      streamQueued = false;
      if (el.isConnected) renderInto(el, msg);
      if (msg.streaming) schedule(el, msg);
    };
    requestAnimationFrame(render);
  }

  /* Lumi, Lumina Code's mascot: the Lumina logo's crescent moon as a little
     pixel character, with a star. # body, o eye, * star.
     assets/lumina-mascot.svg is the same drawing.                     */
  const LUMI_MAP = [
    "...............",
    "....###.....*..",
    "...###.....***.",
    "..####......*..",
    ".######........",
    ".######........",
    "#######........",
    "########.......",
    "##o##o#####....",
    ".#o##o#######..",
    ".############..",
    "..##########...",
    "...########....",
    "....######.....",
    "....#....#....."
  ];
  let lumiN = 0;
  function lumi(cls) {
    const id = "lumi-g" + (++lumiN);
    const rects = { "#": "", o: "", "*": "" };
    LUMI_MAP.forEach(function (row, y) {
      let x = 0;
      while (x < row.length) {
        const c = row[x];
        if (c === ".") { x++; continue; }
        const body = c === "o" ? "#" : c;
        let n = 0;
        while (x + n < row.length && (row[x + n] === c)) n++;
        const r = '<rect x="' + x + '" y="' + y + '" width="' + n + '" height="1"/>';
        rects[c] += r;
        if (body !== c) rects[body] += r;   /* eyes sit on the body */
        x += n;
      }
    });
    return '<svg class="lumi' + (cls ? " " + cls : "") + '" viewBox="0 0 ' + LUMI_MAP[0].length + " " + LUMI_MAP.length +
      '" aria-hidden="true" shape-rendering="crispEdges">' +
      /* userSpaceOnUse: one gradient across the whole moon, not one per row */
      '<defs><linearGradient id="' + id + '" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="' + LUMI_MAP[0].length + '" y2="' + LUMI_MAP.length + '">' +
        '<stop offset="0" style="stop-color:var(--accent-primary)"/><stop offset="1" style="stop-color:var(--accent-secondary)"/>' +
      "</linearGradient></defs>" +
      '<g fill="url(#' + id + ')">' + rects["#"] + "</g>" +
      '<g class="lumi-star">' + rects["*"] + "</g>" +
      '<g class="lumi-eye">' + rects.o + "</g>" +
    "</svg>";
  }
  const MASCOT = lumi("");
  code.mascot = MASCOT;
  code.lumi = lumi;

  function renderWelcome() {
    if (code.session.messages.length) return;
    const info = DESKTOP ? (LM.agent.info || {}) : null;
    const where = DESKTOP
      ? (info.cwd ? "cwd: " + esc(info.cwd) : 'No folder yet. Type <b>/folder</b> to choose one.')
      : "On the Lumina desktop app, Lumina Code edits files and runs commands on your computer.";
    const tips = DESKTOP
      ? ["Ask Lumina Code to build, fix or explain something in this folder",
         "<b>/mcp add github</b> or <b>/mcp add google</b> connects accounts · <b>/skills</b> adds skills",
         "<b>Shift+Tab</b> switches permission mode · <b>Esc</b> stops"]
      : ["Ask Lumina Code to build, debug, refactor or explain",
         "Type <b>/</b> for commands",
         "Switch models from the status bar below"];
    els.output.innerHTML =
      '<div class="term-welcome">' +
        '<div class="term-welcome-box">' +
          MASCOT +
          '<div class="term-welcome-text">' +
            '<div class="term-welcome-title"><span>✻</span> Welcome to <b>Lumina Code</b></div>' +
            '<div class="term-welcome-sub">' + esc(activeModelName()) + (DESKTOP ? " · " + esc(LM.agent.modeLabel()) : "") + "</div>" +
            '<div class="term-welcome-sub term-welcome-cwd">' + where + "</div>" +
          "</div>" +
        "</div>" +
        '<div class="term-welcome-tips"><div class="term-welcome-tips-h">Tips for getting started</div>' +
          tips.map(function (t, i) { return "<div>" + (i + 1) + ". " + t + "</div>"; }).join("") +
        "</div>" +
      "</div>";
  }

  code.contextEstimate = function () {
    return LM.context.estimate(code.session.messages, activeModelId());
  };

  /* status bar: "≈3% context", the way a terminal agent shows it */
  function refreshContext() {
    if (!els.ctx) return;
    const c = code.contextEstimate();
    els.ctx.textContent = c.tokens ? "≈" + LM.context.fmtPct(c.pct) + " context" : "";
    els.ctx.title = c.tokens
      ? "About " + LM.context.fmtTokens(c.tokens) + " of " + LM.context.fmtTokens(c.window) + " tokens" +
        (c.dropped ? " · oldest " + c.dropped + " messages no longer sent" : "")
      : "";
  }

  function refreshMode() {
    if (!els.mode) return;
    els.mode.hidden = !DESKTOP;
    if (!DESKTOP) return;
    els.mode.textContent = "⏵⏵ " + LM.agent.modeLabel().toLowerCase() + " (shift+tab)";
    els.mode.dataset.mode = LM.agent.mode;
  }

  function refreshModel() {
    refreshContext();
    refreshMode();
    const m = activeModel();
    if (code.modelDD) code.modelDD.refresh();
    els.tagline.textContent = "v1.0 · " + m.tagline;
    els.input.placeholder = narrow.matches ? (m.placeholderShort || m.placeholder) : m.placeholder;
  }

  /* textareas wrap placeholders, so phones get the short one */
  const narrow = window.matchMedia("(max-width: 560px)");

  function setModel(key, quiet) {
    if (!key || code.generating) return;
    if (key === settings().code.model) {
      if (!quiet) sysLine("Already using " + activeModelName() + ".");
      return;
    }
    LM.storage.updateSection("code", { model: key });
    refreshModel();
    sysLine("Switched to " + activeModelName() + ".");
  }

  /* ---------------- commands & sending ---------------- */

  function handleCommand(text) {
    const parts = text.trim().split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const arg = parts.slice(1).join(" ");
    if (cmd === "/clear") {
      /* like a terminal agent: a fresh context; the old session stays in
         the sidebar history */
      newSession();
      sysLine("Started a new session.");
    } else if (cmd === "/help") {
      sysLine("Commands: " + COMMANDS.map(function (c) {
        return c.cmd + (c.args ? " " + c.args : "") + " — " + c.desc.toLowerCase();
      }).join(" · ") + ". Shift+Enter adds a newline, ↑ recalls earlier prompts, Esc stops a response.");
    } else if (cmd === "/model") {
      if (!arg) {
        sysLine("Active: " + activeModelName() + ". Available: " + Object.keys(models()).map(function (k) {
          return k + " (" + models()[k].name + ")";
        }).join(", ") + ". Use /model <name>.");
      } else {
        const key = resolveModel(arg);
        if (key) setModel(key);
        else sysLine("No model called “" + arg + "”. Try: " + Object.keys(models()).join(", ") + ".");
      }
    } else if (DESKTOP && desktopCommand(cmd, arg, parts)) {
      /* handled */
    } else {
      sysLine("Unknown command " + cmd + " — try /help");
    }
  }

  /* ---------------- desktop-only commands ---------------- */

  function desktopCommand(cmd, arg, parts) {
    const b = LM.agent.bridge;
    const sub = (parts[1] || "").toLowerCase();
    if (cmd === "/folder") { pickFolder(); return true; }
    if (cmd === "/cd") {
      if (!arg) { pickFolder(); return true; }
      b.setCwd(arg).then(function (d) { folderChanged(d); }).catch(function (e) { sysLine(cleanErr(e)); });
      return true;
    }
    if (cmd === "/open") {
      b.openPath(arg || ".").then(function (err) { if (err) sysLine(err); });
      return true;
    }
    if (cmd === "/permissions") {
      const m = { ask: "ask", default: "ask", edits: "edits", "accept-edits": "edits", auto: "auto", bypass: "auto" }[sub];
      if (m) LM.agent.setMode(m);
      else if (sub) { sysLine("Modes: ask, edits, auto."); return true; }
      refreshMode();
      sysLine("Permission mode: " + LM.agent.modeLabel() + ". " + ({
        ask: "Lumina asks before edits, commands, GitHub/Google changes and screen control.",
        edits: "File edits in the project folder run without asking; commands and the rest still ask.",
        auto: "Nothing asks. Lumina can run any command and edit any file — use it only in folders you can afford to lose."
      })[LM.agent.mode]);
      return true;
    }
    if (cmd === "/github") {
      if (sub === "logout") { b.secretSet("github_token", "").then(function () { sysLine("GitHub disconnected."); }); return true; }
      if (sub === "login") {
        secretPrompt({
          title: "Connect GitHub",
          body: "Paste a GitHub personal access token. Create one at github.com → Settings → Developer settings → Personal access tokens (fine-grained: pick the repos and allow Contents, Pull requests and Issues). It is stored encrypted on this computer and never sent to Lumina or the model.",
          fields: [{ key: "github_token", label: "Token", type: "password", placeholder: "github_pat_…" }],
          link: "https://github.com/settings/personal-access-tokens/new"
        }).then(function (ok) { if (ok) githubStatus(); });
        return true;
      }
      githubStatus();
      return true;
    }
    if (cmd === "/mcp") { mcpCommand(sub, parts.slice(2)); return true; }
    if (cmd === "/skills" || cmd === "/skill") { skillsCommand(sub, parts.slice(2)); return true; }
    if (cmd === "/google") {
      if (sub === "setup") { googleSetup(); return true; }
      if (sub === "logout") { b.googleDisconnect().then(function () { sysLine("Google disconnected."); }); return true; }
      if (sub === "login") { googleLogin(); return true; }
      LM.agent.refreshInfo().then(function (i) {
        const g = i.google || {};
        sysLine(g.connected ? "Google Workspace connected" + (g.email ? " as " + g.email : "") + ". /google logout to disconnect."
          : g.configured ? "Google is set up but not signed in. Run /google login."
          : "Google isn't set up. Run /google setup (you need your own Google Cloud OAuth client — the dialog explains).");
      });
      return true;
    }
    return false;
  }

  /* ---------------- /mcp ---------------- */

  function mcpCommand(sub, rest) {
    const b = LM.agent.bridge;
    const done = function () { LM.agent.refreshInfo(); };
    if (!sub || sub === "list" || sub === "status") {
      Promise.all([b.mcpList(), b.mcpPresets()]).then(function (r) {
        const servers = r[0], presets = r[1];
        if (!servers.length) {
          sysLine("No MCP servers yet. Presets: " + presets.map(function (p) { return "/mcp add " + p.name + " (" + p.desc + ")"; }).join(" · ") +
            ". Any other server: /mcp add <name> <command> [args…] for a local one (e.g. npx -y @modelcontextprotocol/server-filesystem C:/notes), or /mcp add <name> <https://…> for a remote one.");
          return;
        }
        sysLine("MCP servers: " + servers.map(function (s) {
          return s.name + " — " + s.status + (s.status === "connected" ? ", " + s.tools.length + " tool" + (s.tools.length === 1 ? "" : "s") : "") +
            (s.error ? " (" + s.error.split("\n")[0] + ")" : "") + " · " + s.transport + " " + s.target;
        }).join(" | ") + ". /mcp remove|restart <name>.");
      });
      return;
    }
    if (sub === "add") {
      const name = (rest[0] || "").toLowerCase();
      if (!name) { sysLine("Usage: /mcp add github · /mcp add google · /mcp add <name> <command> [args…] · /mcp add <name> <https://url>"); return; }
      let o;
      if (rest.length === 1) {
        if (name !== "github" && name !== "google") { sysLine("“" + name + "” isn't a preset. Give a command or URL after the name."); return; }
        o = { name: name, preset: name };
      } else if (/^https?:\/\//i.test(rest[1])) {
        o = { name: name, url: rest[1] };
      } else {
        o = { name: name, command: rest[1], args: rest.slice(2) };
      }
      sysLine("Connecting to " + name + "…" + (o.preset === "google" || /^(npx|uvx|docker)$/i.test(o.command || "") ? " The first start downloads the server and can take a minute." : ""));
      b.mcpAdd(o).then(function (s) {
        if (s.status === "connected") {
          sysLine("Connected " + s.name + (s.server ? " (" + s.server + ")" : "") + " with " + s.tools.length + " tools. Lumina Code can use them now." +
            (o.preset === "google" ? " The first Google tool call gives a sign-in link: open it once to allow access." : ""));
        } else {
          sysLine("Saved " + s.name + ", but it didn't connect: " + s.error +
            (o.url ? " If it needs a token: /mcp token " + s.name + "." : "") + (o.preset === "google" ? " Install uv first (docs.astral.sh/uv), then /mcp restart google." : ""));
        }
        done();
      }).catch(function (e) { sysLine(cleanErr(e)); });
      return;
    }
    if (sub === "remove" || sub === "rm") {
      if (!rest[0]) { sysLine("Usage: /mcp remove <name>"); return; }
      b.mcpRemove(rest[0].toLowerCase()).then(function (ok) { sysLine(ok ? "Removed " + rest[0] + "." : "No MCP server called " + rest[0] + "."); done(); });
      return;
    }
    if (sub === "restart") {
      if (!rest[0]) { sysLine("Usage: /mcp restart <name>"); return; }
      sysLine("Restarting " + rest[0] + "…");
      b.mcpRestart(rest[0].toLowerCase()).then(function (s) {
        sysLine(s.status === "connected" ? s.name + " connected with " + s.tools.length + " tools." : s.name + " failed: " + s.error);
        done();
      }).catch(function (e) { sysLine(cleanErr(e)); });
      return;
    }
    if (sub === "token") {
      const name = (rest[0] || "").toLowerCase();
      if (!name) { sysLine("Usage: /mcp token <name>"); return; }
      secretPrompt({
        title: "Token for " + name,
        body: "Paste the token this MCP server expects. It is sent as “Authorization: Bearer …” only to this server, and stored encrypted on this computer.",
        fields: [{ key: "token", label: "Token", type: "password", placeholder: "" }],
        save: function (vals) { return b.mcpToken(name, vals.token); }
      }).then(function (r) {
        if (r && r.name) sysLine(r.status === "connected" ? name + " connected with " + r.tools.length + " tools." : name + " still failed: " + r.error);
        done();
      });
      return;
    }
    sysLine("Usage: /mcp · /mcp add … · /mcp remove <name> · /mcp restart <name> · /mcp token <name>");
  }

  /* ---------------- /skills ---------------- */

  const SOURCE = { lumina: "installed", claude: "Claude Code", codex: "Codex", agents: "~/.agents", project: "this project" };

  function skillsCommand(sub, rest) {
    const b = LM.agent.bridge;
    const done = function () { LM.agent.refreshInfo(); LM.agent.loadChatSkills(); };
    if (!sub || sub === "list") {
      b.skillsList(false).then(function (list) {
        if (!list.length) {
          sysLine("No skills yet. Install one: /skills install https://github.com/owner/repo/tree/main/path, /skills install owner/repo/path, or /skills install C:/path/to/skill. Skills you already have in ~/.claude/skills or ~/.codex/skills show up here automatically.");
          return;
        }
        sysLine("Skills (" + list.length + "): " + list.map(function (s) { return s.name + " [" + (SOURCE[s.source] || s.source) + "]"; }).join(", ") +
          ". Lumina Code loads one when a task fits; in chat, pick one from the Skill pill.");
      });
      return;
    }
    if (sub === "install" || sub === "add") {
      const all = rest.indexOf("--all") >= 0;
      const src = rest.filter(function (x) { return x !== "--all"; }).join(" ");
      if (!src) { sysLine("Usage: /skills install <github URL | owner/repo[/path] | folder> [--all]"); return; }
      sysLine("Installing from " + src + "…");
      b.skillsInstall(src, all).then(function (r) {
        if (!r.ok && r.choose) {
          sysLine("Found " + r.choose.length + " skills there: " + r.choose.map(function (c) { return c.name; }).join(", ") +
            ". Install one with /skills install " + r.choose[0].path + " — or all of them with /skills install " + src + " --all");
          return;
        }
        sysLine("Installed " + r.installed.map(function (s) { return s.name + " (" + s.files + " file" + (s.files === 1 ? "" : "s") + ")"; }).join(", ") +
          ". Skills are instructions the model follows, and some include scripts: only install ones from sources you trust.");
        done();
      }).catch(function (e) { sysLine("Install failed: " + cleanErr(e)); });
      return;
    }
    if (sub === "remove" || sub === "rm" || sub === "uninstall") {
      if (!rest[0]) { sysLine("Usage: /skills remove <name>"); return; }
      b.skillsRemove(rest.join(" ")).then(function (r) { sysLine(r.ok ? "Removed " + r.name + "." : r.error); done(); });
      return;
    }
    if (sub === "folder" || sub === "open") { b.skillsOpenFolder(); return; }
    sysLine("Usage: /skills · /skills install <source> [--all] · /skills remove <name> · /skills folder");
  }

  function cleanErr(e) { return String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""); }

  function pickFolder() {
    LM.agent.bridge.pickFolder().then(function (d) { if (d) folderChanged(d); });
  }

  function folderChanged(d) {
    LM.agent.refreshInfo().then(function () {
      LM.agent.granted = {};
      if (!code.session.messages.length) renderWelcome();
      sysLine("Project folder: " + d);
    });
  }

  function githubStatus() {
    LM.agent.bridge.githubCheck().then(function (r) {
      sysLine(r.ok ? "GitHub connected" + (r.login ? " as @" + r.login : "") + ". git and gh commands get the token too. /github logout to disconnect."
        : "GitHub isn't connected. Run /github login. git still works with the credentials already on this computer.");
    });
  }

  function googleSetup() {
    secretPrompt({
      title: "Set up Google Workspace",
      body: "Lumina signs in with your own Google Cloud OAuth client. In console.cloud.google.com: create a project, enable the Gmail, Drive, Docs, Sheets and Calendar APIs, set up the OAuth consent screen (add yourself as a test user), then Credentials → Create OAuth client ID → Desktop app. Paste its ID and secret here. They stay encrypted on this computer.",
      fields: [
        { key: "google_client_id", label: "Client ID", type: "text", placeholder: "….apps.googleusercontent.com" },
        { key: "google_client_secret", label: "Client secret", type: "password", placeholder: "GOCSPX-…" }
      ],
      link: "https://console.cloud.google.com/apis/credentials"
    }).then(function (ok) { if (ok) googleLogin(); });
  }

  function googleLogin() {
    sysLine("Opening Google sign-in in your browser…");
    LM.agent.bridge.googleConnect().then(function (r) {
      sysLine(r.ok ? "Google Workspace connected" + (r.email ? " as " + r.email : "") + "." : "Google sign-in failed: " + r.error);
      LM.agent.refreshInfo();
    });
  }

  /* a small dialog for tokens: what's typed here never enters the session */
  function secretPrompt(o) {
    return new Promise(function (resolve) {
      const wrap = document.createElement("div");
      wrap.className = "term-secret";
      wrap.innerHTML =
        '<form class="term-secret-card" autocomplete="off">' +
          "<h3>" + esc(o.title) + "</h3>" +
          "<p>" + esc(o.body) + "</p>" +
          (o.link ? '<p><a href="' + esc(o.link) + '" target="_blank" rel="noopener">' + esc(o.link.replace(/^https:\/\//, "")) + "</a></p>" : "") +
          o.fields.map(function (f) {
            return '<label>' + esc(f.label) + '<input name="' + esc(f.key) + '" type="' + f.type + '" placeholder="' + esc(f.placeholder || "") + '" spellcheck="false"></label>';
          }).join("") +
          '<div class="term-secret-actions"><button type="button" data-x>Cancel</button><button type="submit">Save</button></div>' +
        "</form>";
      els.term.appendChild(wrap);
      const form = wrap.querySelector("form");
      form.querySelector("input").focus();
      function close(v) { wrap.remove(); resolve(v); els.input.focus(); }
      wrap.querySelector("[data-x]").addEventListener("click", function () { close(false); });
      wrap.addEventListener("keydown", function (e) { if (e.key === "Escape") { e.stopPropagation(); close(false); } });
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        const vals = o.fields.map(function (f) { return [f.key, form.elements[f.key].value.trim()]; });
        if (!vals[0][1]) { form.elements[vals[0][0]].focus(); return; }
        if (o.save) {
          const obj = {};
          vals.forEach(function (kv) { obj[kv[0]] = kv[1]; });
          wrap.remove(); els.input.focus();
          o.save(obj).then(resolve).catch(function (err) { sysLine(cleanErr(err)); resolve(false); });
          return;
        }
        Promise.all(vals.map(function (kv) { return LM.agent.bridge.secretSet(kv[0], kv[1]); }))
          .then(function () { close(true); })
          .catch(function (err) { sysLine(cleanErr(err)); close(false); });
      });
    });
  }

  function buildPayload(sess) {
    const cap = LM.config.contextMessages || 30;
    return LM.attach.buildMessages(sess.messages
      .filter(function (m) {
        return !m.error && ((typeof m.content === "string" && m.content.trim() !== "") ||
          (m.attachments && m.attachments.length));
      })
      .slice(-cap));
  }

  async function send(text) {
    if (code.generating) return;

    if (text.charAt(0) === "/") { handleCommand(text); return; }
    if (code.tray.busy()) { sysLine("Still reading your files — one moment."); return; }

    if (text) code.history.push(text);
    code.histIdx = -1;
    const sess = code.session;
    const userMsg = { id: ui.uid(), role: "user", content: text };
    const atts = await code.tray.take();
    if (atts.length) userMsg.attachments = atts;
    sess.messages.push(userMsg);
    appendUser(text, userMsg);
    save(sess);

    if (DESKTOP) { await agentSend(sess); return; }

    const msg = { role: "assistant", content: "", streaming: true };
    sess.messages.push(msg);
    const el = appendAssistant(msg);
    setGenerating(true);

    code.controller = new AbortController();
    try {
      const payload = await buildPayload(sess);
      const via = LM.attach.describeReaders(userMsg, payload);
      if (via) el.before(sysLine(via));
      await LM.ai.stream({
        messages: payload,
        model: activeModelId(),
        thinking: settings().ai.thinking,
        temperature: settings().ai.temperature,
        maxTokens: LM.config.maxTokens,
        stream: true,
        signal: code.controller.signal,
        onDelta: function (t) {
          if (!msg.content && msg.reasoning) {
            msg.thinkMs = Date.now() - (msg.thinkStart || Date.now());
          }
          msg.content += t;
          schedule(el, msg);
        },
        onReason: function (t) {
          if (!msg.reasoning) msg.thinkStart = Date.now();
          msg.reasoning = (msg.reasoning || "") + t;
          schedule(el, msg);
        },
        onStatus: function (s) {
          if (s === "upstream_error") msg.upstreamError = true;
        }
      });
      if (LM.account) LM.account.noteMessage(activeModelId());
      msg.streaming = false;
      if (!msg.content && msg.upstreamError) {
        msg.error = {
          title: "The backend reported an error mid-request.",
          detail: "The AI provider failed while streaming. Try again."
        };
      } else if (!msg.content) {
        msg.error = { title: "Empty response", detail: "The model returned an empty response. Try again." };
      }
    } catch (err) {
      msg.streaming = false;
      if (err.name === "AbortError") {
        msg.stopped = true;
        if (!msg.content && !msg.reasoning) {
          msg.error = { title: "Interrupted", detail: "stopped before any output." };
        }
      } else {
        const d = err.luminaDescribe || LM.ai.describeError(err);
        msg.error = d.friendly;
      }
    } finally {
      code.controller = null;
      setGenerating(false);
      if (msg.reasoning && !msg.thinkMs) {
        msg.thinkMs = Date.now() - (msg.thinkStart || Date.now());
      }
      renderInto(el, msg);
      save(sess);
      if (code.session === sess) scrollBottom();
    }
  }

  /* desktop: the model works in steps, using tools (js/agent.js) */
  async function agentSend(sess) {
    if (!(LM.agent.info && LM.agent.info.cwd)) await LM.agent.refreshInfo();
    if (!LM.agent.info.cwd) {
      sysLine("Choose a project folder first — Lumina Code works inside it.");
      const d = await LM.agent.bridge.pickFolder();
      if (!d) { sysLine("No folder chosen. Type /folder when you're ready."); return; }
      await LM.agent.refreshInfo();
      sysLine("Project folder: " + d);
    }
    code.userStopped = false;
    setGenerating(true);
    try {
      await LM.agent.turn({
        sess: sess,
        output: els.output,
        input: els.input,
        appendAssistant: appendAssistant,
        schedule: schedule,
        renderInto: renderInto,
        save: save,
        model: activeModelId,
        settings: settings,
        setController: function (c) { code.controller = c; },
        stopped: function () { return code.userStopped; }
      });
    } catch (err) {
      const msg = err.agentMsg;
      if (msg) {
        if (err.name === "AbortError") {
          msg.stopped = true;
          msg.content = LM.agent.visible(msg.raw || "");
          if (!msg.content && !msg.reasoning) msg.error = { title: "Interrupted", detail: "stopped before any output." };
        } else {
          msg.error = (err.luminaDescribe || LM.ai.describeError(err)).friendly;
        }
        renderInto(err.agentEl, msg);
      } else {
        sysLine(cleanErr(err));
      }
    } finally {
      code.controller = null;
      setGenerating(false);
      save(sess);
      if (code.session === sess) scrollBottom();
      if (!(LM.device && LM.device.mobile)) els.input.focus();
    }
  }

  function stop() {
    code.userStopped = true;
    if (code.controller) code.controller.abort();
  }

  function setGenerating(on) {
    code.generating = on;
    els.term.classList.toggle("generating", on);
    els.hint.textContent = on ? "Esc to stop" : HINT;
    if (code.modelDD) code.modelDD.disable(on);
    els.clear.disabled = on;
    if (code.tray) code.tray.disable(on);
    refreshSend();
  }

  const HINT = "Enter to send · Shift+Enter for newline · / for commands";

  function canSend() {
    return !!(els.input.value.trim() || (code.tray && code.tray.count()));
  }

  function refreshSend() {
    const b = els.send;
    b.classList.toggle("stop", code.generating);
    b.disabled = !code.generating && !canSend();
    b.setAttribute("aria-label", code.generating ? "Stop response" : "Send");
    b.title = code.generating ? "Stop (Esc)" : "Send (Enter)";
  }

  function autosize() {
    /* an empty box stays one row even when the placeholder would wrap */
    els.input.style.height = "";
    if (els.input.value) {
      els.input.style.height = "auto";
      els.input.style.height = Math.min(els.input.scrollHeight, 200) + "px";
    }
  }

  function setInput(v) {
    els.input.value = v;
    autosize();
    refreshSend();
    updateCmds();
    const n = v.length;
    els.input.setSelectionRange(n, n);
  }

  function submit() {
    const text = els.input.value.trim();
    if ((!text && !code.tray.count()) || code.generating) return;
    setInput("");
    send(text);
  }

  /* ---------------- slash-command menu ---------------- */

  let cmdMatches = [];
  let cmdIdx = 0;

  function updateCmds() {
    const v = els.input.value;
    const m = /^\/(\S*)$/.exec(v);
    cmdMatches = m ? COMMANDS.filter(function (c) { return c.cmd.indexOf("/" + m[1].toLowerCase()) === 0; }) : [];
    /* "/model " → offer model names */
    const mm = /^\/model\s+(\S*)$/i.exec(v);
    if (mm) {
      cmdMatches = Object.keys(models()).filter(function (k) {
        return k.indexOf(mm[1].toLowerCase()) === 0;
      }).map(function (k) {
        return { cmd: "/model " + k, args: "", desc: models()[k].name + (k === activeKey() ? " · current" : ""), run: true };
      });
    }
    if (!cmdMatches.length) { els.cmds.hidden = true; els.cmds.innerHTML = ""; return; }
    cmdIdx = Math.min(cmdIdx, cmdMatches.length - 1);
    els.cmds.innerHTML = cmdMatches.map(function (c, i) {
      return '<button type="button" role="option" tabindex="-1" class="term-cmd' + (i === cmdIdx ? " active" : "") +
        '" aria-selected="' + (i === cmdIdx) + '" data-i="' + i + '">' +
        '<span class="term-cmd-name">' + esc(c.cmd) + (c.args ? ' <i>' + esc(c.args) + "</i>" : "") + "</span>" +
        '<span class="term-cmd-desc">' + esc(c.desc) + "</span></button>";
    }).join("");
    els.cmds.hidden = false;
  }

  function pickCmd(i) {
    const c = cmdMatches[i];
    if (!c) return;
    if (c.run || !c.args) {
      setInput("");
      handleCommand(c.cmd);
    } else {
      setInput(c.cmd + " ");
    }
    els.input.focus();
  }

  /* ---------------- init ---------------- */

  function setVisible(v) {
    code.visible = v;
    if (v) {
      renderWelcome();
      if (DESKTOP) LM.agent.refreshInfo().then(function () { if (!code.session.messages.length) renderWelcome(); });
      refreshModel();
      scrollBottom();
      /* phones: no keyboard until the user taps the prompt */
      if (!(LM.device && LM.device.mobile)) setTimeout(function () { els.input.focus(); }, 50);
    }
  }

  function focusInput() { els.input.focus(); }
  code.openFiles = function () { if (code.tray) code.tray.open(); };

  function init() {
    loadAll();   /* first: the model picker below reads the session */
    els = {
      view: document.getElementById("view-code"),
      term: document.querySelector(".term"),
      output: document.getElementById("code-output"),
      input: document.getElementById("code-input"),
      hint: document.getElementById("code-hint"),
      send: document.getElementById("code-send"),
      clear: document.getElementById("code-clear"),
      cmds: document.getElementById("code-cmds"),
      tagline: document.getElementById("code-tagline"),
      modelMount: document.getElementById("code-model"),
      ctx: document.getElementById("code-ctx"),
      mode: document.getElementById("code-mode")
    };
    const brandMark = document.getElementById("code-lumi");
    if (brandMark) brandMark.innerHTML = lumi("lumi-sm");

    code.modelDD = ui.modelPicker(els.modelMount, {
      className: "mp-term",
      direction: "up",
      models: function () {
        return Object.keys(models()).map(function (k) {
          return { value: k, label: models()[k].name, desc: models()[k].desc, cost: LM.plans.costOf(models()[k].id) };
        });
      },
      getModel: activeKey,
      context: function () { return code.contextEstimate(); },
      onModel: function (k) { setModel(k, true); },
      getEffort: function () { return settings().ai.thinking || LM.config.defaults.thinking; },
      onEffort: function (k) { LM.storage.updateSection("ai", { thinking: k }); }
    });

    code.tray = LM.attach.create({
      mount: document.getElementById("code-attach"),
      tray: document.getElementById("code-attach-tray"),
      input: els.input,
      dropZone: document.getElementById("code-term"),
      onChange: function () { refreshSend(); }
    });
    els.output.addEventListener("click", function (e) {
      const b = e.target.closest("[data-att-open]");
      if (!b) return;
      const m = code.session.messages.find(function (x) { return x.id === b.dataset.msg; });
      LM.attach.openViewer(m && (m.attachments || []).find(function (a) { return a.id === b.dataset.attOpen; }));
    });

    rememberPrompts();
    refreshModel();
    if (DESKTOP) LM.agent.refreshInfo().then(function () { if (!code.session.messages.length) renderWelcome(); });
    if (narrow.addEventListener) narrow.addEventListener("change", refreshModel);
    replay();

    els.send.addEventListener("click", function () {
      if (code.generating) stop();
      else submit();
    });

    els.clear.addEventListener("click", function () { handleCommand("/clear"); els.input.focus(); });

    els.input.addEventListener("input", function () {
      code.histIdx = -1;
      cmdIdx = 0;
      autosize();
      refreshSend();
      updateCmds();
    });

    els.cmds.addEventListener("mousedown", function (e) { e.preventDefault(); });
    els.cmds.addEventListener("click", function (e) {
      const b = e.target.closest(".term-cmd");
      if (b) pickCmd(Number(b.dataset.i));
    });

    els.input.addEventListener("blur", function () {
      setTimeout(function () { els.cmds.hidden = true; }, 120);
    });
    els.input.addEventListener("focus", updateCmds);

    els.input.addEventListener("keydown", function (e) {
      if (DESKTOP && e.key === "Tab" && e.shiftKey) {
        e.preventDefault();
        LM.agent.cycleMode();
        refreshMode();
        return;
      }
      const menuOpen = !els.cmds.hidden && cmdMatches.length;
      if (menuOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        const n = cmdMatches.length;
        cmdIdx = (cmdIdx + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
        updateCmds();
        return;
      }
      if (menuOpen && e.key === "Tab") {
        e.preventDefault();
        const c = cmdMatches[cmdIdx];
        setInput(c.cmd + (c.args || /^\/model$/.test(c.cmd) ? " " : ""));
        return;
      }
      if (menuOpen && e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        els.cmds.hidden = true;
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        /* Enter on a partially typed command completes the highlighted one */
        if (menuOpen && els.input.value.trim() !== cmdMatches[cmdIdx].cmd) {
          pickCmd(cmdIdx);
          return;
        }
        submit();
        return;
      }
      /* history recall only when the caret is on the first / last line */
      const v = els.input.value;
      const pos = els.input.selectionStart;
      if (e.key === "ArrowUp" && code.history.length && v.lastIndexOf("\n", pos - 1) === -1 &&
          (code.histIdx >= 0 || !v)) {
        e.preventDefault();
        code.histIdx = code.histIdx < 0
          ? code.history.length - 1
          : Math.max(0, code.histIdx - 1);
        setInput(code.history[code.histIdx]);
      } else if (e.key === "ArrowDown" && code.histIdx >= 0 && v.indexOf("\n", pos) === -1) {
        e.preventDefault();
        const next = Math.min(code.history.length, code.histIdx + 1);
        setInput(next >= code.history.length ? "" : code.history[next]);
        code.histIdx = next >= code.history.length ? -1 : next;
      }
    });

    /* esc interrupts generation while the terminal is visible */
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && code.visible && code.generating && !e.defaultPrevented) {
        e.preventDefault();
        stop();
      }
    });
  }

  code.init = init;
  code.setVisible = setVisible;
  code.focusInput = focusInput;
  code.stop = stop;

  LM.code = code;
})();
