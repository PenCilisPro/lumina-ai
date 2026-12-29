/* Lumina runner — who may use the VM.
   A caller sends their Lumina (Supabase) access token. The runner asks
   Supabase who it belongs to, then checks the allowlist. The allowlist
   is required: with it empty, nobody gets in. Entries are Supabase user
   ids or email addresses; an email only counts once it is confirmed.   */
"use strict";

function parseAllow(list) {
  return String(list || "").split(/[\s,]+/).map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean);
}

function createAuth(cfg) {
  const url = String(cfg.supabaseUrl || "").replace(/\/+$/, "");
  const anon = String(cfg.supabaseAnonKey || "");
  const allow = parseAllow(cfg.allow);
  const fetchFn = cfg.fetch || globalThis.fetch;
  const cache = new Map();   /* token -> { user, exp } */
  const TTL = 60 * 1000;

  async function supabaseUser(token) {
    const hit = cache.get(token);
    if (hit && hit.exp > Date.now()) return hit.user;
    let user = null;
    try {
      const r = await fetchFn(url + "/auth/v1/user", {
        headers: { apikey: anon, Authorization: "Bearer " + token },
        signal: AbortSignal.timeout(10000)
      });
      if (r.ok) user = await r.json();
    } catch (e) { user = null; }
    if (!user || !user.id) return null;
    if (cache.size > 200) cache.clear();
    cache.set(token, { user: user, exp: Date.now() + TTL });
    return user;
  }

  function allowed(user) {
    if (!user || !allow.length) return false;
    if (allow.indexOf(String(user.id).toLowerCase()) >= 0) return true;
    const email = String(user.email || "").toLowerCase();
    const confirmed = !!(user.email_confirmed_at || user.confirmed_at);
    return !!email && confirmed && allow.indexOf(email) >= 0;
  }

  /* -> { status: 200, user } | { status: 401|403|500, error } */
  async function check(header) {
    if (!url || !anon) return { status: 500, error: "The runner isn't configured: set SUPABASE_URL and SUPABASE_ANON_KEY." };
    if (!allow.length) return { status: 403, error: "No one is allowed yet. Set LUMINA_RUNNER_ALLOW to your Lumina email." };
    const m = /^Bearer\s+(\S{20,4096})$/i.exec(String(header || ""));
    if (!m) return { status: 401, error: "Sign in to Lumina first." };
    const user = await supabaseUser(m[1]);
    if (!user) return { status: 401, error: "Your Lumina sign-in expired. Sign in again." };
    if (!allowed(user)) return { status: 403, error: "This Lumina account isn't allowed to use this VM." };
    return { status: 200, user: user };
  }

  return { check: check, allowed: allowed };
}

module.exports = { createAuth: createAuth, parseAllow: parseAllow };
