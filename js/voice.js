/* Lumina AI — voice chat (website and desktop app).
   Talk with Lumina like a call, inside the chat: a small Lumi and a few
   controls take the message box's place, the chat stays in view, and what
   each of you says lands in it as a bubble marked with a voice icon. It
   listens, the reply streams in from /api/chat like any message, and it
   reads the reply out loud sentence by sentence while it is still being
   written. Then it listens again. Talk over it, tap Lumi or press Space to
   cut it off.

   - Listening: the browser's own speech recognition where it works (Chrome,
     Edge, Safari), otherwise Whisper running on this computer (the desktop
     app, Firefox), in a worker so the window never waits for it
     (js/whisper.js). Electron has the recognition object but Google's service
     refuses it, so the desktop app always uses Whisper. A "network" error
     from the browser service falls back to Whisper for the rest of the call.
     Thai or English is picked by itself; there is nothing to set.
   - A pause ends your turn: a short one when the sentence sounds finished,
     a long one when it clearly isn't (turnPause). Tapping the face sends it
     at once.
   - Speaking (js/tts.js): Lumina's own voices, the system's otherwise, or
     the one chosen in the settings here. The next sentence is made while
     this one plays.
   The same bar carries Lumina Bot (js/bot.js) and Lumina Code (js/code.js):
   they pass a host that says who is talking, how they look and sound, and
   where the words go.
   Settings live in localStorage (lumina.voice.v1), not the account.      */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const KEY = "lumina.voice.v1";
  const DEFAULTS = { engine: "auto", lang: "", voiceURI: "", voiceURITh: "", speed: 1, bargeIn: false };
  /* how long a pause ends your turn: see turnPause. Never under two and a half
     seconds, so stopping for two to think doesn't cut you off. */
  const PAUSE_DONE = 2500, PAUSE_OPEN = 3000, PAUSE_MORE = 4500, PAUSE_HANG = 700;
  const PAUSE_DICTATE = 1200;     /* dictation writes a stretch down after this */
  const EARLY_MS = 500;           /* after this much of it, writing down what you said starts already... */
  const EARLY_FAST_MS = 1500;     /* ...on a computer that takes no longer than this for a turn */
  const MAX_TURN_MS = 25000;      /* the speech model takes this much at a time: a longer turn goes in parts */
  const MAX_TALK_MS = 180000;     /* the browser's own: sent anyway after this */

  const LANGS = [
    ["en-US", "English"], ["th-TH", "ไทย (Thai)"], ["ja-JP", "日本語"], ["zh-CN", "中文"],
    ["ko-KR", "한국어"], ["es-ES", "Español"], ["fr-FR", "Français"], ["de-DE", "Deutsch"]
  ];

  const isDesktop = !!window.luminaDesktop;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  function prefs() {
    try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(KEY) || "{}")); }
    catch (e) { return Object.assign({}, DEFAULTS); }
  }
  function savePrefs(p) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) { /* private mode */ } }

  function defaultLang() {
    const n = String(navigator.language || "en-US");
    const hit = LANGS.find(function (l) { return l[0].slice(0, 2) === n.slice(0, 2); });
    return hit ? hit[0] : "en-US";
  }
  function browserSttOk() { return !!SR && !isDesktop; }

  /* ================= text → speakable sentences ================= */

  function speakable(s) {
    return String(s || "")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/^\s{0,3}(?:[-*+]|\d+[.)])\s+/gm, "")
      .replace(/^\s*\|?[-:| ]+\|[-:| ]*$/gm, " ")
      .replace(/[#*_>~|]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  /* Cuts a streaming reply into sentences. Code blocks are not read out:
     the first one is replaced by a short note that the code is in the chat. */
  function Chunker(emit, codeNote) {
    let buf = "", inCode = false, saidCode = false, began = false;
    function out(s) { s = speakable(s); if (/[\p{L}\p{N}]/u.test(s)) { began = true; emit(s); } }
    /* the very first phrase goes out at a comma, so the voice starts sooner
       (in Thai at the first space, below) */
    function early(s) {
      const m = !began && s.length > 28 && !/[ก-๙]/.test(s) && /^[\s\S]{12,}?[,;:](?= [a-z])/i.exec(s);
      return m ? m[0].length : 0;
    }
    function cutAt(seg, final) {
      const re = /[.!?…。！？]+["'”’)\]]?(?=\s)|\n/g;
      let m;
      while ((m = re.exec(seg))) {
        const end = m.index + m[0].length;
        if (end < 12 && !final && m[0] !== "\n") continue; /* "Mr." or "1." alone: wait */
        return early(seg.slice(0, end)) || end;
      }
      /* Thai has no full stops: a space between two Thai words ends a phrase */
      if (/[ก-๙]/.test(seg)) {
        const sp = /[ก-๙] (?=[ก-๙])/g, least = began ? 60 : 10;
        while ((m = sp.exec(seg))) if (m.index >= least) return m.index + 2;
      } else if (early(seg)) return early(seg);
      if (seg.length > 140) {
        const sp = seg.lastIndexOf(" ", 140);
        if (sp > 40) return sp + 1;
      }
      return -1;
    }
    function drain(final) {
      for (;;) {
        if (inCode) {
          const close = buf.indexOf("```");
          if (close < 0) { buf = final ? "" : buf.slice(-2); return; }
          buf = buf.slice(close + 3).replace(/^[^\n]*\n?/, "");
          inCode = false;
          continue;
        }
        const fence = buf.indexOf("```");
        const seg = fence >= 0 ? buf.slice(0, fence) : buf;
        const cut = cutAt(seg, final || fence >= 0);
        if (cut > 0) { out(seg.slice(0, cut)); buf = buf.slice(cut); continue; }
        if (fence >= 0) {
          out(seg);
          if (!saidCode) { emit(codeNote()); saidCode = true; }
          buf = buf.slice(fence + 3);
          inCode = true;
          continue;
        }
        if (final) { out(seg); buf = ""; }
        /* a lone "`" or "``" at the end may be the start of a fence */
        return;
      }
    }
    /* [[todo: …]] and friends change the list; they are never read out */
    function unmarked() { buf = buf.replace(/\[\[[^\]]*\]\]/g, ""); }
    return {
      push: function (t) {
        buf += t;
        unmarked();
        if (/`{1,2}$|\[$/.test(buf)) return;
        const open = buf.lastIndexOf("[[");
        if (open < 0) { drain(false); return; }
        const held = buf.slice(open);
        buf = buf.slice(0, open);
        drain(false);
        buf += held;
      },
      end: function () { unmarked(); buf = buf.replace(/\[\[[^\]]*$/, ""); drain(true); }
    };
  }

  /* "speak English" / "พูดภาษาไทย" on the call switches the listening language */
  function requestedLanguage(text) {
    const t = String(text || "").toLowerCase();
    if (t.split(/\s+/).length > 8 || t.length > 60) return null;
    const asks = ["speak", "talk", "use", "switch", "in ", "พูด", "ใช้", "เปลี่ยน", "ภาษา"];
    if (!asks.some(function (a) { return t.indexOf(a) >= 0; })) return null;
    if (/english|อังกฤษ/.test(t)) return "en-US";
    if (/thai|ภาษาไทย|พูดไทย/.test(t)) return "th-TH";
    return null;
  }

  /* ================= when your turn is over ================= */

  /* words nobody ends a sentence on */
  const MORE_EN = /(?:^|\s)(?:and|but|or|so|because|cause|cos|if|then|when|while|that|which|who|the|a|an|to|of|with|for|from|at|in|on|my|your|our|their|is|are|was|i|um+|uh+|er+|like|also|plus|maybe|about|than|as|let me|i want|i need|can you|could you|please can)$/i;
  const MORE_TH = /(?:และ|แต่|หรือ|เพราะ|เพราะว่า|ถ้า|แล้วก็|ก็คือ|คือ|ว่า|ที่|ซึ่ง|กับ|ของ|ให้|จะ|เอ่อ|อืม|แบบ|แบบว่า|ก็|อยาก|ช่วย|ต้อง|ตอน|เมื่อ|จาก|ไป)$/;
  /* and ways people do end one */
  const DONE_TH = /(?:ครับ|ค่ะ|คะ|คับ|นะ|จ้า|จ้ะ|ไหม|มั้ย|หรือเปล่า|รึเปล่า|หรือยัง|รึยัง|หน่อย|ด้วย|ที|เลย|แล้ว|ล่ะ|อ่ะ|อะไร|ยังไง|เท่าไหร่|กี่โมง|ที่ไหน|เมื่อไหร่|ได้|ดี)$/;
  const DONE_EN = /(?:^|\s)(?:please|thanks|thank you|today|tonight|tomorrow|yesterday|now|right|okay|ok|yet|too|me|it|list|done)$/i;

  /* how long to wait after `text` before answering, in ms */
  function turnPause(text) {
    const t = String(text || "").trim();
    if (!t) return PAUSE_OPEN;
    if (/(?:…|\.\.\.|[,;:\-–—])$/.test(t)) return PAUSE_MORE;
    const bare = t.replace(/[.!?。！？"'”’)\]]+$/, "").trim();
    if (MORE_EN.test(bare) || MORE_TH.test(bare)) return PAUSE_MORE;
    /* a full stop says nothing: the recognizer puts one after half a sentence too */
    if (/[?？]["'”’)\]]?$/.test(t)) return PAUSE_DONE;
    if (/[ก-๙]$/.test(bare)) return DONE_TH.test(bare) ? PAUSE_DONE : PAUSE_OPEN;
    return DONE_EN.test(bare) && bare.split(/\s+/).length > 2 ? PAUSE_DONE : PAUSE_OPEN;
  }

  /* the same on a talk: "hang up" is finished as soon as it's said */
  function pauseFor(text) { return host.hangUp && host.hangUp(text) ? PAUSE_HANG : turnPause(text); }

  const THAI = /[\u0E00-\u0E7F]/;
  /* the language to listen in when nothing says otherwise: what you last wrote */
  function lastLang(messages) {
    const m = (messages || []).filter(function (x) { return x.role === "user" && x.content; }).pop();
    return m && THAI.test(m.content) ? "th-TH" : "";
  }

  /* ================= voices ================= */

  function allVoices() { return LM.tts.voices(); }
  function voiceScore(v) { return LM.tts.score(v); }
  function pickVoice(langCode, p) { return LM.tts.best(langCode, langCode.slice(0, 2) === "th" ? p.voiceURITh : p.voiceURI); }
  function langOf(text, fallback) { return /[฀-๿]/.test(text) ? "th-TH" : (fallback && fallback.slice(0, 2) !== "th" ? fallback : "en-US"); }

  /* ================= on-device Whisper (js/whisper.js) ================= */

  function downsample(chunks, rate) {
    let len = 0; chunks.forEach(function (c) { len += c.length; });
    const all = new Float32Array(len);
    let o = 0; chunks.forEach(function (c) { all.set(c, o); o += c.length; });
    if (rate === 16000) return all;
    const k = rate / 16000, out = new Float32Array(Math.floor(len / k));
    for (let i = 0; i < out.length; i++) {
      const x = i * k, i0 = Math.floor(x), f = x - i0;
      out[i] = all[i0] * (1 - f) + (all[i0 + 1] || 0) * f;
    }
    return out;
  }

  /* ================= the call ================= */

  const call = {
    on: false,
    phase: "idle",      /* connecting · listening · transcribing · thinking · speaking · ended */
    muted: false,
    lang: "en-US",
    engine: "browser",
    queue: [],
    streamDone: true,
    speakingNow: null,
    startedAt: 0,
    turn: 0,
    auto: false,        /* hear Thai or English, whichever is spoken */
    who: "",            /* who is talking (Lumina Bot group calls) */
    hearMs: 0           /* how long writing down the last turn took */
  };

  /* The other end of the call. Lumina's chat is the default; js/bot.js passes
     its own. A host has: title, busy(), stop(), send(text, out) -> { error },
     where out.delta(text) streams a reply and out.line(text, who) hands over a
     whole one. A bot host adds: bot: true, who, members, lang, auto,
     mount(el), voice(who, lang), clean(text), tone(start), onPhase(phase),
     onEnd(), hangUp(text): true when that asks to end the talk.
     Any host may add: seat(), the element whose .composer (or [data-talk-seat])
     the bar replaces; gone(), true once what you were talking in is closed.  */
  const chatHost = {
    title: "Lumina",
    clean: null,
    hangUp: function (text) { return !!LM.botCore && LM.botCore.hangUp(text); },
    busy: function () { return LM.chat.generating; },
    stop: function () { LM.chat.stopGeneration(); },
    send: async function (text, out) {
      const hook = function (d) { out.delta(d); };
      LM.chat.onVoiceDelta = hook;
      LM.chat.speaking = true;      /* js/chat.js marks both messages, and answers quickly */
      try {
        const msg = await LM.chat.sendText(text);
        if (!msg) return { error: t("I couldn't send that. Check the chat for details.", "ส่งข้อความไม่ได้ ดูรายละเอียดในแชตนะ") };
        if (msg.error && !msg.stopped) return { error: speakable(msg.error.title) || t("Something went wrong.", "มีบางอย่างผิดพลาด") };
        return {};
      } finally { if (LM.chat.onVoiceDelta === hook) { LM.chat.onVoiceDelta = null; LM.chat.speaking = false; } }
    }
  };
  let host = chatHost;
  let els = {};
  let audio = null;     /* { stream, ctx, analyser, proc, level } */
  let rec = null;       /* SpeechRecognition while listening in the browser */
  let silenceTimer = null, maxTimer = null, ticker = null, raf = 0;
  let whisperTurn = null;
  let bargeHits = 0, testing = null;

  function t(en, th) { return call.lang.slice(0, 2) === "th" ? th : en; }

  function setPhase(ph, text) {
    call.phase = ph;
    if (!els.root) return;
    els.root.dataset.phase = ph;
    if (host.onPhase) host.onPhase(ph, call.who, call.muted);
    const label = text || {
      connecting: t("Starting…", "กำลังเริ่ม…"),
      listening: call.muted ? t("Muted", "ปิดไมค์อยู่") : t("Listening…", "กำลังฟัง…"),
      transcribing: t("Got it…", "รับทราบ…"),
      thinking: t("Thinking…", "กำลังคิด…"),
      speaking: t("Talk or tap to interrupt", "พูดแทรกหรือแตะเพื่อหยุด"),
      ended: t("Voice chat ended", "จบการสนทนา")
    }[ph] || "";
    els.status.textContent = label;
    face(ph);
  }
  /* what you're saying, until it becomes a bubble in the chat */
  function setHeard(s) { if (els.heard) els.heard.textContent = s || ""; }
  function fail(msg) {
    setPhase("ended", msg);
    els.root.dataset.phase = "failed";
    stopListening();
    stopSpeaking();
    closeMic();
  }

  /* ---------- microphone (level meter + Whisper turns + barge-in) ---------- */

  /* every microphone track handed to this page. closeMic() stops them all, so
     one that arrives late or beside another can't stay on unnoticed. */
  const micTracks = new Set();

  async function openMic() {
    if (audio) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
    if (audio || !(call.on || dictation)) {      /* opened twice, or already stopped */
      stream.getTracks().forEach(function (tr) { tr.stop(); });
      return;
    }
    stream.getTracks().forEach(function (tr) { micTracks.add(tr); });
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    src.connect(analyser);
    /* ScriptProcessor is old but runs everywhere (Electron, Firefox, Safari)
       without a separate worklet file to bundle */
    const proc = ctx.createScriptProcessor(2048, 1, 1);
    src.connect(proc);
    const sink = ctx.createGain(); sink.gain.value = 0;
    proc.connect(sink); sink.connect(ctx.destination);
    audio = { stream: stream, ctx: ctx, analyser: analyser, proc: proc, level: 0, floor: 0.01 };
    proc.onaudioprocess = function (e) {
      const d = e.inputBuffer.getChannelData(0);
      let sum = 0; for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
      const rms = Math.sqrt(sum / d.length);
      audio.level = rms;
      onFrame(d, rms);
    };
  }
  function closeMic() {
    micTracks.forEach(function (tr) { tr.stop(); });
    micTracks.clear();
    if (!audio) return;
    try { audio.proc.onaudioprocess = null; audio.proc.disconnect(); } catch (e) { /* gone */ }
    try { audio.ctx.close(); } catch (e) { /* closed */ }
    audio = null;
  }

  function onFrame(d, rms) {
    if (dictation && dictation.frame) { dictation.frame(d, rms); return; }
    if (!call.on || call.muted) return;
    if (call.phase === "speaking" && call.bargeIn) {
      /* only a clear, sustained voice counts: about 0.4 s well above what
         the speakers leak in */
      const thr = Math.max(0.05, audio.floor * 6);
      bargeHits = rms > thr ? bargeHits + 1 : 0;
      if (bargeHits * d.length / audio.ctx.sampleRate > 0.4) { bargeHits = 0; interrupt(); }
      return;
    }
    if (call.phase !== "listening" || call.engine !== "whisper" || !whisperTurn) return;
    const w = whisperTurn;
    if (turnFrame(w, d, rms, function () { setHeard("…"); })) {
      if (w.quiet >= (w.pause || PAUSE_OPEN)) { finishWhisperTurn(); return; }
      /* still talking: write this part down and go on listening */
      const next = whisperTurn = newTurn();
      next.talking = true;
      next.before = (w.before || []).concat(transcribe(w, call.lang, call.auto));
      return;
    }
    /* a pause has begun: write down what there is, so it's ready if this was
       the end, and so the words can say how long to wait */
    if (!w.talking) return;
    if (w.quiet === 0) { if (w.early) w.early.stale = true; w.pause = PAUSE_OPEN; }
    else if ((!call.hearMs || call.hearMs < EARLY_FAST_MS) && w.quiet >= EARLY_MS && w.ms >= 350 && (!w.early || (w.early.stale && w.early.over)) && LM.whisper.ready("voice")) {
      const e = w.early = { stale: false, over: false };
      e.got = transcribe(w, call.lang, call.auto);
      e.got.then(function (got) { e.over = true; if (!e.stale && got.text) { w.pause = pauseFor(got.text); setHeard(got.text); } }, function () { e.over = true; });
    }
  }

  function newTurn(pause) { return { pre: [], chunks: [], talking: false, loud: 0, quiet: 0, ms: 0, rate: 48000, early: null, pause: pause || PAUSE_OPEN }; }
  /* adds a moment of sound to a turn; true once a pause has ended it */
  function turnFrame(w, d, rms, onTalk) {
    w.rate = audio.ctx.sampleRate;
    const frameMs = 1000 * d.length / w.rate;
    if (!w.talking) audio.floor = audio.floor * 0.95 + Math.min(rms, 0.05) * 0.05;
    const startThr = Math.max(0.012, audio.floor * 3), stopThr = Math.max(0.008, audio.floor * 2);
    const copy = new Float32Array(d);
    if (!w.talking) {
      w.pre.push(copy); if (w.pre.length > 8) w.pre.shift();
      w.loud = rms > startThr ? w.loud + frameMs : 0;
      if (w.loud >= 120) { w.talking = true; w.chunks = w.pre.slice(); w.ms = 0; w.quiet = 0; onTalk(); }
      return false;
    }
    w.chunks.push(copy);
    w.ms += frameMs;
    w.quiet = rms < stopThr ? w.quiet + frameMs : 0;
    return w.quiet >= (w.pause || PAUSE_OPEN) || w.ms >= MAX_TURN_MS;
  }

  /* a finished turn as text, "" when it was only noise */
  async function transcribe(w, lang, auto) {
    if (w.ms < 350) return { text: "", lang: lang };
    return hear(downsample(w.chunks, w.rate), lang, auto);
  }
  async function hear(pcm, lang, auto) {
    const got = await LM.whisper.hear("voice", pcm, { lang: lang, auto: auto });
    const text = got.text;
    /* Whisper hears "Thank you." in silence; drop those */
    const noise = !text || /^\W*(thank you|thanks for watching|you)\W*$/i.test(text) || /^\[.*\]$/.test(text);
    return { text: noise ? "" : text, lang: got.lang, ms: got.ms };
  }

  async function finishWhisperTurn() {
    const w = whisperTurn;
    if (!w || !w.talking) return;
    whisperTurn = null;
    if (w.ms >= 350) setPhase("transcribing");
    try {
      const parts = await Promise.all((w.before || []).concat(w.early && !w.early.stale ? w.early.got : transcribe(w, call.lang, call.auto)));
      if (!call.on) return;
      const got = Object.assign({}, parts.filter(function (x) { return x.text; }).pop() || parts[0], { text: parts.map(function (x) { return x.text; }).filter(Boolean).join(" ") });
      call.hearMs = got.ms || 0;
      if (!got.text) { setHeard(""); listen(); return; }
      call.lang = got.lang;
      commit(got.text);
    } catch (e) {
      fail(t("The on-device speech model couldn't run. Check your connection and try again.", "โมเดลฟังเสียงในเครื่องทำงานไม่ได้ ลองตรวจการเชื่อมต่อแล้วลองใหม่"));
    }
  }

  /* ---------- dictation: the mic beside Send in Lumina Bot ----------
     Types what you say until you stop it; nothing is sent on its own.
     o: { lang, auto, onText(everything said so far), onState(text), onEnd(error) } */

  let dictation = null;
  function dictate(o) {
    if (call.on || dictation) return null;
    let said = "", over = false, r = null, turn = newTurn(PAUSE_DICTATE), writing = false;
    let todo = [];      /* finished turns the model hasn't got to yet */
    const me = { stop: function () { end(""); }, frame: null };
    /* The mic goes off right here, whatever the speech model is doing. What was
       said just before still arrives through onText when it has been written. */
    function end(err) {
      if (over) return;
      over = true;
      dictation = null;
      if (r) { const x = r; r = null; try { x.stop(); } catch (e) { /* stopped */ } }
      closeMic();
      if (me.frame) {
        if (err) todo = [];
        else if (turn.talking) { todo.push(turn); write(); }
        LM.whisper.rest("voice");
      }
      o.onEnd(err || "");
    }
    /* one at a time; turns that piled up meanwhile go together, which costs the
       model no more than one of them alone */
    async function write() {
      if (writing) return;
      writing = true;
      try {
        while (todo.length) {
          const w = todo.shift();
          while (todo.length && w.ms + todo[0].ms < 28000) { const n = todo.shift(); w.chunks = w.chunks.concat(n.chunks); w.ms += n.ms; }
          const got = await transcribe(w, o.lang, o.auto);
          if (got.text) { said += (said ? " " : "") + got.text; o.onText(said); }
        }
      } catch (e) {
        todo = [];
        end("The on-device speech model couldn't run. Check your connection and try again.");
      } finally { writing = false; if (over && !dictation && !call.on) LM.whisper.rest("voice"); }
    }
    function withWhisper() {
      openMic().then(function () {
        if (over) return;
        me.frame = function (d, rms) {
          if (!turnFrame(turn, d, rms, function () { /* it goes on until you stop it */ })) return;
          todo.push(turn);
          turn = newTurn(PAUSE_DICTATE);
          write();
        };
        if (!LM.whisper.ready("voice")) o.onState("loading");
        LM.whisper.use("voice").then(function () { if (!over) o.onState("listening"); }, function () { end("Couldn't load the speech model. Check your connection and try again."); });
      }, function () { end("Lumina can't use the microphone. Check that it's allowed."); });
    }
    dictation = me;
    if (!browserSttOk() || prefs().engine === "whisper") { withWhisper(); return me; }
    let done = "";
    r = new SR();
    r.lang = o.lang; r.continuous = true; r.interimResults = true;
    r.onresult = function (e) {
      let live = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) done += e.results[i][0].transcript; else live += e.results[i][0].transcript;
      }
      o.onText((done + live).trim());
    };
    r.onerror = function (e) {
      if (over || e.error === "no-speech" || e.error === "aborted") return;
      r = null;
      if (e.error === "not-allowed") end("Lumina can't use the microphone. Check that it's allowed.");
      else withWhisper();   /* the browser's speech service isn't available here */
    };
    r.onend = function () { if (!over && r) end(""); };
    try { r.start(); o.onState("listening"); } catch (e) { r = null; withWhisper(); }
    return me;
  }

  /* ---------- listening ---------- */

  function listen() {
    if (!call.on) return;
    stopListening();
    setHeard("");
    setPhase("listening");
    if (call.muted) return;
    if (call.engine === "whisper") {
      whisperTurn = newTurn();
      return;
    }
    let finalText = "", interim = "";
    const r = new SR();
    rec = r;
    r.lang = call.lang;
    r.continuous = true;
    r.interimResults = true;
    const arm = function () {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(function () { if (rec === r && (finalText + interim).trim()) commit((finalText + interim).trim()); }, pauseFor(finalText + interim));
    };
    r.onresult = function (e) {
      interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript; else interim += res[0].transcript;
      }
      setHeard((finalText + interim).trim());
      if (!maxTimer) maxTimer = setTimeout(function () { if (rec === r && (finalText + interim).trim()) commit((finalText + interim).trim()); }, MAX_TALK_MS);
      arm();
    };
    r.onerror = function (e) {
      if (rec !== r) return;
      if (e.error === "not-allowed" || e.error === "service-not-allowed" || e.error === "network" || e.error === "language-not-supported") {
        /* the browser's speech service is unavailable here: use Whisper */
        rec = null;
        call.engine = "whisper";
        warmWhisper();
        listen();
      }
      /* no-speech / aborted: onend restarts */
    };
    r.onend = function () {
      if (rec !== r || call.phase !== "listening" || !call.on) return;
      /* the browser stops by itself after a short quiet (Safari, Android):
         keep what was said and listen on until the pause above is over */
      if (interim) { finalText += (finalText ? " " : "") + interim.trim(); interim = ""; }
      try { r.start(); }
      catch (e) { const said = finalText.trim(); if (said) commit(said); else listen(); }
    };
    try { r.start(); } catch (e) { call.engine = "whisper"; warmWhisper(); listen(); }
  }

  function stopListening() {
    clearTimeout(silenceTimer); clearTimeout(maxTimer); maxTimer = null;
    whisperTurn = null;
    if (rec) { const r = rec; rec = null; try { r.abort(); } catch (e) { /* stopped */ } }
  }

  function warmWhisper() {
    if (LM.whisper.ready("voice")) { LM.whisper.use("voice"); return; }
    const was = call.phase;
    setPhase(was, t("Getting the speech model ready (first time only)…", "กำลังเตรียมโมเดลฟังเสียง (ครั้งแรกเท่านั้น)…"));
    LM.whisper.use("voice", function (f) {
      if (call.on && call.phase === "listening" && !call.muted) els.status.textContent = t("Getting the speech model ready… ", "กำลังเตรียมโมเดลฟังเสียง… ") + Math.round(f * 100) + "%";
    }).then(function () { if (call.on && call.phase === "listening") setPhase("listening"); })
      .catch(function () { if (call.on) fail(t("Couldn't load the speech model. Check your connection and try again.", "โหลดโมเดลฟังเสียงไม่ได้ ลองตรวจการเชื่อมต่อแล้วลองใหม่")); });
  }

  /* ---------- one turn: what you said → Lumina's reply, read out ---------- */

  async function commit(text) {
    stopListening();
    if (!call.on) return;
    /* "hang up": the talk ends here, and those words go nowhere */
    if (host.hangUp && host.hangUp(text)) { stop(); return; }
    const turn = ++call.turn;
    setHeard(text);
    /* "speak English" / "พูดภาษาไทย": listen in that from now on */
    const asked = requestedLanguage(text);
    if (asked) call.lang = asked;
    else if (THAI.test(text)) call.lang = "th-TH";
    setPhase("thinking");
    /* a reply you just cut off may still be closing */
    for (let i = 0; i < 60 && host.busy(); i++) await new Promise(function (r) { setTimeout(r, 50); });
    if (!call.on || turn !== call.turn) return;
    call.queue = [];
    call.lead = {};
    call.streamDone = false;
    let spoken = "";
    const chunker = Chunker(function (s) { spoken += (spoken ? " " : "") + s; say(s); },
      function () { return host.seat ? t("The code is on the screen.", "โค้ดอยู่บนหน้าจอแล้วนะ") : t("I've put the code in the chat.", "ฉันใส่โค้ดไว้ในแชตแล้วนะ"); });
    const live = function () { return call.on && turn === call.turn; };
    /* "[Call ended]" as the reply: they asked to hang up in words of their
       own. The start of a reply waits until it can't be that any more. */
    const ended = function (s) { return !!host.hangUp && !!LM.botCore && LM.botCore.hungUp(s); };
    let start = "", begun = false;
    const res = await host.send(text, {
      lang: call.lang,
      delta: function (d) {
        if (!live()) return;
        if (!begun) {
          start += d;
          if (ended(start)) { stop(); return; }
          if (/^\s*(?:\[[^\]]{0,20})?$/.test(start)) return;
          begun = true;
          d = start;
        }
        chunker.push(d);
      },
      line: function (s, who) { if (live() && ended(s)) { stop(); return; } s = speakable(s); if (live() && s) { spoken = s; say(s, who); } }
    }) || {};
    if (!live()) return;
    if (!begun && start) chunker.push(start);
    chunker.end();
    call.streamDone = true;
    if (res.error) { say(res.error); return; }
    if (!spoken && !call.speakingNow && !call.queue.length) listen();
  }

  /* ---------- speaking ---------- */

  function say(s, who) {
    if (host.clean) s = host.clean(s);
    if (!call.on || !s) return;
    who = who || call.who;
    const lang = langOf(s, call.lang), p = prefs();
    const how = host.voice ? host.voice(who, lang) : { voice: pickVoice(lang, p), rate: +p.speed || 1 };
    /* from here on the sentence is being made, even while another one plays */
    LM.tts.pieces(s, Object.assign({ lang: lang }, how), call.lead).forEach(function (one) {
      call.queue.push({ text: one, who: who, line: LM.tts.line(one, Object.assign({ lang: lang }, how)) });
    });
    if (!call.speakingNow) speakNext();
  }
  function speakNext() {
    if (!call.on) return;
    const now = call.queue.shift();
    if (!now) {
      call.speakingNow = null;
      if (call.streamDone) listen();
      else setPhase("thinking");
      return;
    }
    call.who = now.who;
    call.speakingNow = now;
    now.line.play(function () {
      if (call.speakingNow !== now) return;
      setHeard("");
      setPhase("speaking");
      bargeHits = 0;
    }, function () { if (call.speakingNow === now) { call.speakingNow = null; speakNext(); } });
  }
  function stopSpeaking() {
    const all = call.queue.concat(call.speakingNow || []);
    call.queue = [];
    call.speakingNow = null;
    all.forEach(function (x) { x.line.cancel(); });
  }

  /* cut Lumina off (or, in Whisper mode while you talk, send now) */
  function interrupt() {
    if (!call.on) return;
    if (call.phase === "listening") {
      if (whisperTurn && whisperTurn.talking) finishWhisperTurn();
      else if (rec && els.heard.textContent.trim()) commit(els.heard.textContent.trim());
      return;
    }
    if (call.phase === "speaking" || call.phase === "thinking") {
      call.turn++;
      if (host.busy()) host.stop();
      call.streamDone = true;
      stopSpeaking();
      listen();
    }
  }

  /* ================= UI ================= */

  const ICON_WAVE = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 10v4"/><path d="M8 6v12"/><path d="M12 3v18"/><path d="M16 7v10"/><path d="M20 10v4"/></svg>';
  const ICON_MIC = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v4"/></svg>';
  const ICON_MIC_OFF = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 2 20 20"/><path d="M15 9.3V5a3 3 0 0 0-5.7-1.3"/><path d="M9 9v3a3 3 0 0 0 5.1 2.1"/><path d="M19 10a7 7 0 0 1-1.2 3.9"/><path d="M5 10a7 7 0 0 0 10.8 5.9"/><path d="M12 17v4"/></svg>';
  const ICON_END = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  const ICON_GEAR = '<svg class="icon" aria-hidden="true"><use href="#i-gear"/></svg>';

  /* the bar that takes the message box's place */
  function buildBar() {
    const root = document.createElement("section");
    root.className = "voice-bar";
    root.hidden = true;
    root.setAttribute("role", "region");
    root.innerHTML =
      '<button class="vb-face" type="button" aria-label="Interrupt" title="Tap to interrupt" data-no-i18n></button>' +
      '<div class="vb-panel">' +
        '<p class="vb-status" aria-live="polite"></p>' +
        '<p class="vb-notice" role="status" data-no-i18n hidden></p>' +
        '<p class="vb-heard" aria-label="What you said" data-no-i18n></p>' +
        '<div class="vb-controls">' +
          '<button class="vb-btn vb-gear" type="button" aria-label="Voice settings" aria-expanded="false" title="Voice settings">' + ICON_GEAR + '</button>' +
          '<span class="vb-level" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>' +
          '<span class="vb-line" aria-hidden="true">' + "<i></i>".repeat(LINE_BARS) + "</span>" +
          '<button class="vb-btn vb-mute" type="button" aria-pressed="false" aria-label="Mute" title="Mute (M)">' + ICON_MIC + '</button>' +
          '<button class="vb-btn vb-end" type="button" aria-label="End voice chat" title="End (Esc)">' + ICON_END + '</button>' +
        '</div>' +
      '</div>' +
      '<form class="vb-settings" hidden onsubmit="return false">' +
        '<p class="vb-set-head">Voice settings</p>' +
        '<label class="vb-own">English voice<select name="voice"></select></label>' +
        '<label class="vb-own">Thai voice<select name="voiceTh"></select></label>' +
        '<label class="vb-own">Speed <output name="speedOut"></output><input type="range" name="speed" min="0.7" max="1.6" step="0.05"></label>' +
        '<label>Speech recognition<select name="engine">' +
          '<option value="auto">Automatic</option>' +
          '<option value="browser">Browser (fast, sent to the browser\'s speech service)</option>' +
          '<option value="whisper">On this computer (private, first use downloads ~80 MB)</option>' +
        '</select></label>' +
        '<label class="vb-check"><input type="checkbox" name="bargeIn"> Interrupt by talking</label>' +
        '<div class="vb-set-row"><button type="button" class="vb-test vb-own">Test voice</button><button type="button" class="vb-done">Done</button></div>' +
        '<p class="vb-note"></p>' +
      '</form>';
    els = {
      root: root,
      face: root.querySelector(".vb-face"),
      status: root.querySelector(".vb-status"),
      notice: root.querySelector(".vb-notice"),
      heard: root.querySelector(".vb-heard"),
      level: root.querySelector(".vb-level"),
      line: Array.from(root.querySelectorAll(".vb-line i")),
      mute: root.querySelector(".vb-mute"),
      end: root.querySelector(".vb-end"),
      gear: root.querySelector(".vb-gear"),
      form: root.querySelector(".vb-settings")
    };
    els.face.addEventListener("click", interrupt);
    els.end.addEventListener("click", stop);
    els.mute.addEventListener("click", toggleMute);
    els.gear.addEventListener("click", function () { showSettings(els.form.hidden); });
    els.form.querySelector(".vb-done").addEventListener("click", function () { showSettings(false); });
    els.form.querySelector(".vb-test").addEventListener("click", function () {
      const p = prefs();
      const th = call.lang.slice(0, 2) === "th";
      const lang = th ? "th-TH" : "en-US", nothing = function () { /* it just plays */ };
      if (testing) testing.cancel();
      LM.tts.warm([lang]);
      testing = LM.tts.line(th ? "สวัสดี ฉันคือลูมินา เสียงแบบนี้โอเคไหม" : "Hi, I'm Lumina. This is how I sound.", { lang: lang, voice: pickVoice(lang, p), rate: +p.speed || 1 });
      testing.play(nothing, nothing);
    });
    els.form.addEventListener("change", onSettingsChange);
    els.form.addEventListener("input", function (e) { if (e.target.name === "speed") els.form.speedOut.value = (+e.target.value).toFixed(2) + "×"; });
    if (window.speechSynthesis) window.speechSynthesis.addEventListener("voiceschanged", syncSettings);
    LM.tts.onChange(function () { syncSettings(); voiceNews(); });
  }

  /* Esc ends it, Space cuts Lumina off, M mutes; typing elsewhere is left alone */
  function onKey(e) {
    if (!call.on || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const at = e.target, typing = at && at.closest && at.closest("input, textarea, select, [contenteditable], .vb-settings, [role=dialog], [role=menu]");
    if (e.key === "Escape") {
      if (!els.form.hidden) { e.preventDefault(); showSettings(false); }
      else if (!typing) { e.preventDefault(); stop(); }
      return;
    }
    if (typing) return;
    if (e.key === " " && (at === document.body || at === els.root)) { e.preventDefault(); interrupt(); }
    else if (e.key === "m" || e.key === "M") { e.preventDefault(); toggleMute(); }
  }

  /* the first call in a language: Lumina's own voice is on its way */
  let newsShown = false;
  function voiceNews() {
    if (!call.on) { newsShown = false; return; }
    const n = LM.tts.news(callLangs());
    if (n) {
      els.notice.textContent = t("Getting Lumina's own voice (" + n.mb + " MB, only once): " + n.percent + "%", "กำลังโหลดเสียงของลูมินา (" + n.mb + " MB ครั้งเดียว): " + n.percent + "%");
      els.notice.hidden = false;
      newsShown = true;
    } else if (newsShown) { els.notice.hidden = true; newsShown = false; }
  }
  function callLangs() { return call.auto ? [call.lang, call.lang.slice(0, 2) === "th" ? "en-US" : "th-TH"] : [call.lang]; }

  function voiceOptions(sel, want, chosen) {
    const vs = allVoices().filter(function (v) {
      const l = String(v.lang || "").toLowerCase().slice(0, 2);
      return want === "th" ? l === "th" : l !== "th";
    }).sort(function (a, b) { return voiceScore(b) - voiceScore(a) || a.name.localeCompare(b.name); });
    sel.innerHTML = '<option value="">Best available</option>' + vs.map(function (v) {
      return '<option value="' + LM.ui.escapeHtml(v.voiceURI) + '">' + LM.ui.escapeHtml(v.name + " (" + v.lang + ")") + "</option>";
    }).join("");
    sel.value = chosen || "";
    if (sel.value !== (chosen || "")) sel.value = "";
    sel.disabled = !vs.length;
    return vs.length;
  }

  function syncSettings() {
    if (!els.form) return;
    const p = prefs(), f = els.form;
    voiceOptions(f.voice, "en", p.voiceURI);
    const thCount = voiceOptions(f.voiceTh, "th", p.voiceURITh);
    f.speed.value = p.speed;
    f.speedOut.value = (+p.speed).toFixed(2) + "×";
    f.engine.value = p.engine;
    f.engine.querySelector('[value="browser"]').disabled = !browserSttOk();
    f.bargeIn.checked = bargeWanted(p);
    const notes = [];
    if (!browserSttOk()) notes.push(isDesktop ? "The desktop app listens on this computer with Whisper." : "This browser has no speech recognition, so Lumina listens on this computer with Whisper.");
    if (!thCount) notes.push("No Thai voice is installed. On Windows, add one in Settings > Time & language > Speech" + (isDesktop ? "." : ", or open Lumina in Microsoft Edge, which has natural Thai voices."));
    if (allVoices().some(function (v) { return v.own || v.cloud; })) notes.push("Voices marked Natural are Lumina's own.");
    f.querySelector(".vb-note").textContent = notes.join(" ");
  }
  /* talking over Lumina cuts it off, unless you turned that off. The system's
     voice isn't removed from what the microphone hears, so there it starts off. */
  function bargeWanted(p) {
    if (p.bargeSet) return !!p.bargeIn;
    const v = pickVoice(call.lang, p);
    return !!(v && (v.own || v.cloud));
  }

  function onSettingsChange(e) {
    const p = prefs(), f = els.form;
    p.voiceURI = f.voice.value;
    p.voiceURITh = f.voiceTh.value;
    p.speed = +f.speed.value || 1;
    p.engine = f.engine.value;
    if (e.target.name === "bargeIn") { p.bargeIn = f.bargeIn.checked; p.bargeSet = true; }
    savePrefs(p);
    if (!call.on) return;
    call.bargeIn = bargeWanted(p);
    if (e.target.name === "engine") {
      const eng = engineFor(p);
      if (eng !== call.engine) { call.engine = eng; if (eng === "whisper") warmWhisper(); }
      if (call.phase === "listening") listen();
    }
  }

  function showSettings(open) {
    syncSettings();
    els.form.hidden = !open;
    els.gear.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) (els.form.voice.offsetParent ? els.form.voice : els.form.engine).focus(); else els.gear.focus();
  }

  function toggleMute() {
    call.muted = !call.muted;
    els.mute.setAttribute("aria-pressed", call.muted ? "true" : "false");
    els.mute.setAttribute("aria-label", call.muted ? "Unmute" : "Mute");
    els.mute.innerHTML = call.muted ? ICON_MIC_OFF : ICON_MIC;
    els.root.classList.toggle("is-muted", call.muted);
    if (call.phase === "listening") listen();
  }

  function engineFor(p) {
    if (p.engine === "whisper") return "whisper";
    return browserSttOk() ? "browser" : "whisper";
  }

  /* Lumina Bot: how loud you are, right now on the right and the last two
     seconds running off to the left. The microphone's own level, on a scale
     like the ear's: -52 dB (a quiet room) is a dot, -12 dB (close and loud)
     the full height. Flat while you're muted or someone else has the turn. */
  const LINE_BARS = 32, LINE_MS = 60;
  let lineAt = 0, linePeak = 0, lineLevels = [];
  function loudness(rms) { return Math.min(1, Math.max(0, (20 * Math.log10(Math.max(rms, 1e-6)) + 52) / 40)); }
  function drawLine(now) {
    const live = call.phase === "listening" && audio && !call.muted;
    if (live) linePeak = Math.max(linePeak, audio.level);
    if (now - lineAt < LINE_MS) return;
    lineAt = now;
    lineLevels.push(live ? loudness(linePeak) : 0);
    linePeak = 0;
    if (lineLevels.length > LINE_BARS) lineLevels.shift();
    const off = LINE_BARS - lineLevels.length;
    els.line.forEach(function (b, i) { b.style.transform = "scaleY(" + (0.12 + 0.88 * (lineLevels[i - off] || 0)).toFixed(3) + ")"; });
  }

  function animate() {
    raf = requestAnimationFrame(animate);
    if (!els.root) return;
    if (host.bot) drawLine(performance.now());
    let lvl = 0;
    if (call.phase === "listening" && audio && !call.muted) lvl = Math.min(1, audio.level * 12);
    else if (call.phase === "speaking") lvl = 0.35 + 0.25 * Math.sin(performance.now() / 140) * Math.sin(performance.now() / 370);
    const cur = parseFloat(els.root.style.getPropertyValue("--vb-lvl")) || 0;
    els.root.style.setProperty("--vb-lvl", (cur + (lvl - cur) * 0.25).toFixed(3));
  }

  /* ================= start / stop ================= */

  /* Lumi for Lumina's own chat; a bot host draws its companions itself */
  function lumi(el) {
    const c = LM.botStore && LM.botStore.companion && LM.botStore.companion("lumi");
    el.innerHTML = c && LM.botAvatar ? LM.botAvatar.html(c, 92, { live: true }) : '<span class="vb-orb"></span>';
    if (LM.botAvatar) LM.botAvatar.paint(el);
  }
  function face(ph) {
    const cv = els.face.querySelector("canvas");
    if (!cv || !LM.botAvatar) return;
    LM.botAvatar.mood(cv, ph === "speaking" ? "talking" : ph === "thinking" || ph === "transcribing" ? "thinking" : ph === "listening" && !call.muted ? "listening" : "idle");
  }

  /* where the message box lives: the bar goes just above it */
  function seatOf() {
    return host.seat ? host.seat() : document.getElementById(host.bot ? "bot-composer-area" : "composer-area");
  }

  /* h: a bot host (js/bot.js); none for Lumina's own chat */
  async function start(h) {
    if (call.on) return;
    if (dictation) dictation.stop();
    host = h || chatHost;
    const chat = host === chatHost;
    if (chat && (!LM.chat || !LM.chat.sendText)) return;
    if (host.busy()) { LM.ui.toast("Wait for the current reply to finish first.", "warn"); return; }
    const seat = seatOf();
    if (!seat) return;
    if (!els.root) buildBar();
    const p = prefs();
    call.on = true;
    call.muted = false;
    const two = String(navigator.language || "en").slice(0, 2);
    call.lang = host.lang || lastLang(chat && LM.chat.conversation && LM.chat.conversation.messages) || p.lang || defaultLang();
    /* Whisper can tell Thai from English by itself */
    call.auto = host.auto !== undefined ? !!host.auto : two === "en" || two === "th";
    call.who = host.who || "";
    call.engine = engineFor(p);
    call.queue = [];
    call.streamDone = true;
    call.conv = chat && LM.chat.conversation ? LM.chat.conversation.id : "";
    els.mute.innerHTML = ICON_MIC;
    els.mute.setAttribute("aria-pressed", "false");
    els.mute.setAttribute("aria-label", "Mute");
    els.end.innerHTML = ICON_END;
    els.root.classList.remove("is-muted");
    els.form.hidden = true;
    els.gear.setAttribute("aria-expanded", "false");
    els.root.classList.toggle("is-bot", !!host.bot);
    els.root.classList.toggle("is-group", !!(host.members && host.members.length > 1));
    els.root.setAttribute("aria-label", "Voice chat with " + host.title);
    setHeard("");
    els.notice.hidden = true;
    lineLevels = []; linePeak = 0;
    /* the character; js/bot.js draws and moves its own companions */
    if (host.mount) host.mount(els.face); else lumi(els.face);
    seat.insertBefore(els.root, seat.querySelector(".composer, [data-talk-seat]"));
    seat.classList.add("talking");
    els.root.hidden = false;
    document.body.classList.add("voice-on");
    document.addEventListener("keydown", onKey);
    els.face.focus({ preventScroll: true });
    setPhase("connecting");
    call.startedAt = Date.now();
    /* it ends itself once it's out of sight: another page, chat or companion */
    ticker = setInterval(function () {
      if (!els.root.offsetParent) { stop(); return; }
      if (host.gone && host.gone()) { stop(); return; }
      if (chat && LM.chat.conversation) {
        if (!call.conv && LM.chat.conversation.messages.length) call.conv = LM.chat.conversation.id;
        else if (call.conv && LM.chat.conversation.id !== call.conv) stop();
      }
    }, 500);
    /* unlock sound on this click (Safari and Chrome want one) */
    if (LM.tts.unlock) LM.tts.unlock();
    try { if (window.speechSynthesis) { window.speechSynthesis.cancel(); window.speechSynthesis.speak(new SpeechSynthesisUtterance("")); } } catch (e) { /* none */ }
    try { await openMic(); }
    catch (e) {
      fail(isDesktop
        ? t("Lumina can't use the microphone. Check Windows Settings > Privacy & security > Microphone.", "ลูมินาใช้ไมโครโฟนไม่ได้ ลองตรวจการตั้งค่าไมโครโฟนของ Windows")
        : t("Lumina needs the microphone. Allow it in the address bar and try again.", "ลูมินาต้องใช้ไมโครโฟน อนุญาตที่แถบที่อยู่แล้วลองใหม่"));
      return;
    }
    if (!call.on) { closeMic(); return; }
    if (call.engine === "whisper") warmWhisper();
    LM.tts.warm(callLangs());
    call.bargeIn = bargeWanted(p);
    voiceNews();
    cancelAnimationFrame(raf); animate();
    /* one sound says you're through; the mic counts from after it */
    const ms = host.tone ? host.tone(true) : LM.botSound ? LM.botSound.call(true) : 0;
    if (ms) { await new Promise(function (r) { setTimeout(r, ms); }); if (!call.on) return; }
    listen();
  }

  function stop() {
    if (!call.on && (!els.root || els.root.hidden)) return;
    call.on = false;
    call.turn++;
    stopListening();
    stopSpeaking();
    if (LM.chat) { LM.chat.onVoiceDelta = null; LM.chat.speaking = false; }
    closeMic();
    LM.whisper.rest("voice");
    clearInterval(ticker);
    cancelAnimationFrame(raf);
    document.removeEventListener("keydown", onKey);
    call.phase = "ended";
    if (els.root) {
      els.root.hidden = true;
      if (els.root.parentNode) els.root.parentNode.classList.remove("talking");
    }
    document.body.classList.remove("voice-on");
    if (host.onEnd) { host.onEnd(); return; }
    const b = document.getElementById("composer-voice");
    if (b) b.focus({ preventScroll: true });
  }

  /* ================= tasks by voice (Lumina's own chat) =================
     The same list as Lumina Bot (js/bot-store.js), changed with the same
     markers the companions use (js/bot-core.js). */
  const canTask = function () { return !!(LM.botStore && LM.botCore && (!LM.account || !LM.account.canSpace || LM.account.canSpace("bot"))); };
  function taskPrompt() {
    if (!canTask()) return "";
    const C = LM.botCore, now = Date.now(), open = C.todo.buckets(LM.botStore.data.todos, now).open;
    return "The user keeps a to-do list in Lumina (also shown in Lumina Bot). Now: " + C.stamp(now) + ".\n" +
      (open.length ? "Open to-dos:\n" + open.slice(0, 30).map(function (x) { return C.todo.promptLine(x, now); }).join("\n") : "The list is empty.") +
      "\nWhen they ask to add a task or a reminder, or to mark one finished, end your reply with markers, each on its own line; the app hides them and shows the change:\n" +
      "[[todo: short title | YYYY-MM-DD HH:mm]] or [[todo: short title | YYYY-MM-DD]] or [[todo: short title]]\n[[done: title of an open to-do]]\n" +
      "Only when they ask. Never invent a time. Don't mention the markers.";
  }
  /* a finished reply to something you said: makes the changes it asks for and
     leaves a note of each under it */
  function finishReply(msg) {
    if (!msg || !msg.voice || msg.tasksDone || !LM.botCore) return;
    const C = LM.botCore, got = C.parseActions(msg.content || "");
    msg.content = got.text;
    msg.tasksDone = true;
    if (msg.error || msg.stopped || !canTask()) return;
    const notes = [];
    got.actions.forEach(function (a) {
      if (a.kind === "todo") {
        const x = LM.botStore.todos.add(a.title, a.due, a.allDay, !!a.due, true), due = C.todo.dueText(x);
        notes.push({ kind: "added", text: say1("Added: {title}", x.title) + (due ? " · " + due : "") });
      } else if (a.kind === "done") {
        const x = LM.botStore.todos.complete(a.title);
        if (x) notes.push({ kind: "done", text: say1("Done: {title}", x.title) });
      }
    });
    if (!notes.length) return;
    msg.notes = notes;
    note(notes[0].text);
  }
  function say1(key, title) { return LM.i18n && LM.i18n.t ? LM.i18n.t(key, { title: title }) : key.replace("{title}", title); }
  /* a line on the bar for a few seconds: what just changed */
  let noteTimer = 0;
  function note(text) {
    if (!els.notice || !call.on) return;
    clearTimeout(noteTimer);
    els.notice.textContent = text;
    els.notice.hidden = !text;
    if (text) noteTimer = setTimeout(function () { els.notice.hidden = true; }, 5000);
  }

  /* ================= composer button ================= */

  function init() {
    const send = document.getElementById("composer-send");
    if (!send || document.getElementById("composer-voice")) return;
    if (!available()) return;
    const b = document.createElement("button");
    b.id = "composer-voice";
    b.type = "button";
    b.className = "voice-btn";
    b.setAttribute("aria-label", "Start voice chat");
    b.title = "Voice chat";
    b.innerHTML = ICON_WAVE;
    b.addEventListener("click", function () { start(); });
    send.parentNode.insertBefore(b, send);
  }
  function available() { return !!(window.speechSynthesis && navigator.mediaDevices && navigator.mediaDevices.getUserMedia); }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  /* The microphone never outlives what you can see: the window was closed to
     the tray (desktop/main.js), or this page is going away. */
  function hush() {
    if (dictation) dictation.stop();
    if (call.on) stop();
    closeMic();
  }
  window.addEventListener("pagehide", hush);
  document.addEventListener("visibilitychange", function () { if (document.hidden && dictation) dictation.stop(); });

  LM.voice = {
    start: start,
    stop: stop,
    hush: hush,
    active: function () { return call.on; },
    dictate: dictate,
    available: available,
    icon: ICON_WAVE,
    taskPrompt: taskPrompt,
    finishReply: finishReply,
    turnPause: turnPause,
    lastLang: lastLang,
    /* Lumina Bot: voices for its companions, and a line on the bar */
    voicesFor: function (lang) {
      return allVoices().filter(function (v) { return String(v.lang || "").toLowerCase().slice(0, 2) === lang.slice(0, 2); })
        .sort(function (a, b) { return voiceScore(b) - voiceScore(a) || a.name.localeCompare(b.name); });
    },
    voiceScore: voiceScore,
    /* the voice and speed picked in the settings here, for reading aloud */
    pick: function (lang) { const p = prefs(); return { voice: pickVoice(lang, p), rate: +p.speed || 1 }; },
    notice: note,
    th: function () { return call.lang.slice(0, 2) === "th"; },
    /* exposed for tests */
    _hear: hear,
    _Chunker: Chunker,
    _speakable: speakable,
    _loudness: loudness,
    _requestedLanguage: requestedLanguage
  };
})();
