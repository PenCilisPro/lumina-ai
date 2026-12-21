/* Lumina AI — chat area: message rendering, composer, streaming,
   stop generation, regenerate, edit, copy, and the two composer pills
   (model picker popup + thinking popup with slider). */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const ui = LM.ui;

  const chat = {
    conversation: null,
    generating: false,
    controller: null,
    userAborted: false,
    timedOut: false,
    editingMessageId: null,
    modelDD: null,
    skillDD: null,
    thinkPop: null,
    webSearch: false,
    deepThink: false
  };

  let els = {};
  let streamQueued = false;
  let lastStreamRender = 0;

  const ICONS = {
    copy: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
    refresh: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/></svg>',
    resend: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>',
    speak: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>',
    edit: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    sparkle: '<svg class="icon think-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 14l4-4"/><path d="M3.3 19a10 10 0 1 1 17.4 0"/></svg>'
  };

  /* ================= helpers ================= */

  function settings() { return LM.storage.getSettings(); }

  function scrollToBottom(force) {
    if (force || chat._stickBottom) {
      els.messages.scrollTop = els.messages.scrollHeight;
    }
  }

  function currentModelName() {
    if (chat.conversation && chat.conversation.model) return chat.conversation.model;
    return settings().ai.defaultModel || LM.config.defaults.model;
  }

  function currentThinking() {
    return settings().ai.thinking || LM.config.defaults.thinking;
  }

  function currentSkill() {
    return settings().ai.skill || "";
  }

  /* the installed skill that is on, or null (a removed skill counts as none) */
  function activeSkill() {
    return LM.skills ? LM.skills.get(currentSkill()) : null;
  }

  function skillOptions() {
    const opts = [{ value: "", label: "No skill", desc: "Chat without a skill" }];
    (LM.skills ? LM.skills.list() : []).forEach(function (s) {
      opts.push({ value: s.id, label: s.name, desc: s.description });
    });
    return opts;
  }

  function modelOptions() {
    const models = LM.config.models || {};
    const legacy = LM.config.legacyModels || [];
    const showLegacy = !!settings().ai.showLegacyModels;
    const cur = currentModelName();
    /* legacy models only when the setting is on, or the open chat uses one */
    const names = Object.keys(models).filter(function (n) {
      return legacy.indexOf(n) === -1 || showLegacy || n === cur;
    });
    if (!names.length) return [{ value: "", label: "No models configured" }];
    const descs = LM.config.modelDescriptions || {};
    return names.map(function (n) {
      const locked = !!(LM.account && !LM.account.canModel(n));
      return {
        value: n, label: n, desc: descs[n] || "", locked: locked, cost: LM.plans.costOf(models[n]),
        more: (LM.config.moreModels || []).indexOf(n) >= 0 || legacy.indexOf(n) >= 0,
        badge: locked ? LM.plans.PLANS[LM.plans.cheapestFor("model", models[n])].label : ""
      };
    });
  }

  function persist() {
    if (chat.conversation && settings().chat.saveHistory) {
      LM.storage.saveConversation(chat.conversation);
    }
    if (LM.app && LM.app.refreshSidebar) LM.app.refreshSidebar();
  }

  /* ================= rendering ================= */

  function logoSvg(size) {
    return '<svg class="lumina-logo" style="width:' + size + 'px;height:' + size + 'px" viewBox="0 0 48 48" aria-hidden="true" focusable="false">' +
      '<defs><linearGradient id="lumina-g-msg" x1="0%" y1="0%" x2="100%" y2="100%">' +
      '<stop offset="0%" stop-color="#5b8cff"/><stop offset="100%" stop-color="#8b5cf6"/>' +
      "</linearGradient></defs>" +
      '<mask id="lumina-m-msg"><rect width="48" height="48" fill="#fff"/><circle cx="34" cy="14" r="18" fill="#000"/></mask>' +
      '<circle cx="24" cy="26" r="16" fill="url(#lumina-g-msg)" mask="url(#lumina-m-msg)"/></svg>';
  }

  function fmtTime(ts) {
    try {
      return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    } catch (e) { return ""; }
  }

  function actionsHtml(msg) {
    if (msg.role === "assistant") {
      return (
        '<div class="msg-actions">' +
          '<button type="button" class="msg-action" data-action="copy" data-id="' + msg.id + '" aria-label="Copy response" title="Copy">' + ICONS.copy + "</button>" +
          '<button type="button" class="msg-action" data-action="regenerate" data-id="' + msg.id + '" aria-label="Regenerate response" title="Regenerate">' + ICONS.refresh + "</button>" +
          '<button type="button" class="msg-action" data-action="speak" data-id="' + msg.id + '" aria-label="Read aloud" title="Read aloud">' + ICONS.speak + "</button>" +
        "</div>"
      );
    }
    return (
      '<div class="msg-actions">' +
        '<button type="button" class="msg-action" data-action="copy" data-id="' + msg.id + '" aria-label="Copy message" title="Copy">' + ICONS.copy + "</button>" +
        '<button type="button" class="msg-action" data-action="edit" data-id="' + msg.id + '" aria-label="Edit message" title="Edit">' + ICONS.edit + "</button>" +
        '<button type="button" class="msg-action" data-action="resend" data-id="' + msg.id + '" aria-label="Resend message" title="Resend">' + ICONS.resend + "</button>" +
      "</div>"
    );
  }

  function buildMessageEl(msg) {
    const wrap = document.createElement("div");
    wrap.className = "msg msg-" + msg.role;
    wrap.dataset.id = msg.id;

    const avatar = msg.role === "assistant"
      ? '<div class="msg-avatar">' + logoSvg(18) + "</div>"
      : "";

    const showMeta = settings().chat.showTimestamps;
    const metaBits = [];
    if (msg.role === "assistant") metaBits.push("Lumina");
    if (showMeta) metaBits.push('<span class="msg-time">' + fmtTime(msg.createdAt) + "</span>");
    const metaHtml = metaBits.length
      ? '<div class="msg-meta">' + metaBits.join('<span class="meta-dot">·</span>') + "</div>"
      : "";

    wrap.innerHTML =
      '<div class="msg-row">' +
        avatar +
        '<div class="msg-body">' +
          metaHtml +
          '<div class="msg-content"></div>' +
          '<div class="msg-foot"></div>' +
        "</div>" +
      "</div>";

    const content = wrap.querySelector(".msg-content");
    const foot = wrap.querySelector(".msg-foot");

    if (msg.role === "user") {
      if (msg.attachments && msg.attachments.length) {
        content.insertAdjacentHTML("beforeend", attachmentsHtml(msg));
      }
      if (msg.content) {
        const div = document.createElement("div");
        div.className = "user-text";
        div.textContent = msg.content;
        content.appendChild(div);
      }
      foot.innerHTML = actionsHtml(msg);
    } else {
      renderAssistantContent(content, foot, msg);
    }
    return wrap;
  }

  function attachmentsHtml(msg) { return LM.attach.renderInMessage(msg); }

  function openViewer(msgId, attId) {
    const conv = chat.conversation;
    const msg = conv && conv.messages.find(function (m) { return m.id === msgId; });
    LM.attach.openViewer(msg && (msg.attachments || []).find(function (a) { return a.id === attId; }));
  }

  function buildAssistantInner(msg) {
    let html = "";

    if (msg.via) {
      html += '<div class="msg-via">' + ui.escapeHtml(msg.via) + "</div>";
    }
    if (msg.memoryUpdated) {
      html += '<a class="msg-memory" href="settings.html#sec-memory" title="See what Lumina remembers">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a6 6 0 0 0-6 6c0 2.2 1.2 3.6 2.3 4.6.7.7 1.2 1.3 1.2 2.4h5c0-1.1.5-1.7 1.2-2.4C16.8 12.6 18 11.2 18 9a6 6 0 0 0-6-6Zm-2.5 15h5m-4 3h3"/></svg>' +
        ui.escapeHtml(LM.i18n && LM.i18n.t ? LM.i18n.t("Memory updated") : "Memory updated") + "</a>";
    }

    /* deep-thinking block: streamed reasoning, collapsed once the answer starts */
    if (msg.reasoning) {
      const open = msg.streaming && !msg.content ? " open" : "";
      const label = msg.content
        ? "Thought for " + Math.max(1, Math.round((msg.thinkMs || 0) / 1000)) + "s"
        : "Thinking…";
      html +=
        '<details class="think-block"' + open + ">" +
          "<summary>" + ui.escapeHtml(label) + "</summary>" +
          '<div class="think-body">' + ui.escapeHtml(msg.reasoning) + "</div>" +
        "</details>";
    }

    /* tool status chips (web search phases) */
    if (msg.streaming && !msg.content && !msg.reasoning && msg.statusText) {
      html +=
        '<div class="tool-status" role="status">' +
          '<span class="thinking-dot"></span>' + ui.escapeHtml(msg.statusText) +
        "</div>";
    }

    /* generic thinking pulse before anything arrives */
    if (msg.streaming && !msg.content && !msg.reasoning && !msg.statusText) {
      html +=
        '<div class="thinking-status" role="status">' +
          '<span class="thinking-dot"></span> Thinking<span class="dots"><span>.</span><span>.</span><span>.</span></span>' +
          '<span class="thinking-level-note">' +
            ui.escapeHtml(LM.ai.thinkingLabel(currentThinking()) + (chat.deepThink ? " · Deep Think" : "")) +
          "</span>" +
        "</div>";
    }

    if (msg.content) {
      html += LM.markdown.render(msg.content);
    }

    if (msg.stopped && !msg.streaming) {
      html += '<div class="stopped-note">Generation stopped.</div>';
    }

    if (msg.error) {
      html +=
        '<div class="msg-error" role="alert">' +
          "<strong>" + ui.escapeHtml(msg.error.title) + "</strong>" +
          "<p>" + ui.escapeHtml(msg.error.detail) + "</p>" +
          (msg.error.action === "upgrade" ? '<button type="button" class="btn btn-primary msg-error-cta" data-upgrade>See plans</button>' : "") +
          (msg.errorTech && msg.error.action !== "upgrade" ? '<details class="error-details"><summary>Details</summary><pre>' + ui.escapeHtml(msg.errorTech) + "</pre></details>" : "") +
        "</div>";
    }

    return html;
  }

  function renderAssistantContent(contentEl, footEl, msg) {
    contentEl.innerHTML = buildAssistantInner(msg);
    /* the last words of a finished reply still fade in; then forget it */
    if (fades.has(msg.id)) {
      fadeNewText(contentEl, msg);
      if (!msg.streaming) setTimeout(function () { fades.delete(msg.id); }, FADE_MS);
    }
    footEl.innerHTML = msg.streaming ? "" : actionsHtml(msg);
  }

  /* ================= fade-in streaming =================
     Replies fade in as they arrive instead of typing out. The message is
     re-rendered from markdown on every update, so after each render the
     text that arrived in the last FADE_MS is wrapped in spans whose
     animation is offset (negative delay) by how long ago it arrived:
     a word keeps fading smoothly across re-renders rather than
     restarting or popping in.                                         */
  const FADE_MS = 650;
  const fades = new Map(); /* message id -> { last, marks: [{ from, to, t }] } */
  const SKIP_FADE = ".think-block, .msg-via, .msg-memory, .tool-status, .thinking-status, .msg-error, .stopped-note, .katex-mathml";
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");

  function fadeNewText(contentEl, msg) {
    if (reduceMotion && reduceMotion.matches) return;
    const nodes = [];
    const walker = document.createTreeWalker(contentEl, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        return n.parentElement && n.parentElement.closest(SKIP_FADE) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
    });
    let total = 0;
    while (walker.nextNode()) { nodes.push([walker.currentNode, total]); total += walker.currentNode.nodeValue.length; }

    const now = performance.now();
    let st = fades.get(msg.id);
    if (!st) { st = { last: 0, marks: [] }; fades.set(msg.id, st); }
    if (total > st.last) st.marks.push({ from: st.last, to: total, t: now });
    st.last = total;
    st.marks = st.marks.filter(function (m) { return now - m.t < FADE_MS && m.from < total; });
    if (!st.marks.length) return;

    const first = st.marks[0].from;
    nodes.forEach(function (pair) {
      const node = pair[0], start = pair[1], end = start + node.nodeValue.length;
      if (end <= first || !node.nodeValue.trim()) return;
      const text = node.nodeValue;
      const frag = document.createDocumentFragment();
      let pos = start;
      st.marks.forEach(function (m) {
        const a = Math.max(m.from, pos), b = Math.min(m.to, end);
        if (b <= a) return;
        if (a > pos) frag.appendChild(document.createTextNode(text.slice(pos - start, a - start)));
        const span = document.createElement("span");
        span.className = "lm-fade";
        span.style.animationDelay = -Math.round(now - m.t) + "ms";
        span.textContent = text.slice(a - start, b - start);
        frag.appendChild(span);
        pos = b;
      });
      if (pos < end) frag.appendChild(document.createTextNode(text.slice(pos - start)));
      node.parentNode.replaceChild(frag, node);
    });
  }

  function renderAll() {
    if (LM.share) LM.share.refresh();
    els.messages.innerHTML = "";
    const has = chat.conversation && chat.conversation.messages.length > 0;
    const welcomeWasHidden = els.welcome.hidden;
    els.welcome.hidden = !!has;
    els.messages.hidden = !has;
    els.view.classList.toggle("is-empty", !has);
    if (!has) {
      chat._stickBottom = true;
      if (LM.greeting) LM.greeting.play(els.welcomeTitle, welcomeWasHidden);
      return;
    }

    const frag = document.createDocumentFragment();
    chat.conversation.messages.forEach(function (msg) {
      const el = buildMessageEl(msg);
      el.classList.add("is-settled");
      frag.appendChild(el);
    });
    /* opening a chat: the whole log fades in once instead of every bubble */
    els.messages.classList.remove("log-enter");
    void els.messages.offsetWidth;
    els.messages.classList.add("log-enter");
    els.messages.appendChild(frag);
    chat._stickBottom = true;
    scrollToBottom(true);
  }

  function appendMessageEl(msg) {
    els.welcome.hidden = true;
    els.messages.hidden = false;
    els.view.classList.remove("is-empty");
    const el = buildMessageEl(msg);
    els.messages.appendChild(el);
    chat._stickBottom = true;
    scrollToBottom(true);
    return el;
  }

  function findMessageEl(id) {
    return els.messages.querySelector('.msg[data-id="' + id + '"]');
  }

  function refreshMessageEl(msg) {
    const el = findMessageEl(msg.id);
    if (!el) return;
    const fresh = buildMessageEl(msg);
    fresh.classList.add("is-settled"); /* already on screen: no second entrance */
    el.replaceWith(fresh);
  }

  function scheduleStreamRender(msg) {
    if (streamQueued) return;
    streamQueued = true;
    const render = function () {
      streamQueued = false;
      const now = Date.now();
      if (now - lastStreamRender < 80) {
        setTimeout(function () { if (msg.streaming) scheduleStreamRender(msg); }, 90);
        return;
      }
      lastStreamRender = now;
      const el = findMessageEl(msg.id);
      if (!el) return;
      const contentEl = el.querySelector(".msg-content");
      contentEl.innerHTML = buildAssistantInner(msg);
      fadeNewText(contentEl, msg);
      if (chat._stickBottom) scrollToBottom(true);
      if (msg.streaming) scheduleStreamRender(msg);
    };
    requestAnimationFrame(render);
  }

  /* ================= composer controls ================= */

  function refreshSendButton() {
    const btn = els.send;
    if (chat.generating) {
      btn.classList.add("is-stop");
      btn.disabled = false;
      btn.setAttribute("aria-label", "Stop generating");
      btn.title = "Stop generating";
    } else {
      btn.classList.remove("is-stop");
      const hasFiles = chat.tray && chat.tray.count() > 0;
      btn.disabled = (els.input.value.trim() === "" && !hasFiles) || (chat.tray && chat.tray.busy());
      btn.setAttribute("aria-label", "Send message");
      btn.title = "Send message";
    }
  }

  function autoGrow() {
    const ta = els.input;
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 220) + "px";
  }

  function updateModelControls() {
    if (!chat.modelDD) return;
    chat.modelDD.refresh();
    chat.modelDD.disable(chat.generating || !Object.keys(LM.config.models || {}).length);
  }

  function updateThinkingControl() {
    if (chat.modelDD) chat.modelDD.refresh();
    if (!chat.thinkPop) return;
    const skill = activeSkill();
    els.skillCurrent.textContent = skill ? skill.name : "";
    els.skillCurrent.hidden = !skill;
    chat.thinkPop.btn.classList.toggle("has-skill", !!skill);
    chat.thinkPop.btn.setAttribute("aria-label", "Skill: " + (skill ? skill.name : "none"));
    /* the Skill picker opens from the "+" menu; a chosen skill shows as a chip */
    if (els.skillChip) {
      els.skillChip.hidden = !skill;
      els.skillChipLabel.textContent = skill ? skill.name : "";
      els.skillChip.setAttribute("aria-label", skill ? skill.name + " skill is on. Turn off" : "Turn off skill");
      els.skillChip.title = skill ? "Turn off " + skill.name : "";
    }
  }

  function setThinking(level) {
    LM.storage.updateSection("ai", { thinking: level });
    updateThinkingControl();
  }

  function updateSkillControl() {
    if (!els.skillList) return;
    const cur = currentSkill();
    els.skillList.innerHTML = skillOptions().map(function (o) {
      const on = o.value === cur;
      return '<button type="button" class="tool-opt' + (on ? " selected" : "") + '" role="menuitemradio" aria-checked="' + on +
        '" data-skill="' + ui.escapeHtml(o.value) + '"' + (chat.generating ? " disabled" : "") + ">" +
        '<span class="tool-opt-label">' + ui.escapeHtml(o.label) + "</span>" +
        '<span class="tool-opt-desc">' + ui.escapeHtml(o.desc || "") + "</span></button>";
    }).join("") + (LM.skills && LM.skills.list().length ? "" :
      '<p class="tool-empty">No skills installed yet. Install one from a file or a link, then type <b>/</b> and its name to use it.</p>');
    updateThinkingControl();
  }

  function setSkill(key) {
    LM.storage.updateSection("ai", { skill: key });
    updateSkillControl();
  }

  function setModel(name) {
    if (!name) return;
    if (chat.conversation) chat.conversation.model = name;
    LM.storage.updateSection("ai", { defaultModel: name });
  }

  function setGenerating(on) {
    chat.generating = on;
    els.composerArea.classList.toggle("generating", on);
    if (chat.modelDD) chat.modelDD.disable(on || !Object.keys(LM.config.models || {}).length);
    if (chat.thinkPop) chat.thinkPop.disable(on);
    updateSkillControl();
    if (els.searchToggle) els.searchToggle.disabled = on;
    if (els.deepToggle) els.deepToggle.disabled = on;
    if (els.skillChip) els.skillChip.disabled = on;
    if (chat.tray) chat.tray.disable(on);
    refreshSendButton();
    if (LM.share) LM.share.refresh();
  }

  function updateApiNote() {
    const note = els.apiNote;
    if (!LM.api.hasBackend()) {
      note.innerHTML = 'Backend not configured — set <code>backend.chatUrl</code> in js/config.js or in <a href="settings.html">Settings → API</a>.';
      note.classList.add("warn");
    } else {
      note.textContent = "";
      note.classList.remove("warn");
    }
  }

  /* ================= conversation flows ================= */

  function newChat() {
    cancelEdit();
    chat.conversation = null;
    chat.pendingProjectId = null;  /* js/projects.js sets it for "New chat in this project" */
    renderAll();
    updateModelControls();
    els.input.value = "";
    autoGrow();
    refreshSendButton();
    /* phones: don't throw the keyboard up while the drawer slides away */
    if (!(LM.device && LM.device.mobile)) els.input.focus();
    if (LM.app) { LM.app.setActiveConversation(null); LM.app.closeDrawer(); }
    if (LM.projects) LM.projects.refreshChip();
  }

  function openConversation(id) {
    if (chat.generating) stopGeneration();
    const conv = LM.storage.getConversation(id);
    if (!conv) return;
    cancelEdit();
    chat.conversation = conv;
    renderAll();
    updateModelControls();
    if (LM.app) { LM.app.setActiveConversation(id); LM.app.closeDrawer(); }
    if (LM.projects) LM.projects.refreshChip();
  }

  function ensureConversation() {
    if (chat.conversation) return chat.conversation;
    chat.conversation = {
      id: ui.uid(),
      title: "New Chat",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      model: currentModelName(),
      messages: [],
      pinned: false
    };
    if (chat.pendingProjectId && LM.projects && LM.projects.get(chat.pendingProjectId)) {
      chat.conversation.projectId = chat.pendingProjectId;
    }
    chat.pendingProjectId = null;
    return chat.conversation;
  }

  async function handleSend() {
    if (chat.generating) { stopGeneration(); return; }
    let text = els.input.value.trim();
    /* "/skill-name your message": turn that skill on, send the rest */
    const cmd = /^\/([a-z0-9:-]+)(?:\s+([\s\S]*))?$/i.exec(text);
    const named = cmd && LM.skills ? LM.skills.get(cmd[1].toLowerCase()) : null;
    if (named) {
      setSkill(named.id);
      text = (cmd[2] || "").trim();
      els.input.value = text;
      closeSlash();
      if (!text && !chat.tray.count()) { autoGrow(); refreshSendButton(); return; }
    } else if (cmd && LM.plugins) {
      /* "/plugin:command args": a plugin's saved prompt, sent as you see it */
      const exp = LM.plugins.expand(text);
      if (exp) { text = exp.trim(); closeSlash(); }
    }
    if (chat.tray.busy()) { ui.toast("Still reading your files — one moment.", "warn"); return; }
    if (!text && !chat.tray.count()) return;
    if (LM.account && !LM.account.canModel(currentModelName())) {
      chat.modelDD.setOpen(true);
      return;
    }

    if (chat.editingMessageId) { applyEdit(text); return; }

    const conv = ensureConversation();
    const attachments = await chat.tray.take();
    const userMsg = { id: ui.uid(), role: "user", content: text, createdAt: Date.now() };
    if (attachments.length) userMsg.attachments = attachments;
    conv.messages.push(userMsg);

    if (settings().chat.autoName && (conv.messages.length === 1 || conv.title === "New Chat")) {
      conv.title = LM.markdown.titleFrom(text || attachments[0].name, 48);
    }
    persist();
    appendMessageEl(userMsg);
    els.input.value = "";
    autoGrow();
    refreshSendButton();
    await runAssistant();
  }

  async function runAssistant() {
    const conv = chat.conversation;
    if (!conv) return;
    const aiMsg = { id: ui.uid(), role: "assistant", content: "", createdAt: Date.now(), streaming: true };
    conv.messages.push(aiMsg);
    const el = appendMessageEl(aiMsg);
    setGenerating(true);

    chat.userAborted = false;
    chat.timedOut = false;
    chat.controller = new AbortController();
    const timeoutId = setTimeout(function () {
      chat.timedOut = true;
      chat.controller.abort();
    }, LM.config.requestTimeout);

    chat._stickBottom = true;
    try {
      const payload = await LM.ai.buildPayload(conv, settings());
      aiMsg.via = describeReaders(payload);
      if (aiMsg.via) scheduleStreamRender(aiMsg);
      await LM.ai.stream({
        messages: payload,
        model: LM.ai.resolveModelId(conv.model || currentModelName()),
        thinking: currentThinking(),
        temperature: settings().ai.temperature,
        maxTokens: LM.config.maxTokens,
        stream: !!settings().ai.streaming,
        web_search: !!chat.webSearch,
        deep_think: !!chat.deepThink,
        /* Settings → Connectors: only sent while something is connected */
        connectors: (function () { try { return localStorage.getItem("lumina.connectors.v1") === "1"; } catch (e) { return false; } })(),
        /* Settings → Memory: the server checks whether it's on for this account */
        memory: true,
        signal: chat.controller.signal,
        onDelta: function (t) {
          if (!aiMsg.content && aiMsg.reasoning) {
            aiMsg.thinkMs = Date.now() - (aiMsg.thinkStart || aiMsg.createdAt);
          }
          aiMsg.content += t;
          aiMsg.statusText = null;
          scheduleStreamRender(aiMsg);
          if (chat.onVoiceDelta) chat.onVoiceDelta(t);
        },
        onReason: function (t) {
          if (!aiMsg.reasoning) aiMsg.thinkStart = Date.now();
          aiMsg.reasoning = (aiMsg.reasoning || "") + t;
          scheduleStreamRender(aiMsg);
        },
        onStatus: function (s, raw) {
          if (s === "searching_web") aiMsg.statusText = "Searching the web…";
          else if (s === "connectors") aiMsg.statusText = "Checking your connectors…";
          else if (s === "tool") {
            aiMsg.statusText = "Using " + String((raw && raw.tool) || "a connector").slice(0, 80) + "…";
            aiMsg.tools = (aiMsg.tools || []).concat(String((raw && raw.tool) || "")).slice(-20);
          }
          else if (s === "tools_done" && aiMsg.tools && aiMsg.tools.length) {
            const used = aiMsg.tools.filter(function (t, i, a) { return t && a.indexOf(t) === i; });
            aiMsg.via = (aiMsg.via ? aiMsg.via + " · " : "") + "Used " + used.slice(0, 4).join(", ") + (used.length > 4 ? " and " + (used.length - 4) + " more" : "");
            aiMsg.statusText = null;
          }
          else if (s === "upstream_error") aiMsg.upstreamError = true;
          else if (s === "memory_updated") aiMsg.memoryUpdated = true;
          else aiMsg.statusText = null;
          scheduleStreamRender(aiMsg);
        }
      });
      aiMsg.streaming = false;
      if (LM.account) LM.account.noteMessage(LM.ai.resolveModelId(conv.model || currentModelName()), !!aiMsg.content);
      if (!aiMsg.content && aiMsg.upstreamError && !aiMsg.error) {
        aiMsg.error = {
          title: "The backend reported an error mid-request.",
          detail: "The AI provider failed while streaming. Try again — you can also regenerate this response."
        };
        aiMsg.errorTech = "Backend sent lumina_status=upstream_error (upstream HTTP failure after streaming started).";
      } else if (!aiMsg.content) {
        aiMsg.error = { title: "Empty response", detail: "The model returned an empty response. Try again or switch models." };
        aiMsg.errorTech = "Backend stream ended without any text deltas.";
      }
    } catch (err) {
      aiMsg.streaming = false;
      if (err.name === "AbortError" && chat.userAborted && !chat.timedOut) {
        aiMsg.stopped = true;
        if (!aiMsg.content) {
          aiMsg.error = { title: "Generation stopped", detail: "You stopped this response before any text was generated." };
        }
      } else {
        const d = err.luminaDescribe || LM.ai.describeError(err);
        aiMsg.error = d.friendly;
        aiMsg.errorTech = d.tech;
      }
    } finally {
      clearTimeout(timeoutId);
      chat.controller = null;
      if (aiMsg.reasoning && !aiMsg.thinkMs) {
        aiMsg.thinkMs = Date.now() - (aiMsg.thinkStart || aiMsg.createdAt);
      }
      aiMsg.statusText = null;
      setGenerating(false);
      refreshMessageEl(aiMsg);
      conv.updatedAt = Date.now();
      persist();
      scrollToBottom();
    }
  }

  function describeReaders(payload) {
    const msgs = chat.conversation.messages;
    let lastUser = null;
    for (let i = msgs.length - 1; i >= 0; i--) { if (msgs[i].role === "user") { lastUser = msgs[i]; break; } }
    return LM.attach.describeReaders(lastUser, payload);
  }

  function stopGeneration() {
    if (chat.controller) {
      chat.userAborted = true;
      chat.controller.abort();
    }
  }

  function regenerate(messageId) {
    if (chat.generating) { ui.toast("Stop the current response first.", "warn"); return; }
    const conv = chat.conversation;
    if (!conv) return;
    const idx = conv.messages.findIndex(function (m) { return m.id === messageId; });
    if (idx < 0) return;
    conv.messages = conv.messages.slice(0, idx);
    renderAll();
    persist();
    runAssistant();
  }

  /* send the same message again: everything after it is replaced */
  function resend(messageId) {
    if (chat.generating) { ui.toast("Stop the current response first.", "warn"); return; }
    const conv = chat.conversation;
    if (!conv) return;
    const idx = conv.messages.findIndex(function (m) { return m.id === messageId; });
    if (idx < 0 || conv.messages[idx].role !== "user") return;
    cancelEdit();
    conv.messages = conv.messages.slice(0, idx + 1);
    renderAll();
    persist();
    runAssistant();
  }

  function startEdit(messageId) {
    if (chat.generating) { ui.toast("Stop the current response first.", "warn"); return; }
    const conv = chat.conversation;
    if (!conv) return;
    const msg = conv.messages.find(function (m) { return m.id === messageId; });
    if (!msg || msg.role !== "user") return;
    chat.editingMessageId = messageId;
    els.editBanner.hidden = false;
    els.input.value = msg.content;
    autoGrow();
    refreshSendButton();
    els.input.focus();
    els.input.setSelectionRange(msg.content.length, msg.content.length);
  }

  function applyEdit(newText) {
    const conv = chat.conversation;
    if (!conv) return;
    const idx = conv.messages.findIndex(function (m) { return m.id === chat.editingMessageId; });
    if (idx < 0) { cancelEdit(); return; }
    const original = conv.messages[idx];
    conv.messages = conv.messages.slice(0, idx);
    cancelEdit();
    const userMsg = { id: ui.uid(), role: "user", content: newText, createdAt: Date.now() };
    if (original.attachments) userMsg.attachments = original.attachments;
    if (!newText && !userMsg.attachments) return;
    conv.messages.push(userMsg);
    persist();
    appendMessageEl(userMsg);
    els.input.value = "";
    autoGrow();
    refreshSendButton();
    runAssistant();
  }

  function cancelEdit() {
    chat.editingMessageId = null;
    if (els.editBanner) els.editBanner.hidden = true;
  }

  /* ================= event wiring ================= */

  function onMessagesClick(e) {
    if (e.target.closest("[data-upgrade]")) { LM.account.upgrade(); return; }
    const codeBtn = e.target.closest("[data-code-copy]");
    if (codeBtn) {
      const block = codeBtn.closest(".code-block");
      const codeEl = block && block.querySelector("code");
      const text = codeEl ? codeEl.textContent : "";
      ui.copyText(text).then(function (ok) {
        codeBtn.textContent = ok ? "Copied ✓" : "Failed";
        codeBtn.classList.toggle("ok", ok);
        setTimeout(function () { codeBtn.textContent = "Copy"; codeBtn.classList.remove("ok"); }, 1600);
      });
      return;
    }
    const attBtn = e.target.closest("[data-att-open]");
    if (attBtn) { openViewer(attBtn.dataset.msg, attBtn.dataset.attOpen); return; }
    const actionBtn = e.target.closest(".msg-action");
    if (!actionBtn) return;
    const id = actionBtn.dataset.id;
    const action = actionBtn.dataset.action;
    const conv = chat.conversation;
    const msg = conv && conv.messages.find(function (m) { return m.id === id; });
    if (!msg) return;

    if (action === "copy") {
      ui.copyText(msg.content).then(function (ok) {
        ui.toast(ok ? "Copied to clipboard." : "Copy failed.", ok ? "ok" : "error");
      });
    } else if (action === "regenerate") {
      regenerate(id);
    } else if (action === "edit") {
      startEdit(id);
    } else if (action === "resend") {
      resend(id);
    } else if (action === "speak") {
      ui.speak(msg.content, actionBtn);
    }
  }

  /* ---------------- "/" menu: type / then a skill's name ---------------- */

  const slash = { el: null, items: [], idx: 0 };

  function closeSlash() {
    if (slash.el) slash.el.hidden = true;
    slash.items = [];
  }

  function paintSlash() {
    if (!slash.el) return;
    Array.prototype.forEach.call(slash.el.querySelectorAll(".slash-item"), function (b, i) {
      b.classList.toggle("on", i === slash.idx);
      b.setAttribute("aria-selected", i === slash.idx ? "true" : "false");
      if (i === slash.idx && b.scrollIntoView) b.scrollIntoView({ block: "nearest" });
    });
  }

  /* only while the whole message so far is "/" plus a few letters */
  function updateSlash() {
    if (!slash.el || !LM.skills) return;
    const m = /^\/([^\s/]*)$/.exec(els.input.value);
    if (!m || chat.generating || chat.editingMessageId) { closeSlash(); return; }
    const q = m[1].toLowerCase();
    const all = LM.skills.list();
    const skillItems = all.filter(function (s) {
      return !q || s.id.indexOf(q) === 0 || s.name.toLowerCase().indexOf(q) >= 0;
    });
    /* plugin commands (desktop app) come first: "/plugin:command" */
    const cmdItems = LM.plugins ? LM.plugins.commands().filter(function (c) {
      return !q || c.cmd.slice(1).indexOf(q) === 0 || c.name.indexOf(q) === 0;
    }).map(function (c) { return { cmd: c.cmd, description: c.description, argumentHint: c.argumentHint }; }) : [];
    slash.items = cmdItems.concat(skillItems);
    slash.idx = Math.min(slash.idx, Math.max(0, slash.items.length - 1));
    const esc = ui.escapeHtml;
    let html = "";
    if (cmdItems.length) {
      html += '<p class="slash-head">Plugin commands</p>' + cmdItems.map(function (c, i) {
        return '<button type="button" class="slash-item" role="option" data-i="' + i + '">' +
          '<span class="slash-name" data-no-i18n>' + esc(c.cmd) + (c.argumentHint ? " <i>" + esc(c.argumentHint) + "</i>" : "") + "</span>" +
          '<span class="slash-desc">' + esc(c.description) + "</span></button>";
      }).join("");
    }
    html += '<p class="slash-head">Skills</p>';
    if (skillItems.length) {
      html += skillItems.map(function (s, i) {
        return '<button type="button" class="slash-item" role="option" data-i="' + (i + cmdItems.length) + '">' +
          '<span class="slash-name">/' + esc(s.id) + "</span>" +
          '<span class="slash-desc">' + esc(s.description || s.name) + "</span></button>";
      }).join("");
    } else {
      html += '<p class="slash-empty">' + (all.length ? "No skill matches “/" + esc(q) + "”." : "No skills installed yet.") + "</p>";
    }
    html += '<a class="slash-more" href="settings.html#sec-skills">Install or manage skills…</a>';
    slash.el.innerHTML = html;
    slash.el.hidden = false;
    paintSlash();
  }

  function pickSlash(i) {
    const s = slash.items[i];
    if (!s) return;
    if (s.cmd) {
      /* a plugin command: leave it in the box for its arguments */
      els.input.value = s.cmd + " ";
      autoGrow();
      refreshSendButton();
      closeSlash();
      els.input.focus();
      return;
    }
    setSkill(s.id);
    els.input.value = "";
    autoGrow();
    refreshSendButton();
    closeSlash();
    els.input.focus();
  }

  function onInputKeydown(e) {
    if (slash.el && !slash.el.hidden) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (slash.items.length) {
          e.preventDefault();
          slash.idx = (slash.idx + (e.key === "ArrowDown" ? 1 : -1) + slash.items.length) % slash.items.length;
          paintSlash();
        }
        return;
      }
      if ((e.key === "Enter" && !e.shiftKey && !e.isComposing) || e.key === "Tab") {
        if (slash.items.length) { e.preventDefault(); pickSlash(slash.idx); return; }
      }
      if (e.key === "Escape") { e.preventDefault(); closeSlash(); return; }
    }
    const enterToSend = settings().general.enterToSend;
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      if (enterToSend) { e.preventDefault(); handleSend(); }
      else if (e.ctrlKey || e.metaKey) { e.preventDefault(); handleSend(); }
    }
  }

  function init() {
    els = {
      messages: document.getElementById("messages"),
      view: document.getElementById("view-chat"),
      welcome: document.getElementById("welcome"),
      welcomeTitle: document.querySelector("#welcome .welcome-title"),
      composerArea: document.getElementById("composer-area"),
      input: document.getElementById("composer-input"),
      send: document.getElementById("composer-send"),
      modelMount: document.getElementById("model-dd"),
      thinkMount: document.getElementById("thinking-dd"),
      searchToggle: document.getElementById("websearch-toggle"),
      deepToggle: document.getElementById("deepthink-toggle"),
      skillChip: document.getElementById("skill-chip"),
      skillChipLabel: document.getElementById("skill-chip-label"),
      editBanner: document.getElementById("edit-banner"),
      editCancel: document.getElementById("edit-cancel"),
      apiNote: document.getElementById("api-note")
    };

    /* model + effort picker (top bar) */
    chat.modelDD = ui.modelPicker(els.modelMount, {
      className: "mp-composer",
      direction: "up",
      models: modelOptions,
      short: function (l) { return l.replace(/^Lumina\s+/, ""); },
      context: function () { return chat.contextEstimate(); },
      getModel: function () { return currentModelName() || modelOptions()[0].value; },
      onModel: function (v) { setModel(v); },
      onLocked: function (v) {
        LM.account.upgrade(v + " is included with " +
          LM.plans.PLANS[LM.plans.cheapestFor("model", LM.config.models[v])].label + " and above.");
      },
      getEffort: currentThinking,
      onEffort: setThinking
    });

    /* skill menu (composer pill) */
    chat.thinkPop = ui.popover(els.thinkMount, {
      className: "think-pill",
      direction: "up",
      ariaLabel: "Skill",
      buttonHtml: '<svg class="icon think-icon" aria-hidden="true"><use href="#i-layers"/></svg>' +
        '<span class="pill-label">Skill <b id="skill-current" aria-live="polite" hidden></b></span>',
      panelHtml:
        '<div class="think-panel">' +
          '<p class="tool-head">Skill</p>' +
          '<div class="tool-skills" role="menu" aria-label="Skill"></div>' +
          '<a class="tool-link" href="settings.html?market=skills#sec-marketplace">Find skills in the marketplace…</a>' +
        "</div>"
    });
    els.skillCurrent = chat.thinkPop.btn.querySelector("#skill-current");
    els.skillList = chat.thinkPop.panel.querySelector(".tool-skills");
    els.skillList.addEventListener("click", function (e) {
      const b = e.target.closest("[data-skill]");
      if (b && !chat.generating) {
        setSkill(b.dataset.skill);
        chat.thinkPop.setOpen(false);
        els.input.focus();
      }
    });

    /* Web search and Deep Think are switched on from the "+" menu; while
       on, each shows as a pill in the composer (click it to switch off) */
    function syncToolPills() {
      els.searchToggle.hidden = !chat.webSearch;
      els.searchToggle.classList.toggle("active", chat.webSearch);
      els.searchToggle.setAttribute("aria-pressed", chat.webSearch ? "true" : "false");
      els.deepToggle.hidden = !chat.deepThink;
      els.deepToggle.classList.toggle("active", chat.deepThink);
      els.deepToggle.setAttribute("aria-pressed", chat.deepThink ? "true" : "false");
    }
    function toggleSearch() { chat.webSearch = !chat.webSearch; syncToolPills(); }
    function toggleDeep() { chat.deepThink = !chat.deepThink; syncToolPills(); }
    els.skillChip.addEventListener("click", function () { if (!chat.generating) { setSkill(""); els.input.focus(); } });
    els.searchToggle.addEventListener("click", toggleSearch);
    els.deepToggle.addEventListener("click", toggleDeep);
    syncToolPills();

    chat.tray = LM.attach.create({
      mount: document.getElementById("chat-attach"),
      tray: document.getElementById("attach-tray"),
      input: els.input,
      dropZone: document.getElementById("view-chat"),
      onChange: refreshSendButton,
      extras: [
        { id: "search", label: "Search the web", desc: "Up-to-date answers with sources",
          icon: '<svg class="icon"><use href="#i-globe"/></svg>', active: function () { return chat.webSearch; }, toggle: toggleSearch },
        { id: "deep", label: "Deep Think", desc: "Slower, more thorough reasoning",
          icon: '<svg class="icon"><use href="#i-bulb"/></svg>', active: function () { return chat.deepThink; }, toggle: toggleDeep },
        { id: "skill", label: "Use a skill",
          desc: function () { const k = activeSkill(); return k ? "On: " + k.name : "Type / to pick one, or install more"; },
          icon: '<svg class="icon"><use href="#i-layers"/></svg>',
          open: function () { if (!chat.generating) chat.thinkPop.setOpen(true); } }
      ]
    });
    document.querySelectorAll("[data-attach-prompt]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        els.input.value = btn.dataset.attachPrompt;
        autoGrow();
        chat.tray.open();
      });
    });

    /* the "/" skill menu sits just above the message box */
    slash.el = document.createElement("div");
    slash.el.className = "slash-menu";
    slash.el.setAttribute("role", "listbox");
    slash.el.setAttribute("aria-label", "Skills");
    slash.el.hidden = true;
    els.composerArea.appendChild(slash.el);
    slash.el.addEventListener("mousedown", function (e) {
      const b = e.target.closest(".slash-item");
      if (b) { e.preventDefault(); pickSlash(parseInt(b.dataset.i, 10)); }
      else e.preventDefault();   /* keep focus in the box so the link below still gets its click */
    });
    els.input.addEventListener("blur", function () { setTimeout(closeSlash, 120); });
    if (LM.skills) LM.skills.onChange(function () { updateSkillControl(); updateSlash(); });

    els.input.addEventListener("input", function () { autoGrow(); refreshSendButton(); slash.idx = 0; updateSlash(); });
    els.input.addEventListener("keydown", onInputKeydown);
    els.send.addEventListener("click", handleSend);
    els.messages.addEventListener("click", onMessagesClick);
    els.editCancel.addEventListener("click", function () {
      cancelEdit();
      els.input.value = "";
      autoGrow();
      refreshSendButton();
    });

    document.querySelectorAll(".suggestion").forEach(function (btn) {
      btn.addEventListener("click", function () {
        els.input.value = btn.dataset.prompt || "";
        autoGrow();
        refreshSendButton();
        els.input.focus();
      });
    });

    /* plan known: a model the plan doesn't include falls back to the first one it does */
    document.addEventListener("lumina:plan", function () {
      if (!LM.account.canModel(currentModelName())) {
        const ok = modelOptions().find(function (o) { return !o.locked; });
        if (ok) setModel(ok.value);
      }
      updateModelControls();
    });

    updateModelControls();
    updateThinkingControl();
    updateSkillControl();
    updateApiNote();
    refreshSendButton();
    renderAll();
  }

  chat.contextEstimate = function () {
    const n = LM.connectors && LM.connectors.active() && LM.connectors.list ? LM.connectors.list().length : 0;
    const modelId = (LM.config.models || {})[currentModelName()];
    const opts = {};
    if (n) opts.connectors = n;
    /* a project's instructions and files are part of every request */
    const proj = LM.projects ? LM.projects.sentChars(chat.conversation, modelId) : 0;
    if (proj) opts.systemChars = proj;
    return LM.context.estimate(chat.conversation ? chat.conversation.messages : [], modelId,
      Object.keys(opts).length ? opts : null);
  };
  chat.openFiles = function () { if (chat.tray) chat.tray.open(); };
  /* voice chat (js/voice.js): send one spoken turn like a typed message and
     resolve with Lumina's reply, or null if nothing was sent */
  chat.onVoiceDelta = null;
  chat.sendText = async function (text) {
    if (chat.generating || chat.editingMessageId || !els.input) return null;
    const conv = chat.conversation;
    const before = conv ? conv.messages.length : 0;
    els.input.value = text;
    await handleSend();
    const after = chat.conversation;
    if (!after || after.messages.length <= before) return null;
    const last = after.messages[after.messages.length - 1];
    return last && last.role === "assistant" ? last : null;
  };
  chat.init = init;
  chat.newChat = newChat;
  chat.openConversation = openConversation;
  chat.stopGeneration = stopGeneration;
  chat.updateApiNote = updateApiNote;
  chat.isActive = function (id) { return !!(chat.conversation && chat.conversation.id === id); };

  LM.chat = chat;
})();
