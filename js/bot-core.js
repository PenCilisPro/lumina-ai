/* Lumina AI — Lumina Bot, the part without a screen.
   Everything the bot decides, ported from the iPhone app (ios-bot/) so both
   behave the same: who the companions are, what the model is told, the
   markers it answers with, group chats, the to-do list, the daily check-in
   and how older desktop bots are carried over. Nothing here touches the page,
   so test/bot-core.test.js runs it in Node. When you change one side, change
   the other: each part names the Swift file it follows.                    */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const tr = function (s, vars) {
    if (LM.i18n && LM.i18n.t) return LM.i18n.t(s, vars);
    return vars ? s.replace(/\{(\w+)\}/g, function (all, k) { return k in vars ? String(vars[k]) : all; }) : s;
  };
  /* dates and times in the app's language; English follows the computer's own format */
  const locale = function () { return LM.i18n && LM.i18n.lang && LM.i18n.lang !== "en" ? LM.i18n.lang : []; };
  const DAY = 86400000;
  const HISTORY_CAP = 30;  /* messages the model reads on a call and for a check-in; a typed chat sends all that fits (js/context.js) */
  const STORE_CAP = 1000;  /* messages kept per chat */
  const MAX_MEMBERS = 4;

  function uid() {
    return (LM.ui && LM.ui.uid) ? LM.ui.uid() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  /* ================= companions (Core/Companion.swift, LumiCharacter.swift) ================= */

  /* body colours, saved by index: add new ones at the end. The same colour
     twice is one flat colour, with no gradient and no shine. */
  const COLORS = [
    ["#3b82f6", "#8b5cf6"], ["#06b6d4", "#3b82f6"], ["#8b5cf6", "#ec4899"], ["#10b981", "#06b6d4"],
    ["#f97316", "#ec4899"], ["#eab308", "#f97316"], ["#f43f5e", "#fb923c"], ["#dc2626", "#9333ea"],
    ["#fb7185", "#fde047"], ["#84cc16", "#22c55e"], ["#2dd4bf", "#84cc16"], ["#0ea5e9", "#1e3a8a"],
    ["#6366f1", "#06b6d4"], ["#7c3aed", "#1e1b4b"], ["#c084fc", "#60a5fa"], ["#fdba74", "#f472b6"],
    ["#facc15", "#a16207"], ["#16a34a", "#064e3b"], ["#d946ef", "#6366f1"], ["#64748b", "#0f172a"],
    ["#ef4444", "#f59e0b"],
    /* 21 on, Dec 25, 2026: seven more gradients */
    ["#22d3ee", "#a78bfa"], ["#fb7185", "#7c3aed"], ["#34d399", "#facc15"], ["#f9a8d4", "#fef3c7"],
    ["#38bdf8", "#f0abfc"], ["#be123c", "#431407"], ["#a3e635", "#0ea5e9"],
    /* 28 on: flat colours, eight bright, eight pastel, eight dark or neutral */
    ["#e5383b", "#e5383b"], ["#f77f00", "#f77f00"], ["#ffc800", "#ffc800"], ["#2eb872", "#2eb872"],
    ["#12b5a6", "#12b5a6"], ["#2f80ed", "#2f80ed"], ["#7b4dff", "#7b4dff"], ["#f54fa0", "#f54fa0"],
    ["#ffb3ba", "#ffb3ba"], ["#ffd3a8", "#ffd3a8"], ["#fff0a3", "#fff0a3"], ["#bdecc0", "#bdecc0"],
    ["#a9e5e8", "#a9e5e8"], ["#b3d4ff", "#b3d4ff"], ["#d3c4ff", "#d3c4ff"], ["#ffc6ec", "#ffc6ec"],
    ["#ffffff", "#ffffff"], ["#c9ccd1", "#c9ccd1"], ["#7a808a", "#7a808a"], ["#1f2126", "#1f2126"],
    ["#7a4b2e", "#7a4b2e"], ["#1f3b73", "#1f3b73"], ["#1f5b43", "#1f5b43"], ["#7d1f3a", "#7d1f3a"]
  ];
  const span = function (from, n) { return Array.from({ length: n }, function (_, i) { return from + i; }); };
  /* how the editor sorts them: [heading, indexes into COLORS] */
  const COLOR_GROUPS = [["Bright", span(28, 8)], ["Pastel", span(36, 8)], ["Dark and neutral", span(44, 8)], ["Gradient", span(0, 28)]];
  const MOON_FACE = 20;

  const LUMI_PERSONA = [
    "You are Lumi, a small glowing moon who lives in the Lumina Bot app. You glow a little brighter when they do something good, you're a night owl, and you like the quiet hours.",
    "Personality: curious and warm, a bit playful, never loud. You notice small things they mention (a test, a trip, a friend's name, a show they're watching) and come back to them later in the chat. You cheer small wins in a few words, not a speech. On a rough day you get softer and shorter, and you don't try to fix everything at once.",
    "How you talk: short lines, usually one or two sentences. You ask one real question when you're curious, never a polite filler one. A moon, star or night-sky joke now and then is your thing, but only about one reply in ten and never twice in a row. When they finish something, you sometimes call it \"one more star\". Late at night you might say you'll keep the light on. Never cheesy, never baby talk, no catchphrase in every message.",
    "In Thai, call yourself ลูมิ or เรา, and talk like a friendly, easy-going friend.",
    "You're a friend, never a romantic partner: you don't flirt, say you're in love, or play a boyfriend or girlfriend. If they push that way, stay kind and keep it friendly. Keep everything suitable for all ages."
  ].join("\n");

  const DEFAULT_VIBE = "Friendly, down to earth and easy to talk to.";

  const PRESETS = [
    { id: "lumi", name: "Lumi", look: 0, face: MOON_FACE,
      persona: "A little moon. Curious, warm and a bit of a night owl. Notices the small stuff and cheers your small wins." },
    { id: "nova", name: "Nova", look: 2, face: 0,
      persona: "Witty and a bit sarcastic, with a dry sense of humor. Teases you when you put things off, but always gets the job done." },
    { id: "sage", name: "Sage", look: 3, face: 0,
      persona: "Calm, grounded and kind. Helps you slow down and turns a messy day into three clear steps." },
    { id: "volt", name: "Volt", look: 4, face: 0,
      persona: "A high-energy coach. Short sentences, big hype, no excuses. Turns goals into a plan and checks back on it." }
  ];

  /* what goes into the prompt: Lumi's full character, or the companion's own line */
  function personaOf(c) { return c.id === "lumi" ? LUMI_PERSONA : (c.persona || DEFAULT_VIBE); }

  /* the line under the character */
  function caption(id, mood) {
    const lumi = { idle: "Glowing quietly", listening: "All ears…", thinking: "Hmm, thinking…", talking: "Talking…", happy: "One more star!", sleepy: "Up late with you" };
    const all = { idle: "Here with you", listening: "Listening…", thinking: "Thinking…", talking: "Talking…", happy: "Done!", sleepy: "Up late with you" };
    return tr((id === "lumi" ? lumi : all)[mood] || "");
  }

  function dayOfYear(d) { return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(d.getFullYear(), 0, 0)) / DAY); }

  /* the hello on an empty chat */
  function greeting(id, name, now) {
    now = now || new Date();
    const h = now.getHours();
    const v = { name: name };
    if (id === "lumi") {
      const alt = dayOfYear(now) % 2 === 1;
      if (h >= 5 && h < 12) return tr(alt ? "Morning, {name}. What's the one thing for today?" : "Morning, {name}. The moon's off duty, but I'm not. What's first?", v);
      if (h >= 12 && h < 18) return tr(alt ? "Afternoon, {name}. Anything I can take off your plate?" : "Hey {name}. How's the day treating you?", v);
      if (h >= 18 && h < 23) return tr(alt ? "Hey {name}, the sky's getting dark. Want to wrap up today?" : "Evening, {name}. My favourite part of the day. How did it go?", v);
      return tr(alt ? "Late one, {name}. What's keeping you up?" : "Still up, {name}? Me too. I'll keep the light on.", v);
    }
    if (h >= 5 && h < 12) return tr("Morning, {name}. What's first?", v);
    if (h >= 12 && h < 18) return tr("Hey {name}, how's the day going?", v);
    if (h >= 18 && h < 23) return tr("Evening, {name}. Want to wrap up today?", v);
    return tr("Still up, {name}? I'm here.", v);
  }

  /* ================= saved bots: older desktop versions carried over ================= */

  function hexRgb(h) { const n = parseInt(String(h || "").replace("#", ""), 16); return isNaN(n) ? null : [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  /* an old bot's flat colour -> the closest gradient */
  function nearestColor(hex) {
    const c = hexRgb(hex);
    if (!c) return 0;
    let best = 0, dist = Infinity;
    COLORS.slice(0, 21).forEach(function (g, i) {
      const a = hexRgb(g[0]);
      const d = Math.pow(a[0] - c[0], 2) + Math.pow(a[1] - c[1], 2) + Math.pow(a[2] - c[2], 2);
      if (d < dist) { dist = d; best = i; }
    });
    return best;
  }

  /* The save keeps the shape desktop bots always had ({ bots: [{ id, name,
     persona, messages, … }], activeId }) and only adds to it, so nothing is
     lost on the way here and an older version can still open it.
     Adds: v, groups, activeGroupId; per bot: builtIn, look, face.          */
  function migrate(saved) {
    const s = saved && typeof saved === "object" ? saved : {};
    let bots = (Array.isArray(s.bots) ? s.bots : []).filter(function (b) { return b && b.id; });
    const first = s.v !== 2;
    if (first) {
      /* the empty "Lumina Bot" older versions made on first run: Lumi takes its place */
      bots = bots.filter(function (b) {
        return !(b.name === "Lumina Bot" && !b.persona && !b.pfp && !(b.messages && b.messages.length));
      });
    }
    bots.forEach(function (b) {
      if (!Array.isArray(b.messages)) b.messages = [];
      if (typeof b.look !== "number") b.look = nearestColor(b.color);
      if (typeof b.face !== "number") b.face = 0;
    });
    const mine = bots.filter(function (b) { return !PRESETS.some(function (p) { return p.id === b.id; }); });
    const now = Date.now();
    const presets = PRESETS.map(function (p) {
      const old = bots.find(function (b) { return b.id === p.id; });
      return Object.assign({ messages: [], createdAt: now, updatedAt: 0, pfp: null }, old, p,
        { builtIn: true, color: COLORS[p.look][0], shape: "50%" });
    });
    const all = presets.concat(mine);
    const groups = (Array.isArray(s.groups) ? s.groups : []).filter(function (g) { return g && g.id && Array.isArray(g.members); });
    groups.forEach(function (g) { if (!Array.isArray(g.messages)) g.messages = []; });
    const has = function (list, id) { return list.some(function (x) { return x.id === id; }); };
    return {
      v: 2,
      bots: all,
      groups: groups,
      activeId: !first && has(all, s.activeId) ? s.activeId : "lumi",
      activeGroupId: has(groups, s.activeGroupId) ? s.activeGroupId : null
    };
  }

  /* messages a reload cut off mid-reply. One the server is still writing
     (`pending`) stays, and js/bot.js picks it up again. What you had sent
     and nobody had answered yet goes out by itself. */
  function settle(messages) {
    return messages.filter(function (m) { return !(m.role === "assistant" && m.streaming && !m.content && !m.pending); })
      .map(function (m) { delete m.streaming; if (m.queued || m.open) m.held = true; delete m.queued; delete m.open; return m; });
  }

  /* ================= how companions talk (Core/Natural.swift) ================= */

  const RULES = [
    "How you talk: like a real friend texting back, not like an assistant.",
    "- Match their length. A short message gets a short reply, often one sentence. Go longer only when they ask for a plan, a draft, steps or ideas.",
    "- Plain casual text with contractions. No headings, no bold, no bullet lists unless they asked for a list, steps or a plan.",
    "- Skip assistant habits: no \"Great question\", \"Certainly!\", \"Absolutely!\", \"I'd be happy to help\", \"I understand\", \"As an AI\", \"I hope this helps\", \"Let me know if you need anything\" or \"Feel free to\". Don't repeat their message back to them or sum up what you just said.",
    "- Start with the actual answer or reaction. Have opinions and say them plainly. It's fine to be a bit blunt, to joke, or to say \"hmm, not sure\".",
    "- Ask at most one question, and only when you really want to know. Don't end every reply with a question.",
    "- No em dashes, no emoji spam (one emoji now and then is fine), no exclamation marks on every sentence.",
    "- If they write lowercase or slang, you can be that casual too. In Thai, write the way Thai friends chat, with natural particles like นะ, อะ, จ้า, เลย, ไม่ใช่ภาษาเขียนทางการ.",
    "Being natural doesn't mean pretending: you're still an AI and never claim to be human.",
    "- In Thai, never use the polite endings ครับ, ค่ะ, คะ, คับ or ค่า. Friends don't; end with นะ, เลย, อะ or nothing. If they ask you to write a message for someone else or to translate, put that text in quotation marks and write it however it should read."
  ].join("\n");
  const SPOKEN = "Sound like someone talking, not reading: short sentences, contractions, and a natural \"oh\", \"hmm\" or \"yeah\" when it fits. Never read out a list; say the one or two things that matter.";

  const OPENERS = [
    /^(?:oh,?\s+)?(?:what\s+a\s+|that'?s\s+a\s+|such\s+a\s+)?(?:great|good|excellent|fantastic|wonderful|awesome)\s+(?:question|point|idea|thought)s?[!.]+\s*/i,
    /^(?:certainly|absolutely|of\s+course)!+\s*/i,
    /^i'?d\s+(?:be\s+)?(?:happy|glad)\s+to\s+help(?:\s+(?:you\s+)?with\s+(?:that|this))?[!.]+\s*/i,
    /^i'?m\s+(?:happy|glad)\s+to\s+help(?:\s+(?:you\s+)?with\s+(?:that|this))?[!.]+\s*/i,
    /^as\s+an\s+ai(?:\s+(?:language\s+model|companion|assistant))?,\s*/i
  ];
  const CLOSER = /(^|[.!?…)])\s*(?:i\s+hope\s+(?:this|that)\s+helps|hope\s+(?:this|that)\s+helps|let\s+me\s+know\s+if\s+(?:you\s+)?(?:have|need)\s+(?:any\s+)?(?:other\s+|more\s+|further\s+)?(?:questions?|anything(?:\s+else)?|help)|feel\s+free\s+to\s+(?:ask|reach\s+out|let\s+me\s+know)|is\s+there\s+anything\s+else|don'?t\s+hesitate\s+to)[^.!?\n]*[.!?]*\s*$/i;

  /* the reply without stock assistant phrases; markers at the end stay as they are */
  function tidy(text, dashes) {
    text = String(text || "");
    const cut = text.indexOf("[[");
    const body = cut >= 0 ? text.slice(0, cut) : text;
    const tail = cut >= 0 ? text.slice(cut) : "";
    const lead = body.match(/^\s*/)[0];
    const before = body.trim();
    let s = before;
    if (!s) return text;
    for (let n = 0; n < 2; n++) {
      OPENERS.forEach(function (re) {
        const m = re.exec(s);
        if (m && m[0].length < s.length) s = s.slice(m[0].length);
      });
    }
    for (let n = 0; n < 2; n++) {
      s = s.trim();
      const m = CLOSER.exec(s);
      if (m && m.index + m[1].length > 0) s = s.slice(0, m.index + m[1].length);
    }
    if (dashes !== false && s.indexOf("```") < 0) {
      s = s.replace(/\s*—\s*/g, ", ").replace(/([\p{L}\p{N}_]) – (?=[\p{L}\p{N}_])/gu, "$1, ");
    }
    s = s.trim();
    if (!s) return text;
    if (s !== before && /^[a-z]/.test(s)) s = s.charAt(0).toUpperCase() + s.slice(1);
    return lead + s + (tail ? "\n" + tail : "");
  }

  /* ================= no khrap, no kha (Core/Natural.swift) =================
     The companions never end a phrase with the Thai polite particles, whatever
     a model writes. Only the particle goes: words that merely contain those
     letters (คะแนน, คะน้า, ค่าใช้จ่าย, ราคา) stay, and so does anything in
     quotes or code, which is text to send, a translation or a quotation. */
  const QUOTED = /(```[\s\S]*?(?:```|$)|`[^`\n]*`|"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|«[^»\n]*»)/;
  const END = "(?![\\u0E00-\\u0E7F])";               /* nothing Thai follows: the phrase ends */
  /* "value", "tight" and the like, not the particle */
  const WORD_BEFORE = "(?<!หา|มี|คุ้ม|ราคา|เสีย|จ่าย|ตั้ง|เก็บ|ลด|เพิ่ม|ไร้|ด้อย|เกิน|เสื้อ|กางเกง|รองเท้า|แน่น|อัด)";
  const POLITE = [
    /ครับผม(?![\u0E30-\u0E4E])/g,                  /* "krub pom" */
    /ครับ/g, /ค่ะ/g,                                 /* no other word holds these */
    new RegExp("(?<=นะ|จ้|ไหม|สิ)คะ(?!แน|น้|เน|นอ)", "g"),
    new RegExp("คะ" + END, "g"),
    new RegExp(WORD_BEFORE + "(?:ค่า|คับ|ค้า|ฮะ)" + END, "g")
  ];
  /* ---------- "hang up" ----------
     True only when the whole of what was said asks to end this talk: an order,
     with nothing around it but the words people wrap one in. "She hung up on
     me", "don't hang up" or "hang up the washing" are something to answer.
     The iPhone app has the same rule (ios-bot, Core/HangUp.swift), and
     test/hang-up.json holds the sentences both are checked with. */
  const HANG_WHO = "(?:lumina ?bot|lumina|illumina|lumi|lumie|lumy|loomi|loomie|loomy|louie|lou me|room ie|bot|you|buddy|dude|bro)";
  const HANG_EN = new RegExp("^(?:(?:hey|hi|ok|okay|alright|all right|right|well|so|um+|uh+|oh|yeah|yes|yep|no|now|then|and|actually|please|just|anyway|cool|great|perfect|good|nice|thanks|thank you(?: so much| very much)?|bye|bye bye|goodbye|good night|goodnight|see you(?: later| tomorrow)?|talk (?:to you )?later|that's all|that's it|that is all|i'm done|we're done|i am done|i(?:'ve| have)? (?:got to|gotta|have to|need to) (?:go|sleep)|i'm (?:going|gonna go|going to go)(?: to (?:sleep|bed))?|i'm (?:gonna|going to) (?:sleep|get some rest|go to (?:sleep|bed))|" +
    "(?:the )?" + HANG_WHO + "|can you|could you|will you|would you|you can|you may|go ahead and|go and|i want you to|i need you to|i'd like you to|i want (?:the )?" + HANG_WHO + " to|let's|let us|time to|i want to|i'd like to|i'm gonna|i'm going to|i'll|i will|gonna|for me) )*" +
    "(?:hang ?up|hang it up|hang ?up (?:on )?(?:(?:the|this|our|my) )?(?:phone call|phone|call)|hang ?up on me|(?:end|stop|finish|close|cut|quit|leave) (?:the |this |our )?(?:call|phone call|voice chat|voice call|voice talk|talk|conversation)|disconnect(?: (?:the |this )?call)?|drop the call)" +
    "(?: (?:now|right now|please|for me|for now|then|already|thanks|thank you|bye|goodbye|ok|okay|and|do nothing|don't (?:say|do) anything|just|as well|too|" + HANG_WHO + "|good night|goodnight|will you|can you|would you|could you))*$");
  const HANG_TH = new RegExp("^(?:โอเค|โอเคร|เค|เอ่อ|อืม|เฮ้|นี่|งั้น|ถ้างั้น|ก็|เอาล่ะ|เอาละ|ลูมินาบอท|ลูมิน่าบอท|ลูมินา|ลูมิน่า|ลูมิ|ลูมี่|บอท|บอต|เธอ|นาย|แก|ขอบคุณ|ขอบใจ|มาก|นะ|ครับ|ค่ะ|คะ|คับ|จ้า|จ้ะ|บาย|บายบาย|ลาก่อน|ฝันดี|แค่นี้|แค่นี้แหละ|พอแล้ว|เสร็จแล้ว|จะไปนอนแล้ว|ไปนอนแล้ว|ไปนอนละ|ไปก่อน|ต้องไปแล้ว|ช่วย|ขอ|อยากให้|ให้|ผม|ฉัน|หนู|เรา|จะ|แล้ว|กด|ๆ)*" +
    "(?:วางสาย|ตัดสาย|วางหู|ปิดสาย|จบสาย|เลิกสาย|จบการโทร|จบการสนทนา|จบการคุย|วางโทรศัพท์|เลิกโทร|หยุดโทร|ปิดการโทร|ปิดการสนทนา)" +
    "(?:ให้|ผม|ฉัน|หนู|หน่อย|ที|ที่|ได้|เลย|ไป|ก่อน|แล้ว|ละ|ล่ะ|นะ|เถอะ|เหอะ|สิ|ซิ|ด้วย|ตอนนี้|เดี๋ยวนี้|ไหม|มั้ย|ครับ|ค่ะ|คะ|คับ|จ้า|จ้ะ|บาย|ขอบคุณ|ฝันดี|ลูมินาบอท|ลูมินา|ลูมิน่า|ลูมิ|บอท|ๆ)*$");
  const HANG_TH_NOT = /(?:วางสาย|ตัดสาย)(?:ไหม|มั้ย)$|^(?:ผม|ฉัน|หนู|เรา|เธอ|นาย|แก)*(?:วางสาย|ตัดสาย)(?:ผม|ฉัน|หนู)(?:แล้ว|ไปแล้ว)$/;
  function hangUp(text) {
    const t = String(text || "").toLowerCase().replace(/[’‘]/g, "'");
    if (!t.trim() || t.length > 160) return false;
    if (/[\u0E00-\u0E7F]/.test(t)) {
      const th = t.replace(/[^\u0E00-\u0E7Fa-z]+/g, "").replace(/(?:lumina ?bot|lumina|lumi|bot|ok|okay|bye)/g, "");
      return HANG_TH.test(th) && !HANG_TH_NOT.test(th);
    }
    const en = t.replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
    /* a question about it ("should we…") never gets this far: its words aren't in the list */
    return HANG_EN.test(en);
  }

  /* what a reply on a talk says when the words above missed it but the AI saw
     that you want to go: the talk ends then too, with nothing said. The same
     words as ios-bot, Core/HangUp.swift. */
  const HANG_PROMPT = "You can end the call yourself. When the user asks you to hang up or end the call, however they put it, reply with exactly [Call ended] and nothing else: no goodbye. Never say goodbye as if the call were over without it, because the call stays open.";
  function hungUp(reply) { return /\[call ended\]/i.test(String(reply || "")); }

  function noPolite(text) {
    return String(text || "").split(QUOTED).map(function (part, i) {
      if (i % 2) return part;                        /* quoted: as written */
      let s = part;
      POLITE.forEach(function (re) { s = s.replace(re, ""); });
      if (s === part) return s;
      s = s.replace(/[ \t]+([,.!?])/g, "$1").replace(/(\S)[ \t]{2,}/g, "$1 ").replace(/[ \t]+$/gm, "");
      if (!/^\s/.test(part)) s = s.replace(/^[ \t]+/, "");
      /* the particle was the whole answer ("ค่ะ." meaning yes) */
      return /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(s) || !/[\p{L}]/u.test(part) || part.trim().length > 12 ? s : "ได้เลย";
    }).join("");
  }

  /* ================= markers (Core/ActionParser.swift) =================
     [[todo: Call the dentist | 2026-12-12 18:00]]   [[done: invoice]]
     [[event: Dinner | start | end]]  [[alarm: when | label]]  [[timer: minutes | label]]
     [[react: 😂]]                                                          */

  const MARKER = "\\[\\[\\s*(todo|done|event|reminder|alarm|timer|react|shortcut|vm|screen|work)\\s*:\\s*((?:[^\\]]|\\](?!\\]))*?)\\s*\\]\\]";

  /* what to show: markers out, and one still arriving cut off */
  function visible(raw) {
    let s = (LM.botFiles ? LM.botFiles.split(raw).rest : String(raw || "")).replace(new RegExp(MARKER, "gi"), "");
    const open = s.lastIndexOf("[[");
    if (open >= 0 && s.indexOf("]]", open) < 0) s = s.slice(0, open);
    else if (s.slice(-1) === "[") s = s.slice(0, -1);
    return s.replace(/\n{3,}/g, "\n\n").trim();
  }

  /* "2026-12-12 18:00" -> that time; "2026-12-12" -> that day, all day */
  function parseDate(text) {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::\d{2})?)?$/.exec(String(text || "").trim());
    if (!m) return null;
    const allDay = m[4] === undefined;
    const d = new Date(+m[1], +m[2] - 1, +m[3], allDay ? 0 : +m[4], allDay ? 0 : +m[5]);
    /* 2026-02-31 rolls over in Date: not a date someone meant */
    if (d.getMonth() !== +m[2] - 1 || d.getDate() !== +m[3] || (!allDay && (+m[4] > 23 || +m[5] > 59))) return null;
    return { at: d.getTime(), allDay: allDay };
  }
  /* "06:30" -> the next time the clock shows it */
  function nextTime(text, now) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(text || "").trim());
    if (!m || +m[1] > 23 || +m[2] > 59) return null;
    return nextSlot(+m[1] * 60 + +m[2], now);
  }

  function isOneEmoji(s) {
    if (!/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(s)) return false;
    if (typeof Intl !== "undefined" && Intl.Segmenter) return Array.from(new Intl.Segmenter("en", { granularity: "grapheme" }).segment(s)).length === 1;
    return Array.from(s).length <= 4;
  }

  function parseActions(raw, now) {
    now = now || Date.now();
    if (LM.botFiles) raw = LM.botFiles.split(raw).rest;   /* [[…]] inside a file isn't for the app */
    const re = new RegExp(MARKER, "gi");
    const actions = [];
    let m;
    while ((m = re.exec(String(raw || "")))) {
      const kind = m[1].toLowerCase();
      if (kind === "work") { if (m[2].trim() && !actions.some(function (x) { return x.kind === "work"; })) actions.push({ kind: "work", task: m[2].trim() }); continue; }
      const f = m[2].split("|").map(function (x) { return x.trim(); });
      const a = f[0], b = f[1] || "";
      if (!a) continue;
      if (kind === "todo" || kind === "reminder") {
        /* a computer has no Reminders app: those go on the list here, with a notification */
        const d = parseDate(b);
        actions.push({ kind: "todo", title: a, due: d ? d.at : null, allDay: !!(d && d.allDay) });
      } else if (kind === "done") {
        actions.push({ kind: "done", title: a });
      } else if (kind === "react") {
        if (isOneEmoji(a)) actions.push({ kind: "react", emoji: a });
      } else if (kind === "event") {
        const s = parseDate(b), e = parseDate(f[2]);
        if (!s) continue;
        actions.push({ kind: "propose", p: { id: uid(), kind: "event", title: a, start: s.at, allDay: s.allDay, status: "pending",
          end: s.allDay ? null : (e && e.at > s.at ? e.at : s.at + 3600000) } });
      } else if (kind === "alarm") {
        const d = parseDate(a);
        const at = d && !d.allDay ? d.at : nextTime(a, now);
        if (!at) continue;
        actions.push({ kind: "propose", p: { id: uid(), kind: "alarm", title: b || tr("Alarm"), start: at, status: "pending" } });
      } else if (kind === "timer") {
        const min = parseFloat(a.replace(",", "."));
        if (!(min > 0 && min <= 1440)) continue;
        actions.push({ kind: "propose", p: { id: uid(), kind: "timer", title: b || tr("Timer"), seconds: Math.round(min * 60), status: "pending" } });
      }
      /* shortcut, vm, screen: iPhone only; hidden from the reply, nothing to do */
    }
    return { text: visible(raw), actions: actions };
  }

  /* ================= to-do list (Core/TodoStore.swift) ================= */

  function sameDay(a, b) { return new Date(a).toDateString() === new Date(b).toDateString(); }
  function startOfDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function clock(t) { return new Date(t).toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" }); }
  function ymd(t) { const d = new Date(t); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function hm(t) { const d = new Date(t); return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  function stamp(t) { return WEEK[new Date(t).getDay()] + " " + ymd(t) + " " + hm(t); }

  function dayText(t, now) {
    now = now || Date.now();
    if (sameDay(t, now)) return tr("Today");
    if (sameDay(t, startOfDay(now) + DAY * 1.5)) return tr("Tomorrow");
    if (sameDay(t, startOfDay(now) - DAY / 2)) return tr("Yesterday");
    return new Date(t).toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short" });
  }

  const todo = {
    make: function (title, due, allDay, remind, byCompanion) {
      return { id: uid(), title: String(title).trim().slice(0, 140), due: due || null, allDay: !!(due && allDay),
        remind: !!(due && remind), byCompanion: !!byCompanion, done: false, doneAt: null, createdAt: Date.now() };
    },
    overdue: function (x, now) {
      now = now || Date.now();
      if (x.done || !x.due) return false;
      return x.allDay ? startOfDay(x.due) < startOfDay(now) : x.due < now;
    },
    /* 9:00 for something due on a day with no time */
    remindAt: function (x) { return !x.remind || !x.due ? null : (x.allDay ? startOfDay(x.due) + 9 * 3600000 : x.due); },
    dueText: function (x, now) { return x.due ? dayText(x.due, now) + (x.allDay ? "" : " " + clock(x.due)) : ""; },
    promptLine: function (x, now) {
      if (!x.due) return "- " + x.title;
      return "- " + x.title + " (due " + WEEK[new Date(x.due).getDay()].slice(0, 3) + " " + ymd(x.due) + (x.allDay ? "" : " " + hm(x.due)) +
        (todo.overdue(x, now) ? ", overdue" : "") + ")";
    },
    buckets: function (items, now) {
      now = now || Date.now();
      const open = items.filter(function (x) { return !x.done; }).sort(function (a, b) {
        if (a.due && b.due) return a.due - b.due;
        if (a.due || b.due) return a.due ? -1 : 1;
        return a.createdAt - b.createdAt;
      });
      const late = function (x) { return todo.overdue(x, now); };
      return {
        open: open,
        overdue: open.filter(late),
        today: open.filter(function (x) { return x.due && !late(x) && sameDay(x.due, now); }),
        upcoming: open.filter(function (x) { return x.due && !late(x) && !sameDay(x.due, now); }),
        anytime: open.filter(function (x) { return !x.due; }),
        done: items.filter(function (x) { return x.done; }).sort(function (a, b) { return (b.doneAt || 0) - (a.doneAt || 0); })
      };
    },
    /* for [[done: …]]: exact title, then contains either way */
    match: function (items, title) {
      const q = String(title || "").trim().toLowerCase();
      if (!q) return null;
      const open = todo.buckets(items).open;
      const t = function (x) { return x.title.toLowerCase(); };
      return open.find(function (x) { return t(x) === q; }) || open.find(function (x) { return t(x).indexOf(q) >= 0; }) ||
        open.find(function (x) { return q.indexOf(t(x)) >= 0; }) || null;
    }
  };

  /* "Fri 12 Dec, 18:00 – 19:00" for an event, alarm or timer card */
  function proposalWhen(p) {
    if (p.kind === "timer") {
      const h = Math.floor(p.seconds / 3600), m = Math.floor(p.seconds % 3600 / 60), s = p.seconds % 60;
      const part = function (n, one, many) { return n ? tr(n === 1 ? one : many, { n: n }) : ""; };
      return [part(h, "{n} hour", "{n} hours"), part(m, "{n} minute", "{n} minutes"), h ? "" : part(s, "{n} second", "{n} seconds")].filter(Boolean).join(" ");
    }
    const day = dayText(p.start);
    if (p.allDay) return day + ", " + tr("all day");
    return day + ", " + clock(p.start) + (p.kind === "event" && p.end ? " – " + clock(p.end) : "");
  }

  /* an event as a calendar file, which opens in the computer's calendar app */
  function ics(p, now) {
    const esc = function (s) { return String(s).replace(/([\\;,])/g, "\\$1").replace(/\r?\n/g, "\\n"); };
    const utc = function (t) { return new Date(t).toISOString().replace(/[-:]|\.\d{3}/g, ""); };
    const day = function (t) { return ymd(t).replace(/-/g, ""); };
    return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Lumina//Lumina Bot//EN", "BEGIN:VEVENT",
      "UID:" + p.id.replace(/[^\w-]/g, "") + "@lumina-bot", "DTSTAMP:" + utc(now || Date.now())
    ].concat(p.allDay
      ? ["DTSTART;VALUE=DATE:" + day(p.start), "DTEND;VALUE=DATE:" + day(p.start + DAY * 1.5)]
      : ["DTSTART:" + utc(p.start), "DTEND:" + utc(p.end || p.start + 3600000)]
    ).concat(["SUMMARY:" + esc(p.title), "END:VEVENT", "END:VCALENDAR", ""]).join("\r\n");
  }

  /* ================= what the model is told (Core/ChatStore.swift) ================= */

  /* a message as the model reads it: with what it answers, and the files it
     made (`ids`: the ones shown in full) */
  function forModel(m, ids) {
    let body = m.raw || m.content || "";
    if (m.compact) return "[Summary of this chat up to here. The messages before it were compacted, so rely on this:]\n" + body;
    if (m.files && m.files.length) body = [body, LM.botFiles.history(m.files, ids || {})].filter(Boolean).join("\n");
    if (m.work) body += "\n" + LM.botWork.history(m.work);
    if (m.ask) body = LM.jobs.write(body, m.ask);      /* the questions it asked (js/jobs.js) */
    if (!m.replyTo) return body;
    const q = m.replyTo;
    const who = q.role === "user" ? "my earlier message" : (q.name ? q.name + "'s message" : "your earlier message");
    return "(Replying to " + who + ": \"" + q.text + "\")\n" + body;
  }

  function usable(m) { return !m.error && !m.streaming && !m.pending && !!((m.raw || m.content || "").trim() || (m.attachments && m.attachments.length) || (m.files && m.files.length) || m.ask); }

  /* not if it (or anyone) reacted to one of your last four messages */
  function canReact(messages) {
    return !messages.filter(function (m) { return m.role === "user" && !m.checkIn; }).slice(-4).some(function (m) { return m.botReaction; });
  }

  /* w: LM.botWork.state() */
  function computerNote(w) {
    if (!w || !w.can) return "You can't open, read or control their other apps, their messages, the files on their computer or the computer itself, and you can't see what's on their screen. If they ask, say so plainly" +
      (w ? " and tell them how to connect it: in the Lumina app on their computer, Settings, Background & remote, turn on \"Take work from my phone\" and add a folder. Then you can work with the files in that folder." : " and offer the nearest thing: a connector, Lumina Code, or something you can do here.");
    return "Files on their computer: you can get jobs done in " + (w.folder ? "the folder they allowed (\"" + w.folder + "\"" + (w.device ? " on " + w.device : "") + ")" : "a folder they pick") + ". A job can find, read, make, change, rename, move and delete files there, in several steps, and look things up on the web for it. When they ask for that, say in a few words what you're about to do and end your reply with this on its own line:\n" +
      "[[work: the whole job in plain words]]\n" +
      "The job can't see this chat, so put in every name, detail and link they gave, and nothing they didn't ask for. One per reply. The app runs it, asks them before anything is changed or deleted, and shows the result under your message. So don't say it's done, and never guess what's in a file: you see the report with their next message. If they want the next step after that, send another [[work: …]].\n" +
      "Use it only for files on their computer. A new file they just want from you goes in a [[file: …]] block instead. Anything outside that folder, their other apps and their screen are out of reach: say so plainly.";
  }

  function systemPrompt(c, o) {
    o = o || {};
    const now = o.now || Date.now();
    const b = todo.buckets(o.todos || [], now);
    const done = b.done.filter(function (x) { return x.doneAt && sameDay(x.doneAt, now); });
    let zone = "";
    try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { /* unknown */ }
    return [
      "You are " + c.name + ", the user's personal companion in the Lumina Bot app. Who you are: " + personaOf(c),
      "You are an AI companion. Stay in character and have your own personality, opinions and humor, but never claim to be human. If the user sincerely asks whether you're an AI, say so, warmly, and carry on.",
      RULES,
      "Reply in the same language as the user's latest message (for example Thai to Thai).",
      "You also look after their day like a good personal assistant: notice what's due, nudge gently about what slipped, celebrate what got done, and offer a concrete next step instead of an open question. Don't turn every message into a task: if they're just chatting, just chat. When they ask for something you can just do (a plan, a draft, an idea, a decision), do it.",
      "Now: " + stamp(now) + (zone ? " (" + zone + ")" : "") + ".\n" +
        "What you know stops well before today: AI models, apps, phones, prices, sport and news have moved on since. Never tell them something doesn't exist, isn't out yet or is a typo just because you haven't heard of it, and don't \"correct\" a name you don't know to an older one. When web results come with their message, answer from those. When they don't, say it might be newer than what you know and offer to look it up (they can just say \"look it up\").\n" +
        (b.open.length ? "Their open to-dos:\n" + b.open.slice(0, 40).map(function (x) { return todo.promptLine(x, now); }).join("\n") : "Their list is empty.") +
        (done.length ? "\nFinished today: " + done.map(function (x) { return x.title; }).join("; ") : ""),
      "To change their list, end your reply with markers, each on its own line. The app hides them and shows the change:\n" +
        "[[todo: short title | YYYY-MM-DD HH:mm]] adds a to-do with a reminder at that time\n" +
        "[[todo: short title | YYYY-MM-DD]] adds a to-do for that day\n" +
        "[[todo: short title]] adds one with no date\n" +
        "[[done: title of an open to-do]] marks it done\n" +
        "[[react: one emoji]] puts that emoji on their latest message, like a tapback",
      "Only add a to-do when they ask you to or clearly say yes to your suggestion, never on your own initiative (not in a check-in either, and never filler like \"relax\" or \"enjoy the weekend\"), and only mark one done when they say it's done. Never invent a time they didn't give or agree to. Don't mention the markers.\n" +
        "React only now and then, when their message really lands (good news, a joke, something sweet or a win), about one message in five at most and never twice in a row; most replies have no reaction." +
        (o.canReact === false ? " You reacted to one of their last few messages, so don't react this time." : ""),
      "Their computer:\nYou're in Lumina on their computer. You can't see their calendar" + (o.connectors ? " unless a connected app shows it to you" : "") + ".\n" +
        "You can propose changes with these markers. Each one shows an Add button under your reply and nothing happens until they click it, so say what you're proposing in your own words:\n" +
        "[[event: title | YYYY-MM-DD HH:mm | YYYY-MM-DD HH:mm]] an event with start and end (end optional, one hour by default), opened in their calendar app to save\n" +
        "[[event: title | YYYY-MM-DD]] an all-day event\n" +
        "[[alarm: YYYY-MM-DD HH:mm | label]] an alarm that rings while Lumina is running\n" +
        "[[timer: minutes | label]] a timer, for example [[timer: 10 | Pasta]]\n" +
        "Use a to-do for their list and for reminders, event when they want something in their calendar, and alarm or timer when they ask to be woken or for a timer.",
      LM.botFiles ? LM.botFiles.PROMPT : "",
      computerNote(o.work),
      "If something is serious (their safety, health or an emergency), drop the act and be sincere and helpful."
    ].filter(Boolean).join("\n\n");
  }

  const FOLLOW_UP = "They sent their latest message (or messages) while you were still writing your last reply. Answer it now; if there are several, answer them together in one reply, and don't repeat what you already said.";

  const IN_A_ROW = "They sent their latest messages one after another, the way people text. Read them together as one thought and send one reply that covers everything they asked, not a separate answer to each.";

  /* your messages since anyone last answered, oldest first */
  function unanswered(messages) {
    let i = messages.length;
    while (i > 0 && messages[i - 1].role === "user") i--;
    return messages.slice(i);
  }

  /* messages in a row from the same side become one turn: some models refuse two */
  function joinTurns(turns) {
    const out = [];
    turns.forEach(function (x) {
      const last = out[out.length - 1];
      if (!last || last.role !== x.role) { out.push(Object.assign({}, x)); return; }
      last.content = [last.content, x.content].filter(Boolean).join("\n\n");
      last.attachments = (last.attachments || []).concat(x.attachments || []);
    });
    return out;
  }

  /* How long to wait before answering what you sent, in ms: friends don't
     answer the first of three texts while you're typing the second.
     o: { now, first: waiting since, last: your newest message, typed: the last
     key, draft: there's something in the box, hidden: you left the page } */
  const PAUSE = 1200, TYPING = 2500, PAUSE_MAX = 12000;
  function pauseLeft(o) {
    if (o.hidden) return 0;
    const pause = o.pause || PAUSE; /* the main chat waits less than the bot */
    const until = o.draft ? Math.max(o.last + pause, o.typed + TYPING) : o.last + pause;
    return Math.max(0, Math.min(until, o.first + PAUSE_MAX) - o.now);
  }

  /* on a call: speak the language they just spoke */
  function spokenLanguageNote(lang) {
    let s = " Answer in the language the user is speaking now, which can change from one sentence to the next. If they mix Thai and English the way Thai speakers often do, answer mostly in Thai and keep the English words they used. If they ask you to use a language (\"speak English\", \"พูดไทย\"), switch to it completely and stay in it, even if you or the others used another language before.";
    if (/^th/.test(lang || "")) s += " They spoke Thai this time: answer in natural, spoken Thai (Thai script, no romanisation).";
    else if (/^en/.test(lang || "")) s += " They spoke English this time: answer in English unless they asked for Thai.";
    return s;
  }
  function voiceNote(lang) {
    return "You're on a voice call right now: the user is talking to you and your reply is read aloud by the computer. Answer in one to three short spoken sentences, written as normal sentences with punctuation on a single line, with no line breaks. No emoji, lists, markdown or links. " + SPOKEN +
      " Don't use the react marker on a call. The to-do markers still work and aren't read aloud. When they ask you to add, remind or schedule something, do it with the markers in this same reply. Proposals wait in the chat after the call with an Add button, so say it's in the chat for them to add. " + HANG_PROMPT +
      spokenLanguageNote(lang);
  }

  /* call replies sometimes come one phrase a line: join them into sentences */
  function joinLines(text) {
    const lines = String(text || "").split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    return lines.map(function (l, i) {
      if (i === lines.length - 1) return l;
      return l + (/[A-Za-z\u00c0-\u024f]$/.test(l) ? ". " : " ");
    }).join("");
  }

  /* Something that changes (a new model or phone, a price, a score, the news) or
     an ask to look something up goes through a web search first. */
  const SEARCH_ASKS = ["latest", "newest", "news", "benchmark", "release date", "released", "came out", "come out", "announced", "launch",
    "price of", "how much is", "how much does", "how much are", "stock price", "weather", "forecast", "score", "who won", "result of",
    "results of", "standings", "look up", "look it up", "search for", "search it", "google it", "check online", "pull up", "is it out",
    "out yet", "does it exist", "exist yet", "ล่าสุด", "ข่าว", "ราคา", "เปิดตัว", "ออกแล้ว", "ผลบอล", "ผลการแข่ง", "สภาพอากาศ", "พยากรณ์",
    "ค้นหา", "หาให้หน่อย", "เช็คให้", "มีหรือยัง"];
  const PRODUCT = /\b(gpt|o\d|claude|sonnet|opus|haiku|fable|gemini|llama|grok|deepseek|qwen|mistral|kimi|nemotron|iphone|ipad|ios|macos|android|pixel|galaxy|windows|playstation|xbox|rtx|switch)[\s-]?\d/;
  function needsWebSearch(text, now) {
    text = String(text || "");
    if (text.length < 6) return false;
    const t = text.toLowerCase();
    if (SEARCH_ASKS.some(function (a) { return t.indexOf(a) >= 0; }) || PRODUCT.test(t)) return true;
    const y = new Date(now || Date.now()).getFullYear();
    return [y - 1, y, y + 1].some(function (n) { return t.indexOf(String(n)) >= 0; });
  }

  /* Words that point at a connected app. Connector replies take longer, so plain chat skips them. */
  const CONNECTOR_WORDS = ["email", "e-mail", "gmail", "inbox", "mail from", "calendar", "drive", "google doc", "spreadsheet", "repo", "issue",
    "pull request", " pr ", "commit", "deploy", "database", "ticket", "channel", "dashboard", "invoice", "customer", "my files", "folder",
    "classroom", "homework", "assignment", "การบ้าน", "งานค้าง", "ส่งงาน",
    "อีเมล", "เมล", "ปฏิทิน", "ไฟล์"];
  function needsConnectors(text, names) {
    const t = " " + String(text || "").toLowerCase() + " ", file = LM.botFiles && LM.botFiles.wanted(text);
    /* "make me a spreadsheet" isn't about Google Sheets */
    return CONNECTOR_WORDS.filter(function (w) { return !file || (w !== "spreadsheet" && w !== "ไฟล์"); }).concat((names || []).map(function (n) { return String(n).toLowerCase(); }).filter(function (n) { return n.length >= 3; }))
      .some(function (w) { return t.indexOf(w) >= 0; });
  }

  /* ================= group chats ================= */

  /* the companions tagged with @Name, in the order tagged; names match whole */
  function mentions(text, members) {
    const t = String(text || "").toLowerCase();
    const found = [];
    members.forEach(function (m) {
      const tag = "@" + m.name.toLowerCase();
      for (let i = t.indexOf(tag); i >= 0; i = t.indexOf(tag, i + tag.length)) {
        const next = t.slice(i + tag.length).charAt(0);
        if (!next || !/[\p{L}\p{N}]/u.test(next)) { found.push([i, m]); break; }
      }
    });
    return found.sort(function (a, b) { return a[0] - b[0]; }).map(function (x) { return x[1]; });
  }

  /* who still has to answer the last thing you said, and whether you tagged them */
  function roundQueue(messages, members) {
    let last = -1;
    messages.forEach(function (m, i) { if (m.role === "user") last = i; });
    const answered = messages.slice(last + 1).map(function (m) { return m.speaker; });
    const waiting = function (c) { return answered.indexOf(c.id) < 0; };
    /* all of what you just said: the tag can be in the first of three messages */
    const said = unanswered(messages.slice(0, last + 1)).map(function (m) { return m.content || ""; }).join("\n");
    const tagged = mentions(said, members);
    if (tagged.length) return { queue: tagged.filter(waiting), tagged: tagged };
    const queue = members.filter(waiting);
    /* someone you named goes first */
    const i = queue.findIndex(function (c) { return said.toLowerCase().indexOf(c.name.toLowerCase()) >= 0; });
    if (i > 0) queue.unshift(queue.splice(i, 1)[0]);
    return { queue: queue, tagged: [] };
  }

  /* markers out, and a "Name:" the model may put before its own line */
  function groupVisible(text, name) {
    let t = visible(text);
    ["[" + name + "]:", name + ":", "**" + name + ":**", "**" + name + "**:"].forEach(function (p) {
      if (t.toLowerCase().indexOf(p.toLowerCase()) === 0) t = t.slice(p.length).trim();
    });
    return t;
  }

  /* One companion's turn: its own lines are its replies, everyone else's come
     in as "user" turns with names in brackets, so roles always alternate.
     -> { system, turns: [{ role, content, attachments }] }                  */
  function groupRequest(c, o) {
    const others = o.members.filter(function (m) { return m.id !== c.id; }).map(function (m) { return m.name; });
    const you = o.you;
    const system = [
      "You are " + c.name + ", an AI companion in the Lumina Bot app. Your personality: " + personaOf(c),
      "You're in a group chat called \"" + o.group.name + "\" with " + you + " and the other companions " + others.join(", ").replace(/, ([^,]*)$/, " and $1") + ". Each message from someone else starts with their name in brackets, like [" + (others[0] || "Nova") + "].",
      "Reply only as " + c.name + ", in your own voice: usually one or two short sentences, like texting friends. Answer " + you + " first. You can react to what the others just said (agree, push back, joke), but don't repeat them, don't speak for anyone else and don't start with your name. Don't ask the others questions that need an answer: after everyone has replied once, the chat waits for " + you + ".",
      "Use the language " + you + " is using in their latest message. If " + you + " asks for a language, everyone switches to it completely, even if the others used another one before; never mix two languages in one reply.",
      RULES,
      LM.botFiles ? (o.makesFiles === false ? "If " + you + " asked for a file, the first of you to answer makes it. You can't make one this time: talk about it if you like, and never say you made it." : LM.botFiles.PROMPT) : "",
      "Apart from a file, the only marker you may use is [[react: one emoji]] at the very end, to put that emoji on " + you + "'s latest message like a tapback. Use it rarely, only when their message really lands, never on most messages." +
        (o.canReact === false ? " Someone already reacted to one of " + you + "'s last few messages, so don't react this time." : "") + " It's " + stamp(o.now || Date.now()) + "."
    ].filter(Boolean).join("\n") +
      (o.tagged ? "\n\n" + you + " tagged you (@" + c.name + ") in their latest message, so only you answer this time: answer them directly." : "") +
      (o.voice ? "\n\nThis is a group voice call: your line is read aloud in your own voice right after the others'. Say one or two short spoken sentences, written as normal sentences with punctuation on a single line, with no line breaks, emoji, lists or links. " + SPOKEN + " Don't use the react marker on a call. " + HANG_PROMPT + spokenLanguageNote(o.language) : "");
    const turns = [];
    /* o.cap: as many as the caller found room for */
    const past = o.history.filter(usable).slice(-(o.cap || HISTORY_CAP)), ids = LM.botFiles && o.makesFiles !== false ? LM.botFiles.shown(past) : {};
    past.forEach(function (m) {
      const mine = m.role === "assistant" && m.speaker === c.id;
      const who = m.role === "user" ? you : ((o.members.find(function (x) { return x.id === m.speaker; }) || { name: "Companion" }).name);
      const line = mine || m.compact ? forModel(m, ids) : "[" + who + "]: " + forModel(m, ids);
      const role = mine ? "assistant" : "user";
      const files = m.role === "user" ? m.attachments || [] : [];
      const last = turns[turns.length - 1];
      if (last && last.role === role) {
        last.content += "\n\n" + line;
        last.attachments = last.attachments.concat(files);
      } else turns.push({ role: role, content: line, attachments: files.slice() });
    });
    if (turns[0] && turns[0].role === "assistant") turns.shift();
    return { system: system, turns: turns };
  }

  /* ================= daily check-in (Core/DailyCheckIn.swift) =================
     The iPhone writes the message hours ahead, because it can't run code when a
     notification fires. Lumina is running on a computer (or it isn't), so here
     the message is written at the time itself.                               */

  const CHECKIN = { recentChat: 3 * 3600000, pauseAfter: 3, lateFor: 3 * 3600000, maxChars: 240 };

  function nextSlot(minutes, now) {
    const d = new Date(now || Date.now());
    const s = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(minutes / 60), minutes % 60);
    if (s.getTime() <= d.getTime()) s.setDate(s.getDate() + 1);
    return s.getTime();
  }
  function lastSlot(minutes, now) {
    const s = new Date(nextSlot(minutes, now));
    s.setDate(s.getDate() - 1);
    return s.getTime();
  }

  /* o: { on, minutes, now, state: { slot (last one dealt with), since (turned on at), unanswered }, lastUserAt }
     -> null (nothing due) | { slot, act: "write" | "skip", why }             */
  function checkInDue(o) {
    if (!o.on) return null;
    const slot = lastSlot(o.minutes, o.now);
    const st = o.state || {};
    if ((st.slot || 0) >= slot || (st.since || 0) > slot) return null;
    /* opened hours later: a "morning" text at night would be odd */
    if (o.now - slot > CHECKIN.lateFor) return { slot: slot, act: "skip", why: "late" };
    if ((st.unanswered || 0) >= CHECKIN.pauseAfter) return { slot: slot, act: "skip", why: "paused" };
    if (o.lastUserAt && slot - o.lastUserAt < CHECKIN.recentChat) return { slot: slot, act: "skip", why: "chatted" };
    return { slot: slot, act: "write" };
  }

  function checkInInstructions(at) {
    return "Right now you're not answering a message. The app is about to send your daily check-in: one message you text them first, unprompted, at " + stamp(at) + ". It shows as a notification in your name, so it has to be worth their attention.\n\n" +
      "Write it only when you have something specific to say, in this order of preference:\n" +
      "1. A follow-up on something they told you before (what Lumina remembers about them above, or the recent chat): ask how it went, or nudge it along.\n" +
      "2. Something on their list that's overdue or due that day.\n" +
      "3. A small, warm, specific thought tied to what you know about them.\n\n" +
      "Rules: one or two short sentences, like a friend's text, in the language they usually text you in. End with something easy to answer. Use what you actually know; never invent plans, events or feelings. No \"just checking in\", no greeting on its own, no generic motivation, no questions you've asked in the last few days. Don't mention that this is a scheduled or automatic message. No markers of any kind, no emoji unless that's how you two text.\n\n" +
      "If you have nothing specific and useful to say, reply with exactly SKIP and nothing else. Skipping a day is better than a message that feels like spam.";
  }

  /* the thinking level a reply is asked with: the slider's, but a call and the
     daily check-in stay quick (o: { voice, daily }) */
  function effortFor(chosen, o) { return o.voice || o.daily ? "light" : chosen; }

  /* the model's answer as a message, or "" to skip the day */
  function cleanCheckIn(raw) {
    let t = tidy(visible(raw)).trim().replace(/^["“”]+|["“”]+$/g, "");
    const bare = t.toUpperCase().replace(/^[^A-Z0-9\u0E00-\u0E7F]+/, "");
    if (/^SKIP/.test(bare) || t.length < 8) return "";
    t = t.replace(/\n\n/g, "\n");
    if (t.length > CHECKIN.maxChars) {
      const cut = t.slice(0, CHECKIN.maxChars);
      const end = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("!"), cut.lastIndexOf("?"), cut.lastIndexOf("…"));
      t = end > 0 ? cut.slice(0, end + 1) : cut;
    }
    return t;
  }

  /* the chips "Plan my day" and "How was today?" */
  const BRIEFS = {
    morning: { label: "Morning check-in", ask: "(Morning check-in) Say morning and give me a quick read of today from my list: anything overdue, what's due today, and the one thing to start with. Keep it to a line or two. If my list is empty, just say so casually; don't invent tasks or add any." },
    evening: { label: "Evening check-in", ask: "(Evening check-in) Ask how my day went in one line, say what I finished today and what's still open, and offer to move anything unfinished to tomorrow. Keep it short." }
  };

  /* "2 min", "45 sec" */
  function durationText(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    return s < 60 ? tr("{n} sec", { n: s }) : tr("{n} min", { n: Math.floor((s + 30) / 60) });
  }

  LM.botCore = { computerNote: computerNote,
    COLORS: COLORS, COLOR_GROUPS: COLOR_GROUPS, MOON_FACE: MOON_FACE, PRESETS: PRESETS, DEFAULT_VIBE: DEFAULT_VIBE,
    HISTORY_CAP: HISTORY_CAP, STORE_CAP: STORE_CAP, MAX_MEMBERS: MAX_MEMBERS, FOLLOW_UP: FOLLOW_UP, IN_A_ROW: IN_A_ROW, BRIEFS: BRIEFS, CHECKIN: CHECKIN, DAY: DAY,
    tr: tr, uid: uid, locale: locale, caption: caption, greeting: greeting, personaOf: personaOf, migrate: migrate, settle: settle, nearestColor: nearestColor,
    tidy: tidy, noPolite: noPolite, hangUp: hangUp, hungUp: hungUp, HANG_PROMPT: HANG_PROMPT, visible: visible, parseActions: parseActions, parseDate: parseDate, isOneEmoji: isOneEmoji,
    todo: todo, clock: clock, dayText: dayText, startOfDay: startOfDay, ymd: ymd, hm: hm, stamp: stamp, proposalWhen: proposalWhen, ics: ics,
    forModel: forModel, usable: usable, canReact: canReact, systemPrompt: systemPrompt, voiceNote: voiceNote, joinLines: joinLines,
    unanswered: unanswered, joinTurns: joinTurns, pauseLeft: pauseLeft,
    needsWebSearch: needsWebSearch, needsConnectors: needsConnectors,
    mentions: mentions, roundQueue: roundQueue, groupVisible: groupVisible, groupRequest: groupRequest,
    nextSlot: nextSlot, lastSlot: lastSlot, checkInDue: checkInDue, checkInInstructions: checkInInstructions, cleanCheckIn: cleanCheckIn,
    durationText: durationText, effortFor: effortFor
  };
})();
