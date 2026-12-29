/* Lumina AI — how much natural speech there is to go round.
   Speech is the costliest thing the server does, and the hosting plan gives
   the whole site 4 hours of processor time in 30 days. Past that everything
   stops, chat included. So there are two limits:

     - a person gets PERSON_S seconds of speech a day (a UTC day, like the
       message limit);
     - the site as a whole earns SITE_DAY_S seconds of processor time a day for
       speech and saves up at most SITE_MOST_S. That is 2.5 hours in any 30
       days at most; the rest is for chat and everything else.

   Past either one /api/speak answers 429 "voice_limit" and every app reads
   with the device's own voice, as it does whenever the server can't speak.

   The site is charged what this process really used (starting up and loading
   the models too), not a guess. The count is one row in lumina_settings, which
   only the server can read. It is changed only if nobody else changed it since
   it was read, so two servers can't both spend the last of it. */
"use strict";
const crypto = require("crypto");
const shared = require("./shared");
const { nextReset } = require("../js/plans");

const PERSON_S = 600;
const SITE_DAY_S = 270, SITE_MOST_S = 810;
const SITE_BACK_S = 60;         /* once it has run out it stays off until there's this much, or the voice would change every other line */
const KEY = "speech_used", DAY = 86400000, TRIES = 8;

const day = function (now) { return new Date(now).toISOString().slice(0, 10); };
const short = function (who) { return crypto.createHash("sha256").update(String(who)).digest("hex").slice(0, 12); };
const round = function (n) { return Math.round(n * 100) / 100; };

/* the row: "<how many times it was changed> <json>" */
function read(value) {
  const at = String(value || "").indexOf(" ");
  try {
    const s = JSON.parse(String(value).slice(at + 1));
    if (s && s.people && isFinite(s.left) && isFinite(s.at)) return Object.assign(s, { rev: +String(value).slice(0, at) || 0 });
  } catch (e) { /* not ours */ }
  return null;
}
const fresh = function (now) { return { rev: 0, day: day(now), people: {}, left: SITE_MOST_S, at: now, off: false }; };

/* what the count is by now: a new day, and what the site has earned since */
function current(s, now) {
  const left = Math.min(SITE_MOST_S, s.left + Math.max(0, now - s.at) / DAY * SITE_DAY_S);
  return { rev: s.rev, day: day(now), people: s.day === day(now) ? Object.assign({}, s.people) : {}, left: left, at: Math.max(now, s.at), off: s.off && left < SITE_BACK_S };
}
/* null, or why there is no more and until when */
function stop(s, id, now) {
  if (s.off) return { scope: "site", until: Math.ceil(now + (SITE_BACK_S - s.left) / SITE_DAY_S * DAY) };
  if (id && (s.people[id] || 0) >= PERSON_S) return { scope: "person", until: nextReset(now) };
  return null;
}

/* where the count is kept: one row of lumina_settings (server/windows.js keeps another) */
const row = function (KEY) { return {
  call: async function (path, opts) {
    const r = await fetch(shared.SUPA.url + "/rest/v1/lumina_settings" + path, Object.assign({ signal: AbortSignal.timeout(5000) }, opts, {
      headers: shared.serviceHeaders(Object.assign({ "Content-Type": "application/json" }, opts && opts.headers))
    }));
    if (!r.ok) throw new Error(KEY + ": " + r.status);
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  },
  get: async function () { const rows = await this.call("?key=eq." + KEY + "&select=value"); return rows && rows[0] ? rows[0].value : null; },
  /* true when it was still at that change */
  put: async function (from, value) {
    const back = "return=representation";
    const rows = from === null
      ? await this.call("?on_conflict=key", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates," + back }, body: JSON.stringify([{ key: KEY, value: value }]) })
      : await this.call("?key=eq." + KEY + "&value=like." + encodeURIComponent(from + " *"), { method: "PATCH", headers: { Prefer: back }, body: JSON.stringify({ value: value }) });
    return !!(rows && rows.length);
  }
}; };
const database = row(KEY);
/* a server with no database key (one on your own computer) counts for itself */
function memory() {
  let kept = null;
  return {
    get: async function () { return kept; },
    put: async function (from, value) { if ((kept === null ? null : parseInt(kept, 10)) !== from) return false; kept = value; return true; }
  };
}

function limiter(store, clock, cpu) {
  let last = null, turn = Promise.resolve();
  let counted = 0, waiting = 0;           /* processor time charged so far, and charged for but not used yet */

  async function change(id, speech, work) {
    for (let i = 0; i < TRIES; i++) {
      const now = clock();
      let from = last ? last.rev : null;
      if (!last) {
        const value = await store.get(), s = read(value);
        if (value !== null && !s) throw new Error("speech count: can't read it");
        last = s; from = s ? s.rev : null;
      }
      const s = current(last || fresh(now), now), no = stop(s, id, now);
      if (no) { last = s; return no; }
      const used = cpu() + waiting + work, cost = Math.max(0, used - counted);
      s.left = round(s.left - cost);
      s.off = s.left <= 0;
      if (id) s.people[id] = round((s.people[id] || 0) + speech);
      s.rev++;
      const rev = s.rev, json = JSON.stringify({ day: s.day, people: s.people, left: s.left, at: s.at, off: s.off });
      if (await store.put(from, rev + " " + json)) {
        last = s; counted += cost; waiting += work;
        return null;
      }
      last = null;                        /* another server was first */
      await new Promise(function (r) { setTimeout(r, Math.random() * 40 * (i + 1)); });
    }
    throw new Error("speech count: too busy");
  }

  return {
    /* who: null for work that is nobody's; speech: seconds it will last; work:
       processor seconds it will take. -> { ok, done } or { ok: false, scope, until } */
    take: function (who, speech, work) {
      const job = turn.then(function () { return change(who === null ? null : short(who), speech, work); });
      turn = job.catch(function () { last = null; });
      let open = true;
      return job.then(function (no) {
        return no ? Object.assign({ ok: false }, no) : { ok: true, done: function () { if (open) { open = false; waiting -= work; } } };
      });
    },
    /* as far as this server knows, there's plenty: it can start on the sound
       while the count is being written */
    plenty: function (who) {
      if (!last || clock() - last.at > 10 * 60000) return false;
      const s = current(last, clock());
      return !s.off && s.left > SITE_BACK_S && (s.people[short(who)] || 0) < PERSON_S - 60;
    }
  };
}

let one = null;
function get() {
  if (!one) {
    const keep = shared.GATED && shared.serviceKey();
    if (shared.GATED && !keep) console.warn("[lumina] SUPABASE_SERVICE_ROLE_KEY is not set: speech is counted by this server alone.");
    one = limiter(keep ? database : memory(), Date.now, function () { const u = process.cpuUsage(); return (u.user + u.system) / 1e6; });
  }
  return one;
}

module.exports = { get: get, limiter: limiter, memory: memory, database: database, row: row, PERSON_S: PERSON_S, SITE_DAY_S: SITE_DAY_S, SITE_MOST_S: SITE_MOST_S, SITE_BACK_S: SITE_BACK_S };
