/* Lumina AI — Lumina Code on your own VM (runner/).
   When LUMINA_CONFIG.runnerUrl is set (Vercel env LUMINA_RUNNER_URL at
   build time) and this isn't the desktop app, this provides the same
   bridge the desktop app gives js/agent.js (info, describe, run, cancel),
   but every call goes to the runner over HTTPS with the user's Lumina
   sign-in. The runner decides who may use it (owner-only allowlist).
   Without a runner URL nothing here is defined and Code stays chat-only. */
(function () {
  "use strict";
  window.LM = window.LM || {};
  if (window.luminaDesktop) return;
  const base = String((LM.config && LM.config.runnerUrl) || "").replace(/\/+$/, "");
  if (!/^https:\/\/[^\s/]+/.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) return;

  async function token() {
    try {
      if (!LM.auth || !LM.auth.isConfigured()) return "";
      const s = await LM.auth.getSession();
      return s && s.access_token ? s.access_token : "";
    } catch (e) { return ""; }
  }

  /* The runner's own messages say "your VM"; people see "Lumina's computer".
     Done here so it also works with runners that haven't been updated. */
  function plain(text) {
    return String(text || "").replace(/\b(your|the|this) VM's\b/gi, "Lumina's").replace(/\b(your|the|this) VM\b/gi, "Lumina's computer").replace(/ \(bash\)$/, "")
      .replace(/^l(?=umina's )/, "L");
  }

  async function req(method, path, body, timeoutMs) {
    const t = await token();
    if (!t) throw Object.assign(new Error("Sign in to Lumina to use Lumina Code."), { status: 401 });
    const ctl = new AbortController();
    const timer = setTimeout(function () { ctl.abort(); }, timeoutMs || 30000);
    let res;
    try {
      res = await fetch(base + path, {
        method: method,
        headers: Object.assign({ Authorization: "Bearer " + t }, body ? { "Content-Type": "application/json" } : {}),
        body: body ? JSON.stringify(body) : undefined,
        signal: ctl.signal
      });
    } catch (e) {
      throw new Error(ctl.signal.aborted ? "Lumina's computer didn't answer in time." : "Couldn't reach Lumina's computer. Is it on?");
    } finally { clearTimeout(timer); }
    let data = null;
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok) {
      throw Object.assign(new Error(plain(data && data.error) || ("Lumina's computer answered " + res.status + ".")), { status: res.status, data: data || {} });
    }
    return data || {};
  }

  let maxTimeoutSec = 300;

  /* The VM's screen (runner 1.1+): a live view served by the runner itself.
     Anyone watching sees Lumina's cursor; "Take control" hands the mouse and
     keyboard to the person, and Lumina waits (the runner answers 409) until
     they hand it back. The Code tab listens for these events to show it. */
  function emit(name, detail) {
    try { window.dispatchEvent(new CustomEvent(name, { detail: detail || {} })); } catch (e) { /* old browser */ }
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  async function waitForControl(id) {
    emit("lumina:vm-control", { held: true });
    for (;;) {
      if (cancelled[id]) return false;
      await sleep(2000);
      try {
        const c = await req("GET", "/v1/control", null, 10000);
        if (!c.held) { emit("lumina:vm-control", { held: false }); return true; }
      } catch (e) { /* keep waiting; the VM may be busy */ }
    }
  }
  const cancelled = {};

  const remote = {
    remote: true,
    url: base,
    info: async function () {
      const i = await req("GET", "/v1/info");
      if (i.limits && i.limits.maxTimeoutSec) maxTimeoutSec = i.limits.maxTimeoutSec;
      return Object.assign({}, i, { remote: true, github: false, google: null });
    },
    /* a viewer link for the VM's screen; starts the desktop if it isn't up */
    desktop: function () { return req("POST", "/v1/desktop", {}, 60000); },
    control: function () { return req("GET", "/v1/control", null, 10000); },
    describe: function (call) {
      return req("POST", "/v1/describe", { call: call }).then(function (d) { return d.title ? Object.assign({}, d, { title: plain(d.title) }) : d; });
    },
    run: async function (id, call) {
      const wait = call && call.name === "bash" ? (maxTimeoutSec + 30) * 1000 : 90000;
      for (;;) {
        try {
          return await req("POST", "/v1/run", { id: id, call: call }, wait);
        } catch (e) {
          /* the person has taken control of the screen: wait until they hand it back */
          if (e.status === 409 && e.data && e.data.control) {
            if (await waitForControl(id)) continue;
            delete cancelled[id];
            return { ok: false, output: "Not run: the user stopped the task while they had control of the screen." };
          }
          return { ok: false, output: "Error: " + (e.message || e) };
        }
      }
    },
    /* Lumina is about to use the screen: show it, so the person can watch */
    computerBegin: function () { emit("lumina:vm-screen", { reason: "agent" }); },
    cancel: function (id) {
      cancelled[id] = true;
      setTimeout(function () { delete cancelled[id]; }, 60000);
      return req("POST", "/v1/cancel", { id: id }).catch(function () { return { ok: false }; });
    },
    reset: function () { return req("POST", "/v1/reset", {}, 60000); }
  };

  LM.runner = remote;
})();
