/* Lumina AI — speech to text on this computer (Whisper, transformers.js).
   Used by voice calls and the mic in Lumina Bot (js/voice.js) and by audio
   attachments (js/attach.js).

   The model needs hundreds of MB and seconds of work at a time, so it never
   runs in the window: it lives in a worker. The page keeps answering while it
   loads or listens, and ending the worker gives all of its memory back, which
   happens by itself once nobody has used it for a while.

     LM.whisper.use(name, onProgress)   -> Promise, ready to listen
     LM.whisper.ready(name)
     LM.whisper.hear(name, pcm, o)      -> { text, lang, ms }   16 kHz mono
                                           o: { lang: "th-TH", auto }
     LM.whisper.rest(name)              done for now: ends after REST_MS
     LM.whisper.end(name)               ends it at once                     */
(function () {
  "use strict";
  window.LM = window.LM || {};

  /* the desktop app hands the library on under its own address (desktop/main.js):
     that is what lets it start more than one thread */
  const LIB = window.luminaDesktop ? location.origin + "/lib/transformers/transformers.min.js" : "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.0.2";
  const MODELS = {
    voice: "Xenova/whisper-base",   /* multilingual; tiny can't follow Thai */
    file: "Xenova/whisper-tiny"
  };
  const NAMES = { en: "english", th: "thai", ja: "japanese", zh: "chinese", ko: "korean", es: "spanish", fr: "french", de: "german" };
  const REST_MS = 30000;
  const GPU_STUCK_MS = 40000;       /* no sign of life while starting on the graphics card */
  const GPU_SLOW_MS = 3500;         /* a turn slower than this: see if the processor does better */
  const K_SPEED = "lumina.whisper.speed.v1";   /* { webgpu: ms, wasm: ms } of the latest turns */
  const K_NOGPU = "lumina.voice.nogpu";
  const K_ONE = "lumina.whisper.onethread";

  /* Runs in the worker: everything it needs arrives in messages, because only
     its own source goes along (Function.toString). */
  function workerMain() {
    let tf = null, asr = null, device = "", heard = null, line = Promise.resolve();

    async function load(m) {
      /* more than one thread needs shared memory: the desktop app allows it
         (desktop/main.js), most websites don't */
      tf = await import(m.lib);
      if (typeof SharedArrayBuffer !== "undefined" && m.threads > 1) tf.env.backends.onnx.wasm.numThreads = m.threads;
      const files = {};
      const progress = function (x) {
        if (x.status !== "progress" || !x.total) return;
        files[x.file] = [x.loaded, x.total];
        let a = 0, b = 0;
        Object.keys(files).forEach(function (k) { a += files[k][0]; b += files[k][1]; });
        postMessage({ progress: a / b });
      };
      const make = function (o) { return tf.pipeline("automatic-speech-recognition", m.model, Object.assign({ progress_callback: progress }, o)); };
      /* WebGPU only when the computer really has a usable graphics card */
      let gpu = null;
      try { gpu = m.gpu && navigator.gpu ? await navigator.gpu.requestAdapter() : null; } catch (e) { gpu = null; }
      device = gpu ? "webgpu" : "wasm";
      postMessage({ device: device });
      asr = await make(gpu ? { device: "webgpu", dtype: { encoder_model: "fp32", decoder_model_merged: "q4" } } : { device: "wasm", dtype: "q8" });
      /* Most of the work is the encoder. Finding out the language and writing
         the words both ask for it: the same sound is only encoded once. */
      const enc = asr.model.sessions && asr.model.sessions.model;
      if (enc && enc.run) {
        const run = enc.run.bind(enc);
        enc.run = async function (feeds) {
          if (!heard) return run(feeds);
          if (!heard.out) heard.out = Object.assign({}, await run(feeds));
          return Object.assign({}, heard.out);
        };
      }
      return { device: device, threads: device === "wasm" ? tf.env.backends.onnx.wasm.numThreads || 1 : 0 };
    }

    /* Whisper's first step scores every language it knows: compare those two.
       null when it can't tell (the caller keeps its own). */
    async function language(pcm) {
      const cfg = asr.model.generation_config || {}, ids = cfg.lang_to_id || {};
      const en = ids["<|en|>"], th = ids["<|th|>"];
      const start = cfg.decoder_start_token_id || asr.model.config.decoder_start_token_id;
      if (en === undefined || th === undefined || !start) return null;
      const input = await asr.processor(pcm);
      const out = await asr.model({
        input_features: input.input_features,
        decoder_input_ids: new tf.Tensor("int64", BigInt64Array.from([BigInt(start)]), [1, 1])
      });
      const l = out.logits.data;
      return l[th] > l[en] ? "th" : "en";
    }

    async function hear(m) {
      const t0 = performance.now();
      let lang = m.lang, detect = 0;
      heard = m.pcm.length <= 480000 ? { out: null } : null;   /* 30 s: one window */
      try {
        if (m.auto) {
          try { lang = await language(m.pcm.length > 480000 ? m.pcm.slice(0, 480000) : m.pcm) || lang; } catch (e) { heard = null; }
          detect = performance.now() - t0;
        }
        const out = await asr(m.pcm, m.names[lang] ? { task: "transcribe", language: m.names[lang] } : {});
        return { text: String(out && out.text || "").trim(), lang: lang, ms: Math.round(performance.now() - t0), detectMs: Math.round(detect), device: device };
      } finally { heard = null; }
    }

    onmessage = function (e) {
      const m = e.data;
      line = line.then(function () { return m.act === "load" ? load(m) : hear(m); }).then(
        function (r) { postMessage({ id: m.id, ok: r }); },
        function (err) { postMessage({ id: m.id, error: String(err && err.message || err) }); });
    };
  }

  function read(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function write(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  function speeds() { try { return JSON.parse(read(K_SPEED) || "{}") || {}; } catch (e) { return {}; } }
  /* the graphics card, unless it failed here before or the processor is quicker */
  function wantGpu() {
    if (read(K_NOGPU) === "1") return false;
    const s = speeds();
    if (!s.webgpu || s.webgpu < GPU_SLOW_MS) return true;
    return !!s.wasm && s.webgpu < s.wasm;
  }
  function threads() { return read(K_ONE) === "1" ? 1 : Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2))); }

  const running = {};   /* name -> { worker, loading, ready, waiting, turns, rest } */

  function spawn() {
    const url = URL.createObjectURL(new Blob(["(" + workerMain.toString() + ")();"], { type: "text/javascript" }));
    try { return new Worker(url, { type: "module" }); }
    finally { setTimeout(function () { URL.revokeObjectURL(url); }, 10000); }
  }

  function start(name, gpu, cores) {
    const w = { device: "", worker: spawn(), loading: null, ready: false, waiting: {}, next: 1, turns: 0, onProgress: null, rest: 0, over: false, stuck: 0 };
    running[name] = w;
    w.worker.onmessage = function (e) {
      const m = e.data;
      watch();
      if (m.device) { w.device = m.device; return; }
      if (m.progress !== undefined) { if (w.onProgress) w.onProgress(m.progress); return; }
      const p = w.waiting[m.id];
      delete w.waiting[m.id];
      if (p) { if (m.error) p.no(new Error(m.error)); else p.yes(m.ok); }
    };
    w.worker.onerror = function (e) { if (e.preventDefault) e.preventDefault(); finish(name, w, e.message || "The speech model stopped."); };
    w.ask = function (m, move) {
      return new Promise(function (yes, no) {
        if (w.over) { no(new Error("stopped")); return; }
        m.id = w.next++;
        w.waiting[m.id] = { yes: yes, no: no };
        w.worker.postMessage(m, move || []);
      });
    };
    /* a graphics driver can hang instead of failing */
    function watch() {
      clearTimeout(w.stuck);
      if (gpu && !w.ready && !w.over) w.stuck = setTimeout(function () { finish(name, w, "stuck"); }, GPU_STUCK_MS);
    }
    watch();
    w.loading = w.ask({ act: "load", lib: LIB, model: MODELS[name], gpu: gpu, threads: cores }).then(function (r) {
      clearTimeout(w.stuck);
      w.ready = true;
      w.info = r;
      if (w.rest) rest(name);       /* stopped while it was loading: the pause counts from now */
      return r;
    });
    w.loading.catch(function (e) { finish(name, w, e.message); });
    return w;
  }

  /* ends a worker; everyone still waiting for it hears about it */
  function finish(name, w, why) {
    if (w.over) return;
    w.over = true;
    clearTimeout(w.rest); clearTimeout(w.stuck);
    w.worker.terminate();
    if (running[name] === w) delete running[name];
    Object.keys(w.waiting).forEach(function (id) { w.waiting[id].no(new Error(why)); });
    w.waiting = {};
  }

  function use(name, onProgress) {
    let w = running[name];
    if (w) { clearTimeout(w.rest); w.rest = 0; }
    else {
      const gpu = wantGpu(), cores = threads();
      try { w = start(name, gpu, cores); } catch (e) { return Promise.reject(e); }
      if (gpu || cores > 1) {
        /* a failed try leaves that worker unusable: a new one takes over the
           plain way, on one core, and is what everyone waits for */
        const first = w;
        w.loading = first.loading.catch(function (e) {
          if (e.message === "stopped") throw e;
          if (navigator.onLine === false || /fetch|network|import/i.test(e.message)) throw e;
          console.warn("[whisper] starting again on one core, " + (first.device || "nothing") + " failed:", e.message);
          write(first.device === "webgpu" || e.message === "stuck" ? K_NOGPU : K_ONE, "1");
          const again = start(name, false, 1);
          again.onProgress = first.onProgress;
          if (first.rest) rest(name);
          return again.loading;
        });
      }
    }
    if (onProgress) w.onProgress = onProgress;
    return w.loading;
  }

  async function hear(name, pcm, o) {
    o = o || {};
    await use(name);
    const w = running[name];
    if (!w) throw new Error("stopped");
    let r;
    try { r = await w.ask({ act: "hear", pcm: pcm, lang: String(o.lang || "").slice(0, 2), auto: !!o.auto, names: NAMES }); }
    catch (e) {
      if (e.message === "stopped" || !w.info || w.info.device !== "webgpu") throw e;
      /* the graphics card gave up in the middle: the processor takes this turn and the next ones */
      console.warn("[whisper] the graphics card stopped:", e.message);
      write(K_NOGPU, "1");
      finish(name, w, "stopped");
      return hear(name, pcm, o);
    }
    /* the first turn also warms the model up, so it says nothing about speed */
    if (w.turns++ && name === "voice") { const s = speeds(); s[r.device] = r.ms; write(K_SPEED, JSON.stringify(s)); }
    r.lang = !r.lang ? o.lang : r.lang === String(o.lang || "").slice(0, 2) ? o.lang : r.lang === "th" ? "th-TH" : "en-US";
    return r;
  }

  function rest(name) {
    const w = running[name];
    if (!w) return;
    clearTimeout(w.rest);
    w.rest = setTimeout(function () {
      if (Object.keys(w.waiting).length) { rest(name); return; }   /* still loading or writing the last words */
      finish(name, w, "stopped");
    }, REST_MS);
  }

  LM.whisper = {
    use: use, hear: hear, rest: rest,
    ready: function (name) { return !!(running[name] && running[name].ready); },
    info: function (name) { return running[name] && running[name].info || null; },
    end: function (name) { if (running[name]) finish(name, running[name], "stopped"); },
    _wantGpu: wantGpu
  };
})();
