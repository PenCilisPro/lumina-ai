/* Lumina AI — AI orchestration: payload building, friendly error mapping,
   and the connection test (Settings → API). */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const LANG_NAMES = {
    auto: "", english: "English", spanish: "Spanish", french: "French",
    german: "German", portuguese: "Portuguese", chinese: "Chinese", japanese: "Japanese"
  };

  function buildSystemPrompt(settings) {
    const parts = [];
    if (settings.ai.systemPrompt && settings.ai.systemPrompt.trim()) {
      parts.push(settings.ai.systemPrompt.trim());
    }
    const skill = (LM.config.skills || {})[settings.ai.skill];
    if (skill && skill.prompt) parts.push(skill.prompt);
    const lang = LANG_NAMES[settings.general.language];
    if (lang) parts.push("Always respond in " + lang + ".");
    if (settings.ai.responseLength === "concise") {
      parts.push("Keep responses concise and to the point.");
    } else if (settings.ai.responseLength === "detailed") {
      parts.push("Give thorough, detailed and well-structured responses.");
    }
    return parts.join("\n\n");
  }

  /* Build the OpenAI-style message list. Attachments:
     - PDF text is included as text for every message that carries a PDF,
       newest first, until LM.attach.LIMITS.maxPdfChars is spent.
     - Images are sent only from the most recent user message that has
       images (keeps the request under the size cap); older images become
       a short text note so the model knows they existed.               */
  async function buildPayload(conversation, settings) {
    const sys = buildSystemPrompt(settings);
    const msgs = [];
    if (sys) msgs.push({ role: "system", content: sys });
    const history = conversation.messages.filter(function (m) {
      if (m.error) return false;
      const hasText = typeof m.content === "string" && m.content.trim() !== "";
      return hasText || (m.attachments && m.attachments.length);
    });
    const cap = LM.config.contextMessages || 30;
    const recent = history.slice(-cap);

    let lastImageMsg = null;
    for (let i = recent.length - 1; i >= 0; i--) {
      const a = recent[i].attachments;
      if (recent[i].role === "user" && a && a.some(function (x) { return x.kind === "image"; })) {
        lastImageMsg = recent[i];
        break;
      }
    }

    let pdfBudget = (LM.attach && LM.attach.LIMITS.maxPdfChars) || 60000;
    const pdfText = {};
    for (let i = recent.length - 1; i >= 0; i--) {
      const atts = recent[i].attachments || [];
      for (const a of atts) {
        if (a.kind !== "pdf" || pdfBudget <= 0) continue;
        const t = LM.attach ? await LM.attach.getPayload(a.id) : null;
        if (t) { pdfText[a.id] = t.slice(0, pdfBudget); pdfBudget -= pdfText[a.id].length; }
      }
    }

    for (const m of recent) {
      const role = m.role === "assistant" ? "assistant" : "user";
      const atts = m.attachments || [];
      if (role !== "user" || !atts.length) {
        msgs.push({ role: role, content: m.content });
        continue;
      }
      const notes = [];
      const images = [];
      for (const a of atts) {
        if (a.kind === "pdf") {
          notes.push(pdfText[a.id]
            ? "[Attached PDF: " + a.name + ", " + a.pages + (a.pages === 1 ? " page" : " pages") + (a.truncated ? ", text truncated" : "") + "]\n" + pdfText[a.id]
            : "[Attached PDF: " + a.name + " — its text is no longer available in this browser]");
        } else if (m === lastImageMsg) {
          const url = LM.attach ? await LM.attach.getPayload(a.id) : null;
          if (url) images.push({ type: "image_url", image_url: { url: url } });
          else notes.push("[Image " + a.name + " is no longer available in this browser]");
        } else {
          notes.push("[Earlier image: " + a.name + "]");
        }
      }
      const text = (notes.length ? notes.join("\n\n") + "\n\n" : "") +
        (m.content && m.content.trim() ? m.content : (images.length ? "Take a look at this." : "Take a look at the attached file."));
      msgs.push({
        role: "user",
        content: images.length ? [{ type: "text", text: text }].concat(images) : text
      });
    }
    return msgs;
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
      await LM.api.streamChat(request);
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
    testConnection: testConnection
  };
})();
