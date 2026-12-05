/* Lumina AI — context window estimate.
   How much of the model's context window the NEXT request would use:
   the last `contextMessages` messages (that is all Lumina ever sends),
   attachment text, the latest images and a fixed allowance for system
   prompts. Tokens are estimated (~4 characters each), so the UI always
   shows it as approximate.

   LM.context.estimate(messages, modelId)
     -> { tokens, window, pct, sent, dropped }                         */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const CHARS_PER_TOKEN = 4;
  const SYSTEM_TOKENS = 700;     /* persona / skill / effort prompts */
  const IMAGE_TOKENS = 1500;     /* one image as the vision model sees it */
  const DOC_CHAR_BUDGET = 60000; /* matches attach.js LIMITS.maxPdfChars */

  function windowFor(modelId) {
    const w = LM.config.contextWindows || {};
    return w[modelId] || w.default || 128000;
  }

  function estimate(messages, modelId) {
    messages = (messages || []).filter(function (m) {
      return !m.error && ((typeof m.content === "string" && m.content) || (m.attachments && m.attachments.length));
    });
    const cap = LM.config.contextMessages || 30;
    const sent = messages.slice(-cap);

    let chars = 0;
    let docChars = 0;
    let imageSeen = false;
    for (let i = sent.length - 1; i >= 0; i--) {
      const m = sent[i];
      chars += typeof m.content === "string" ? m.content.length : 0;
      (m.attachments || []).forEach(function (a) {
        if (a.kind === "image") {
          if (!imageSeen) chars += IMAGE_TOKENS * CHARS_PER_TOKEN;
        } else {
          const guess = a.kind === "pdf" ? (a.pages || 1) * 2500 : (a.lines || 50) * 40;
          const take = Math.max(0, Math.min(guess, DOC_CHAR_BUDGET - docChars));
          docChars += take;
          chars += take;
        }
      });
      if ((m.attachments || []).some(function (a) { return a.kind === "image"; })) imageSeen = true;
    }

    /* an installed skill's instructions ride along with every message */
    let skillChars = 0;
    try {
      const sk = LM.skills && LM.storage && LM.skills.get(LM.storage.getSettings().ai.skill);
      if (sk) skillChars = sk.prompt.length;
    } catch (e) { /* estimate only */ }
    const tokens = Math.round((chars + skillChars) / CHARS_PER_TOKEN) + (sent.length ? SYSTEM_TOKENS : 0);
    const win = windowFor(modelId);
    return {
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
