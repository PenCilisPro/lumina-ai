/* Lumina AI — API layer.
   The frontend talks to a single backend endpoint (configured in
   js/config.js → backend). The backend holds provider credentials and
   proxies to the real AI provider using an OpenAI chat-completions
   compatible contract (streaming via SSE).

   Unsupported reasoning/temperature settings degrade gracefully: if the
   backend rejects them with a 400, the request is retried without them. */
(function () {
  "use strict";
  window.LM = window.LM || {};

  function resolveBackend() {
    const cfg = LM.config.backend || {};
    const s = LM.storage ? LM.storage.getSettings() : null;
    const override = s && s.connection && s.connection.backendUrl ? s.connection.backendUrl.trim() : "";
    return {
      chatUrl: override || cfg.chatUrl || "",
      testUrl: override ? "" : (cfg.testUrl || "")
    };
  }

  function hasBackend() {
    return !!resolveBackend().chatUrl;
  }

  /* Heuristic: model ids that carry reasoning controls end-to-end. Wrong
     guesses are harmless — unsupported params are retried without them. */
  function looksLikeReasoningModel(modelId) {
    return /(^|\/)(o[134]([-.]|$)|gpt-5|deepseek-r1|qwq|reasoner|thinking|lumina)/i.test(modelId || "");
  }

  function buildHeaders(stream) {
    const h = { "Content-Type": "application/json" };
    if (stream) h["Accept"] = "text/event-stream";
    return h;
  }

  /* Supabase session token for the backend's auth gate (js/auth.js).
     Empty when Supabase isn't configured or there's no session. */
  async function authToken() {
    try {
      if (!LM.auth || !LM.auth.isConfigured()) return "";
      const session = await LM.auth.getSession();
      return session && session.access_token ? session.access_token : "";
    } catch (e) {
      return "";
    }
  }

  function buildBody(opts, flags) {
    const levels = LM.config.thinkingLevels;
    const level = levels[opts.thinking] || levels[LM.config.defaults.thinking] || levels.medium;
    const body = {
      model: opts.model,
      messages: opts.messages,
      stream: !!opts.stream
    };
    if (!flags.noTemperature) body.temperature = opts.temperature;
    if (!flags.noReasoning && level) body.reasoning_effort = level.effort;
    body.max_tokens = opts.maxTokens || LM.config.maxTokens;
    if (opts.web_search) body.web_search = true;
    /* Lumina Bot: what to look up, and results worded for a chat or a call (older servers ignore both) */
    if (opts.web_search && opts.search_query) { body.search_query = opts.search_query; body.search_style = opts.search_style || "chat"; }
    if (opts.deep_think) body.deep_think = true;
    /* work on the chat itself (a summary): nothing is looked up for it */
    if (opts.plain) { body.web_search = false; body.read_pages = false; }
    if (opts.connectors) body.connectors = true;
    /* memory across chats: the server adds saved facts unless the user turned it off */
    if (opts.memory) body.memory = opts.memory === "read" ? "read" : true; /* "read": use what's saved, save nothing new */
    /* the server keeps writing this reply without the page (js/replies.js) */
    if (opts.reply) body.reply = opts.reply;
    /* this app can draw questions and a checklist (js/jobs-ui.js); the server decides if it's time for one */
    if (opts.jobs && opts.stream) body.jobs = opts.jobs;
    if (opts.agent) body.agent = true;
    if (opts.tools && opts.tools.length) body.tools = opts.tools;
    return body;
  }

  /* A long chat is packed on the way (server/shared.js readBody): the website's
     host takes 4.5 MB a request, and text packs to about a third. */
  const PACK_FROM = 1000000;
  async function pack(text, headers) {
    if (text.length < PACK_FROM || typeof CompressionStream !== "function") return text;
    try {
      const packed = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer();
      headers["X-Lumina-Packed"] = "1";
      return packed;
    } catch (e) { return text; }           /* an older browser without deflate-raw */
  }

  function extractDelta(json) {
    try {
      const ch = json.choices && json.choices[0];
      if (ch && ch.delta && typeof ch.delta.content === "string") return ch.delta.content;
      return "";
    } catch (e) {
      return "";
    }
  }

  function extractReasoning(json) {
    try {
      const ch = json.choices && json.choices[0];
      if (ch && ch.delta && typeof ch.delta.reasoning_content === "string") return ch.delta.reasoning_content;
      if (ch && ch.delta && typeof ch.delta.reasoning === "string") return ch.delta.reasoning;
      return "";
    } catch (e) {
      return "";
    }
  }

  function extractFull(json) {
    try {
      const ch = json.choices && json.choices[0];
      return (ch && ch.message && ch.message.content) || "";
    } catch (e) {
      return "";
    }
  }

  async function readSSE(response, onData) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let ended = false;   /* "[DONE]" came: the whole answer is here */
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      buffer += decoder.decode(step.value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, "");
        buffer = buffer.slice(nl + 1);
        if (line.indexOf("data:") !== 0) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") ended = true;
        if (!data || data === "[DONE]") continue;
        try { onData(JSON.parse(data)); } catch (e) { /* ignore keep-alive fragments */ }
      }
    }
    return ended;
  }

  function httpError(status, body) {
    const e = new Error("HTTP " + status);
    e.status = status;
    e.body = String(body || "").slice(0, 2000);
    e.kind = "http";
    return e;
  }

  async function chatOnce(opts, flags) {
    const backend = resolveBackend();
    if (!backend.chatUrl) {
      const e = new Error("backend not configured");
      e.kind = "no_backend";
      throw e;
    }
    let res;
    try {
      const headers = buildHeaders(!!opts.stream);
      const token = await authToken();
      if (token) headers["Authorization"] = "Bearer " + token;
      res = await fetch(backend.chatUrl, {
        method: "POST",
        headers: headers,
        body: await pack(JSON.stringify(buildBody(opts, flags)), headers),
        signal: opts.signal
      });
    } catch (err) {
      if (err && err.name === "AbortError") throw err;
      const e = new Error("network");
      e.kind = "network";
      e.cause = String(err && err.message || err);
      if (navigator.onLine !== false) reportReplyFailure(opts, "network: " + e.cause);
      throw e;
    }
    if (!res.ok) {
      let text = "";
      try { text = await res.text(); } catch (e) { /* ignore */ }
      /* the desktop app's own answer when it can't reach Lumina (desktop/main.js) */
      if (res.status === 502 && errorCode(text) === " (unreachable)") {
        const e = new Error("network");
        e.kind = "network";
        e.cause = "desktop: unreachable";
        throw e;
      }
      /* 5xx: the server or the model failed (limits and plans are 4xx) */
      if (res.status >= 500) reportReplyFailure(opts, "HTTP " + res.status + errorCode(text));
      const e = httpError(res.status, text);
      e.owned = !!(res.headers && res.headers.get("X-Lumina-Reply"));   /* the server recorded how it ended */
      throw e;
    }
    return res;
  }

  /* error tracking (js/errors.js): the status and the server's error
     code only, never the message or the reply */
  function errorCode(text) {
    try {
      const j = JSON.parse(text);
      const c = j && j.error && j.error.code;
      return c ? " (" + String(c).slice(0, 40) + ")" : "";
    } catch (e) { return ""; }
  }
  function reportReplyFailure(opts, what) {
    if (!LM.reportFailure) return;
    LM.reportFailure("ReplyFailed", what, "chat " + String(opts && opts.model || "").slice(0, 40));
  }

  /**
   * Stream (or fetch) a chat completion from the backend.
   * opts: { messages, model, thinking, temperature, maxTokens, stream, signal, onDelta }
   */
  async function streamChat(opts) {
    let flags = { noReasoning: false, noTemperature: false };

    for (let attempt = 0; attempt < 4; attempt++) {
      let res;
      try {
        res = await chatOnce(opts, flags);
      } catch (e) {
        if ((e.status === 400 || e.status === 422) && attempt < 3) {
          const msg = (e.body || "").toLowerCase();
          let changed = false;
          if (!flags.noReasoning && /reasoning|thinking|effort|budget/.test(msg)) {
            flags.noReasoning = true; changed = true;
          }
          if (!flags.noTemperature && /temperature/.test(msg)) {
            flags.noTemperature = true; changed = true;
          }
          /* the reply id is spent on the first try */
          if (changed) { opts = Object.assign({}, opts, { reply: null }); continue; }
        }
        if (e.owned && opts.reply && opts.onOwned) opts.onOwned(true);
        throw e;
      }

      /* Some upstreams parse the model's tool calls out of the text into
         OpenAI-style tool_calls, even though Lumina sends no "tools". The
         agent only reads text, so those calls vanished and the model looked
         like it said "Let me do that now" and stopped. Turn them back into
         the <tool_call> text the agent parses. */
      const calls = [];
      function collect(list) {
        (list || []).forEach(function (tc, i) {
          const k = typeof tc.index === "number" ? tc.index : i;
          const c = calls[k] || (calls[k] = { id: "", name: "", args: "" });
          if (tc.id && !c.id) c.id = tc.id;
          const f = tc.function || {};
          if (f.name) c.name += f.name;
          if (typeof f.arguments === "string") c.args += f.arguments;
          else if (f.arguments && typeof f.arguments === "object") c.args += JSON.stringify(f.arguments);
        });
      }
      function flushCalls() {
        if (!opts.agent) return;
        /* the agent takes them with their ids (function calling) */
        if (opts.onToolCalls) {
          const list = calls.filter(function (c) { return c && c.name; });
          if (list.length) opts.onToolCalls(list);
          return;
        }
        calls.forEach(function (c) {
          if (!c || !c.name) return;
          let args;
          try { args = JSON.parse(c.args || "{}"); } catch (e) { args = null; }
          const body = args ? JSON.stringify({ name: c.name, args: args }) : '{"name": ' + JSON.stringify(c.name) + ', "args": ' + (c.args || "{}") + "}";
          opts.onDelta("\n<tool_call>\n" + body + "\n</tool_call>\n");
        });
      }

      if (!opts.stream) {
        const data = await res.json();
        const text = extractFull(data);
        if (text) opts.onDelta(text);
        const m = data && data.choices && data.choices[0] && data.choices[0].message;
        if (m) collect(m.tool_calls);
        flushCalls();
        return;
      }
      const owned = !!(res.headers && res.headers.get("X-Lumina-Reply"));
      if (opts.reply && opts.onOwned) opts.onOwned(owned);
      const ended = await readSSE(res, function (json) {
        const t = extractDelta(json);
        if (t) opts.onDelta(t);
        const r = extractReasoning(json);
        if (r && opts.onReason) opts.onReason(r);
        const ch = json.choices && json.choices[0];
        if (ch && ch.delta && ch.delta.tool_calls) collect(ch.delta.tool_calls);
        if (ch && ch.finish_reason === "length" && opts.onStatus) opts.onStatus("length", json);   /* ran out of room */
        if (json.lumina_status === "upstream_error") reportReplyFailure(opts, "stream: upstream_error");
        if (json.lumina_status && opts.onStatus) opts.onStatus(json.lumina_status, json);
      });
      flushCalls();
      return { ended: ended };
    }
  }

  /* Quick health check: GET testUrl if configured, else a tiny chat ping. */
  async function testBackend(signal) {
    const backend = resolveBackend();
    if (backend.testUrl) {
      const res = await fetch(backend.testUrl, { method: "GET", signal: signal });
      if (!res.ok) throw httpError(res.status, await res.text().catch(function () { return ""; }));
      return { via: "health" };
    }
    await streamChat({
      messages: [{ role: "user", content: "Reply with the single word OK." }],
      model: (LM.config.models && Object.keys(LM.config.models)[0]) || "",
      thinking: "light",
      temperature: 0,
      maxTokens: 64,
      stream: false,
      signal: signal,
      onDelta: function () {}
    });
    return { via: "chat" };
  }

  LM.api = {
    resolveBackend: resolveBackend,
    hasBackend: hasBackend,
    streamChat: streamChat,
    testBackend: testBackend
  };
})();
