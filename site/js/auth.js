/* ==========================================================================
   Lumina AI — Supabase authentication
   --------------------------------------------------------------------------
   LM.auth powers the login/signup page (login.html) and gates the app
   pages (index.html, settings.html) when js/supabase-config.js is filled
   in. While the config is empty everything is a no-op and Lumina behaves
   exactly like the un-authenticated version.

   Only the publishable anon key is used here — never the service_role key.
   ========================================================================== */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const VENDOR_PATH = "js/vendor/supabase.js";
  const CDN_FALLBACK = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js";
  const LOGIN_PAGE = "login.html";
  /* someone who installed the desktop app needs no front page: straight to signing in */
  const LANDING_PAGE = window.luminaDesktop ? LOGIN_PAGE : LM.i18n && LM.i18n.lang === "th" ? "th.html" : "landing.html";
  const NEXT_KEY = "lm-auth-next";   /* where to go after the Google round trip */

  /* What a visitor typed on the front page before they had an account. Kept
     in this browser only, never in the address; sent once they're in, or
     left in the message box when it's more than an hour old. */
  const FIRST_KEY = "lumina.firstMessage";
  const HOUR = 3600000;
  const firstMessage = {
    save: function (text) {
      try { localStorage.setItem(FIRST_KEY, JSON.stringify({ text: String(text).slice(0, 4000), at: Date.now() })); } catch (e) { /* storage blocked */ }
    },
    peek: function () {
      try {
        const m = JSON.parse(localStorage.getItem(FIRST_KEY) || "null");
        const age = m && Date.now() - m.at;
        return m && typeof m.text === "string" && m.text && age >= 0 && age < 24 * HOUR ? { text: m.text, fresh: age < HOUR } : null;
      } catch (e) { return null; }
    },
    take: function () {
      const m = firstMessage.peek();
      try { localStorage.removeItem(FIRST_KEY); } catch (e) { /* storage blocked */ }
      return m;
    }
  };

  let client = null;
  let clientPromise = null;

  function isConfigured() {
    const cfg = LM.supabaseConfig || {};
    return !!(cfg.url && cfg.anonKey);
  }

  function gatingEnabled() {
    return isConfigured() && (LM.supabaseConfig || {}).required !== false;
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = function () { s.remove(); reject(new Error("Could not load " + src)); };
      document.head.appendChild(s);
    });
  }

  function getClient() {
    if (client) return Promise.resolve(client);
    if (!isConfigured()) return Promise.resolve(null);
    if (!clientPromise) {
      clientPromise = (async function () {
        if (!window.supabase || !window.supabase.createClient) {
          try {
            await loadScript(VENDOR_PATH);
          } catch (e) {
            await loadScript(CDN_FALLBACK);
          }
        }
        if (!window.supabase || !window.supabase.createClient) {
          throw new Error("The Supabase client library could not be loaded.");
        }
        client = window.supabase.createClient(LM.supabaseConfig.url, LM.supabaseConfig.anonKey, {
          auth: { persistSession: true, detectSessionInUrl: true }
        });
        return client;
      })().catch(function (err) {
        clientPromise = null;
        throw err;
      });
    }
    return clientPromise;
  }

  function requireClient() {
    return getClient().then(function (c) {
      if (!c) throw new Error("Supabase is not configured — fill in js/supabase-config.js.");
      return c;
    });
  }

  async function getSession() {
    const c = await getClient();
    if (!c) return null;
    try {
      const res = await c.auth.getSession();
      return res && res.data ? res.data.session : null;
    } catch (e) {
      return null;
    }
  }

  /* Offline with an expired sign-in: supabase-js can't renew it and answers
     "no session", but keeps it on the device (a rejected one is removed).
     Good enough to read the chats saved here; nothing can be sent with it. */
  function keptSession() {
    try {
      const s = JSON.parse(localStorage.getItem(client.auth.storageKey) || "null");
      return s && s.user && s.refresh_token ? s : null;
    } catch (e) { return null; }
  }

  /* ---------------- friendly error messages ---------------- */

  function friendlyError(err) {
    const raw = (err && (err.message || err.msg)) || String(err || "Something went wrong.");
    const map = {
      "invalid login credentials": "Wrong email or password.",
      "email not confirmed": "Please confirm your email first. Check your inbox.",
      "user already registered": "An account with this email already exists — try signing in.",
      "email rate limit exceeded": "Too many emails sent. Please wait a minute and try again.",
      "over_request_rate_limit": "Too many attempts. Please wait a moment and try again.",
      "user banned": "This account has been disabled.",
      "signups not allowed": "New sign-ups are currently disabled on this server.",
      "provider is not enabled": "Google sign-in isn't turned on for Lumina yet. Use email and password for now.",
      "code verifier": "Google sign-in expired. Please try again."
    };
    const lower = raw.toLowerCase();
    for (const key in map) {
      if (lower.indexOf(key) >= 0) return map[key];
    }
    if (/password/i.test(lower) && /at least|too weak|short/i.test(lower)) {
      return "Password is too weak — " + raw;
    }
    return raw;
  }

  /* ---------------- auth actions ---------------- */

  async function signUp(email, password) {
    const c = await requireClient();
    const res = await c.auth.signUp({ email: email, password: password });
    if (res.error) throw res.error;
    return res.data; // { user, session } — session is null when email confirmation is on
  }

  /* the confirmation email, once more */
  async function resendSignUp(email) {
    const c = await requireClient();
    const res = await c.auth.resend({ type: "signup", email: email });
    if (res.error) throw res.error;
  }

  async function signIn(email, password) {
    const c = await requireClient();
    const res = await c.auth.signInWithPassword({ email: email, password: password });
    if (res.error) throw res.error;
    return res.data;
  }

  /* "Continue with Google": signs in, or creates the account on first use.
     Website / mobile web: the page goes to Google and comes back to
       login.html, where detectSessionInUrl picks up the session.
     Desktop app: Google won't sign in inside an embedded window, so the
       page opens in the browser and returns to a loopback server in the
       main process (desktop/lib/oauth.js) with a PKCE code, which is
       swapped for a session here. Resolves with the session on desktop;
       on the web the page navigates away instead.                       */
  /* Supabase answers an /authorize for a disabled provider with a bare
     JSON error page, so ask first. Unknown (offline) counts as enabled. */
  async function googleEnabled() {
    try {
      const cfg = LM.supabaseConfig;
      const r = await fetch(cfg.url.replace(/\/+$/, "") + "/auth/v1/settings", { headers: { apikey: cfg.anonKey } });
      if (!r.ok) return true;
      const j = await r.json();
      return !(j && j.external && j.external.google === false);
    } catch (e) {
      return true;
    }
  }

  async function signInWithGoogle(next) {
    const c = await requireClient();
    if (!(await googleEnabled())) throw new Error("Google sign-in isn't turned on for Lumina yet. Use email and password for now.");
    const desk = window.luminaDesktop;
    if (desk && desk.authGoogle) {
      /* A separate PKCE client on the same storage: the app's own client
         keeps the implicit flow that password-reset links rely on.       */
      const pkce = window.supabase.createClient(LM.supabaseConfig.url, LM.supabaseConfig.anonKey, {
        auth: { flowType: "pkce", persistSession: true, autoRefreshToken: false, detectSessionInUrl: false }
      });
      const start = await pkce.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: await desk.authRedirectUrl(), skipBrowserRedirect: true, queryParams: { prompt: "select_account" } }
      });
      if (start.error) throw start.error;
      const back = await desk.authGoogle(start.data.url);
      if (!back || !back.ok) {
        const e = new Error((back && back.error) || "Google sign-in did not finish.");
        if (back && back.cancelled) e.cancelled = true;
        throw e;
      }
      const res = await pkce.auth.exchangeCodeForSession(back.code);
      if (res.error) throw res.error;
      return res.data.session;
    }
    try { if (next) sessionStorage.setItem(NEXT_KEY, next); } catch (e) { /* storage blocked */ }
    const res = await c.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: (LM.supabaseConfig || {}).redirectTo || location.origin + "/" + LOGIN_PAGE,
        queryParams: { prompt: "select_account" }
      }
    });
    if (res.error) throw res.error;
    return null;
  }

  function cancelGoogle() {
    const desk = window.luminaDesktop;
    if (desk && desk.authCancel) desk.authCancel();
  }

  async function signOut() {
    const c = await requireClient();
    const res = await c.auth.signOut();
    if (res && res.error) throw res.error;
  }

  async function requestPasswordReset(email) {
    const c = await requireClient();
    const redirectTo = (LM.supabaseConfig || {}).redirectTo || location.origin + "/" + LOGIN_PAGE;
    const res = await c.auth.resetPasswordForEmail(email, { redirectTo: redirectTo });
    if (res.error) throw res.error;
    return res.data;
  }

  async function updatePassword(newPassword) {
    const c = await requireClient();
    const res = await c.auth.updateUser({ password: newPassword });
    if (res.error) throw res.error;
    return res.data;
  }

  /* Permanently deletes the signed-in account on the server, then clears
     the local session. Throws with a readable message on failure.       */
  async function deleteAccount() {
    const session = await getSession();
    if (!session) throw new Error("Please sign in again.");
    const url = ((LM.config || {}).backend || {}).deleteAccountUrl || "/api/account/delete";
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: "Bearer " + session.access_token }
    });
    let body = null;
    try { body = await res.json(); } catch (e) { /* non-JSON error page */ }
    if (!res.ok) throw new Error((body && body.error && body.error.message) || "Could not delete the account (" + res.status + ").");
    /* The user no longer exists, so the server sign-out call can fail;
       local state must be cleared regardless.                          */
    try { const c = await getClient(); if (c) await c.auth.signOut({ scope: "local" }); } catch (e) { /* ignore */ }
  }

  /* ---------------- profile UI (data-attribute driven) ---------------- */

  function applyProfileUI(session) {
    const email = session && session.user ? (session.user.email || "Signed in") : null;
    document.querySelectorAll("[data-auth-email]").forEach(function (el) {
      el.textContent = email || el.getAttribute("data-auth-fallback") || "Local workspace";
    });
    document.querySelectorAll("[data-auth-sub]").forEach(function (el) {
      el.textContent = email
        ? (el.getAttribute("data-auth-sub-label") || "Signed in")
        : (el.getAttribute("data-auth-fallback") || "Runs in your browser");
    });
    document.querySelectorAll("[data-auth-avatar]").forEach(function (el) {
      el.textContent = email ? email.charAt(0).toUpperCase() : (el.getAttribute("data-auth-fallback") || "L");
    });
    document.querySelectorAll("[data-auth-signout]").forEach(function (b) { b.hidden = !email; });
    document.querySelectorAll("[data-auth-signedin-only]").forEach(function (el) {
      el.hidden = !email;
    });
  }

  /* ---------------- page gate ----------------
     page "app":  redirect to login when required and no session,
                  otherwise fill the profile UI.
     page "auth": redirect to the app when already signed in
                  (skipped while a password-recovery link is being used).  */

  function safeNext(v) { return v && v.charAt(0) === "/" && v.charAt(1) !== "/" ? v : null; }

  function nextPage() {
    let stored = null;
    try { stored = sessionStorage.getItem(NEXT_KEY); sessionStorage.removeItem(NEXT_KEY); } catch (e) { /* storage blocked */ }
    try {
      const next = safeNext(new URLSearchParams(location.search).get("next"));
      if (next) return next;
    } catch (e) { /* ignore malformed URLs */ }
    return safeNext(stored) || "index.html";
  }

  function bindSignOutButtons() {
    document.querySelectorAll("[data-auth-signout]").forEach(function (b) {
      if (b.dataset.authBound) return;
      b.dataset.authBound = "1";
      b.addEventListener("click", function () {
        signOut().catch(function (err) {
          console.error("[auth] sign out failed", err);
        });
      });
    });
  }

  async function gate(page) {
    if (!isConfigured()) return null;

    let c = null;
    try { c = await getClient(); }
    catch (err) { console.error("[auth] client init failed", err); return null; }
    if (!c) return null;

    const recovery = /type=recovery/.test(location.hash);

    let session = null;
    try { session = await getSession(); }
    catch (err) { console.error("[auth] session lookup failed", err); }

    if (page === "app") {
      c.auth.onAuthStateChange(function (event, sess) {
        if (event === "SIGNED_OUT" && gatingEnabled()) {
          location.replace(LANDING_PAGE);
          return;
        }
        applyProfileUI(event === "SIGNED_OUT" ? null : sess);
      });
      if (!session) session = keptSession();
      if (!session && gatingEnabled()) {
        location.replace(LANDING_PAGE + "?next=" + encodeURIComponent(location.pathname + location.search));
        return null;
      }
      bindSignOutButtons();
      applyProfileUI(session);
      return session;
    }

    /* page === "auth" */
    if (session && !recovery) {
      location.replace(nextPage());
      return session;
    }
    return session;
  }

  LM.auth = {
    isConfigured: isConfigured,
    getClient: getClient,
    getSession: getSession,
    gate: gate,
    signUp: signUp,
    resendSignUp: resendSignUp,
    firstMessage: firstMessage,
    signIn: signIn,
    signInWithGoogle: signInWithGoogle,
    cancelGoogle: cancelGoogle,
    nextPage: nextPage,
    signOut: signOut,
    deleteAccount: deleteAccount,
    requestPasswordReset: requestPasswordReset,
    updatePassword: updatePassword,
    friendlyError: friendlyError,
    applyProfileUI: applyProfileUI
  };
})();
