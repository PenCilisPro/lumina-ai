/* Lumina AI — context window estimate.
   How much of the model's context window the NEXT request would use:
   the last `contextMessages` messages (that is all Lumina ever sends),
   attachment text, the latest images and a fixed allowance for system
   prompts. Tokens are estimated (~4 characters each), so the UI always
   shows it as approximate.

   LM.context.estimate(messages, modelId, opts?)
     -> { tokens, window, pct, sent, dropped, parts }
   opts: { tools: [schemas] | tokens, connectors: count, cap: messages }
   (cap: how many recent messages the caller really sends; Lumina Code on
   desktop sends more than the chat's `contextMessages`. keepFull: the
   desktop agent shortens all but the newest N tool results to 1500
   characters, so the estimate does too.)
   parts splits `tokens` into messages, attachments, skill, system and
   tools, for the side pane's breakdown.                              */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const CHARS_PER_TOKEN = 4;
  const SYSTEM_TOKENS = 700;     /* persona / skill / effort prompts */
  const IMAGE_TOKENS = 1500;     /* one image as the vision model sees it */
  const DOC_CHAR_BUDGET = 60000; /* matches attach.js LIMITS.maxPdfChars */
  /* a connector's tool list as the model sees it. The real size depends on
     the service; the server sends at most 64 tools (server/connectors.js
     MAX_TOOLS), so the total is capped there. A guess, shown as one.     */
  const CONNECTOR_TOKENS = 1200;
  const CONNECTOR_CAP = 64 * 120;

  function windowFor(modelId) {
    const w = LM.config.contextWindows || {};
    return w[modelId] || w.default || 128000;
  }

  function toolTokens(opts) {
    if (!opts) return 0;
    let t = 0;
    if (Array.isArray(opts.tools)) t += Math.round(JSON.stringify(opts.tools).length / CHARS_PER_TOKEN);
    else if (typeof opts.tools === "number") t += opts.tools;
    if (opts.connectors) t += Math.min(CONNECTOR_CAP, opts.connectors * CONNECTOR_TOKENS);
    return t;
  }

  function estimate(messages, modelId, opts) {
    messages = (messages || []).filter(function (m) {
      return !m.error && ((typeof m.content === "string" && m.content) || (m.attachments && m.attachments.length));
    });
    const cap = (opts && opts.cap) || LM.config.contextMessages || 30;
    const sent = messages.slice(-cap);

    let chars = 0;
    let attChars = 0;
    let docChars = 0;
    let imageSeen = false;
    const results = [];
    sent.forEach(function (m, i) { if (m.toolResult) results.push(i); });
    const shortened = opts && typeof opts.keepFull === "number"
      ? results.slice(0, Math.max(0, results.length - opts.keepFull)) : [];
    for (let i = sent.length - 1; i >= 0; i--) {
      const m = sent[i];
      const len = typeof m.content === "string" ? m.content.length : 0;
      chars += shortened.indexOf(i) >= 0 ? Math.min(len, 1530) : len;
      (m.attachments || []).forEach(function (a) {
        if (a.kind === "image" || a.from) {        /* a scan: its pages go as pictures */
          if (!imageSeen) attChars += IMAGE_TOKENS * CHARS_PER_TOKEN * (a.from ? a.to - a.from + 1 : 1);
        } else {
          const guess = a.kind === "pdf" ? (a.pages || 1) * 2500 : (a.lines || 50) * 40;
          const take = Math.max(0, Math.min(guess, DOC_CHAR_BUDGET - docChars));
          docChars += take;
          attChars += take;
        }
      });
      if ((m.attachments || []).some(function (a) { return a.kind === "image" || a.from; })) imageSeen = true;
    }

    /* an installed skill's instructions ride along with every message */
    let skillChars = 0;
    try {
      const sk = LM.skills && LM.storage && LM.skills.get(LM.storage.getSettings().ai.skill);
      if (sk) skillChars = sk.prompt.length;
    } catch (e) { /* estimate only */ }
    const parts = {
      messages: Math.round(chars / CHARS_PER_TOKEN),
      attachments: Math.round(attChars / CHARS_PER_TOKEN),
      skill: sent.length ? Math.round(skillChars / CHARS_PER_TOKEN) : 0,
      /* opts.systemChars: extra system text, e.g. a chat project's instructions and files */
      system: sent.length ? SYSTEM_TOKENS + Math.round(((opts && opts.systemChars) || 0) / CHARS_PER_TOKEN) : 0,
      tools: sent.length ? toolTokens(opts) : 0
    };
    const tokens = parts.messages + parts.attachments + parts.skill + parts.system + parts.tools;
    const win = windowFor(modelId);
    return {
      parts: parts,
      tokens: tokens,
      window: win,
      pct: Math.min(100, Math.round((tokens / win) * 1000) / 10),
      sent: sent.length,
      dropped: Math.max(0, messages.length - cap)
    };
  }

  function fmtTokens(n) {
    if (n >= 1000000) return (n / 1000000).toFixed(n % 1000000 ? 1 : 0) + "M";
    if (n >= 1000) return Math.round(n / 1000) + "K";
    return String(n);
  }

  function fmtPct(p) {
    if (p > 0 && p < 1) return "<1%";
    return Math.round(p) + "%";
  }

  LM.context = { estimate: estimate, windowFor: windowFor, fmtTokens: fmtTokens, fmtPct: fmtPct };
})();
