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

  async function req(method, path, body, timeoutMs) {
    const t = await token();
    if (!t) throw Object.assign(new Error("Sign in to Lumina to use your VM."), { status: 401 });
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
      throw new Error(ctl.signal.aborted ? "Your VM didn't answer in time." : "Couldn't reach your VM (" + base.replace(/^https?:\/\//, "") + "). Is it running?");
    } finally { clearTimeout(timer); }
    let data = null;
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok) {
      throw Object.assign(new Error((data && data.error) || ("Your VM answered " + res.status + ".")), { status: res.status });
    }
    return data || {};
  }

  let maxTimeoutSec = 300;

  const remote = {
    remote: true,
    url: base,
    info: async function () {
      const i = await req("GET", "/v1/info");
      if (i.limits && i.limits.maxTimeoutSec) maxTimeoutSec = i.limits.maxTimeoutSec;
      return Object.assign({}, i, { remote: true, github: false, google: null });
    },
    describe: function (call) { return req("POST", "/v1/describe", { call: call }); },
    run: async function (id, call) {
      try {
        const wait = call && call.name === "bash" ? (maxTimeoutSec + 30) * 1000 : 90000;
        return await req("POST", "/v1/run", { id: id, call: call }, wait);
      } catch (e) {
        return { ok: false, output: "Error: " + (e.message || e) };
      }
    },
    cancel: function (id) { return req("POST", "/v1/cancel", { id: id }).catch(function () { return { ok: false }; }); },
    reset: function () { return req("POST", "/v1/reset", {}, 60000); }
  };

  LM.runner = remote;
})();
