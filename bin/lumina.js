#!/usr/bin/env node
/* Lumina Code in the terminal. Zero dependencies (Node 18+).
     lumina              interactive session
     lumina "question"   one answer, then exit
   Backend: LUMINA_URL (+ LUMINA_TOKEN for a signed-in hosted account), else the
   local server in this repo, started on demand (needs NVIDIA_API_KEY in server/.env).
   ponytail: chat only, no file/shell tools; add when you want an agent loop. */
"use strict";

const readline = require("readline");
const path = require("path");
const { spawn } = require("child_process");

const MODEL = process.env.LUMINA_MODEL || "lumina-code";
const TOKEN = process.env.LUMINA_TOKEN || "";
let base = (process.env.LUMINA_URL || "http://localhost:" + (process.env.PORT || 8399)).replace(/\/+$/, "");
let child = null;

async function up() {
  try { return (await fetch(base + "/api/health", { signal: AbortSignal.timeout(1500) })).ok; }
  catch (e) { return false; }
}

async function ensureBackend() {
  if (await up()) return;
  if (process.env.LUMINA_URL) throw new Error("Can't reach " + base);
  child = spawn(process.execPath, [path.join(__dirname, "..", "server", "server.js")], { stdio: "ignore" });
  for (let i = 0; i < 20; i++) {
    await new Promise(function (r) { setTimeout(r, 250); });
    if (await up()) return;
  }
  throw new Error("Local Lumina server didn't start. Run `npm start` in the repo to see why.");
}

async function ask(messages) {
  const res = await fetch(base + "/api/chat", {
    method: "POST",
    headers: Object.assign({ "Content-Type": "application/json", Accept: "text/event-stream" },
      TOKEN ? { Authorization: "Bearer " + TOKEN } : {}),
    body: JSON.stringify({ model: MODEL, messages: messages, stream: true })
  });
  if (!res.ok) {
    let msg = "HTTP " + res.status;
    try { const j = await res.json(); msg = (j.error && j.error.message) || msg; } catch (e) { /* keep status */ }
    throw new Error(msg);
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
      try {
        const d = JSON.parse(data);
        const t = d.choices && d.choices[0] && d.choices[0].delta && d.choices[0].delta.content;
        if (typeof t === "string") { process.stdout.write(t); out += t; }
        else if (d.error) throw new Error(d.error.message || "stream error");
      } catch (e) { if (e.message !== "Unexpected end of JSON input" && !(e instanceof SyntaxError)) throw e; }
    }
  }
  process.stdout.write("\n");
  return out;
}

async function main() {
  await ensureBackend();
  const history = [];
  const once = process.argv.slice(2).join(" ").trim();
  if (once) { await ask([{ role: "user", content: once }]); return; }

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
