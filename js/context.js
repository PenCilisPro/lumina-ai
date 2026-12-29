/* Lumina AI — the context window: what a request holds, and what fills it.

   Every message sends the chat so far, up to what the model can hold. When it
   doesn't fit, the oldest messages stay behind; /compact swaps them for a
   summary. This file does the counting for the page AND the server
   (server/shared.js, server/windows.js), so both agree on what fits.

   Tokens are estimated from the characters: the weights below were checked
   against what NVIDIA's own counter says for the models Lumina uses
   (server/windows.js measures them). The UI shows them with "≈".

   LM.context.fit(messages, modelId, opts?)
     -> { sent: [messages that go], dropped: n, docTokens }
   LM.context.estimate(messages, modelId, opts?)
     -> { tokens, window, pct, sent, dropped, parts }
   opts: { tools: [schemas] | tokens, connectors: count, cap: messages,
           systemChars, keepFull }
   (cap: at most this many recent messages, for Lumina Code's agent, whose
   steps are messages too. keepFull: it shortens all but the newest N tool
   results to 1500 characters, so the estimate does too.)
   parts splits `tokens` into messages, summary, attachments, skill, system
   and tools, for the breakdown.                                          */
(function (root) {
  "use strict";

  /* ---------------- counting ---------------- */

  /* letters and spaces; digits and signs (code is full of them); Thai; ... */
  const PER = { ascii: 1 / 4.5, signs: 0.75, thai: 0.5, cjk: 0.9, other: 1 / 2.5 };

  function tokensOf(text) {
    const s = String(text == null ? "" : text);
    let signs = 0, thai = 0, cjk = 0, other = 0;
    const n = s.length;
    for (let i = 0; i < n; i++) {
      const c = s.charCodeAt(i);
      if (c < 128) { if (c !== 32 && (c < 65 || (c > 90 && c < 97) || c > 122)) signs++; continue; }
      if (c >= 0x0e00 && c <= 0x0e7f) thai++;
      else if (c >= 0x2e80 && c <= 0xd7ff) cjk++;
      else other++;
    }
    return Math.ceil((n - signs - thai - cjk - other) * PER.ascii + signs * PER.signs + thai * PER.thai + cjk * PER.cjk + other * PER.other);
  }

  if (typeof module === "object" && module.exports) { module.exports = { tokensOf: tokensOf, PER: PER }; return; }

  const LM = root.LM = root.LM || {};
  const SYSTEM_TOKENS = 1100;    /* the server's own prompts: persona, today's date, search and memory notes */
  const IMAGE_TOKENS = 1500;     /* one image as the vision model sees it */
  /* a connector's tool list as the model sees it. The real size depends on
     the service; the server sends at most 64 tools (server/connectors.js
     MAX_TOOLS), so the total is capped there. A guess, shown as one.     */
  const CONNECTOR_TOKENS = 1200;
  const CONNECTOR_CAP = 64 * 120;
  const SLACK = 0.06;            /* the count is a guess: leave this much of the window alone */
  const DOC_SHARE = 0.7;         /* at most this much of the window for the files' text */

  /* What the server measured (GET /api/usage, js/account.js) wins over the
     numbers in js/config.js. Kept for the next visit. */
  const K_WINDOWS = "lumina.windows.v1";
  let measured = {};
  try { measured = JSON.parse(localStorage.getItem(K_WINDOWS) || "{}") || {}; } catch (e) { /* none yet */ }
  function learn(windows) {
    if (!windows || typeof windows !== "object") return;
    measured = windows;
    try { localStorage.setItem(K_WINDOWS, JSON.stringify(windows)); } catch (e) { /* asked again next time */ }
  }
  function windowFor(modelId) {
    const w = LM.config.contextWindows || {};
    return (measured[modelId] > 0 && measured[modelId]) || w[modelId] || w.default || 128000;
  }

  /* a message's words, counted once: they are asked for on every redraw */
  const seen = new WeakMap();
  function wordsIn(m, cut) {
    const s = typeof m.content === "string" ? m.content : "";
    if (cut && s.length > cut) return tokensOf(s.slice(0, cut));
    const was = seen.get(m);
    if (was && was.n === s.length) return was.t;
    const t = tokensOf(s) + 4;
    seen.set(m, { n: s.length, t: t });
    return t;
  }

  /* a file's text. Files added before their size was kept are guessed from their pages or lines. */
  function docTokens(a) {
    if (a.tokens >= 0) return a.tokens;
    return Math.round((a.kind === "pdf" ? Math.min(60000, (a.pages || 1) * 2500) : Math.min(60000, (a.lines || 50) * 40)) * PER.ascii);
  }
  const isPicture = function (a) { return a.kind === "image" || a.from; };

  function toolTokens(opts) {
    if (!opts) return 0;
    let t = 0;
    if (Array.isArray(opts.tools)) t += tokensOf(JSON.stringify(opts.tools));
    else if (typeof opts.tools === "number") t += opts.tools;
    if (opts.connectors) t += Math.min(CONNECTOR_CAP, opts.connectors * CONNECTOR_TOKENS);
    return t;
  }
  function skillTokens() {
    try {
      const sk = LM.skills && LM.storage && LM.skills.get(LM.storage.getSettings().ai.skill);
      return sk ? tokensOf(sk.prompt) : 0;
    } catch (e) { return 0; }
  }
  function usable(messages) {
    return (messages || []).filter(function (m) {
      return !m.error && ((typeof m.content === "string" && m.content.trim()) || (m.attachments && m.attachments.length));
    });
  }

  /* /compact leaves a summary in the chat: it stands for everything above it */
  function sinceCompact(messages) {
    for (let i = messages.length - 1; i > 0; i--) if (messages[i].compact) return messages.slice(i);
    return messages;
  }

  function fit(messages, modelId, opts) {
    opts = opts || {};
    const win = windowFor(modelId);
    let list = sinceCompact(usable(messages));
    const all = list.length;
    if (opts.cap && list.length > opts.cap) list = list.slice(-opts.cap);
    const system = SYSTEM_TOKENS + Math.round((opts.systemChars || 0) * PER.ascii), skill = skillTokens(), tools = toolTokens(opts);
    const room = Math.max(4000, win * (1 - SLACK) - (opts.answer || LM.config.maxTokens || 4096) - system - skill - tools);

    const results = [];
    list.forEach(function (m, i) { if (m.toolResult) results.push(i); });
    const shortened = typeof opts.keepFull === "number" ? results.slice(0, Math.max(0, results.length - opts.keepFull)) : [];

    const parts = { messages: 0, summary: 0, attachments: 0, skill: skill, system: system, tools: tools };
    let docs = Math.floor(room * DOC_SHARE), used = 0, start = list.length, pictures = false;
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i], words = wordsIn(m, shortened.indexOf(i) >= 0 ? 1530 : 0);
      let files = 0, mine = 0;
      (m.attachments || []).forEach(function (a) {
        if (isPicture(a)) { if (!pictures) files += IMAGE_TOKENS * (a.from ? a.to - a.from + 1 : 1); }
        else { const t = Math.min(docTokens(a), Math.max(0, docs - mine)); mine += t; files += t; }
      });
      /* the newest message always goes; the server says so if it's too big */
      if (used + words + files > room && i < list.length - 1) break;
      if (!pictures) pictures = (m.attachments || []).some(isPicture);
      docs -= mine;
      used += words + files;
      parts[m.compact ? "summary" : "messages"] += words;
      parts.attachments += files;
      start = i;
    }
    return { sent: list.slice(start), dropped: all - (list.length - start), parts: parts, window: win, docTokens: Math.floor(room * DOC_SHARE) };
  }

  function estimate(messages, modelId, opts) {
    const f = fit(messages, modelId, opts), p = f.parts;
    if (!f.sent.length) p.skill = p.system = p.tools = 0;
    const tokens = p.messages + p.summary + p.attachments + p.skill + p.system + p.tools;
    return {
      parts: p,
      tokens: tokens,
      window: f.window,
      pct: Math.min(100, Math.round((tokens / f.window) * 1000) / 10),
      sent: f.sent.length,
      dropped: f.dropped
    };
  }

  function fmtTokens(n) {
    if (n >= 999500) { const m = Math.round(n / 100000) / 10; return (m % 1 ? m.toFixed(1) : m) + "M"; }
    if (n >= 1000) return Math.round(n / 1000) + "K";
    return String(n);
  }

  function fmtPct(p) {
    if (p > 0 && p < 1) return "<1%";
    return Math.round(p) + "%";
  }

  /* under this there is nothing worth summing up: the summary would be as long */
  const COMPACT_FROM = 1500;

  LM.context = { COMPACT_FROM: COMPACT_FROM, estimate: estimate, fit: fit, tokensOf: tokensOf, windowFor: windowFor, learn: learn, sinceCompact: sinceCompact, fmtTokens: fmtTokens, fmtPct: fmtPct };
})(typeof window === "object" ? window : globalThis);
