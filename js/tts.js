/* Lumina AI — reading a line out loud, for calls, Lumina Bot and "Read aloud".
   Three kinds of voice behind one door:
     - Lumina's own, in the desktop app: made on this computer by a process
       outside the window (desktop/lib/voice), so the page only plays it.
     - Lumina's own on the website: English and Thai, made by /api/speak
       (server/speak.js) and played here.
     - the system's (speechSynthesis): while Lumina's own is still on its way,
       and whenever it fails. Edge's own natural Thai voices go before ours.
   A line of Lumina's own is made ahead of time, while the one before plays.

     LM.tts.voices()             every voice there is, Lumina's own first once downloaded
     LM.tts.score(v)             how good a voice probably sounds
     LM.tts.best(lang, chosen)   the one to use
     LM.tts.line(text, how)      -> { play(onStart, onEnd), cancel(), ready }
                                    how: { lang, voice, rate, pitch, volume }
     LM.tts.warm(langs)          a call is starting: get these ready
     LM.tts.own                  { supported, th, en } or null               */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const bridge = window.luminaDesktop && window.luminaDesktop.voice && window.luminaDesktop.voice.say ? window.luminaDesktop.voice : null;
  const OWN = [
    /* best first: how natural each scored (server/speak.js has the website's) */
    ["en-US", "af_heart", "Lumina Heart"], ["en-US", "af_aoede", "Lumina Aoede"], ["en-US", "am_fenrir", "Lumina Fenrir"],
    ["en-US", "am_puck", "Lumina Puck"], ["en-US", "bf_emma", "Lumina Emma (British)"], ["en-US", "am_michael", "Lumina Michael"],
    ["en-US", "bm_george", "Lumina George (British)"], ["en-US", "af_bella", "Lumina Bella"], ["en-US", "af_sarah", "Lumina Sarah"],
    ["en-US", "dawn", "Lumina Dawn"], ["en-US", "af_kore", "Lumina Kore"], ["en-US", "af_nicole", "Lumina Nicole (soft)"],
    ["en-US", "am_onyx", "Lumina Onyx (deep)"],
    ["th-TH", "mali", "Lumina Mali"], ["th-TH", "fah", "Lumina Fah"], ["th-TH", "tawan", "Lumina Tawan"],
    ["th-TH", "nont", "Lumina Nont"], ["th-TH", "som", "Lumina Som"]
  ].map(function (v, i) { return { own: true, rank: i, id: v[1], lang: v[0], name: v[2] + " (Natural)", voiceURI: "lumina:" + v[1], localService: true, default: false }; });
  const CLOUD = [
    ["af_heart", "Mia"], ["af_bella", "Ivy"], ["am_michael", "Leo"], ["am_fenrir", "Theo"], ["bf_emma", "Ruby"],
    ["am_puck", "Max"], ["bm_george", "Finn"], ["af_sarah", "Nora"], ["af_aoede", "June"],
    ["mali", "Mali", "th-TH"], ["fah", "Fah", "th-TH"], ["tawan", "Tawan", "th-TH"], ["nont", "Nont", "th-TH"], ["som", "Som", "th-TH"]
  ].map(function (v, i) { return { cloud: true, rank: i, id: v[0], lang: v[2] || "en-US", name: "Lumina " + v[1] + " (Natural)", voiceURI: "lumina-web:" + v[0], localService: false, default: false }; });
  /* what a voice picked before Dec 25 2026 is now: the same name, in the newer voices */
  const RENAMED = { F1: "af_heart", F2: "af_bella", M1: "am_michael", M3: "am_fenrir", F3: "bf_emma", M2: "am_puck", M4: "bm_george", F5: "af_sarah", F4: "af_aoede", M5: "am_puck" };
  const COLD_MS = 25000, WARM_MS = 12000;   /* no sound by then: the system's voice reads the line */
  const cloudMs = function (text) { return 6000 + text.length * 70; };   /* the same for the website's voices: a longer line takes longer to make */
  const WARM_EVERY = 240000;                 /* a server that has rested this long may have to load them again */

  const two = function (l) { return String(l || "").toLowerCase().slice(0, 2); };
  const waiting = {};       /* line id -> what to do with its sound */
  const listeners = [], broken = {};
  let own = null, ctx = null, next = 1, warmed = {}, idle = 0;

  function take(st) { own = st && st.supported ? st : null; listeners.forEach(function (f) { f(); }); }
  if (bridge) {
    bridge.onStatus(take);
    bridge.onAudio(function (m) { if (waiting[m.id]) waiting[m.id](m); });
    Promise.resolve(bridge.status()).then(take, function () { /* an older desktop app */ });
  }
  /* broken: it failed once, or was too slow, so it isn't tried again until Lumina restarts */
  const ready = function (lang) { return !broken[two(lang)] && !!own && !!own[two(lang)] && own[two(lang)].state === "ready"; };

  /* the website's voices, when the server has them (and this isn't the
     desktop app, which makes its own) */
  let cloud = [], cloudWarm = {};
  const cloudMisses = { en: 0, th: 0 };
  let cloudOff = 0;                          /* the speech limit is reached (server/speech-limit.js): the system's voices until then */
  if (!bridge && window.fetch && /^https?:$/.test((window.location || {}).protocol || "")) {
    fetch("/api/speak").then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      const ids = j && j.voices || [];
      cloud = CLOUD.filter(function (v) { return ids.indexOf(v.id) >= 0; });
      if (cloud.length) listeners.forEach(function (f) { f(); });
    }).catch(function () { /* no server, no voices */ });
  }

  function system() { try { return window.speechSynthesis ? Array.from(window.speechSynthesis.getVoices()) : []; } catch (e) { return []; } }
  function voices() { return OWN.filter(function (v) { return ready(v.lang); }).concat(cloud.filter(function (v) { return cloudMisses[two(v.lang)] < 2 && Date.now() >= cloudOff; }), system()); }
  function score(v) {
    const n = v.name || "";
    let s = 0;
    if (v.own) s += 100;
    if (v.cloud) s += two(v.lang) === "th" ? 12 : 80;
    if (v.rank) s -= v.rank * 0.1;
    if (/natural|neural/i.test(n)) s += 40;
    if (/online/i.test(n)) s += 15;
    if (/premium|enhanced|siri/i.test(n)) s += 30;
    if (/google/i.test(n)) s += 20;
    if (/compact|espeak/i.test(n)) s -= 30;
    if (v.default) s += 2;
    return s;
  }
  function best(lang, chosen, from) {
    const all = from || voices(), old = /^lumina-web:([FM]\d)$/.exec(chosen || "");
    if (old) chosen = "lumina-web:" + RENAMED[old[1]];
    const mine = chosen && all.find(function (v) { return v.voiceURI === chosen; });
    if (mine) return mine;
    return all.filter(function (v) { return two(v.lang) === two(lang); }).sort(function (a, b) { return score(b) - score(a); })[0] || null;
  }

  function audio() {
    clearTimeout(idle);
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume().catch(function () { /* no sound card */ });
    return ctx;
  }
  /* an open sound output keeps the computer awake */
  /* not during a talk: an iPhone may not let a sleeping one wake without a tap */
  function hush() { clearTimeout(idle); idle = setTimeout(function () { if (ctx && !(window.LM.voice && LM.voice.active && LM.voice.active())) ctx.suspend().catch(function () { /* closed */ }); }, 5000); }

  /* Chrome sometimes never says a line has ended: move on after a generous guess */
  function systemLine(text, how) {
    const synth = window.speechSynthesis;
    let over = false, guard = 0, end = null;
    const finish = function () { if (over) return; over = true; clearTimeout(guard); if (end) end(); };
    return {
      ready: true,
      play: function (onStart, onEnd) {
        end = onEnd;
        if (over) return;
        if (!synth) { onStart(); finish(); return; }
        const u = new SpeechSynthesisUtterance(text), v = how.voice && !how.voice.own && !how.voice.cloud ? how.voice : best(how.lang, "", system());
        u.lang = how.lang;
        if (v) u.voice = v;
        const style = how.system || how;    /* a companion's own style for a system voice */
        u.rate = Math.min(2, Math.max(0.6, style.rate || 1));
        if (style.pitch) u.pitch = style.pitch;
        if (how.volume) u.volume = how.volume;
        guard = setTimeout(function () { synth.cancel(); finish(); }, 4000 + text.length * 110 / u.rate);
        u.onend = finish; u.onerror = finish;
        onStart();
        synth.speak(u);
      },
      cancel: function () { if (over) return; over = true; clearTimeout(guard); try { if (synth) synth.cancel(); } catch (e) { /* none */ } }
    };
  }

  function ownLine(text, how) {
    const id = "l" + next++ + "-" + Date.now().toString(36), lang = two(how.lang), parts = [], sources = new Set();
    /* a companion's pitch: played a little quicker or slower, and spoken the other way round */
    const pitch = Math.min(1.12, Math.max(0.9, how.pitch || 1));
    let done = false, over = false, playing = null, at = 0, heard = false, late = 0, backup = null;
    const me = { ready: false, play: play, cancel: cancel };
    const finish = function () { if (over) return; over = true; close(); hush(); playing.end(); };
    const close = function () { clearTimeout(late); delete waiting[id]; };
    /* nothing came: the system's voice takes the line */
    const fail = function (why) {
      if (over || heard || backup) return;
      if (why === "broken") broken[lang] = true;
      close();
      try { bridge.skip(id); } catch (e) { /* gone */ }
      backup = systemLine(text, Object.assign({}, how, { voice: null }));
      if (playing) backup.play(playing.start, playing.end);
    };
    function put(p) {
      const c = audio(), b = c.createBuffer(1, p.pcm.length, 24000), s = c.createBufferSource(), g = c.createGain();
      b.copyToChannel(p.pcm, 0);
      s.buffer = b; s.playbackRate.value = pitch; g.gain.value = how.volume || 1;
      s.connect(g); g.connect(c.destination);
      if (!heard) { heard = true; clearTimeout(late); playing.start(); at = c.currentTime + 0.03; }
      at = Math.max(at, c.currentTime + 0.01);
      s.start(at);
      at += b.duration / pitch + (p.pause || 0);
      sources.add(s);
      s.onended = function () { sources.delete(s); if (done && !parts.length && !sources.size) finish(); };
    }
    waiting[id] = function (m) {
      if (over) return;
      if (m.pcm) { me.ready = true; const p = { pcm: m.pcm instanceof Float32Array ? m.pcm : new Float32Array(m.pcm), pause: m.pause }; if (playing) put(p); else parts.push(p); }
      if (m.end) {
        done = true;
        if (m.error && !heard && !parts.length) { fail(m.error === "stopped" ? "" : "broken"); return; }
        delete waiting[id];
        if (playing && !parts.length && !sources.size) finish();   /* nothing in it to say */
      }
    };
    function play(onStart, onEnd) {
      if (over) return;
      playing = { start: onStart, end: onEnd };
      if (backup) { backup.play(onStart, onEnd); return; }
      while (parts.length) put(parts.shift());
      if (done && !sources.size) { finish(); return; }
      if (!heard) late = setTimeout(function () { fail("broken"); }, warmed[lang] ? WARM_MS : COLD_MS);
    }
    function cancel() {
      if (over) return;
      over = true; close(); hush();
      if (backup) backup.cancel();
      sources.forEach(function (s) { try { s.onended = null; s.stop(); } catch (e) { /* ended */ } });
      sources.clear();
      try { bridge.skip(id); } catch (e) { /* gone */ }
    }
    Promise.resolve(bridge.say({ id: id, lang: lang, text: text, voice: how.voice.id, speed: (how.rate || 1) / pitch })).then(function (ok) { if (ok === false) fail(); else warmed[lang] = true; }, function () { fail(); });
    return me;
  }

  /* today's natural voice is used up: say so once, and stop asking */
  function limited(e) {
    if (!e || e.code !== "voice_limit" || !(e.resetsAt > Date.now())) return;
    const first = Date.now() >= cloudOff;
    cloudOff = e.resetsAt;
    if (!first) return;
    if (LM.ui && LM.ui.toast) LM.ui.toast(e.message);
    listeners.forEach(function (f) { f(); });
  }

  /* one stretch from /api/speak; asked for at once, played when its turn comes */
  function cloudLine(text, how) {
    const stop = window.AbortController ? new AbortController() : null, lang = two(how.voice.lang);
    let over = false, playing = null, buffer = null, source = null, backup = null, failed = false, late = 0;
    const me = { ready: false, play: play, cancel: cancel };
    const finish = function () { if (over) return; over = true; hush(); if (playing) playing.end(); };
    /* nothing usable came: the system's voice takes the line */
    function fail(miss) {
      if (over || backup || source) return;
      failed = true;
      clearTimeout(late);
      if (miss) cloudMisses[lang]++;
      if (stop) stop.abort();
      if (!playing) return;
      backup = systemLine(text, Object.assign({}, how, { voice: null }));
      backup.play(playing.start, playing.end);
    }
    function sound() {
      if (over || backup || source || !playing || !buffer) return;
      clearTimeout(late);
      const c = audio(), g = c.createGain();
      source = c.createBufferSource();
      source.buffer = buffer;
      g.gain.value = how.volume || 1;
      source.connect(g); g.connect(c.destination);
      source.onended = finish;
      playing.start();
      source.start();
    }
    Promise.resolve(window.LM.auth && LM.auth.isConfigured() ? LM.auth.getSession() : null).then(function (session) {
      if (over || failed) return null;
      return fetch("/api/speak", {
        method: "POST", signal: stop ? stop.signal : undefined,
        headers: Object.assign({ "Content-Type": "application/json" }, session ? { Authorization: "Bearer " + session.access_token } : {}),
        body: JSON.stringify({ text: text, voice: how.voice.id, speed: how.rate || 1 })
      });
    }).then(function (res) {
      if (!res) return null;
      if (res.status === 429) return res.json().then(function (j) { limited(j && j.error); throw new Error("voice 429"); });
      if (!res.ok) throw new Error("voice " + res.status);
      return res.arrayBuffer();
    }).then(function (data) {
      if (!data || over || failed) return null;
      /* the callback form: older Safari has no promise here */
      return new Promise(function (yes, no) { audio().decodeAudioData(data, yes, no); }).then(function (b) {
        if (over || failed) return;
        buffer = b; me.ready = true; cloudMisses[lang] = 0;
        sound();
      });
    }).catch(function (e) {
      if (!over && !(e && e.name === "AbortError")) fail(Date.now() >= cloudOff);
    });
    function play(onStart, onEnd) {
      if (over) return;
      playing = { start: onStart, end: onEnd };
      if (failed) { failed = false; fail(false); return; }
      if (buffer) { sound(); return; }
      late = setTimeout(function () { fail(true); }, cloudMs(text));
    }
    function cancel() {
      if (over) return;
      over = true; clearTimeout(late); hush();
      if (stop) stop.abort();
      if (backup) backup.cancel();
      if (source) { try { source.onended = null; source.stop(); } catch (e) { /* ended */ } }
    }
    return me;
  }

  function line(text, how) {
    how = how || {};
    if (how.voice && how.voice.own && bridge && ready(how.voice.lang)) return ownLine(text, how);
    if (how.voice && how.voice.cloud && two(how.voice.lang) === two(how.lang) && (two(how.lang) === "th" || !/[\u0E00-\u0E7F]/.test(text)) && text.length <= 320 && Date.now() >= cloudOff) return cloudLine(text, how);
    return systemLine(text, how.voice && how.voice.cloud ? Object.assign({}, how, { voice: null }) : how);
  }

  /* The server makes English only somewhat faster than it's said (0.7 s for a
     second of speech), so a long sentence right after a short one would leave a
     silence. A sentence is cut at its commas into pieces that are ready by the
     time what's before them has been said; lead keeps count over a reply. The
     same as CloudVoice.pieces in the iPhone apps. */
  function pieces(text, how, lead) {
    if (!how || !how.voice || !how.voice.cloud || two(how.lang) === "th" || /[\u0E00-\u0E7F]/.test(text)) return [text];
    lead = lead || {};
    const clauses = [], out = [];
    let word = "", ends = false, cur = "", made = lead.made || 0, play = lead.play || 0;
    for (const c of text) {
      const gap = /\s/.test(c);
      if (gap && (ends || c === "\n")) { clauses.push(word); word = ""; } else word += c;
      if (!gap) ends = ".!?,;:…".indexOf(c) >= 0 || (ends && "\"'”’)".indexOf(c) >= 0);
    }
    clauses.push(word);
    const add = function () { made += 0.7 * cur.length / 16; play = Math.max(play, made) + cur.length / 16; out.push(cur); };
    clauses.forEach(function (c) {
      c = c.trim();
      if (!c) return;
      const room = play ? Math.max(40, Math.min(110, Math.floor((play - made) * 16 / 0.7))) : 55, both = cur ? cur + " " + c : c;
      /* a word or two isn't left alone */
      if (cur.length >= 12 && c.length >= 12 && both.length > room) { add(); cur = c; } else cur = both;
    });
    if (cur) add();
    lead.made = made; lead.play = play;
    return out;
  }

  /* called from a click: browsers only let sound start from one */
  function unlock() {
    if (!window.AudioContext && !window.webkitAudioContext) return;
    try {
      const c = audio(), s = c.createBufferSource();
      s.buffer = c.createBuffer(1, 1, 22050); s.connect(c.destination); s.start();
      hush();
    } catch (e) { /* no sound card */ }
  }

  /* loads Lumina's own voice, or downloads it the first time */
  function warm(langs) {
    const now = Date.now(), want = langs.map(two).filter(function (l) { return now >= cloudOff && !(now - cloudWarm[l] < WARM_EVERY) && cloud.some(function (v) { return two(v.lang) === l; }); });
    if (want.length) {
      want.forEach(function (l) { cloudWarm[l] = now; });
      fetch("/api/speak?warm=" + want.map(function (l) { return l === "en" ? "en2" : l; }).join(",")).catch(function () { /* the first line waits a little longer */ });
    }
    if (!bridge || !own) return;
    langs.map(two).forEach(function (l, i) { if (own[l] && !broken[l]) { if (ready(l)) bridge.warm(l, i > 0); else bridge.prepare(l); } });
  }
  /* a voice that is on its way: { lang, mb, percent }, or null */
  function news(langs) {
    if (!own) return null;
    const l = langs.map(two).find(function (x) { return own[x] && own[x].state === "downloading"; });
    return l ? { lang: l, mb: own[l].mb, percent: own[l].percent } : null;
  }

  LM.tts = {
    voices: voices, score: score, best: best, line: line, pieces: pieces, warm: warm, news: news, ready: ready, unlock: unlock,
    onChange: function (f) { listeners.push(f); },
    get own() { return own; }
  };
})();
