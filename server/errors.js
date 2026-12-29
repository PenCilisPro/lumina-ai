/* Lumina AI — error tracking (server side).
   Writes to the lumina_errors table (supabase/migrations/*_lumina_errors.sql)
   through Supabase's REST API with the public anon key, plus the user's own
   token when there is one, so no extra service, account or secret is needed.
   The owner reads the errors on errors.html.

   Every write is best effort: a failure here never changes what the user
   gets. Chat text is never sent: the message is our own text (route,
   model id, HTTP status), scrubbed here and again by the database.    */
"use strict";

let APP_VERSION = "";
try { APP_VERSION = String(require("../package.json").version || ""); } catch (e) { /* no package.json */ }

function scrubText(s, max) {
  return String(s == null ? "" : s)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/eyJ[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*/g, "[token]")
    .replace(/(Bearer|sb_secret_|sb_publishable_|nvapi-)\s*[A-Za-z0-9._~+\/=-]+/gi, "[token]")
    .replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g, "$1")
    .replace(/\d{6,}/g, "[number]")
    .replace(/"[^"]{24,}"|'[^']{24,}'/g, "[text]")
    .slice(0, max || 300);
}

/* Resolves once `p` settles, or after `ms` (1.5 s) at most. Serverless
   functions may be frozen once the response ends, so a report started
   during a request is awaited before the response finishes.          */
function settle(p, ms) {
  let timer;
  return Promise.race([
    Promise.resolve(p).catch(function () {}),
    new Promise(function (r) { timer = setTimeout(r, ms || 1500); })
  ]).then(function () { clearTimeout(timer); });
}

/* createReporter({ url, anon }) -> report(err, place, opts) -> Promise (never rejects)
     err    an Error, or { name, message }, or a string
     place  where it happened, e.g. "api/chat" or "chat:upstream lumina-code"
     opts   { token, level: "error" | "warning", kind }                 */
function createReporter(supa) {
  let warned = false;
  /* the same error from one warm instance is sent at most once a minute;
     the database counts repeats anyway, this only saves requests */
  const recent = new Map();

  return function report(err, place, opts) {
    opts = opts || {};
    const level = opts.level === "warning" ? "warning" : "error";
    const kind = String(opts.kind || (err && err.name) || "Error").slice(0, 40);
    const message = scrubText(err && typeof err === "object" && err.message !== undefined ? err.message : err, 300);
    place = scrubText(place, 200);
    try { (level === "warning" ? console.warn : console.error)("[lumina] " + place + ": " + message); } catch (e) { /* ignore */ }
    if (!supa || !supa.url || !supa.anon) return Promise.resolve();

    const key = level + "|" + kind + "|" + message + "|" + place;
    const now = Date.now();
    if ((recent.get(key) || 0) > now - 60000) return Promise.resolve();
    if (recent.size > 500) recent.clear();
    recent.set(key, now);

    try {
      return fetch(supa.url + "/rest/v1/lumina_errors", {
        method: "POST",
        headers: {
          apikey: supa.anon,
          Authorization: "Bearer " + (opts.token || supa.anon),
          "Content-Type": "application/json",
          Prefer: "return=minimal"
        },
        body: JSON.stringify({
          source: "server",
          level: level,
          kind: kind,
          message: message,
          place: place,
          version: APP_VERSION,
          device: process.env.VERCEL ? "vercel " + String(process.env.VERCEL_REGION || "") : "node " + process.platform
        })
      }).then(function (r) {
        if (!r.ok && !warned) {
          warned = true;
          console.warn("[lumina] error tracking unavailable (" + r.status + "). Run supabase/migrations/*_lumina_errors.sql.");
        }
      }).catch(function () { /* best effort */ });
    } catch (e) {
      return Promise.resolve();
    }
  };
}

/* A request's reports: add() starts each one right away, flush() waits for
   all of them (1.5 s at most). Call flush() before the response ends. */
function makeSink(report, token) {
  const pending = [];
  return {
    add: function (err, place, opts) {
      pending.push(report(err, place, Object.assign({ token: token }, opts || {})));
    },
    flush: function () {
      if (!pending.length) return Promise.resolve();
      const all = Promise.all(pending.splice(0));
      return settle(all);
    }
  };
}

module.exports = {
  scrubText: scrubText,
  settle: settle,
  createReporter: createReporter,
  makeSink: makeSink
};
