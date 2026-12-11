/* ==========================================================================
   Lumina AI — browser error reporting
   --------------------------------------------------------------------------
   Sends uncaught errors and unhandled promise rejections to the
   lumina_errors table (supabase/migrations/*_lumina_telemetry.sql), which
   only admins can read through admin.html.

   What is sent: the error's type and message, the file:line:column it came
   from, the page's path (no query string or #hash: those can hold sign-in
   tokens), and the app version. Never chat text, never the URL's query.
   The text is scrubbed here and again by the database.

   At most 5 reports per page load, each distinct error once. Loads first
   so it sees errors in the scripts after it; needs nothing else until an
   error happens. LM.reportError(err, place) reports a caught error.
   ========================================================================== */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const MAX_PER_PAGE = 5;
  let sent = 0;
  const seen = Object.create(null);

  function scrub(s, max) {
    return String(s == null ? "" : s)
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
      .replace(/eyJ[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*/g, "[token]")
      .replace(/(Bearer|sb_secret_|sb_publishable_|nvapi-)\s*[A-Za-z0-9._~+\/=-]+/gi, "[token]")
      .replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g, "$1")
      .replace(/\d{6,}/g, "[number]")
      .replace(/"[^"]{24,}"|'[^']{24,}'/g, "[text]")
      .slice(0, max || 300);
  }

  /* "https://site/js/b-1a2b.js?v=1" -> "js/b-1a2b.js" */
  function shortFile(file) {
    const f = String(file || "").replace(/[?#].*$/, "");
    try {
      const u = new URL(f, location.href);
      return u.origin === location.origin ? u.pathname.replace(/^\//, "") : u.host + u.pathname;
    } catch (e) { return f; }
  }

  /* The signed-in user's token, read from where supabase-js keeps the
     session, so reporting never has to load the Supabase library. */
  function accessToken(cfg) {
    try {
      const ref = new URL(cfg.url).hostname.split(".")[0];
      const raw = localStorage.getItem("sb-" + ref + "-auth-token");
      const s = raw && JSON.parse(raw);
      const t = s && (s.access_token || (s.currentSession && s.currentSession.access_token));
      return typeof t === "string" ? t : "";
    } catch (e) { return ""; }
  }

  function version() {
    return (LM.config && LM.config.version) ? String(LM.config.version) : "";
  }

  function send(kind, message, place) {
    const cfg = LM.supabaseConfig || {};
    if (!cfg.url || !cfg.anonKey) return;
    if (sent >= MAX_PER_PAGE) return;
    message = scrub(message, 300);
    place = scrub(place, 200);
    const key = kind + "|" + message + "|" + place;
    if (seen[key]) return;
    seen[key] = true;
    sent++;
    try {
      fetch(cfg.url.replace(/\/+$/, "") + "/rest/v1/lumina_errors", {
        method: "POST",
        keepalive: true,
        headers: {
          apikey: cfg.anonKey,
          Authorization: "Bearer " + (accessToken(cfg) || cfg.anonKey),
          "Content-Type": "application/json",
          Prefer: "return=minimal"
        },
        body: JSON.stringify({
          source: "browser",
          kind: String(kind || "Error").slice(0, 40),
          message: message,
          place: place,
          page: location.pathname,
          version: version()
        })
      }).catch(function () { /* offline or blocked: nothing to do */ });
    } catch (e) { /* never let reporting throw */ }
  }

  /* Noise that says nothing about Lumina: cross-origin "Script error.",
     browser extensions, and the harmless ResizeObserver warning. */
  function ignorable(message, file) {
    if (/^Script error\.?$/.test(String(message || ""))) return true;
    if (/ResizeObserver loop/.test(String(message || ""))) return true;
    if (/^(chrome|moz|safari(-web)?)-extension:/.test(String(file || ""))) return true;
    return false;
  }

  function errorName(err, fallback) {
    return (err && typeof err === "object" && err.name) ? String(err.name) : fallback;
  }

  window.addEventListener("error", function (e) {
    if (!e || e.target !== window && e.target && e.target.tagName) return; /* failed <img>/<script> loads */
    const err = e.error;
    const message = (err && err.message) || e.message || "";
    if (ignorable(message, e.filename)) return;
    const place = shortFile(e.filename) + (e.lineno ? ":" + e.lineno + ":" + (e.colno || 0) : "");
    send(errorName(err, "Error"), message, place);
  });

  window.addEventListener("unhandledrejection", function (e) {
    const r = e && e.reason;
    const message = r && r.message !== undefined ? r.message : String(r);
    if (ignorable(message, "")) return;
    /* first stack frame, if any, for where it came from */
    let place = "";
    const m = r && typeof r.stack === "string" && r.stack.match(/(https?:\/\/[^\s)]+):(\d+):(\d+)/);
    if (m) place = shortFile(m[1]) + ":" + m[2] + ":" + m[3];
    send(errorName(r, "UnhandledRejection"), message, place);
  });

  LM.reportError = function (err, place) {
    const message = err && err.message !== undefined ? err.message : String(err);
    send(errorName(err, "Error"), message, String(place || ""));
  };
})();
