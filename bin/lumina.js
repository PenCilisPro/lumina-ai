#!/usr/bin/env node
/* Lumina Code in the terminal. Zero dependencies (Node 18+).
     lumina              interactive session
     lumina "question"   one answer, then exit
     lumina login|logout sign in to your Lumina account (email + password)
   Backend, first match wins: LUMINA_URL; this repo's local server (started on
   demand, needs NVIDIA_API_KEY in server/.env); the hosted Lumina backend.
   Shipped with the desktop app as resources/cli (run by its bundled Node).
   ponytail: chat only, no file/shell tools; add when you want an agent loop. */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const { spawn } = require("child_process");

const MODEL = process.env.LUMINA_MODEL || "lumina-code";
const HOSTED = "https://lumina-ai-sooty-nine.vercel.app";
const SERVER = path.join(__dirname, "..", "server", "server.js");
const AUTH_FILE = path.join(os.homedir(), ".lumina", "auth.json");
let base = (process.env.LUMINA_URL || (fs.existsSync(SERVER) ? "http://localhost:" + (process.env.PORT || 8399) : HOSTED)).replace(/\/+$/, "");
const local = /^http:\/\/localhost[:/]/.test(base) && !process.env.LUMINA_URL;
let child = null;

/* ---------- account (hosted backend needs a signed-in user) ---------- */

function supabase() {
  if (process.env.LUMINA_SUPABASE_URL && process.env.LUMINA_SUPABASE_KEY) {
    return { url: process.env.LUMINA_SUPABASE_URL, key: process.env.LUMINA_SUPABASE_KEY };
  }
  const here = [path.join(__dirname, "supabase-config.js"), path.join(__dirname, "..", "js", "supabase-config.js")];
  for (const f of here) {
    try {
      const s = fs.readFileSync(f, "utf8");
      const url = /url:\s*"([^"]+)"/.exec(s), key = /anonKey:\s*"([^"]+)"/.exec(s);
      if (url && key) return { url: url[1], key: key[1] };
    } catch (e) { /* try next */ }
  }
  throw new Error("Supabase settings not found. Set LUMINA_SUPABASE_URL and LUMINA_SUPABASE_KEY.");
}

async function grant(type, body) {
  const sb = supabase();
  const r = await fetch(sb.url + "/auth/v1/token?grant_type=" + type, {
    method: "POST", headers: { "Content-Type": "application/json", apikey: sb.key }, body: JSON.stringify(body)
  });
  const j = await r.json().catch(function () { return {}; });
  if (!r.ok || !j.access_token) throw new Error(j.error_description || j.msg || "Sign-in failed (" + r.status + ")");
  const auth = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (j.expires_in || 3600) };
  fs.mkdirSync(path.dirname(AUTH_FILE), { recursive: true });
  fs.writeFileSync(AUTH_FILE, JSON.stringify(auth), { mode: 0o600 });
  return auth;
}

async function token() {
  if (process.env.LUMINA_TOKEN) return process.env.LUMINA_TOKEN;
  if (local) return "";
  let a;
  try { a = JSON.parse(fs.readFileSync(AUTH_FILE, "utf8")); } catch (e) { return ""; }
  if (a.expires_at - 60 < Date.now() / 1000) {
    try { a = await grant("refresh_token", { refresh_token: a.refresh_token }); }
    catch (e) { return ""; }
  }
  return a.access_token;
}

function prompt(q, hidden) {
  return new Promise(function (resolve) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = function (s) { if (s.indexOf(q) === 0) rl.output.write(s); };
    rl.question(q, function (a) { rl.close(); if (hidden) process.stdout.write("\n"); resolve(a.trim()); });
  });
}

async function login() {
  const email = await prompt("Email: ");
  const password = await prompt("Password: ", true);
  await grant("password", { email: email, password: password });
  console.log("Signed in. Run `lumina` to start.");
}

/* ---------- backend ---------- */

async function up() {
  try { return (await fetch(base + "/api/health", { signal: AbortSignal.timeout(1500) })).ok; }
  catch (e) { return false; }
}

async function ensureBackend() {
  if (!local) return;
  if (await up()) return;
  child = spawn(process.execPath, [SERVER], { stdio: "ignore" });
  for (let i = 0; i < 20; i++) {
    await new Promise(function (r) { setTimeout(r, 250); });
    if (await up()) return;
  }
  throw new Error("Local Lumina server didn't start. Run `npm start` in the repo to see why.");
}

async function ask(messages) {
  const t = await token();
  let res;
  try {
    res = await fetch(base + "/api/chat", {
      method: "POST",
      headers: Object.assign({ "Content-Type": "application/json", Accept: "text/event-stream" }, t ? { Authorization: "Bearer " + t } : {}),
      body: JSON.stringify({ model: MODEL, messages: messages, stream: true })
    });
  } catch (e) { throw new Error("Can't reach " + base); }
  if (!res.ok) {
    let msg = "HTTP " + res.status;
    try { const j = await res.json(); msg = (j.error && j.error.message) || msg; } catch (e) { /* keep status */ }
    throw new Error(res.status === 401 ? msg + " Run `lumina login`." : msg);
  }
  const dec = new TextDecoder();
  let buf = "", out = "";
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let d;
      try { d = JSON.parse(data); } catch (e) { continue; }
      if (d.error) throw new Error(d.error.message || "stream error");
      const c = d.choices && d.choices[0] && d.choices[0].delta && d.choices[0].delta.content;
      if (typeof c === "string") { process.stdout.write(c); out += c; }
    }
  }
  process.stdout.write("\n");
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === "login") return login();
  if (args[0] === "logout") { try { fs.unlinkSync(AUTH_FILE); } catch (e) { /* already out */ } console.log("Signed out."); return; }
  await ensureBackend();
  const once = args.join(" ").trim();
  if (once) { await ask([{ role: "user", content: once }]); return; }

  const history = [];
  console.log("Lumina Code · " + MODEL + " · /clear to reset, /exit to quit");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
  rl.prompt();
  for await (const line of rl) {
    const text = line.trim();
    if (text === "/exit" || text === "/quit") break;
    if (text === "/clear") { history.length = 0; console.log("(cleared)"); }
    else if (text) {
      history.push({ role: "user", content: text });
      try { history.push({ role: "assistant", content: await ask(history) }); }
      catch (e) { history.pop(); console.error("Error: " + e.message); }
    }
    rl.prompt();
  }
}

function done(code) { if (child) child.kill(); process.exit(code); }
main().then(function () { done(0); }, function (e) { console.error("Error: " + e.message); done(1); });
