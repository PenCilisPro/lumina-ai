/* Lumina AI — voice chat (website and desktop app).
   Talk with Lumina like a call: it listens, the reply streams in from
   /api/chat like any message (so the turn lands in the chat too), and it
   reads the reply out loud sentence by sentence while it is still being
   written. Then it listens again. Tap the orb or press Space to cut it off.

   Like Lumina Bot's calls on iPhone (ios-bot/…/VoiceCall.swift) it needs no
   server route and no paid key:
   - Listening: the browser's own speech recognition where it works (Chrome,
     Edge, Safari), otherwise Whisper running on this computer (the desktop
     app, Firefox), in a worker so the window never waits for it
     (js/whisper.js). Electron has the recognition object but Google's service
     refuses it, so the desktop app always uses Whisper. A "network" error
     from the browser service falls back to Whisper for the rest of the call.
   - Speaking (js/tts.js): Lumina's own voice in the desktop app, the
     system's best-sounding one elsewhere, or the one chosen in the call's
     settings. The next sentence is made while this one plays.
   The same call carries Lumina Bot (js/bot.js): it passes a host that says
   who is talking, how they look and sound, and where the words go.
   Settings live in localStorage (lumina.voice.v1), not the account.      */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const KEY = "lumina.voice.v1";
  const DEFAULTS = { engine: "auto", lang: "", voiceURI: "", voiceURITh: "", speed: 1, bargeIn: false };
  const PAUSE_MS = 1200;          /* a pause this long ends your turn */
  const EARLY_MS = 500;           /* after this much of it, writing down what you said starts already... */
  const EARLY_FAST_MS = 1500;     /* ...on a computer that takes no longer than this for a turn */
  const MAX_TURN_MS = 25000;      /* a turn longer than this is sent anyway */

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
      const m = !began && s.length > 50 && !/[ก-๙]/.test(s) && /^[\s\S]{24,}?[,;:](?= [a-z])/i.exec(s);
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
    return {
      push: function (t) { buf += t; if (!/`{1,2}$/.test(buf)) drain(false); },
      end: function () { drain(true); }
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
     whole one. A bot host adds: bot: true, who, members [{ id, name, html }],
     lang, auto, setLang(lang, auto), voice(who, lang), ring(), tone(start),
     onPhase(phase), onEnd().                                               */
  const chatHost = {
    title: "Lumina",
    busy: function () { return LM.chat.generating; },
    stop: function () { LM.chat.stopGeneration(); },
    send: async function (text, out) {
      const hook = function (d) { out.delta(d); };
      LM.chat.onVoiceDelta = hook;
      try {
        const msg = await LM.chat.sendText(text);
        if (!msg) return { error: t("I couldn't send that. Check the chat for details.", "ส่งข้อความไม่ได้ ดูรายละเอียดในแชตนะ") };
        if (msg.error && !msg.stopped) return { error: speakable(msg.error.title) || t("Something went wrong.", "มีบางอย่างผิดพลาด") };
        return {};
      } finally { if (LM.chat.onVoiceDelta === hook) LM.chat.onVoiceDelta = null; }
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
      connecting: host.bot ? t("Calling…", "กำลังโทร…") : t("Connecting…", "กำลังเชื่อมต่อ…"),
      listening: call.muted ? t("Muted", "ปิดไมค์อยู่") : t("Listening…", "กำลังฟัง…"),
      transcribing: t("Got it…", "รับทราบ…"),
      thinking: t("Thinking…", "กำลังคิด…"),
      speaking: t("Tap or press Space to interrupt", "แตะหรือกด Space เพื่อพูดแทรก"),
      ended: t("Call ended", "จบการสนทนา")
    }[ph] || "";
    els.status.textContent = label;
  }
  function setHeard(s) { if (els.heard) els.heard.textContent = s || ""; }
  function setSaying(s) { if (els.saying) els.saying.textContent = s || ""; }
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
    if (call.phase === "speaking" && prefs().bargeIn) {
      /* the system voice is not echo-cancelled, so only a clear, sustained
         voice counts: about 0.4 s well above what the speakers leak in */
      const thr = Math.max(0.05, audio.floor * 6);
      bargeHits = rms > thr ? bargeHits + 1 : 0;
      if (bargeHits * d.length / audio.ctx.sampleRate > 0.4) { bargeHits = 0; interrupt(); }
      return;
    }
    if (call.phase !== "listening" || call.engine !== "whisper" || !whisperTurn) return;
    const w = whisperTurn;
    if (turnFrame(w, d, rms, function () { setHeard("…"); })) { finishWhisperTurn(); return; }
    /* a pause has begun: write down what there is, so it's ready if this was the end */
    if (!w.talking) return;
    if (w.quiet === 0) { if (w.early) w.early.stale = true; }
    else if (call.hearMs && call.hearMs < EARLY_FAST_MS && w.quiet >= EARLY_MS && w.ms >= 350 && (!w.early || (w.early.stale && w.early.over)) && LM.whisper.ready("voice")) {
      const e = w.early = { stale: false, over: false };
      e.got = transcribe(w, call.lang, call.auto);
      e.got.then(function () { e.over = true; }, function () { e.over = true; });
    }
  }

  function newTurn() { return { pre: [], chunks: [], talking: false, loud: 0, quiet: 0, ms: 0, rate: 48000, early: null }; }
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
    return w.quiet >= PAUSE_MS || w.ms >= MAX_TURN_MS;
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
      const got = await (w.early && !w.early.stale ? w.early.got : transcribe(w, call.lang, call.auto));
      if (!call.on) return;
      call.hearMs = got.ms || 0;
      if (!got.text) { setHeard(""); listen(); return; }
      call.lang = got.lang;
      syncLang();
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
    let said = "", over = false, r = null, turn = newTurn(), writing = false;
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
          turn = newTurn();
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
      silenceTimer = setTimeout(function () { if (rec === r && (finalText + interim).trim()) commit((finalText + interim).trim()); }, PAUSE_MS);
    };
    r.onresult = function (e) {
      interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript; else interim += res[0].transcript;
      }
      setHeard((finalText + interim).trim());
      if (!maxTimer) maxTimer = setTimeout(function () { if (rec === r && (finalText + interim).trim()) commit((finalText + interim).trim()); }, MAX_TURN_MS);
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
      const said = (finalText + interim).trim();
      if (said) commit(said);
      else { try { r.start(); } catch (e) { listen(); } }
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
    const turn = ++call.turn;
    setHeard(text);
    const asked = requestedLanguage(text);
    if (asked && asked !== call.lang) {
      call.lang = asked;
      if (host.bot) { if (!call.auto) host.setLang(asked, false); syncLang(); } /* the companion answers in it */
      else {
        const p = prefs(); p.lang = asked; savePrefs(p);
        syncSettings();
        say(t("Okay, I'll listen in English now.", "ได้เลย ต่อไปจะฟังภาษาไทยนะ"));
        call.streamDone = true;
        return;
      }
    }
    setPhase("thinking");
    setSaying("");
    /* a reply you just cut off may still be closing */
    for (let i = 0; i < 60 && host.busy(); i++) await new Promise(function (r) { setTimeout(r, 50); });
    if (!call.on || turn !== call.turn) return;
    call.queue = [];
    call.streamDone = false;
    let spoken = "";
    const chunker = Chunker(function (s) { spoken += (spoken ? " " : "") + s; say(s); },
      function () { return t("I've put the code in the chat.", "ฉันใส่โค้ดไว้ในแชตแล้วนะ"); });
    const live = function () { return call.on && turn === call.turn; };
    const res = await host.send(text, {
      lang: call.lang,
      delta: function (d) { if (live()) chunker.push(d); },
      line: function (s, who) { s = speakable(s); if (live() && s) { spoken = s; say(s, who); } }
    }) || {};
    if (!live()) return;
    chunker.end();
    call.streamDone = true;
    if (res.error) { say(res.error); return; }
    if (!spoken && !call.speakingNow && !call.queue.length) listen();
  }

  /* ---------- speaking ---------- */

  function say(s, who) {
    if (!call.on || !s) return;
    who = who || call.who;
    const lang = langOf(s, call.lang), p = prefs();
    const how = host.voice ? host.voice(who, lang) : { voice: pickVoice(lang, p), rate: +p.speed || 1 };
    /* from here on the sentence is being made, even while another one plays */
    call.queue.push({ text: s, who: who, line: LM.tts.line(s, Object.assign({ lang: lang }, how)) });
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
      setSaying(now.text);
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
  const ICON_END = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  const ICON_HANG = '<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 8.500c4.200 0 7.800 1.500 9.800 3.800.600.700.600 1.700.100 2.500l-1.300 1.900c-.400.600-1.200.800-1.900.600l-2.900-1c-.700-.200-1.100-.900-1.100-1.600v-1.500a11 11 0 0 0-5.400 0v1.500c0 .700-.400 1.400-1.100 1.600l-2.900 1c-.700.200-1.500 0-1.900-.600l-1.300-1.900c-.500-.800-.500-1.800.100-2.500 2-2.300 5.600-3.800 9.800-3.800z"/></svg>';
  const ICON_GEAR = '<svg class="icon" aria-hidden="true"><use href="#i-gear"/></svg>';

  function buildOverlay() {
    const root = document.createElement("div");
    root.className = "voice-call";
    root.hidden = true;
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", "Voice chat with Lumina");
    root.innerHTML =
      '<div class="vc-top">' +
        '<span class="vc-title">Lumina</span>' +
        '<span class="vc-timer" aria-label="Call length">0:00</span>' +
        '<select class="vc-lang" aria-label="Call language" hidden><option value="auto">Automatic (Thai + English)</option><option value="en-US">English only</option><option value="th-TH">ไทยเท่านั้น (Thai only)</option></select>' +
        '<button class="vc-icon vc-gear" type="button" aria-label="Voice settings" aria-expanded="false" title="Voice settings">' + ICON_GEAR + '</button>' +
      '</div>' +
      '<p class="vc-notice" role="status" hidden></p>' +
      '<div class="vc-members" data-no-i18n hidden></div>' +
      '<button class="vc-orb" type="button" aria-label="Interrupt" title="Tap or press Space to interrupt"><span class="vc-orb-core"></span><span class="vc-orb-ring"></span></button>' +
      '<p class="vc-status" aria-live="polite"></p>' +
      '<div class="vc-captions">' +
        '<p class="vc-heard" aria-label="What you said"></p>' +
        '<p class="vc-saying" aria-live="off"></p>' +
      '</div>' +
      '<div class="vc-controls">' +
        '<button class="vc-btn vc-mute" type="button" aria-pressed="false" aria-label="Mute" title="Mute (M)" data-label="Mute">' + ICON_MIC + '</button>' +
        '<button class="vc-btn vc-end" type="button" aria-label="End voice chat" title="End (Esc)" data-label="End">' + ICON_END + '</button>' +
      '</div>' +
      '<form class="vc-settings" hidden onsubmit="return false">' +
        '<p class="vc-set-head">Voice settings</p>' +
        '<label>Listen in<select name="lang"></select></label>' +
        '<label>Lumina\'s voice (English and others)<select name="voice"></select></label>' +
        '<label>Lumina\'s voice (Thai)<select name="voiceTh"></select></label>' +
        '<label>Speed <output name="speedOut"></output><input type="range" name="speed" min="0.7" max="1.6" step="0.05"></label>' +
        '<label>Speech recognition<select name="engine">' +
          '<option value="auto">Automatic</option>' +
          '<option value="browser">Browser (fast, sent to the browser\'s speech service)</option>' +
          '<option value="whisper">On this computer (private, first use downloads ~80 MB)</option>' +
        '</select></label>' +
        '<label class="vc-check"><input type="checkbox" name="bargeIn"> Interrupt by talking (best with headphones)</label>' +
        '<div class="vc-set-row"><button type="button" class="vc-test">Test voice</button><button type="button" class="vc-done">Done</button></div>' +
        '<p class="vc-note"></p>' +
      '</form>';
    document.body.appendChild(root);
    els = {
      root: root,
      title: root.querySelector(".vc-title"),
      lang: root.querySelector(".vc-lang"),
      notice: root.querySelector(".vc-notice"),
      members: root.querySelector(".vc-members"),
      timer: root.querySelector(".vc-timer"),
      orb: root.querySelector(".vc-orb"),
      status: root.querySelector(".vc-status"),
      heard: root.querySelector(".vc-heard"),
      saying: root.querySelector(".vc-saying"),
      mute: root.querySelector(".vc-mute"),
      end: root.querySelector(".vc-end"),
      gear: root.querySelector(".vc-gear"),
      form: root.querySelector(".vc-settings")
    };
    els.orb.addEventListener("click", interrupt);
    els.end.addEventListener("click", stop);
    els.mute.addEventListener("click", toggleMute);
    els.lang.addEventListener("change", function () {
      call.auto = els.lang.value === "auto";
      if (!call.auto) call.lang = els.lang.value;
      host.setLang(call.lang, call.auto);
      if (call.phase === "listening") listen();
      els.root.focus();
    });
    els.gear.addEventListener("click", function () { showSettings(els.form.hidden); });
    els.form.querySelector(".vc-done").addEventListener("click", function () { showSettings(false); });
    els.form.querySelector(".vc-test").addEventListener("click", function () {
      const p = prefs();
      const th = call.lang.slice(0, 2) === "th";
      const lang = th ? "th-TH" : "en-US", nothing = function () { /* it just plays */ };
      if (testing) testing.cancel();
      LM.tts.warm([lang]);
      testing = LM.tts.line(th ? "สวัสดี ฉันคือลูมินา" : "Hi, I'm Lumina. This is how I sound.", { lang: lang, voice: pickVoice(lang, p), rate: +p.speed || 1 });
      testing.play(nothing, nothing);
    });
    els.form.addEventListener("change", onSettingsChange);
    els.form.addEventListener("input", function (e) { if (e.target.name === "speed") els.form.speedOut.value = (+e.target.value).toFixed(2) + "×"; });
    root.addEventListener("keydown", function (e) {
      const inForm = e.target.closest && e.target.closest("select, input, .vc-settings");
      if (e.key === "Escape") { e.preventDefault(); if (!els.form.hidden) showSettings(false); else stop(); }
      else if (inForm) return;
      else if (e.key === " " && e.target === root) { e.preventDefault(); interrupt(); }
      else if ((e.key === "m" || e.key === "M") && !e.metaKey && !e.ctrlKey) { e.preventDefault(); toggleMute(); }
    });
    root.tabIndex = -1;
    if (window.speechSynthesis) window.speechSynthesis.addEventListener("voiceschanged", syncSettings);
    LM.tts.onChange(function () { syncSettings(); voiceNews(); });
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

  function syncLang() { if (els.lang) els.lang.value = call.auto ? "auto" : call.lang; }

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
    f.lang.innerHTML = LANGS.map(function (l) { return '<option value="' + l[0] + '">' + l[1] + "</option>"; }).join("");
    f.lang.value = call.on ? call.lang : (p.lang || defaultLang());
    voiceOptions(f.voice, "en", p.voiceURI);
    const thCount = voiceOptions(f.voiceTh, "th", p.voiceURITh);
    f.speed.value = p.speed;
    f.speedOut.value = (+p.speed).toFixed(2) + "×";
    f.engine.value = p.engine;
    f.engine.querySelector('[value="browser"]').disabled = !browserSttOk();
    f.bargeIn.checked = !!p.bargeIn;
    const notes = [];
    if (!browserSttOk()) notes.push(isDesktop ? "The desktop app listens on this computer with Whisper." : "This browser has no speech recognition, so Lumina listens on this computer with Whisper.");
    if (!thCount) notes.push("No Thai voice is installed. On Windows, add one in Settings > Time & language > Speech" + (isDesktop ? "." : ", or open Lumina in Microsoft Edge, which has natural Thai voices."));
    if (LM.tts.own) notes.push("Lumina's own voices, marked Natural, run on this computer. The first call in a language downloads them once.");
    f.querySelector(".vc-note").textContent = notes.join(" ");
  }

  function onSettingsChange(e) {
    const p = prefs(), f = els.form;
    p.lang = f.lang.value;
    p.voiceURI = f.voice.value;
    p.voiceURITh = f.voiceTh.value;
    p.speed = +f.speed.value || 1;
    p.engine = f.engine.value;
    p.bargeIn = f.bargeIn.checked;
    savePrefs(p);
    if (!call.on) return;
    if (e.target.name === "lang" || e.target.name === "engine") {
      call.lang = p.lang;
      const eng = engineFor(p);
      if (eng !== call.engine) { call.engine = eng; if (eng === "whisper") warmWhisper(); }
      if (call.phase === "listening") listen();
    }
  }

  function showSettings(open) {
    syncSettings();
    els.form.hidden = !open;
    els.gear.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) els.form.lang.focus(); else els.root.focus();
  }

  function toggleMute() {
    call.muted = !call.muted;
    els.mute.setAttribute("aria-pressed", call.muted ? "true" : "false");
    els.mute.setAttribute("aria-label", call.muted ? "Unmute" : "Mute");
    els.mute.dataset.label = LM.i18n ? LM.i18n.t(call.muted ? "Unmute" : "Mute") : call.muted ? "Unmute" : "Mute";
    els.mute.innerHTML = call.muted ? ICON_MIC_OFF : ICON_MIC;
    els.root.classList.toggle("is-muted", call.muted);
    if (call.phase === "listening") listen();
  }

  function engineFor(p) {
    if (p.engine === "whisper") return "whisper";
    return browserSttOk() ? "browser" : "whisper";
  }

  function animate() {
    raf = requestAnimationFrame(animate);
    if (!els.root) return;
    let lvl = 0;
    if (call.phase === "listening" && audio && !call.muted) lvl = Math.min(1, audio.level * 12);
    else if (call.phase === "speaking") lvl = 0.35 + 0.25 * Math.sin(performance.now() / 140) * Math.sin(performance.now() / 370);
    const cur = parseFloat(els.root.style.getPropertyValue("--vc-lvl")) || 0;
    els.root.style.setProperty("--vc-lvl", (cur + (lvl - cur) * 0.25).toFixed(3));
  }

  /* ================= start / stop ================= */

  /* h: a bot host (js/bot.js); none for Lumina's own chat */
  async function start(h) {
    if (call.on) return;
    if (dictation) dictation.stop();
    host = h || chatHost;
    if (!host.bot && (!LM.chat || !LM.chat.sendText)) return;
    if (host.busy()) { LM.ui.toast("Wait for the current reply to finish first.", "warn"); return; }
    if (!els.root) buildOverlay();
    const p = prefs();
    call.on = true;
    call.muted = false;
    call.lang = host.lang || p.lang || defaultLang();
    call.auto = !!host.auto;
    call.who = host.who || "";
    call.engine = engineFor(p);
    call.queue = [];
    call.streamDone = true;
    els.mute.innerHTML = ICON_MIC;
    els.mute.dataset.label = LM.i18n ? LM.i18n.t("Mute") : "Mute";
    els.end.innerHTML = host.bot ? ICON_HANG : ICON_END;
    els.end.dataset.label = LM.i18n ? LM.i18n.t("End") : "End";
    els.mute.setAttribute("aria-pressed", "false");
    els.root.classList.remove("is-muted");
    els.form.hidden = true;
    setHeard(""); setSaying("");
    els.root.classList.toggle("is-bot", !!host.bot);
    els.root.setAttribute("aria-label", host.bot ? host.title : "Voice chat with Lumina");
    els.title.textContent = host.title;
    els.lang.hidden = !host.bot;
    els.gear.hidden = !!host.bot;
    els.notice.hidden = true;
    els.members.hidden = !(host.members && host.members.length > 1);
    if (host.bot) {
      /* the character takes the orb's place; js/bot.js draws and moves it */
      let av = els.orb.querySelector(".vc-av");
      if (!av) { av = document.createElement("span"); av.className = "vc-av"; els.orb.appendChild(av); }
      host.mount(av, els.members);
      syncLang();
    }
    els.root.hidden = false;
    document.body.classList.add("voice-on");
    els.root.focus();
    setPhase("connecting");
    /* unlock speech on this click (Safari/Chrome want a user gesture) */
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
    voiceNews();
    /* a companion rings first, then picks up */
    if (host.ring) {
      await host.ring();
      if (!call.on) return;
      host.tone(true);
    }
    call.startedAt = Date.now();
    ticker = setInterval(function () {
      const s = Math.floor((Date.now() - call.startedAt) / 1000);
      els.timer.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    }, 1000);
    els.timer.textContent = "0:00";
    cancelAnimationFrame(raf); animate();
    listen();
  }

  function stop() {
    if (!call.on && els.root && els.root.hidden) return;
    call.on = false;
    stopListening();
    stopSpeaking();
    if (LM.chat && LM.chat.onVoiceDelta) LM.chat.onVoiceDelta = null;
    closeMic();
    LM.whisper.rest("voice");
    clearInterval(ticker);
    cancelAnimationFrame(raf);
    call.phase = "ended";
    if (els.root) els.root.hidden = true;
    document.body.classList.remove("voice-on");
    if (host.onEnd) { host.onEnd(); return; }
    const b = document.getElementById("composer-voice");
    if (b) b.focus();
  }

  /* ================= composer button ================= */

  function init() {
    const send = document.getElementById("composer-send");
    if (!send || document.getElementById("composer-voice")) return;
    const can = !!(window.speechSynthesis && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    if (!can) return;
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
    available: function () { return !!(window.speechSynthesis && navigator.mediaDevices && navigator.mediaDevices.getUserMedia); },
    /* Lumina Bot: voices for its companions, and a line on the call screen */
    voicesFor: function (lang) {
      return allVoices().filter(function (v) { return String(v.lang || "").toLowerCase().slice(0, 2) === lang.slice(0, 2); })
        .sort(function (a, b) { return voiceScore(b) - voiceScore(a) || a.name.localeCompare(b.name); });
    },
    voiceScore: voiceScore,
    notice: function (text) {
      if (!els.notice) return;
      els.notice.textContent = text;
      els.notice.hidden = !text;
    },
    /* exposed for tests */
    _hear: hear,
    _Chunker: Chunker,
    _speakable: speakable,
    _requestedLanguage: requestedLanguage
  };
})();
