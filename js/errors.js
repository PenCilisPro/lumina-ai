/* ==========================================================================
   Lumina AI — error reporting for the website and the desktop apps
   --------------------------------------------------------------------------
   Sends uncaught errors, unhandled promise rejections and failed replies
   to the lumina_errors table (supabase/migrations/*_lumina_errors.sql).
   Only the owner can read them, on errors.html.

   What is sent: the error's type and message, the file:line:column it came
   from, the page's path (no query string or #hash: those can hold sign-in
   tokens), the app version and "web" or "desktop". Never chat text, never
   the URL's query. The text is scrubbed here and again by the database.

   Loads first, before the other scripts, so it sees their errors. Errors
   before js/supabase-config.js has loaded wait for it. At most 8 reports
   per page load, each distinct error once.
     LM.reportError(err, place)                 a caught error
     LM.reportFailure(kind, message, place)     a failed request
   ========================================================================== */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const MAX_PER_PAGE = 8;
  let sent = 0;
  const seen = Object.create(null);
  let waiting = [];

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

  /* The desktop apps load these same pages: Electron adds
     "LuminaDesktop/<version>" to its user agent, Tauri adds __TAURI__. */
  function where() {
    const ua = navigator.userAgent || "";
    const m = /LuminaDesktop\/([\w.-]+)/.exec(ua);
    if (m) return { source: "desktop", version: m[1], device: "electron " + platform() };
    if (window.__TAURI__ || window.__TAURI_INTERNALS__) return { source: "desktop", version: webVersion(), device: "tauri " + platform() };
    return { source: "web", version: webVersion(), device: browser() };
  }
  function webVersion() {
    return (LM.config && LM.config.version) ? String(LM.config.version) : "";
  }
  function platform() {
    const ua = navigator.userAgent || "";
    if (/Windows/.test(ua)) return "windows";
    if (/Mac OS X/.test(ua)) return "mac";
    if (/Linux/.test(ua)) return "linux";
    return "";
  }
  function browser() {
    const ua = navigator.userAgent || "";
    const os = /iPhone|iPad/.test(ua) ? "ios" : /Android/.test(ua) ? "android" : platform();
    const b = /Edg\//.test(ua) ? "edge" : /Firefox\//.test(ua) ? "firefox" : /Chrome\//.test(ua) ? "chrome" : /Safari\//.test(ua) ? "safari" : "other";
    return b + (os ? " " + os : "");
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

  function post(row) {
    const cfg = LM.supabaseConfig || {};
    if (!cfg.url || !cfg.anonKey) return false;
    const w = where();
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
          source: w.source,
          level: row.level || "error",
          kind: row.kind,
          message: row.message,
          place: row.place,
          page: location.pathname,
          version: w.version,
          device: w.device
        })
      }).catch(function () { /* offline or blocked: nothing to do */ });
    } catch (e) { /* never let reporting throw */ }
    return true;
  }

  function send(kind, message, place, level) {
    if (sent >= MAX_PER_PAGE) return;
    message = scrub(message, 300);
    place = scrub(place, 200);
    kind = String(kind || "Error").replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 40) || "Error";
    const key = kind + "|" + message + "|" + place;
    if (seen[key]) return;
    seen[key] = true;
    sent++;
    const row = { kind: kind, message: message, place: place, level: level === "warning" ? "warning" : "error" };
    /* the config script hasn't loaded yet: send once the page has */
    if (!post(row) && waiting) waiting.push(row);
  }
  window.addEventListener("load", function () {
    const rows = waiting || [];
    waiting = null;
    rows.forEach(post);
  });

  /* Noise that says nothing about Lumina: cross-origin "Script error.",
     browser extensions, the harmless ResizeObserver warning, and a
     request the user stopped. */
  function ignorable(message, file) {
    const m = String(message || "");
    if (/^Script error\.?$/.test(m)) return true;
    if (/ResizeObserver loop/.test(m)) return true;
    if (/^(The user aborted a request|signal is aborted|AbortError)/i.test(m)) return true;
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
    if (r && r.name === "AbortError") return;
    const message = r && r.message !== undefined ? r.message : String(r);
    if (ignorable(message, "")) return;
    /* first stack frame, if any, for where it came from */
    let place = "";
    const m = r && typeof r.stack === "string" && r.stack.match(/((?:https?|lumina|tauri):\/\/[^\s)]+):(\d+):(\d+)/);
    if (m) place = shortFile(m[1]) + ":" + m[2] + ":" + m[3];
    send(errorName(r, "UnhandledRejection"), message, place);
  });

  LM.reportError = function (err, place) {
    if (err && err.name === "AbortError") return;
    const message = err && err.message !== undefined ? err.message : String(err);
    send(errorName(err, "Error"), message, String(place || ""));
  };

  /* level "warning" for something the app recovered from */
  LM.reportFailure = function (kind, message, place, level) {
    send(kind, message, place, level);
  };

  LM.errorsScrub = scrub; /* for tests */
})();
