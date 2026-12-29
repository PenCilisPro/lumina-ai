/* Lumina desktop — error tracking for the main process.
   The window's own errors are sent by js/errors.js (it ships in web/).
   This file covers what the page can't see: main-process exceptions, a
   crashed or killed window, crashed helper processes (GPU, network), and
   the /api proxy failing to reach the Lumina backend.

   Reports go to the same lumina_errors table as everything else
   (supabase/migrations/*_lumina_errors.sql) with the public anon key read
   from web/js/supabase-config.js, so nothing secret ships in the app.
   No chat text is sent. Best effort: nothing here can stop the app.

   Uses process.on("uncaughtExceptionMonitor"), which only watches: Electron
   still handles the exception exactly as it did before.               */
"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");

const MAX_PER_RUN = 20;
let sent = 0;
const seen = new Map();
let cfg = null;

function config() {
  if (cfg) return cfg;
  cfg = { url: "", anon: "" };
  try {
    const src = fs.readFileSync(path.join(__dirname, "..", "web", "js", "supabase-config.js"), "utf8");
    const u = src.match(/\burl:\s*"([^"]*)"/);
    const a = src.match(/\banonKey:\s*"([^"]*)"/);
    cfg = { url: (u ? u[1] : "").replace(/\/+$/, ""), anon: a ? a[1] : "" };
  } catch (e) { /* no web build: reporting stays off */ }
  return cfg;
}

function scrub(s, max) {
  return String(s == null ? "" : s)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/eyJ[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*/g, "[token]")
    .replace(/(Bearer|sb_secret_|sb_publishable_|nvapi-)\s*[A-Za-z0-9._~+\/=-]+/gi, "[token]")
    .replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g, "$1")
    /* home folders hold the user's name */
    .replace(/([A-Za-z]:\\Users\\|\/Users\/|\/home\/)[^\\\/\s"']+/g, "$1[user]")
    .replace(/\d{6,}/g, "[number]")
    .replace(/"[^"]{24,}"|'[^']{24,}'/g, "[text]")
    .slice(0, max || 300);
}

/* "at foo (C:\...\resources\app.asar\lib\tools.js:12:5)" -> "lib/tools.js:12:5" */
function firstFrame(stack) {
  const lines = String(stack || "").split("\n").slice(1);
  for (const l of lines) {
    const m = /\(?([^\s()]+\.js):(\d+):(\d+)\)?\s*$/.exec(l);
    if (!m || /node:|internal\/|node_modules/.test(m[1])) continue;
    const f = m[1].replace(/\\/g, "/");
    const i = f.search(/\/(lib|main\.js|preload\.js)/);
    return (i >= 0 ? f.slice(i + 1) : path.basename(f)) + ":" + m[2] + ":" + m[3];
  }
  return "";
}

/* report({ kind, message, place, level }) -> Promise (never rejects) */
function report(row) {
  try {
    const c = config();
    if (!c.url || !c.anon || sent >= MAX_PER_RUN) return Promise.resolve();
    const kind = String(row.kind || "Error").replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 40) || "Error";
    const message = scrub(row.message, 300);
    const place = scrub(row.place, 200);
    const key = kind + "|" + message + "|" + place;
    const now = Date.now();
    if ((seen.get(key) || 0) > now - 10 * 60 * 1000) return Promise.resolve();
    seen.set(key, now);
    sent++;
    const { app } = require("electron");
    return fetch(c.url + "/rest/v1/lumina_errors", {
      method: "POST",
      headers: { apikey: c.anon, Authorization: "Bearer " + c.anon, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({
        source: "desktop",
        level: row.level === "warning" ? "warning" : "error",
        kind: kind,
        message: message,
        place: place,
        page: "main",
        version: app.getVersion(),
        device: "electron " + process.platform + " " + os.release()
      }),
      signal: AbortSignal.timeout(10000)
    }).then(function () {}, function () {});
  } catch (e) {
    return Promise.resolve();
  }
}

function reportError(err, place) {
  return report({
    kind: (err && err.name) || "Error",
    message: err && err.message !== undefined ? err.message : String(err),
    place: place || firstFrame(err && err.stack)
  });
}

/* Call once, before app.whenReady(). */
function install(app) {
  process.on("uncaughtExceptionMonitor", function (err, origin) {
    reportError(err, "main " + (origin === "unhandledRejection" ? "rejection" : "exception") + " " + firstFrame(err && err.stack));
  });
  /* the window's page crashed, ran out of memory or was killed */
  app.on("render-process-gone", function (e, wc, details) {
    if (!details || details.reason === "clean-exit") return;
    report({ kind: "WindowCrashed", message: "window " + details.reason + " (exit " + details.exitCode + ")", place: "renderer" });
  });
  /* GPU, network and other helper processes */
  app.on("child-process-gone", function (e, details) {
    if (!details || details.reason === "clean-exit" || details.reason === "killed") return;
    report({
      kind: "ProcessCrashed",
      message: (details.type || "process") + (details.name ? " " + details.name : "") + " " + details.reason + " (exit " + details.exitCode + ")",
      place: "child-process"
    });
  });
}

module.exports = { install: install, report: report, reportError: reportError, scrub: scrub, firstFrame: firstFrame };
