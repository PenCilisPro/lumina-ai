/* Google Workspace for Lumina Code: Gmail, Drive, Docs, Sheets, Calendar.
   Sign-in is OAuth 2.0 for installed apps (loopback redirect + PKCE) on
   the user's OWN Google Cloud "Desktop app" client, set with
   /google setup. Tokens stay on this computer (lib/secrets.js).
   The agent calls Google's REST APIs through request(); only
   *.googleapis.com is reachable with the token.                       */
"use strict";

const http = require("http");
const crypto = require("crypto");
const { shell } = require("electron");
const secrets = require("./secrets");

const SCOPES = [
  "openid", "email",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/documents",
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/calendar"
];

let access = { token: "", exp: 0 };

function init() { /* tokens load with secrets.init */ }

function status() {
  return { configured: !!secrets.get("google_client_id"), connected: !!secrets.get("google_refresh_token"), email: secrets.get("google_email") || "" };
}

function b64url(buf) { return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }

function connect() {
  const clientId = secrets.get("google_client_id");
  const clientSecret = secrets.get("google_client_secret");
  if (!clientId) return Promise.resolve({ ok: false, error: "Set up Google first: /google setup" });
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));

  return new Promise(function (resolve) {
    let done = false;
    const server = http.createServer(async function (req, res) {
      const u = new URL(req.url, "http://127.0.0.1");
      if (u.pathname !== "/callback") { res.writeHead(404); res.end(); return; }
      const page = function (msg) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<!doctype html><meta charset=utf-8><title>Lumina</title><body style=\"font:16px system-ui;background:#131316;color:#e8e8ec;display:grid;place-items:center;height:100vh;margin:0\"><p>" + msg + "</p></body>");
      };
      if (u.searchParams.get("state") !== state) { page("Sign-in failed (state mismatch). Close this tab and try again."); return; }
      if (u.searchParams.get("error")) { page("Google sign-in was cancelled. You can close this tab."); finish({ ok: false, error: u.searchParams.get("error") }); return; }
      try {
        const port = server.address().port;
        const body = new URLSearchParams({
          code: u.searchParams.get("code") || "", client_id: clientId, code_verifier: verifier,
          grant_type: "authorization_code", redirect_uri: "http://127.0.0.1:" + port + "/callback"
        });
        if (clientSecret) body.set("client_secret", clientSecret);
        const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: body });
        const j = await r.json();
        if (!r.ok || !j.access_token) throw new Error(j.error_description || j.error || ("HTTP " + r.status));
        if (j.refresh_token) secrets.set("google_refresh_token", j.refresh_token);
        access = { token: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 };
        let email = "";
        try {
          const me = await (await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: "Bearer " + j.access_token } })).json();
          email = me.email || "";
        } catch (e) { /* optional */ }
        secrets.set("google_email", email);
        page("Lumina is connected to Google" + (email ? " as " + email.replace(/[<>&]/g, "") : "") + ". You can close this tab.");
        finish({ ok: true, email: email });
      } catch (e) {
        page("Sign-in failed: " + String(e.message).replace(/[<>&]/g, ""));
        finish({ ok: false, error: e.message });
      }
    });
    function finish(r) { if (done) return; done = true; clearTimeout(timer); setTimeout(function () { server.close(); }, 500); resolve(r); }
    const timer = setTimeout(function () { finish({ ok: false, error: "Timed out waiting for Google sign-in." }); }, 5 * 60 * 1000);
    server.listen(0, "127.0.0.1", function () {
      const port = server.address().port;
      const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      auth.search = new URLSearchParams({
        client_id: clientId, redirect_uri: "http://127.0.0.1:" + port + "/callback", response_type: "code",
        scope: SCOPES.join(" "), code_challenge: challenge, code_challenge_method: "S256",
        state: state, access_type: "offline", prompt: "consent"
      }).toString();
      shell.openExternal(auth.toString());
    });
  });
}

function disconnect() {
  const rt = secrets.get("google_refresh_token");
  if (rt) fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(rt), { method: "POST" }).catch(function () {});
  secrets.set("google_refresh_token", "");
  secrets.set("google_email", "");
  access = { token: "", exp: 0 };
}

async function token() {
  if (access.token && access.exp > Date.now()) return access.token;
  const rt = secrets.get("google_refresh_token");
  if (!rt) return "";
  const body = new URLSearchParams({ client_id: secrets.get("google_client_id"), grant_type: "refresh_token", refresh_token: rt });
  if (secrets.get("google_client_secret")) body.set("client_secret", secrets.get("google_client_secret"));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: body });
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error("Google sign-in expired (" + (j.error || r.status) + "). Run /google login again.");
  access = { token: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 };
  return access.token;
}

async function request(a) {
  const t = await token();
  if (!t) return { ok: false, output: "Google is not connected. Ask the user to run /google login in Lumina Code." };
  let u;
  try { u = new URL(String(a.url || "")); } catch (e) { return { ok: false, output: "url must be a full https://*.googleapis.com URL." }; }
  if (u.protocol !== "https:" || !/(^|\.)googleapis\.com$/.test(u.hostname)) return { ok: false, output: "Only https://*.googleapis.com URLs can use the Google token." };
  const method = String(a.method || "GET").toUpperCase();
  const r = await fetch(u, {
    method: method,
    headers: { Authorization: "Bearer " + t, "Content-Type": "application/json", Accept: "application/json" },
    body: a.body != null && method !== "GET" ? (typeof a.body === "string" ? a.body : JSON.stringify(a.body)) : undefined,
    signal: AbortSignal.timeout(30000)
  });
  const text = await r.text();
  let pretty = text;
  try { pretty = JSON.stringify(JSON.parse(text), null, 1); } catch (e) { /* not JSON (e.g. Drive export as text) */ }
  if (pretty.length > 40000) pretty = pretty.slice(0, 40000) + "\n… [cut]";
  return { ok: r.ok, output: "HTTP " + r.status + "\n" + pretty, summary: method + " " + u.hostname + u.pathname.slice(0, 40) + " → " + r.status };
}

module.exports = { init: init, status: status, connect: connect, disconnect: disconnect, request: request };
