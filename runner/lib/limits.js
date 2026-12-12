/* Lumina runner — rate limits. A fixed window per key (user or IP) and a
   cap on how many commands one user can have running at once. */
"use strict";

function createLimiter(max, windowMs) {
  const hits = new Map();   /* key -> { n, reset } */
  return {
    /* true when allowed; false when the key is over its limit */
    take: function (key, now) {
      if (now == null) now = Date.now();
      let h = hits.get(key);
      if (!h || h.reset <= now) {
        if (hits.size > 10000) hits.clear();
        h = { n: 0, reset: now + windowMs };
        hits.set(key, h);
      }
      if (h.n >= max) return false;
      h.n++;
      return true;
    },
    /* already at the limit, without counting this look */
    over: function (key, now) {
      const h = hits.get(key);
      return !!h && h.reset > (now == null ? Date.now() : now) && h.n >= max;
    },
    retryAfter: function (key, now) {
      const h = hits.get(key);
      return h ? Math.max(1, Math.ceil((h.reset - (now == null ? Date.now() : now)) / 1000)) : 1;
    }
  };
}

function createGate(max) {
  const busy = new Map();   /* key -> count */
  return {
    enter: function (key) {
      const n = busy.get(key) || 0;
      if (n >= max) return false;
      busy.set(key, n + 1);
      return true;
    },
    leave: function (key) {
      const n = (busy.get(key) || 1) - 1;
      if (n <= 0) busy.delete(key); else busy.set(key, n);
    },
    count: function (key) { return busy.get(key) || 0; }
  };
}

module.exports = { createLimiter: createLimiter, createGate: createGate };
