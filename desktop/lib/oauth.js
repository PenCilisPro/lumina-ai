/* "Continue with Google" for the Lumina account (Supabase Auth), desktop.
   Google refuses sign-in inside embedded windows, so the sign-in page
   opens in the user's browser and Supabase sends it back to a one-shot
   server on 127.0.0.1 with a PKCE code. Only the code passes through
   here: the renderer holds the code verifier and swaps the code for a
   session itself (js/auth.js), so tokens never touch the main process.

   The port is fixed so it can be listed exactly in Supabase →
   Authentication → URL Configuration → Redirect URLs:
     http://127.0.0.1:43823/auth/callback                              */
"use strict";

const http = require("http");
const { shell } = require("electron");

const PORT = 43823;
const PATH = "/auth/callback";
const TIMEOUT_MS = 5 * 60 * 1000;

let pending = null;   /* { server, timer, resolve } of the sign-in in progress */

function redirectUrl() { return "http://127.0.0.1:" + PORT + PATH; }

function finish(result) {
  if (!pending) return;
  const p = pending;
  pending = null;
  clearTimeout(p.timer);
  try { p.server.close(); } catch (e) { /* already closed */ }
  p.resolve(result);
}

function cancel() { finish({ ok: false, cancelled: true }); }

function page(res, msg) {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end("<!doctype html><meta charset=utf-8><title>Lumina</title><body style=\"font:16px system-ui;background:#131316;color:#e8e8ec;display:grid;place-items:center;height:100vh;margin:0\"><p>" + msg + "</p></body>");
}

/* Opens `authUrl` (Supabase's /auth/v1/authorize for Google, built by the
   renderer) in the browser and resolves with { ok, code } once Supabase
   redirects back, or { ok:false, error } on cancel, error or timeout.  */
function signIn(authUrl, onDone) {
  let target;
  try { target = new URL(String(authUrl || "")); } catch (e) { return Promise.resolve({ ok: false, error: "Bad sign-in address." }); }
  if (target.protocol !== "https:" || !/\/auth\/v1\/authorize$/.test(target.pathname)) {
    return Promise.resolve({ ok: false, error: "Bad sign-in address." });
  }
  cancel();   /* a second click replaces the first attempt */

  return new Promise(function (resolve) {
    const server = http.createServer(function (req, res) {
      const u = new URL(req.url, "http://127.0.0.1");
      if (u.pathname !== PATH) { res.writeHead(404); res.end(); return; }
      /* Supabase puts errors in the query (and sometimes the fragment, which
         never reaches a server: then there is no code and no error here). */
      const code = u.searchParams.get("code");
      const err = u.searchParams.get("error_description") || u.searchParams.get("error");
      if (code) {
        page(res, "Signed in. You can close this tab and go back to Lumina.");
        finish({ ok: true, code: code });
      } else {
        page(res, "Google sign-in did not finish" + (err ? ": " + escapeHtml(err) : "") + ". Close this tab and try again in Lumina.");
        finish({ ok: false, error: err || "Google sign-in did not finish." });
      }
      if (onDone) onDone();
    });
    server.on("error", function (e) {
      resolve({ ok: false, error: e.code === "EADDRINUSE"
        ? "Port " + PORT + " is busy on this computer, so Google sign-in can't finish. Close the program using it and try again."
        : "Could not start Google sign-in: " + e.message });
    });
    server.listen(PORT, "127.0.0.1", function () {
      pending = {
        server: server,
        resolve: resolve,
        timer: setTimeout(function () { finish({ ok: false, error: "Google sign-in timed out. Try again." }); }, TIMEOUT_MS)
      };
      shell.openExternal(target.toString()).catch(function (e) {
        finish({ ok: false, error: "Could not open your browser: " + e.message });
      });
    });
  });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]; });
}

module.exports = { redirectUrl: redirectUrl, signIn: signIn, cancel: cancel };
