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
  let typedAt = 0;        /* the last change to the message box */
  let packing = Promise.resolve(), packs = 0; /* files being saved, so messages keep the order you sent them */

  const ICONS = {
    copy: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
    refresh: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/></svg>',
    resend: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>',
    speak: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>',
    edit: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    stop: '<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>',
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
    if (msg.compact) {                 /* /compact: older messages end here for the model */
      wrap.className = "msg msg-mark";
      wrap.dataset.id = msg.id;
      wrap.innerHTML = LM.sidepane.markHtml(msg);
      return wrap;
    }
    wrap.className = "msg msg-" + msg.role + (msg.voice ? " by-voice" : "");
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
          '<div class="msg-jobs"></div>' +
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
      drawJobs(wrap, msg);
    }
    return wrap;
  }

  /* the questions before a job and the checklist of a long one (js/jobs-ui.js),
     under the text. Left alone while nothing in them changes, so an answer
     being typed and the turning step aren't disturbed by every new word. */
  function jobsOf(msg) { return LM.jobsUI.read(msg, chat.conversation && chat.conversation.messages); }
  function drawJobs(el, msg) {
    const box = el.querySelector(".msg-jobs");
    if (!box) return;
    const list = (chat.conversation && chat.conversation.messages) || [];
    const html = msg.voice ? "" : LM.jobsUI.cards(msg.id, jobsOf(msg), { live: !!msg.streaming, last: list[list.length - 1] === msg && !msg.pending });
    if (box.luminaHtml === html) return;
    box.luminaHtml = html;
    box.innerHTML = html;
  }
  /* something was said after it: its questions are answered, its list is history */
  function settleJobs(before) {
    const list = chat.conversation ? chat.conversation.messages : [];
    const msg = list.slice(0, before).reverse().find(function (m) { return m.role === "assistant"; });
    const el = msg && findMessageEl(msg.id);
    if (el) drawJobs(el, msg);
  }

  function attachmentsHtml(msg) { return LM.attach.renderInMessage(msg); }

  function openViewer(msgId, attId) {
    const conv = chat.conversation;
    const msg = conv && conv.messages.find(function (m) { return m.id === msgId; });
    LM.attach.openViewer(msg && (msg.attachments || []).find(function (a) { return a.id === attId; }));
  }

  /* messages are left alone by js/i18n.js, so Lumina's own notes in them are translated here */
  function tr(s) { return ui.escapeHtml(LM.i18n && LM.i18n.t ? LM.i18n.t(s) : s); }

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

    /* waiting for a connection, here or on the device it was written on */
    if (msg.pending === "queued" && !msg.streaming) {
      const mine = !!R.box.get(msg.replyId);
      html += '<div class="reply-wait msg-queued" role="status"><span>' + tr(mine
        ? (R.offline() ? "No connection. This sends by itself when you're back online." : "Waiting to send. Lumina keeps trying by itself.")
        : "Waiting to be sent from your other device.") + "</span>" +
        (mine ? '<button type="button" class="msg-wait-btn" data-action="cancel-queued" data-id="' + msg.id + '">' + tr("Don't send") + "</button>" : "") + "</div>";
    } else if (msg.pending === "sent" && !msg.streaming) {
      html += '<div class="thinking-status" role="status"><span class="thinking-dot"></span> ' + tr("Getting this reply…") + "</div>";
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
      /* a spoken reply may end in to-do markers (js/voice.js): they're never shown */
      html += LM.markdown.render(msg.voice && LM.botCore ? LM.botCore.visible(msg.content) : jobsOf(msg).text, { streaming: !!msg.streaming });
    }
    if (msg.notes && msg.notes.length) {
      html += '<div class="msg-tasks" data-no-i18n>' + msg.notes.map(function (n) {
        return '<span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
          (n.kind === "done" ? "M20 6 9 17l-5-5" : "M12 5v14M5 12h14") + '"/></svg>' + ui.escapeHtml(n.text) + "</span>";
      }).join("") + "</div>";
    }

    if (msg.streaming && msg.connectionLost) {
      html += '<div class="reply-wait" role="status"><span>' + tr(R.offline()
        ? "No connection. Lumina is still writing this and it'll be here when you're back."
        : "Lumina is still writing this. You can close the app.") + "</span></div>";
    }
    if (msg.cut && !msg.streaming) {
      html += '<div class="stopped-note">' + tr("This reply was cut short.") + "</div>";
    }
    if (msg.stopped && !msg.streaming) {
      html += '<div class="stopped-note">Generation stopped.</div>';
    }

    if (msg.error) {
      html +=
        '<div class="msg-error" role="alert">' +
          "<strong>" + tr(msg.error.title) + "</strong>" +
          "<p>" + tr(msg.error.detail) + "</p>" +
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
    footEl.innerHTML = msg.streaming
      ? '<button type="button" class="msg-stop" data-action="stop">' + ICONS.stop + "<span>" + tr("Stop") + "</span></button>"
      : msg.pending ? "" : actionsHtml(msg);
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
  const SKIP_FADE = ".think-block, .msg-via, .msg-memory, .tool-status, .thinking-status, .msg-error, .stopped-note, .reply-wait, .math, .study";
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
    if (chat.ring) chat.ring.paint();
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
    if (compacting && isOpen(compacting.conv)) showCompacting();
    chat._stickBottom = true;
    scrollToBottom(true);
  }

  function appendMessageEl(msg) {
    els.welcome.hidden = true;
    els.messages.hidden = false;
    els.view.classList.remove("is-empty");
    const el = buildMessageEl(msg);
    els.messages.appendChild(el);
    settleJobs(chat.conversation ? chat.conversation.messages.indexOf(msg) : 0);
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
      /* nothing new since the last look: leave the page alone, so scrolling
         and typing stay smooth while the model thinks */
      const now2 = [(msg.content || "").length, (msg.reasoning || "").length, msg.statusText || "", msg.via || "",
        !!msg.memoryUpdated, !!msg.connectionLost, !!msg.streaming, R.offline()].join("|");
      if (el.luminaDrawn !== now2) {
        el.luminaDrawn = now2;
        const contentEl = el.querySelector(".msg-content");
        contentEl.innerHTML = buildAssistantInner(msg);
        fadeNewText(contentEl, msg);
        drawJobs(el, msg);
        if (chat._stickBottom) scrollToBottom(true);
      }
      if (msg.streaming) scheduleStreamRender(msg);
    };
    requestAnimationFrame(render);
  }

  /* ================= composer controls ================= */

  /* The round button always sends, also while a reply is being written
     (Stop is on the reply itself). */
  function refreshSendButton() {
    const btn = els.send;
    const hasFiles = chat.tray && chat.tray.count() > 0;
    btn.disabled = (els.input.value.trim() === "" && !hasFiles) || (chat.tray && chat.tray.busy());
    btn.setAttribute("aria-label", "Send message");
    btn.title = chat.generating ? "Send (answered next)" : "Send message";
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
        '" data-skill="' + ui.escapeHtml(o.value) + '">' +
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
    refreshSendButton();
    if (LM.share) LM.share.refresh();
  }

  function updateApiNote() {
    const note = els.apiNote;
    if (!LM.api.hasBackend()) {
      note.innerHTML = 'Backend not configured — set <code>backend.chatUrl</code> in js/config.js or in <a href="settings.html">Settings → API</a>.';
      note.classList.add("warn");
    } else {
      note.textContent = R.offline() ? "You're offline. You can read your chats, and messages send when you're back." : "";
      note.classList.remove("warn");
    }
  }

  /* ================= conversation flows ================= */

  function newChat() {
    cancelEdit();
    chat.conversation = null;
    chat.pendingProjectId = null;  /* js/projects.js sets it for "New chat in this project" */
    renderAll();
    syncComposer();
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
    const conv = LM.storage.getConversation(id);
    if (!conv) return;
    cancelEdit();
    chat.conversation = conv;
    fresh.delete(id);
    renderAll();
    syncComposer();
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

  /* Your message shows at once and the box is free for the next one. The
     reply starts when you've stopped sending and answers everything; what
     you send while one is being written is answered right after it.
     `now`: don't wait (voice chat), and resolve when the reply has ended. */
  /* a tap on the questions or the checklist, sent as a message of yours.
     jobs: what "Keep going" still has to do */
  function sendJob(text, jobs) {
    if (chat.generating) { ui.toast("Stop the current response first.", "warn"); return; }
    if (LM.account && !LM.account.canModel(currentModelName())) { chat.modelDD.setOpen(true); return; }
    const conv = chat.conversation;
    if (!conv) return;
    cancelEdit();
    const msg = { id: ui.uid(), role: "user", content: text, createdAt: Date.now() };
    if (jobs) msg.jobs = jobs;
    prune(conv);
    conv.messages.push(msg);
    persist();
    appendMessageEl(msg);
    runAssistant(conv);
  }

  function handleSend(now) {
    let text = els.input.value.trim();
    /* "/skill-name your message": turn that skill on, send the rest */
    const cmd = /^\/([a-z0-9:-]+)(?:\s+([\s\S]*))?$/i.exec(text);
    const named = cmd && LM.skills ? LM.skills.get(cmd[1].toLowerCase()) : null;
    if (named) {
      setSkill(named.id);
      text = (cmd[2] || "").trim();
      els.input.value = text;
      closeSlash();
      if (!text && !chat.tray.count()) { autoGrow(); refreshSendButton(); return Promise.resolve(); }
    } else if (cmd && LM.plugins) {
      /* "/plugin:command args": a plugin's saved prompt, sent as you see it */
      const exp = LM.plugins.expand(text);
      if (exp) { text = exp.trim(); closeSlash(); }
    }
    if (chat.tray.busy()) { ui.toast("Still reading your files — one moment.", "warn"); return Promise.resolve(); }
    if (!text && !chat.tray.count()) return Promise.resolve();
    const short = /^\/compact(?:\s+([\s\S]*))?$/i.exec(text);
    if (short && !named && !chat.speaking && !chat.tray.count()) {
      closeSlash();
      cancelEdit();
      els.input.value = "";
      autoGrow();
      refreshSendButton();
      return compactChat((short[1] || "").trim());
    }
    if (LM.account && !LM.account.canModel(currentModelName())) {
      chat.modelDD.setOpen(true);
      return Promise.resolve();
    }

    if (chat.editingMessageId) { applyEdit(text); return Promise.resolve(); }

    const conv = ensureConversation();
    const userMsg = { id: ui.uid(), role: "user", content: text, createdAt: Date.now() };
    if (chat.speaking) userMsg.voice = true;
    const files = chat.tray.count() ? chat.tray.take() : null;
    els.input.value = "";
    autoGrow();
    refreshSendButton();

    const put = function (attachments) {
      if (attachments && attachments.length) userMsg.attachments = attachments;
      if (!userMsg.content && !userMsg.attachments) return Promise.resolve();
      prune(conv);          /* a message still waiting to go out: one reply answers both */
      conv.messages.push(userMsg);
      if (settings().chat.autoName && (conv.messages.length === 1 || conv.title === "New Chat")) {
        conv.title = LM.markdown.titleFrom(text || userMsg.attachments[0].name, 48);
      }
      setWaiting(conv.id, waitingIds(conv.id).concat(userMsg.id));
      if (settings().chat.saveHistory) LM.storage.saveConversation(conv);
      if (LM.app && LM.app.refreshSidebar) LM.app.refreshSidebar();
      if (isOpen(conv)) {
        if (els.messages.querySelector(".msg-queued")) renderAll(); else appendMessageEl(userMsg);
      }
      if (now) return runAssistant(conv);
      answerSoon(conv.id);
      return Promise.resolve();
    };
    if (!files && !packs) return put();
    packs++;
    packing = packing.then(function () { return files; }).then(function (list) { packs--; put(list); });
    return packing;
  }

  /* ---------------- messages in a row ----------------
     What nobody has answered yet is listed per chat on this device, so
     closing Lumina before the reply starts loses nothing. The reply's id is
     chosen with the list: if the app is killed just as the reply starts and
     that isn't written down yet, sending again finds the same reply on the
     server instead of asking the model twice.                          */
  const K_WAITING = "lumina.chat.waiting.v1";     /* { chat id: { ids: [message ids], reply: id } } */
  const PAUSE_MS = 800;
  const answering = new Set();

  function waitingAll() {
    try { return JSON.parse(localStorage.getItem(K_WAITING) || "{}") || {}; } catch (e) { return {}; }
  }
  function waitingIds(convId) { const w = waitingAll()[convId]; return (w && w.ids) || []; }
  function setWaiting(convId, ids) {
    const all = waitingAll();
    if (ids && ids.length) all[convId] = { ids: ids, reply: (all[convId] && all[convId].reply) || R.uuid() };
    else if (all[convId]) delete all[convId];
    else return;
    try { localStorage.setItem(K_WAITING, JSON.stringify(all)); } catch (e) { /* storage blocked or full */ }
  }
  function convById(id) {
    return chat.conversation && chat.conversation.id === id ? chat.conversation : LM.storage.getConversation(id);
  }
  /* the waiting messages that still end the chat */
  function unanswered(conv) {
    const ids = waitingIds(conv.id);
    return LM.botCore.unanswered(conv.messages).filter(function (m) { return ids.indexOf(m.id) >= 0; });
  }

  /* waits until you seem done: a short pause after the last message, longer
     while you're typing the next one or editing an old one */
  async function finishedSending(id) {
    const from = Date.now();
    for (;;) {
      const conv = convById(id);
      if (!conv || taken(id) || document.hidden) return; /* leaving the app: send it now */
      const mine = unanswered(conv);
      if (!mine.length) return;
      const editing = isOpen(conv) && !!chat.editingMessageId;
      const ms = editing ? 300 : LM.botCore.pauseLeft({
        now: Date.now(), first: from, last: mine[mine.length - 1].createdAt, typed: typedAt, pause: PAUSE_MS,
        draft: isOpen(conv) && (!!els.input.value.trim() || chat.tray.count() > 0 || packs > 0)
      });
      if (!ms) return;
      await new Promise(function (done) {
        const end = function () { clearTimeout(timer); document.removeEventListener("visibilitychange", end); done(); };
        const timer = setTimeout(end, Math.min(ms, 300));
        document.addEventListener("visibilitychange", end);
      });
    }
  }

  function answerSoon(id) {
    if (answering.has(id) || !waitingIds(id).length) return;
    answering.add(id);
    /* the lock: another tab that opens now leaves it to this one */
    R.lock("wait-" + id, async function () {
      await finishedSending(id);
      const conv = convById(id);
      if (!conv) { setWaiting(id, null); return; }
      if (taken(id)) return;                                     /* its end brings us back */
      if (!unanswered(conv).length) { setWaiting(id, null); return; }
      if (conv.messages.some(function (m) { return m.pending === "sent"; })) return; /* that one first */
      runAssistant(conv);
    }).catch(function (e) { console.error("[lumina] waiting messages", e); })
      .then(function () { answering.delete(id); });
  }

  /* ================= writing a reply =================
     One reply at a time per chat; other chats carry on meanwhile. The
     server owns the reply (js/replies.js), so closing the page, switching
     chats or losing the connection doesn't end it: only Stop does.

     A reply that isn't finished is marked on its message, which is saved
     and synced like any other:
       replyId   the server's id for it
       pending   "sent"    the server has it (or had it when this was saved)
                 "queued"  waiting on this device for a connection
     Whichever device looks next replaces the mark with the finished text. */
  const R = LM.replies;
  const runs = new Map();          /* conversation id -> { conv, msg, entry, ... } */
  const fresh = new Set();         /* chats with a reply you haven't opened yet */
  const FOREIGN_GIVE_UP = 15 * 60 * 1000;
  let retryTimer = 0;
  let retries = 0;

  function runOf(conv) { return conv ? runs.get(conv.id) || null : null; }
  /* a reply is being written, or the chat is being summed up */
  function taken(id) { return runs.has(id) || !!(compacting && compacting.conv.id === id); }
  function isOpen(conv) { return !!(conv && chat.conversation && chat.conversation.id === conv.id); }
  function hasConnectors() { try { return localStorage.getItem("lumina.connectors.v1") === "1"; } catch (e) { return false; } }

  /* the composer shows Stop only for the chat that is open */
  function syncComposer() {
    const run = runOf(chat.conversation);
    chat.controller = run ? run.controller : null;
    setGenerating(!!run || !!(chat.conversation && taken(chat.conversation.id)));
  }

  function runAssistant(target) {
    const conv = target || chat.conversation;
    if (!conv || taken(conv.id)) return Promise.resolve();
    const waited = waitingAll()[conv.id];
    const replyId = (waited && waited.reply) || R.uuid();
    setWaiting(conv.id, null);              /* this reply covers everything so far */
    prune(conv);
    const aiMsg = { id: ui.uid(), role: "assistant", content: "", createdAt: Date.now(), streaming: true, replyId: replyId, pending: "sent" };
    const spoken = !!chat.speaking;      /* said out loud, on the talk bar (js/voice.js) */
    if (spoken) aiMsg.voice = true;
    conv.messages.push(aiMsg);
    const entry = {
      id: aiMsg.replyId, conv: conv.id, msg: aiMsg.id, at: Date.now(), sent: false, tried: false,
      opts: {
        /* a spoken turn has to start talking soon: no long thinking first */
        model: quick(LM.ai.resolveModelId(conv.model || currentModelName()), spoken), thinking: spoken ? "light" : currentThinking(),
        web_search: !!chat.webSearch, deep_think: !spoken && !!chat.deepThink, connectors: hasConnectors(),
        jobs: !spoken && ((conv.messages[conv.messages.length - 2] || {}).jobs || true)
      }
    };
    if (isOpen(conv)) {
      appendMessageEl(aiMsg);
      chat._stickBottom = true;
    }
    return drive(conv, aiMsg, entry);
  }

  /* Eclipse thinks before it says anything, far too long to wait in a talk */
  function quick(model, spoken) { return spoken && model === "lumina-eclipse" ? "lumina-flash" : model; }

  /* messages were cut out of the chat (edit, resend, regenerate, another
     message before the last one went out): forget what was queued for them */
  function prune(conv) {
    conv.messages = conv.messages.filter(function (m) { return !(m.pending === "queued" && R.box.get(m.replyId)); });
    R.box.all().forEach(function (e) {
      if (e.conv !== conv.id || conv.messages.some(function (m) { return m.id === e.msg; })) return;
      R.box.drop(e.id);
      if (e.tried) R.stop(e.id);
    });
  }

  /* Runs one reply to its end, or until it has to wait for a connection.
     entry.foreign: another device sent it, this page only reads it.   */
  function drive(conv, msg, entry) {
    if (runs.has(conv.id)) return Promise.resolve();
    const run = { conv: conv, msg: msg, entry: entry, controller: new AbortController(), userStopped: false, busyTries: 0 };
    runs.set(conv.id, run);
    msg.streaming = true;
    if (!entry.foreign) R.box.put(entry);
    if (isOpen(conv)) { refreshMessageEl(msg); syncComposer(); }
    if (LM.app && LM.app.refreshSidebar) LM.app.refreshSidebar();
    return R.lock(entry.id, async function () {
      let next = entry.sent ? "follow" : "send";
      let resent = false;
      while (next === "send" || next === "follow") {
        if (next === "send") next = await sendOnce(run);
        else {
          next = await followOnce(run);
          if (next === "gone" && !entry.foreign && R.supported() && !resent) { resent = true; next = "send"; }
        }
      }
      if (next === "gone") {
        if (entry.foreign && Date.now() - msg.createdAt < FOREIGN_GIVE_UP) { release(run); return; }
        msg.error = { title: "This reply was interrupted", detail: "Lumina was closed before it finished. Try again." };
        finish(run, true);
      }
    }).catch(function (e) {
      console.error("[lumina] reply", e);
    }).then(function () {
      if (runs.get(conv.id) === run) release(run);      /* another tab has it */
    });
  }

  /* let go of a reply without ending it */
  function release(run) {
    runs.delete(run.conv.id);
    delete run.msg.streaming;
    delete run.msg.statusText;
    delete run.msg.connectionLost;
    if (isOpen(run.conv)) { refreshMessageEl(run.msg); syncComposer(); }
    if (LM.app && LM.app.refreshSidebar) LM.app.refreshSidebar();
    answerNext(run.conv.id);
  }
  function answerNext(id) { if (waitingIds(id).length) setTimeout(function () { answerSoon(id); }, 0); }

  /* no connection: keep the message and send it when there is one */
  function queue(run) {
    run.entry.sent = false;
    R.box.put(run.entry);
    run.msg.pending = "queued";
    run.msg.content = "";
    delete run.msg.reasoning;
    release(run);
    saveChat(run.conv);
    retryLater();
    return "queued";
  }
  function retryLater() {
    clearTimeout(retryTimer);
    if (R.offline()) return;        /* the "online" event does it */
    retryTimer = setTimeout(resume, Math.min(60000, 5000 * Math.pow(2, retries++)));
  }

  function saveChat(conv) {
    if (LM.storage.getConversation(conv.id) && settings().chat.saveHistory) LM.storage.saveConversation(conv);
    if (LM.app && LM.app.refreshSidebar) LM.app.refreshSidebar();
  }

  /* fromServer: the text came from the server's copy, so another device may
     have written the same thing already (see storage.settleConversation) */
  function finish(run, fromServer) {
    const conv = run.conv, msg = run.msg;
    runs.delete(conv.id);
    answerNext(conv.id);
    R.box.drop(run.entry.id);
    delete msg.pending;
    delete msg.statusText;
    msg.streaming = false;
    delete msg.connectionLost;
    if (msg.reasoning && !msg.thinkMs) msg.thinkMs = Date.now() - (msg.thinkStart || msg.createdAt);
    if (msg.voice && LM.voice && LM.voice.finishReply) LM.voice.finishReply(msg);   /* to-dos asked for out loud */
    if (!isOpen(conv) && !msg.stopped) fresh.add(conv.id);
    if (isOpen(conv)) { syncComposer(); refreshMessageEl(msg); scrollToBottom(); }
    /* deleted while it was being written: stays deleted */
    if (!LM.storage.getConversation(conv.id)) { if (LM.app) LM.app.refreshSidebar(); return "end"; }
    if (fromServer) LM.storage.settleConversation(conv);
    else saveChat(conv);
    if (LM.app && LM.app.refreshSidebar) LM.app.refreshSidebar();
    if (run.owned || fromServer) R.ended({ id: run.entry.id, conversation: conv.id, title: conv.title, body: LM.jobs.plain(msg.content), ok: !msg.error });
    if (document.hidden && run.owned) askWhenBack = conv.id;
    return "end";
  }

  /* -> "end" | "follow" | "queued" */
  async function sendOnce(run) {
    const conv = run.conv, aiMsg = run.msg, entry = run.entry, o = entry.opts;
    if (R.offline()) return queue(run);
    const known = R.supported();
    aiMsg.pending = "sent";
    aiMsg.content = "";
    delete aiMsg.error;
    entry.sent = true;
    entry.tried = true;
    R.box.put(entry);
    saveChat(conv);

    let timedOut = false;
    let continues = false;
    let upstreamError = false;
    const timeoutId = setTimeout(function () { timedOut = true; run.controller.abort(); }, LM.config.requestTimeout);
    try {
      const at = conv.messages.indexOf(aiMsg);
      const payload = await LM.ai.buildPayload(Object.assign({}, conv, { messages: conv.messages.slice(0, at < 0 ? undefined : at) }), settings());
      aiMsg.via = describeReaders(conv, payload);
      if (aiMsg.via) scheduleStreamRender(aiMsg);
      const got = await LM.ai.stream({
        messages: payload,
        model: o.model,
        thinking: o.thinking,
        temperature: settings().ai.temperature,
        maxTokens: LM.config.maxTokens,
        stream: !!settings().ai.streaming,
        web_search: o.web_search,
        deep_think: o.deep_think,
        /* Settings → Connectors: only sent while something is connected */
        connectors: o.connectors,
        /* questions before a job, a checklist for a long one (server/jobs.js) */
        jobs: o.jobs,
        /* Settings → Memory: the server checks whether it's on for this account */
        memory: true,
        reply: { id: entry.id, conversation: conv.id, title: conv.title, app: "chat", source: R.source() },
        signal: run.controller.signal,
        onOwned: function (yes) { run.owned = yes; R.noteSupport(yes); retries = 0; },
        onDelta: function (t) {
          if (!aiMsg.content && aiMsg.reasoning) {
            aiMsg.thinkMs = Date.now() - (aiMsg.thinkStart || aiMsg.createdAt);
          }
          aiMsg.content += t;
          aiMsg.statusText = null;
          scheduleStreamRender(aiMsg);
          if (chat.onVoiceDelta && isOpen(conv)) chat.onVoiceDelta(t);
        },
        onReason: function (t) {
          if (!aiMsg.reasoning) aiMsg.thinkStart = Date.now();
          aiMsg.reasoning = (aiMsg.reasoning || "") + t;
          scheduleStreamRender(aiMsg);
        },
        onStatus: function (s, raw) {
          if (s === "searching_web") aiMsg.statusText = "Searching the web…";
          if (s === "reading_page") aiMsg.statusText = "Reading the page…";
          else if (s === "connectors") aiMsg.statusText = "Checking your connectors…";
          else if (s === "tool") {
            aiMsg.statusText = "Using " + String((raw && raw.tool) || "a connector").slice(0, 80) + "…";
            aiMsg.tools = (aiMsg.tools || []).concat(String((raw && raw.tool) || "")).slice(-20);
          }
          else if (s === "tools_done" && aiMsg.tools && aiMsg.tools.length) {
            noteTools(aiMsg);
            aiMsg.statusText = null;
          }
          else if (s === "continues") continues = true;
          else if (s === "length") aiMsg.cut = true;
          else if (s === "upstream_error") upstreamError = true;
          else if (s === "memory_updated") aiMsg.memoryUpdated = true;
          else aiMsg.statusText = null;
          scheduleStreamRender(aiMsg);
        }
      });
      /* the server is still at it, or the answer was cut short on its way here */
      if (run.owned && !upstreamError && (continues || (got && got.ended === false))) return "follow";
      if (LM.account) LM.account.noteMessage(o.model, !!aiMsg.content);
      if (!aiMsg.content && upstreamError) {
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
      if (run.userStopped) {
        aiMsg.stopped = true;
        if (!aiMsg.content) {
          aiMsg.error = { title: "Generation stopped", detail: "You stopped this response before any text was generated." };
        }
        return finish(run);
      }
      if (run.owned) return "follow";                               /* the connection dropped part way */
      const code = replyCode(err);
      if (code === "reply_exists") { run.owned = true; return "follow"; }
      /* the same id again is safe where the server keeps replies */
      if (code === "try_again" && run.busyTries++ < 3) {
        await R.pause(1500 * run.busyTries, run.controller.signal);
        return run.userStopped ? finish(run) : "send";
      }
      if (err.kind === "network" && (R.offline() || known)) return queue(run);
      if (code === "too_many_replies" && entry.waited) return queue(run);
      if (timedOut && known) return "follow";
      const d = err.luminaDescribe || LM.ai.describeError(err);
      aiMsg.error = d.friendly;
      aiMsg.errorTech = d.tech;
    } finally {
      clearTimeout(timeoutId);
      if (timedOut && !run.userStopped) run.controller = new AbortController();
      if (isOpen(conv)) chat.controller = run.controller;
    }
    return finish(run);
  }

  function replyCode(err) {
    try { return String(JSON.parse(err.body).error.code || ""); } catch (e) { return ""; }
  }

  function noteTools(msg) {
    const used = (msg.tools || []).filter(function (t, i, a) { return t && a.indexOf(t) === i; });
    if (!used.length) return;
    msg.via = (msg.via ? msg.via + " · " : "") + "Used " + used.slice(0, 4).join(", ") + (used.length > 4 ? " and " + (used.length - 4) + " more" : "");
  }

  /* reads the reply from the server until it has ended. -> "end" | "gone" */
  async function followOnce(run) {
    const msg = run.msg;
    msg.connectionLost = true;
    msg.streaming = true;
    if (isOpen(run.conv)) refreshMessageEl(msg);
    const row = await R.follow(run.entry.id, function (r) {
      let voice = "";
      if (r.content && r.content.length > msg.content.length) {
        if (r.content.indexOf(msg.content) === 0) voice = r.content.slice(msg.content.length);
        msg.content = r.content;
      }
      if (r.reasoning && r.reasoning.length > (msg.reasoning || "").length) msg.reasoning = r.reasoning;
      scheduleStreamRender(msg);
      if (voice && chat.onVoiceDelta && isOpen(run.conv)) chat.onVoiceDelta(voice);
    }, run.controller.signal);
    if (run.userStopped) {
      msg.stopped = true;
      if (!msg.content) msg.error = { title: "Generation stopped", detail: "You stopped this response before any text was generated." };
      return finish(run, true);
    }
    if (!row) return "gone";
    take(msg, row);
    if (LM.account && !run.entry.foreign) LM.account.noteMessage(run.entry.opts.model, !!msg.content);
    return finish(run, true);
  }

  /* a finished row becomes the message */
  function take(msg, row) {
    const meta = row.meta || {};
    if (row.content) msg.content = row.content;
    if (row.reasoning) msg.reasoning = row.reasoning;
    if (meta.memory) msg.memoryUpdated = true;
    if (meta.tools && meta.tools.length && !msg.tools) { msg.tools = meta.tools; noteTools(msg); }
    if (meta.cut) msg.cut = true;
    delete msg.error;
    if (row.status === "stopped") {
      msg.stopped = true;
      if (!msg.content) msg.error = { title: "Generation stopped", detail: "You stopped this response before any text was generated." };
    } else if (row.status === "failed") {
      msg.error = { title: "Lumina couldn't finish this reply", detail: row.error || "Try again. This message didn't use any of your limit." };
      msg.errorTech = row.error_code || "";
    }
  }

  /* Picks up everything left unfinished: on start, after each sync, and
     when the connection returns. */
  let resuming = false;
  async function resume() {
    if (resuming || !settings()) return;
    resuming = true;
    try {
      R.flushStops();
      R.box.all().forEach(function (e) {         /* its chat was deleted */
        if (runs.has(e.conv) || LM.storage.getConversation(e.conv)) return;
        R.box.drop(e.id);
        if (e.tried) R.stop(e.id);
      });
      const others = [];
      const mine = [];
      LM.storage.listConversations().forEach(function (conv) {
        if (runs.has(conv.id)) return;
        conv.messages.forEach(function (msg) {
          if (!msg || !msg.pending) return;
          const entry = R.box.get(msg.replyId);
          if (entry) mine.push({ conv: conv, msg: msg, entry: entry });
          else if (msg.replyId) others.push({ conv: conv, msg: msg });
        });
      });
      mine.sort(function (a, b) { return a.entry.at - b.entry.at; });
      /* two at a time: a plan only allows so many replies at once */
      const waiting = mine.filter(function (x) { return x.entry.sent || !R.offline(); });
      const work = function () {
        const x = waiting.shift();
        if (!x) return Promise.resolve();
        if (!x.entry.sent) x.entry.waited = true;
        return drive(x.conv, x.msg, x.entry).then(work);
      };
      Promise.all([work(), work()]);
      Object.keys(waitingAll()).forEach(answerSoon);
      if (others.length && !R.offline()) await settleOthers(others);
    } catch (e) { /* offline or signed out: the next sync tries again */ }
    finally { resuming = false; }
  }

  /* replies another device asked for */
  async function settleOthers(list) {
    const rows = await R.rows(list.map(function (x) { return x.msg.replyId; }));
    list.forEach(function (x) {
      if (runs.has(x.conv.id) || !x.msg.pending) return;
      const row = rows[x.msg.replyId];
      if (row && row.status === "running" || isOpen(x.conv) && row) {
        drive(x.conv, x.msg, { id: x.msg.replyId, conv: x.conv.id, msg: x.msg.id, sent: true, foreign: true });
        return;
      }
      if (row) take(x.msg, row);
      else if (x.msg.pending === "sent" && Date.now() - x.msg.createdAt > FOREIGN_GIVE_UP) {
        x.msg.error = { title: "This reply was interrupted", detail: "Lumina was closed before it finished. Try again." };
      } else return;
      delete x.msg.pending;
      LM.storage.settleConversation(x.conv);
      if (isOpen(x.conv)) refreshMessageEl(x.msg); else fresh.add(x.conv.id);
      if (LM.app) LM.app.refreshSidebar();
    });
  }

  /* a queued message you'd rather not send */
  function cancelQueued(messageId) {
    const conv = chat.conversation;
    const msg = conv && conv.messages.find(function (m) { return m.id === messageId; });
    if (!msg || msg.pending !== "queued") return;
    const entry = R.box.get(msg.replyId);
    R.box.drop(msg.replyId);
    if (entry && entry.tried) R.stop(msg.replyId);
    conv.messages = conv.messages.filter(function (m) { return m !== msg; });
    renderAll();
    persist();
  }

  /* offered once: a reply ended while Lumina was in the background */
  let askWhenBack = null;
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) { if (runs.size && LM.storage.getSettings()) LM.storage.keep(); return; }
    if (askWhenBack && R.shouldAsk() && els.notify) els.notify.hidden = false;
    askWhenBack = null;
  });
  window.addEventListener("pagehide", function () { if (runs.size) LM.storage.keep(); });
  window.addEventListener("online", function () { retries = 0; resume(); updateApiNote(); });
  window.addEventListener("offline", updateApiNote);

  /* open a chat from a notification or a link: #chat=<id> */
  async function openLinked(id) {
    if (!id) { if (LM.app) LM.app.switchView("bot"); return; }      /* Lumina Bot's chats have no address */
    if (LM.app && document.body.dataset.view !== "chat") LM.app.switchView("chat");
    if (!LM.storage.getConversation(id) && LM.sync) await LM.sync.pull();
    if (LM.storage.getConversation(id)) openConversation(id);
    resume();
  }
  function checkHash() {
    const m = /^#chat=([^&]+)/.exec(location.hash);
    if (!m) return;
    history.replaceState(null, "", location.pathname + location.search);
    openLinked(decodeURIComponent(m[1]));
  }

  function describeReaders(conv, payload) {
    const msgs = conv.messages;
    let lastUser = null;
    for (let i = msgs.length - 1; i >= 0; i--) { if (msgs[i].role === "user") { lastUser = msgs[i]; break; } }
    return LM.attach.describeReaders(lastUser, payload);
  }

  /* ================= /compact =================
     A summary takes the place of everything above it for the model. On screen
     nothing goes away: a line shows where it happened (js/ai.js compact). */
  let compacting = null;                /* { conv, controller } */

  function showCompacting() {
    els.messages.insertAdjacentHTML("beforeend", '<div class="msg msg-mark" data-compacting>' + LM.sidepane.workingHtml() + "</div>");
    scrollToBottom(true);
  }
  const T = function (s, v) { return LM.i18n ? LM.i18n.t(s, v) : s; };

  async function compactChat(focus) {
    const conv = chat.conversation;
    if (!conv || !conv.messages.length) { ui.toast(T("Nothing to compact yet."), "warn"); return; }
    if (chat.generating || compacting) { ui.toast("Stop the current response first.", "warn"); return; }
    const was = chat.contextEstimate(), size = function (e) { return e.parts.messages + e.parts.attachments + e.parts.summary; };
    if (size(was) < LM.context.COMPACT_FROM) { ui.toast(T("Nothing to compact yet."), "warn"); return; }
    const modelName = conv.model || currentModelName(), model = LM.ai.resolveModelId(modelName);
    if (LM.account && !LM.account.canModel(modelName)) { chat.modelDD.setOpen(true); return; }
    const me = compacting = { conv: conv, controller: new AbortController() };
    const upTo = conv.messages.slice();
    syncComposer();
    showCompacting();
    let timedOut = false;
    const timer = setTimeout(function () { timedOut = true; me.controller.abort(); }, LM.config.requestTimeout);
    try {
      const payload = await LM.ai.buildPayload(Object.assign({}, conv, { messages: upTo }), settings());
      const text = await LM.ai.compact({ messages: payload, focus: focus, model: model, signal: me.controller.signal });
      if (LM.account) LM.account.noteMessage(model, true);
      const mark = { id: ui.uid(), role: "assistant", compact: true, content: text, createdAt: Date.now() };
      const now = LM.context.estimate([{ role: "user", content: "" }, mark], model);
      mark.was = size(was); mark.now = size(now);
      /* what you sent meanwhile stays after it */
      let at = conv.messages.length;
      while (at > 0 && upTo.indexOf(conv.messages[at - 1]) < 0) at--;
      conv.messages.splice(at, 0, mark);
      saveChat(conv);
    } catch (err) {
      if (LM.account) LM.account.noteMessage(model, false);
      if (!(me.controller.signal.aborted && !timedOut)) {
        const d = (err.luminaDescribe || LM.ai.describeError(err)).friendly;
        ui.toast(T("Couldn't compact this chat.") + " " + T(d.detail || d.title), "error");
      }
    } finally {
      clearTimeout(timer);
      compacting = null;
      syncComposer();
      if (isOpen(conv)) renderAll();
      answerNext(conv.id);
    }
  }
  chat.compact = compactChat;

  function stopGeneration() {
    if (compacting && isOpen(compacting.conv)) { compacting.controller.abort(); return; }
    const run = runOf(chat.conversation);
    if (!run || run.userStopped) return;
    run.userStopped = true;
    R.stop(run.entry.id);
    run.controller.abort();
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

  /* "Make flashcards about …": puts the start of the message in the box. With
     a file attached, or something already written, that is what they're about. */
  function startPrompt(prompt) {
    const draft = els.input.value.trim();
    const T = LM.i18n ? LM.i18n.t : function (s) { return s; };
    const cards = prompt === T(LM.study.PROMPTS.cards);
    els.input.value = draft ? prompt.replace(/\s*[:：]$/, "") + ":\n\n" + draft
      : chat.tray.count() || chat.tray.busy() ? T(cards ? "Make flashcards from this file" : "Quiz me on this file")
        : prompt + " ";
    autoGrow();
    refreshSendButton();
    els.input.focus();
    els.input.setSelectionRange(els.input.value.length, els.input.value.length);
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
    if (LM.jobsUI.onClick(e, { send: sendJob, keep: function (steps, left, text) { sendJob(text, { steps: steps, left: left }); } })) return;
    const attBtn = e.target.closest("[data-att-open]");
    if (attBtn) { openViewer(attBtn.dataset.msg, attBtn.dataset.attOpen); return; }
    if (e.target.closest("[data-action='stop']")) { stopGeneration(); return; }
    const waitBtn = e.target.closest("[data-action='cancel-queued']");
    if (waitBtn) { cancelQueued(waitBtn.dataset.id); return; }
    const actionBtn = e.target.closest(".msg-action");
    if (!actionBtn) return;
    const id = actionBtn.dataset.id;
    const action = actionBtn.dataset.action;
    const conv = chat.conversation;
    const msg = conv && conv.messages.find(function (m) { return m.id === id; });
    if (!msg) return;

    if (action === "copy") {
      ui.copyText(msg.role === "assistant" ? LM.jobs.plain(msg.content) : msg.content).then(function (ok) {
        ui.toast(ok ? "Copied to clipboard." : "Copy failed.", ok ? "ok" : "error");
      });
    } else if (action === "regenerate") {
      regenerate(id);
    } else if (action === "edit") {
      startEdit(id);
    } else if (action === "resend") {
      resend(id);
    } else if (action === "speak") {
      ui.speak(LM.jobs.plain(msg.content), actionBtn);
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
    if (!m || chat.editingMessageId) { closeSlash(); return; }
    const q = m[1].toLowerCase();
    const all = LM.skills.list();
    const skillItems = all.filter(function (s) {
      return !q || s.id.indexOf(q) === 0 || s.name.toLowerCase().indexOf(q) >= 0;
    });
    /* plugin commands (desktop app) come first: "/plugin:command" */
    const cmdItems = LM.plugins ? LM.plugins.commands().filter(function (c) {
      return !q || c.cmd.slice(1).indexOf(q) === 0 || c.name.indexOf(q) === 0;
    }).map(function (c) { return { cmd: c.cmd, description: c.description, argumentHint: c.argumentHint }; }) : [];
    if (chat.conversation && "compact".indexOf(q) === 0) cmdItems.unshift({ cmd: "/compact", description: T("Swap the older messages for a summary, to free up context"), run: true });
    slash.items = cmdItems.concat(skillItems);
    slash.idx = Math.min(slash.idx, Math.max(0, slash.items.length - 1));
    const esc = ui.escapeHtml;
    let html = "";
    if (cmdItems.length) {
      html += '<p class="slash-head">Commands</p>' + cmdItems.map(function (c, i) {
        return '<button type="button" class="slash-item" role="option" data-i="' + i + '">' +
          '<span class="slash-name" data-no-i18n>' + esc(c.cmd) + (c.argumentHint ? " <i>" + esc(c.argumentHint) + "</i>" : "") + "</span>" +
          '<span class="slash-desc">' + esc(c.description) + "</span></button>";
      }).join("");
    }
    if (skillItems.length || !cmdItems.length) html += '<p class="slash-head">Skills</p>';
    if (skillItems.length) {
      html += skillItems.map(function (s, i) {
        return '<button type="button" class="slash-item" role="option" data-i="' + (i + cmdItems.length) + '">' +
          '<span class="slash-name">/' + esc(s.id) + "</span>" +
          '<span class="slash-desc">' + esc(s.description || s.name) + "</span></button>";
      }).join("");
    } else if (!cmdItems.length) {
      html += '<p class="slash-empty">' + (all.length ? "No skill matches “/" + esc(q) + "”." : "No skills installed yet.") + "</p>";
    }
    html += '<a class="slash-more" href="marketplace.html?tab=installed&amp;type=skills">Install or manage skills…</a>';
    slash.el.innerHTML = html;
    slash.el.hidden = false;
    paintSlash();
  }

  function pickSlash(i) {
    const s = slash.items[i];
    if (!s) return;
    if (s.run) { els.input.value = s.cmd; handleSend(); return; }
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
      apiNote: document.getElementById("api-note"),
      notify: document.getElementById("reply-notify")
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
          '<a class="tool-link" href="marketplace.html?show=skills">Find skills in the marketplace…</a>' +
        "</div>"
    });
    els.skillCurrent = chat.thinkPop.btn.querySelector("#skill-current");
    els.skillList = chat.thinkPop.panel.querySelector(".tool-skills");
    els.skillList.addEventListener("click", function (e) {
      const b = e.target.closest("[data-skill]");
      if (b) {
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
    els.skillChip.addEventListener("click", function () { setSkill(""); els.input.focus(); });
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
        { id: "cards", label: "Make flashcards", desc: "From a topic, your notes or a file",
          icon: '<svg class="icon"><use href="#i-cards"/></svg>', run: function () { startPrompt(LM.i18n.t(LM.study.PROMPTS.cards)); } },
        { id: "quiz", label: "Quiz me", desc: "Tap an answer and see why it's right",
          icon: '<svg class="icon"><use href="#i-quiz"/></svg>', run: function () { startPrompt(LM.i18n.t(LM.study.PROMPTS.quiz)); } },
        { id: "skill", label: "Use a skill",
          desc: function () { const k = activeSkill(); return k ? "On: " + k.name : "Type / to pick one, or install more"; },
          icon: '<svg class="icon"><use href="#i-layers"/></svg>',
          open: function () { chat.thinkPop.setOpen(true); } }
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

    els.input.addEventListener("input", function () { typedAt = Date.now(); autoGrow(); refreshSendButton(); slash.idx = 0; updateSlash(); });
    els.input.addEventListener("keydown", onInputKeydown);
    els.send.addEventListener("click", function () { handleSend(); });
    /* a tap on Send keeps the phone's keyboard open for the next message */
    els.send.addEventListener("mousedown", function (e) { e.preventDefault(); });
    els.messages.addEventListener("click", onMessagesClick);
    els.editCancel.addEventListener("click", function () {
      cancelEdit();
      els.input.value = "";
      autoGrow();
      refreshSendButton();
    });

    document.querySelectorAll(".suggestion").forEach(function (btn) {
      btn.addEventListener("click", function () {
        if ("promptOpen" in btn.dataset) { startPrompt(btn.dataset.prompt); return; }   /* you finish the sentence */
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

    els.notify.addEventListener("click", function (e) {
      const b = e.target.closest("[data-notify]");
      if (!b) return;
      els.notify.hidden = true;
      if (b.dataset.notify !== "on") { R.dontAsk(); return; }
      R.setPush(true).then(function (on) {
        if (on) ui.toast("Notifications are on.", "ok"); else R.dontAsk();
      }).catch(function (err) { ui.toast(err.message || "Couldn't turn on notifications.", "error"); });
    });
    window.addEventListener("hashchange", checkHash);
    if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("message", function (e) {
      if (e.data && e.data.type === "lumina-chat" && e.data.id) openLinked(String(e.data.id));
    });
    if (window.luminaDesktop && window.luminaDesktop.onOpenChat) window.luminaDesktop.onOpenChat(function (id) { openLinked(String(id)); });

    if (LM.sidepane) {
      chat.ring = LM.sidepane.ring(document.getElementById("ctx-ring"), {
        host: els.composerArea.querySelector(".composer"), tools: "Connector tools",
        estimate: function () { return chat.conversation && chat.conversation.messages.length ? chat.contextEstimate() : null; },
        compact: function () { compactChat(""); }, busy: function () { return chat.generating; }
      });
      /* it follows the chat, the model and the files being added */
      const watch = new MutationObserver(chat.ring.paint);
      [els.messages, els.modelMount, els.skillChip].forEach(function (n) { if (n) watch.observe(n, { childList: true, subtree: true, attributes: n === els.skillChip }); });
    }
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
    await handleSend(true);
    const after = chat.conversation;
    if (!after) return null;
    for (let i = after.messages.length - 1; i >= before; i--) {
      if (after.messages[i].role === "assistant") return after.messages[i];
    }
    return null;
  };
  chat.init = init;
  chat.newChat = newChat;
  chat.openConversation = openConversation;
  chat.stopGeneration = stopGeneration;
  chat.updateApiNote = updateApiNote;
  chat.resume = resume;
  chat.openLinked = openLinked;
  /* after sign-in: pick up what was left, then the chat a notification named */
  /* What they typed on the front page before signing in: in the message box
     now, and sent as soon as the plan (so which model) is known. If that
     takes long, or they've started typing, it waits for them instead. */
  chat.firstMessage = function () {
    const m = LM.auth.firstMessage.take();
    if (!m || els.input.value.trim() || chat.conversation) return;
    els.input.value = m.text;
    autoGrow();
    refreshSendButton();
    if (!m.fresh) return;
    const until = Date.now() + 10000;
    const go = function () {
      if (els.input.value !== m.text || Date.now() > until) return;
      if (LM.account && !LM.account.state.loaded) { setTimeout(go, 150); return; }
      handleSend();
    };
    go();
  };

  chat.start = function () { resume(); checkHash(); };
  chat.isRunning = function (id) { return runs.has(id); };
  chat.isFresh = function (id) { return fresh.has(id); };
  chat.isActive = function (id) { return !!(chat.conversation && chat.conversation.id === id); };

  LM.chat = chat;
})();
