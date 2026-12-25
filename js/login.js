/* Lumina AI — signing in and creating an account (login.html).
   Email first, then the password, like the apps people already know. Google
   does both in one go. Also: forgotten password, a new password from the
   emailed link, and "check your inbox".

   Supabase never says whether an email has an account (so nobody can fish
   for them), which is why "sign in" and "create account" stay two modes
   with a switch under the form.                                          */
(function () {
  "use strict";

  const $ = function (id) { return document.getElementById(id); };
  const t = function (s, vars) {
    if (LM.i18n) return LM.i18n.t(s, vars);
    return s.replace(/\{(\w+)\}/g, function (m, k) { return vars && k in vars ? vars[k] : m; });
  };
  const MIN_PASSWORD = 8;
  const DONE = "Signed in. Opening Lumina…";

  LM.storage.init();
  LM.themes.apply();

  const email = $("auth-email"), pass = $("auth-password"), go = $("btn-go");
  const desktop = !!(window.luminaDesktop && window.luminaDesktop.authGoogle);

  /* mode: signin | signup | forgot | reset | sent;  step: email | password */
  const st = { mode: "signin", step: "email", busy: false, sent: "" };

  /* ---------------- what's on screen ---------------- */

  function button() {
    if (st.mode === "forgot") return "Send reset link";
    if (st.mode === "reset") return "Update password";
    if (st.step === "email") return "Continue";
    return st.mode === "signup" ? "Create account" : "Sign in";
  }

  function draw(focus) {
    const m = st.mode, second = m === "reset" || ((m === "signin" || m === "signup") && st.step === "password");
    const social = (m === "signin" || m === "signup") && !second;
    say(""); fault("");
    $("auth-title").textContent = t({
      signin: second ? "Enter your password" : "Sign in to Lumina",
      signup: second ? "Choose a password" : "Create your account",
      forgot: "Reset your password",
      reset: "Choose a new password",
      sent: "Check your inbox"
    }[m]);
    const sub = $("auth-sub");
    sub.textContent = m === "forgot" ? t("Enter the email on your account and we'll send you a link to reset your password.")
      : m === "sent" ? t(st.sent === "forgot" ? "If {email} has an account, a reset link is on its way." : "We sent a confirmation link to {email}. Open it to finish creating your account.", { email: email.value.trim() })
        : "";
    sub.hidden = !sub.textContent;

    $("auth-social").hidden = !social;
    $("auth-form").hidden = m === "sent";
    $("auth-sent").hidden = m !== "sent";
    $("row-email").hidden = m === "reset";
    email.readOnly = second;
    $("btn-edit").hidden = !second;
    $("row-password").hidden = !second;
    pass.autocomplete = m === "signin" ? "current-password" : "new-password";
    pass.placeholder = m === "signin" ? "" : t("At least 8 characters");
    $("link-forgot").hidden = !(m === "signin" && second);
    go.textContent = t(button());

    const sw = $("auth-switch");
    sw.hidden = m === "reset" || m === "sent";
    sw.firstElementChild.textContent = m === "signin" ? t("New to Lumina?") : m === "forgot" ? "" : t("Already have an account?");
    sw.lastElementChild.textContent = t(m === "signin" ? "Create account" : m === "forgot" ? "Back to sign in" : "Sign in");
    document.title = $("auth-title").textContent + " · Lumina";

    const first = LM.auth.firstMessage.peek();
    const show = !!first && (m === "signin" || m === "signup" || m === "sent");
    $("auth-first").hidden = !show;
    if (show) $("auth-first").lastElementChild.textContent = first.text;

    if (focus !== false) {
      if (m === "sent") { $("auth-title").tabIndex = -1; $("auth-title").focus(); }
      else (second ? pass : email).focus();
    }
  }

  function say(text) { $("auth-ok").textContent = text; $("auth-ok").hidden = !text; }
  function fault(text, field) {
    $("auth-error").textContent = text;
    $("auth-error").hidden = !text;
    [email, pass].forEach(function (i) { if (text && i === field) i.setAttribute("aria-invalid", "true"); else i.removeAttribute("aria-invalid"); });
    if (text && field) field.focus();
    return false;
  }
  function fail(err, field) { fault(t(LM.auth.friendlyError(err)), field); }

  function busy(on, label) {
    st.busy = on;
    go.disabled = on;
    go.textContent = t(on ? label : button());
  }

  /* the phone's Back goes from the password to the email, not off the page */
  function toPassword() {
    st.step = "password";
    try { history.pushState({ step: "password" }, ""); } catch (e) { /* fine without */ }
    draw();
  }
  function toEmail(mode) {
    if (mode) st.mode = mode;
    if (history.state && history.state.step === "password") { history.back(); return; }
    st.step = "email";
    pass.value = "";
    draw();
  }
  window.addEventListener("popstate", function (e) {
    if (st.busy || st.mode === "reset") return;
    if (st.mode === "sent") st.mode = st.sent === "forgot" ? "signin" : "signup";
    st.step = e.state && e.state.step === "password" && validEmail(email.value.trim()) ? "password" : "email";
    pass.value = "";
    draw();
  });

  /* ---------------- the form ---------------- */

  const validEmail = function (v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); };

  function enter() {
    say(t(DONE));
    location.replace(LM.auth.nextPage());
  }

  $("auth-form").addEventListener("submit", function (e) {
    e.preventDefault();
    if (st.busy) return;
    const who = email.value.trim(), pw = pass.value;
    fault("");
    if (st.mode !== "reset" && !validEmail(who)) return fault(t("Please enter a valid email address."), email);

    if (st.mode === "forgot") {
      busy(true, "Sending…");
      LM.auth.requestPasswordReset(who).then(function () { sent("forgot"); }, function (err) { busy(false); fail(err, email); });
      return;
    }
    if (st.mode !== "reset" && st.step === "email") { toPassword(); return; }

    if (st.mode === "signin") {
      if (!pw) return fault(t("Please enter your password."), pass);
      busy(true, "Signing in…");
      LM.auth.signIn(who, pw).then(enter, function (err) { busy(false); fail(err, pass); });
      return;
    }
    if (pw.length < MIN_PASSWORD) return fault(t("Use at least 8 characters for your password."), pass);

    if (st.mode === "reset") {
      busy(true, "Updating…");
      LM.auth.updatePassword(pw).then(enter, function (err) { busy(false); fail(err, pass); });
      return;
    }
    busy(true, "Creating account…");
    LM.auth.signUp(who, pw).then(function (data) {
      if (data && data.session) return enter();
      /* Supabase answers a sign-up for an email that already has an account
         with a user that has no identities, and sends no email */
      if (data && data.user && data.user.identities && !data.user.identities.length) {
        busy(false);
        st.mode = "signin";
        draw();
        say(t("You already have an account with this email. Sign in with its password."));
        return;
      }
      sent("signup");
    }, function (err) { busy(false); fail(err, pass); });
  });

  function sent(kind) {
    busy(false);
    st.mode = "sent";
    st.sent = kind;
    st.step = "email";
    pass.value = "";
    draw();
  }

  $("btn-resend").addEventListener("click", function () {
    const b = this, who = email.value.trim();
    b.disabled = true;
    b.textContent = t("Sending…");
    const done = function () { b.disabled = false; b.textContent = t("Send it again"); };
    (st.sent === "forgot" ? LM.auth.requestPasswordReset(who) : LM.auth.resendSignUp(who)).then(function () {
      done();
      say(t("Sent. It can take a minute to arrive."));
    }, function (err) { done(); say(t(LM.auth.friendlyError(err))); });
  });

  $("btn-edit").addEventListener("click", function () { toEmail(); });
  $("link-signin").addEventListener("click", function () { toEmail("signin"); });
  $("link-forgot").addEventListener("click", function () { toEmail("forgot"); });
  $("auth-switch").lastElementChild.addEventListener("click", function () {
    const to = st.mode === "signin" ? "signup" : "signin";
    if (st.mode === "forgot" || st.step === "email") { st.mode = to; draw(); return; }
    st.mode = to;          /* keep the email they already typed */
    pass.value = "";
    draw();
  });
  $("btn-eye").addEventListener("click", function () {
    const show = pass.type === "password";
    pass.type = show ? "text" : "password";
    this.classList.toggle("visible", show);
    this.setAttribute("aria-pressed", show ? "true" : "false");
    pass.focus();
  });
  [email, pass].forEach(function (i) { i.addEventListener("input", function () { if (i.hasAttribute("aria-invalid")) fault(""); }); });

  /* ---------------- continue with Google ----------------
     Signs in, or creates the account the first time. On the website the page
     leaves for Google; in the desktop app Google opens in the browser and a
     second click cancels the wait.                                         */
  let waiting = false;
  const label = $("btn-google").querySelector("span");
  $("btn-google").addEventListener("click", function () {
    if (waiting) { LM.auth.cancelGoogle(); return; }
    fault("");
    waiting = true;
    label.textContent = t(desktop ? "Finish in your browser. Click to cancel." : "Opening Google…");
    LM.auth.signInWithGoogle(urlNext()).then(function (session) {
      if (session) enter();
      /* website: the browser is already on its way to Google */
    }).catch(function (err) {
      waiting = false;
      label.textContent = t("Continue with Google");
      if (!err || !err.cancelled) fail(err);
    });
  });
  /* back from Google without choosing: the page returns as it was left */
  window.addEventListener("pageshow", function (e) {
    if (e.persisted && !desktop) { waiting = false; label.textContent = t("Continue with Google"); }
  });

  function urlNext() {
    try {
      const next = new URLSearchParams(location.search).get("next");
      if (next && next.charAt(0) === "/" && next.charAt(1) !== "/") return next;
    } catch (e) { /* ignore malformed URLs */ }
    return null;
  }

  /* ---------------- start ---------------- */

  const recovery = /type=recovery/.test(location.hash);
  let problem = "";
  try { if (new URLSearchParams(location.search).get("mode") === "signup") st.mode = "signup"; } catch (e) { /* ignore malformed URLs */ }
  if (recovery) st.mode = "reset";
  /* Supabase error links (expired or used) arrive as #error=…&error_description=… */
  if (location.hash.indexOf("error") >= 0) {
    try {
      const params = new URLSearchParams(location.hash.slice(1));
      problem = params.get("error_description") || params.get("error") || "";
      if (problem) st.mode = "signin";
    } catch (e) { /* ignore malformed fragments */ }
  }
  /* no keyboard popping up over the page on a phone before they've read it */
  const start = function () { draw(!LM.device.phone); if (problem) fault(problem); };
  try { history.replaceState(null, ""); } catch (e) { /* fine without */ }
  start();
  document.addEventListener("lumina:i18n", start);     /* the words again, once their language is in */

  if (!LM.auth.isConfigured()) {
    $("auth-banner").hidden = false;
    console.warn("Lumina: Supabase isn't configured. Fill in the project URL and anon key in js/supabase-config.js to enable login.");
    [go, $("btn-google")].forEach(function (b) { b.disabled = true; });
  } else {
    if ((LM.supabaseConfig || {}).required === false) $("link-skip").hidden = false;
    LM.auth.gate("auth").then(function (session) {
      if (recovery && !session) {
        st.mode = "forgot";
        draw();
        fault(t("This reset link is invalid or has expired. Request a new one below."));
      }
    });
  }
})();
