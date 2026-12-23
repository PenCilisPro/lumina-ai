/* Lumina AI — reading a line out loud, for calls, Lumina Bot and "Read aloud".
   Two kinds of voice behind one door:
     - Lumina's own, in the desktop app: made on this computer by a process
       outside the window (desktop/lib/voice), so the page only plays it.
       A line is made ahead of time, while the one before is still playing.
     - the system's (speechSynthesis): everywhere else, while Lumina's own is
       still downloading, and whenever it fails.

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
    ["en-US", "af_heart", "Lumina Heart"], ["en-US", "am_michael", "Lumina Michael"], ["en-US", "af_bella", "Lumina Bella"],
    ["en-US", "am_fenrir", "Lumina Fenrir"], ["en-US", "af_sarah", "Lumina Sarah"], ["en-US", "am_puck", "Lumina Puck"], ["th-TH", "som", "Lumina Som"]
  ].map(function (v) { return { own: true, id: v[1], lang: v[0], name: v[2] + " (Natural)", voiceURI: "lumina:" + v[1], localService: true, default: false }; });
  const COLD_MS = 25000, WARM_MS = 12000;   /* no sound by then: the system's voice reads the line */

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

  function system() { try { return window.speechSynthesis ? Array.from(window.speechSynthesis.getVoices()) : []; } catch (e) { return []; } }
  function voices() { return OWN.filter(function (v) { return ready(v.lang); }).concat(system()); }
  function score(v) {
    const n = v.name || "";
    let s = 0;
    if (v.own) s += 100;
    if (/natural|neural/i.test(n)) s += 40;
    if (/online/i.test(n)) s += 15;
    if (/premium|enhanced|siri/i.test(n)) s += 30;
    if (/google/i.test(n)) s += 20;
    if (/compact|espeak/i.test(n)) s -= 30;
    if (v.default) s += 2;
    return s;
  }
  function best(lang, chosen, from) {
    const all = from || voices(), mine = chosen && all.find(function (v) { return v.voiceURI === chosen; });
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
  function hush() { clearTimeout(idle); idle = setTimeout(function () { if (ctx) ctx.suspend().catch(function () { /* closed */ }); }, 5000); }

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
        const u = new SpeechSynthesisUtterance(text), v = how.voice && !how.voice.own ? how.voice : best(how.lang, "", system());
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

  function line(text, how) {
    how = how || {};
    return how.voice && how.voice.own && bridge && ready(how.voice.lang) ? ownLine(text, how) : systemLine(text, how);
  }

  /* loads Lumina's own voice, or downloads it the first time */
  function warm(langs) {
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
    voices: voices, score: score, best: best, line: line, warm: warm, news: news, ready: ready,
    onChange: function (f) { listeners.push(f); },
    get own() { return own; }
  };
})();
