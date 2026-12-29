/* Lumina AI — AI orchestration: payload building, friendly error mapping,
   and the backend connection test. */
(function () {
  "use strict";
  window.LM = window.LM || {};

  function buildSystemPrompt(settings, messages) {
    const parts = [];
    if (settings.ai.systemPrompt && settings.ai.systemPrompt.trim()) {
      parts.push(settings.ai.systemPrompt.trim());
    }
    const skill = LM.skills && LM.skills.get(settings.ai.skill);
    if (skill) parts.push(LM.skills.promptFor(skill));
    parts.push("Reply in the same language as the user's latest message (for example Thai to Thai). " +
      "Keep code, commands and proper names as they are.");
    const talking = !!(LM.voice && LM.voice.active());
    if (!talking) {
      parts.push("When a formula is needed, write it in LaTeX: \\( … \\) inside a sentence, \\[ … \\] on a line of its own. Write prices and plain numbers as normal text.");
      const study = LM.study ? LM.study.promptFor(messages) : "";
      if (study) parts.push(study);
    }
    if (talking) {
      parts.push("The user is talking with you in a voice call and your reply is read aloud. " +
        "Answer in short, natural spoken sentences (two to four unless they ask for more). " +
        "No markdown, lists, tables, emoji or links. If code is needed, keep it short; it is shown in the chat." +
        (LM.botCore ? " " + LM.botCore.HANG_PROMPT : ""));
      const tasks = LM.voice.taskPrompt ? LM.voice.taskPrompt() : "";
      if (tasks) parts.push(tasks);
    }
    if (settings.ai.responseLength === "concise") {
      parts.push("Keep responses concise and to the point.");
    } else if (settings.ai.responseLength === "detailed") {
      parts.push("Give thorough, detailed and well-structured responses.");
    }
    return parts.join("\n\n");
  }

  /* System prompt + recent history; attachment handling lives in
     LM.attach.buildMessages (shared with Lumina Code and bots). */
  async function buildPayload(conversation, settings) {
    /* a chat in a project: its instructions and files ride along (js/projects.js) */
    const project = LM.projects ? LM.projects.systemFor(conversation, resolveModelId(conversation.model || settings.ai.defaultModel)) : "";
    const sys = [buildSystemPrompt(settings, conversation.messages), project].filter(Boolean).join("\n\n");
    const history = conversation.messages.filter(function (m) {
      if (m.error) return false;
      const hasText = typeof m.content === "string" && m.content.trim() !== "";
      return hasText || (m.attachments && m.attachments.length);
    });
    /* as much of the chat as the model can hold, newest first; on a call only the
       last few messages, so that it answers at once */
    const talking = !!(LM.voice && LM.voice.active());
    const f = LM.context.fit(history, resolveModelId(conversation.model || settings.ai.defaultModel),
      { cap: talking ? LM.config.callMessages : 0, systemChars: project.length });
    /* several messages in a row are one turn: some models refuse two */
    const join = LM.botCore ? LM.botCore.joinTurns : function (l) { return l; };
    const turns = join(f.sent.map(function (m) {
      return m.compact ? { role: "user", content: summaryFor(m) } : { role: m.role, content: m.content, attachments: m.attachments };
    }));
    const msgs = await LM.attach.buildMessages(turns, f.docTokens);
    if (sys) msgs.unshift({ role: "system", content: sys });
    return msgs;
  }

  /* ---------------- /compact ----------------
     The older messages stay on screen; what the model gets from then on is
     this summary and what comes after it. */
  function summaryFor(m) {
    return "[Summary of this chat up to here. The messages before it were compacted, so rely on this:]\n" + m.content;
  }
  function compactAsk(focus) {
    return "Pause the conversation and write a summary of this whole chat so far. It will replace the messages above, so the chat must be able to go on from it alone.\n" +
      "- Write it in the language this chat is mostly in.\n" +
      "- Keep, exactly: what the user wants and prefers, what was decided, names, numbers, dates, links, and any code or text that will be needed again.\n" +
      "- Keep what matters from attached files and pictures: they won't be readable any more.\n" +
      "- End with what is still open and the next step.\n" +
      "- Use short headings and lists, under 900 words. No greeting, no questions, nothing new." +
      (focus ? "\nPay special attention to: " + focus : "");
  }
  /* o: { messages: what the model would have read, focus, model, signal } -> the summary */
  async function compact(o) {
    let text = "", broke = false;
    const messages = o.messages.slice(), last = messages[messages.length - 1], ask = compactAsk(o.focus);
    if (last && last.role === "user") {
      messages[messages.length - 1] = { role: "user", content: Array.isArray(last.content)
        ? last.content.concat({ type: "text", text: ask }) : last.content + "\n\n---\n" + ask };
    } else messages.push({ role: "user", content: ask });
    const got = await stream({
      messages: messages, model: o.model, thinking: "light", temperature: 0.2, maxTokens: 4096, stream: true, plain: true, signal: o.signal,
      onDelta: function (d) { text += d; },
      onStatus: function (s) { if (s === "upstream_error") broke = true; }
    });
    if (broke || !text.trim() || (got && got.ended === false)) {
      throw Object.assign(new Error("compact"), { luminaDescribe: { friendly: { title: "The model stopped before the summary was finished.", detail: "Try again." }, tech: "" } });
    }
    return text.trim();
  }

  function resolveModelId(luminaModelName) {
    const models = LM.config.models || {};
    if (Object.prototype.hasOwnProperty.call(models, luminaModelName)) {
      return models[luminaModelName];
    }
    const first = Object.keys(models)[0];
    return first ? models[first] : "";
  }

  function thinkingLabel(key) {
    const lv = LM.config.thinkingLevels[key];
    return lv ? lv.label : "Medium";
  }

  /* Map any thrown error to a user-friendly message + technical detail. */
  function describeError(err) {
    const generic = {
      title: "Lumina couldn't complete that request.",
      detail: "Check your backend configuration and try again."
    };
    if (!err) return { friendly: generic, tech: "Unknown error" };

    if (err.kind === "no_backend") {
      return {
        friendly: {
          title: "Backend not configured",
          detail: "Set your server endpoint in js/config.js → backend.chatUrl (or Settings → API). The backend holds your provider credentials — the frontend never needs API keys."
        },
        tech: "backend.chatUrl is empty."
      };
    }
    if (err.kind === "network") {
      return {
        friendly: {
          title: "Couldn't reach the Lumina backend",
          detail: "Make sure your backend is running and reachable from this page. If it runs on another port or domain, enable CORS for this origin or serve both from the same origin."
        },
        tech: "fetch() failed: " + (err.cause || "network/CORS error")
      };
    }
    if (err.name === "AbortError") {
      return {
        friendly: { title: "Request timed out", detail: "The backend took too long to respond. Try again, or pick a faster model." },
        tech: "Aborted: timeout or user stop."
      };
    }

    const status = err.status;
    const body = err.body || "";

    /* Lumina's own plan / usage / sign-in answers carry a readable message */
    let lumina = null;
    try { const j = JSON.parse(body); if (j && j.error && j.error.code) lumina = j.error; } catch (e) { /* not JSON */ }
    if (lumina && /^(plan_required|usage_limit|sign_in)$/.test(lumina.code)) {
      return {
        friendly: {
          title: lumina.code === "usage_limit" ? "Daily limit reached"
            : lumina.code === "plan_required" ? "Upgrade to use this model" : "Please sign in",
          detail: lumina.code === "usage_limit"
            ? LM.i18n.t("You've used today's limit on your {plan} plan. Bigger models use it up faster. Your limit resets at 00:00 UTC.",
                { plan: (LM.plans && LM.plans.PLANS[LM.plans.normalize(lumina.plan)] || { label: "" }).label })
            : lumina.message,
          action: lumina.code === "sign_in" ? null : "upgrade"
        },
        tech: "HTTP " + status + " — " + lumina.code
      };
    }
    if (lumina && lumina.code === "chat_too_long") {
      return { friendly: { title: "This chat is too long", detail: lumina.message }, tech: "HTTP " + status + " — " + lumina.code };
    }
    /* the server's own words: too many replies at once, or busy (server/replies.js) */
    if (lumina && /^(too_many_replies|try_again)$/.test(lumina.code)) {
      return {
        friendly: { title: lumina.code === "try_again" ? "Lumina is busy" : "Too many replies at once", detail: lumina.message },
        tech: "HTTP " + status + " — " + lumina.code
      };
    }
    const snippet = body.replace(/\s+/g, " ").slice(0, 300);
    let detail = "";

    if (status === 401 || status === 403) {
      detail = /sign in/i.test(body)
        ? "Your session has expired or is missing. Refresh the page to sign in again."
        : "The backend rejected this request. Check the credentials your backend uses for the AI provider.";
    } else if (status === 404) {
      detail = "Endpoint or model not found. Check backend.chatUrl and the model IDs in js/config.js → models.";
    } else if (status === 429) {
      detail = "Rate limit or quota reached on the AI provider. Wait a moment and try again.";
    } else if (status === 410) {
      detail = "The AI provider has retired the model behind this Lumina model. Pick another model; the backend needs a new model ID (see LUMINA_MODEL_* in server/shared.js).";
    } else if (status === 408) {
      detail = "The backend took too long to respond. Try again.";
    } else if (status >= 500) {
      detail = "The backend or AI provider is having temporary issues. Try again in a moment.";
    } else if (status) {
      detail = "The backend rejected the request. Review your backend configuration.";
    }

    if (status === 400 && /model/i.test(body) && /not found|does not exist|invalid model|decommissioned/i.test(body)) {
      detail = "The model ID configured for this Lumina model was not found. Check the models section of js/config.js.";
    }

    /* The server's own error message says what actually went wrong
       ("Lumina's server isn't configured", a model being overloaded, ...),
       so it wins over the guess from the status code. */
    let serverMsg = "";
    try { const j = JSON.parse(body); serverMsg = j && j.error && (j.error.message || (typeof j.error === "string" ? j.error : "")) || ""; } catch (e) { /* not JSON */ }
    if (typeof serverMsg === "string" && serverMsg.trim()) detail = serverMsg.trim().slice(0, 300);

    return {
      friendly: {
        title: status ? "Lumina couldn't complete that request. (HTTP " + status + ")" : generic.title,
        detail: detail || generic.detail
      },
      tech: status ? "HTTP " + status + " — " + (snippet || "(no response body)") : String(err.message || err)
    };
  }

  /* Wrap LM.api.streamChat, enriching errors with friendly descriptions. */
  async function stream(request) {
    try {
      return await LM.api.streamChat(request);
    } catch (err) {
      err.luminaDescribe = describeError(err);
      throw err;
    }
  }

  /* Settings → API: "Test Connection" */
  async function testConnection() {
    const t0 = (window.performance && performance.now()) || Date.now();
    const signal = (typeof AbortSignal !== "undefined" && AbortSignal.timeout)
      ? AbortSignal.timeout(10000)
      : undefined;
    const via = await LM.api.testBackend(signal);
    const ms = Math.round(((window.performance && performance.now()) || Date.now()) - t0);
    return { ok: true, ms: ms, via: via.via };
  }

  LM.ai = {
    buildPayload: buildPayload,
    resolveModelId: resolveModelId,
    thinkingLabel: thinkingLabel,
    describeError: describeError,
    stream: stream,
    compact: compact,
    summaryFor: summaryFor,
    testConnection: testConnection
  };
})();
