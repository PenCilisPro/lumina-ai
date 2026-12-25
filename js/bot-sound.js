/* Lumina AI — Lumina Bot: the sound of an alarm, and small tones for calls.
   Made in code from a few soft bell notes, so nothing is downloaded.       */
(function () {
  "use strict";
  window.LM = window.LM || {};

  /* notes: [Hz, starts at, rings for] in seconds; period: one ring with its
     gap; decay: how fast a note fades, higher is a shorter, plucked sound */
  const TONES = [
    { id: "moonbeam", name: "Moonbeam", period: 2.4, decay: 3.2, notes: [[659.25, 0, 1.1], [987.77, 0.22, 1.3]] },
    { id: "pebble", name: "Pebble", period: 1.8, decay: 7, notes: [[783.99, 0, 0.4], [1046.5, 0.13, 0.4], [1318.5, 0.26, 0.6]] },
    { id: "glass", name: "Glass", period: 2.8, decay: 2.6, notes: [[880, 0, 1.4], [1318.5, 0.02, 1.4], [1174.7, 0.6, 1.4], [1760, 0.62, 1.4]] },
    { id: "firefly", name: "Firefly", period: 2, decay: 6, notes: [[1174.7, 0, 0.25], [1174.7, 0.18, 0.25], [1567.98, 0.36, 0.7]] },
    { id: "line", name: "Phone line", period: 3, decay: 0, notes: [[440, 0, 0.45], [480, 0, 0.45], [440, 0.65, 0.45], [480, 0.65, 0.45]] }
  ];
  /* a call is connected: the same as the iPhone apps (Core/CallSound.swift) */
  const PICKUP = { period: 0.58, decay: 7, notes: [[659.25, 0, 0.3], [987.77, 0.09, 0.32], [1318.5, 0.18, 0.4]] };
  const HANGUP = { period: 0.4, decay: 9, notes: [[987.77, 0, 0.18], [659.25, 0.1, 0.28]] };
  const TICK = { period: 0.2, decay: 24, notes: [[1318.5, 0, 0.16]] };

  function samples(t, rate) {
    const out = new Float32Array(Math.floor(t.period * rate));
    t.notes.forEach(function (n) {
      const at = Math.floor(n[1] * rate), len = Math.min(Math.floor(n[2] * rate), out.length - at);
      for (let i = 0; i < len; i++) {
        const x = i / rate, w = 2 * Math.PI * n[0] * x;
        const edge = Math.max(0, Math.min(1, x / 0.006, (n[2] - x) / 0.006)); /* no clicks */
        /* a touch of the octave above makes it a bell, not a beep */
        out[at + i] += edge * (t.decay ? Math.exp(-x * t.decay) * (Math.sin(w) + 0.28 * Math.sin(2 * w) + 0.08 * Math.sin(3 * w)) : Math.sin(w));
      }
    });
    let peak = 0;
    out.forEach(function (v) { peak = Math.max(peak, Math.abs(v)); });
    return out.map(function (v) { return peak ? v * 0.85 / peak : 0; });
  }

  let ctx = null, playing = null;
  function play(t, volume, loop) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = ctx || new AC();
      if (ctx.state === "suspended") ctx.resume();
      const s = samples(t, ctx.sampleRate);
      const buf = ctx.createBuffer(1, s.length, ctx.sampleRate);
      buf.copyToChannel(s, 0);
      const src = ctx.createBufferSource(), gain = ctx.createGain();
      src.buffer = buf; src.loop = !!loop;
      gain.gain.value = volume;
      src.connect(gain); gain.connect(ctx.destination);
      src.start();
      return { stop: function () {
        gain.gain.setTargetAtTime(0, ctx.currentTime, 0.06);
        setTimeout(function () { try { src.stop(); } catch (e) { /* ended */ } }, 250);
      } };
    } catch (e) { return { stop: function () { /* no sound here */ } }; }
  }

  LM.botSound = {
    TONES: TONES,
    period: function (id) { return (TONES.find(function (t) { return t.id === id; }) || TONES[0]).period; },
    /* rings once, or until stop() */
    ring: function (id, loop) {
      LM.botSound.stop();
      playing = play(TONES.find(function (t) { return t.id === id; }) || TONES[0], 0.5, loop);
    },
    stop: function () { if (playing) { playing.stop(); playing = null; } },
    /* -> how long it lasts, in ms: the mic opens after it */
    call: function (start) { play(start ? PICKUP : HANGUP, 0.35); return (start ? PICKUP : HANGUP).period * 1000; },
    tick: function () { play(TICK, 0.18); },
    _samples: samples
  };
})();
