/* Lumina Code in the background — the agent that runs a task sent from
   another device, here on this computer, with no window open.
   Same loop as the desktop Code tab (js/agent.js): the model calls tools
   through function calling, each call is checked, run, and its result sent
   back, until the model answers without a tool call. Differences:
   - it works only inside the allowed folder the task named (folders.js);
     anything outside that folder is refused, not asked about
   - questions go to the person on their phone or the web, as "ask" events
     on the relay; they answer Allow, Always (for this task) or Deny
   - only file, search, shell and web-fetch tools: no screen, mouse or
     keyboard and no GitHub/Google account calls while nobody is watching */
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const MAX_STEPS = 40;
const ASK_TIMEOUT_MS = 60 * 60 * 1000;     /* an unanswered question ends the task after an hour */
const FLUSH_MS = 1200;                      /* how often streamed text goes to the relay */
const CHECK_MS = 2500;                      /* how often the computer looks for answers and Stop */
const KEEP_FULL_RESULTS = 6;
const RESULT_CHARS = 12000;
const SHOW_CHARS = 4000;                    /* tool output shown on the phone */
const MODELS = ["lumina-code", "lumina-code-fast", "lumina-guard"];
const REMOTE_TOOLS = ["read_file", "write_file", "edit_file", "list_dir", "glob", "grep", "bash", "web_fetch"];

/* ---------------- what the model gets ---------------- */

function fn(name, description, props, required) {
  return { type: "function", function: { name: name, description: description, parameters: { type: "object", properties: props, required: required || [] } } };
}
const STR = function (d) { return { type: "string", description: d }; };
const NUM = function (d) { return { type: "integer", description: d }; };
const TOOLS = [
  fn("read_file", "Read a text file. Output shows line numbers, which are not part of the file.",
    { path: STR("File path, relative to the working directory"), offset: NUM("First line to read, from 1"), limit: NUM("Most lines to read") }, ["path"]),
  fn("write_file", "Create a file or fully replace its contents. Prefer edit_file for changes to existing files.",
    { path: STR("File path"), content: STR("The whole new file contents") }, ["path", "content"]),
  fn("edit_file", "Replace exact text in a file. Read the file first; old_string must match exactly and be unique unless replace_all.",
    { path: STR("File path"), old_string: STR("Exact text to replace"), new_string: STR("Replacement text"), replace_all: { type: "boolean", description: "Replace every occurrence" } }, ["path", "old_string", "new_string"]),
  fn("list_dir", "List a folder.", { path: STR("Folder path; default the working directory") }),
  fn("glob", "Find files by pattern, e.g. **/*.ts.", { pattern: STR("Glob pattern"), path: STR("Folder to search in") }, ["pattern"]),
  fn("grep", "Search file contents with a regular expression.",
    { pattern: STR("Regular expression"), path: STR("Folder or file"), glob: STR("Only files matching this glob"), ignore_case: { type: "boolean" } }, ["pattern"]),
  fn("bash", "Run a shell command (git, builds, tests, package managers). Never start servers or watchers that don't exit; never run interactive commands.",
    { command: STR("The command"), timeout: NUM("Seconds, default 120, max 600"), cwd: STR("Folder to run in, inside the working directory") }, ["command"]),
  fn("web_fetch", "Fetch a web page or API as text.", { url: STR("https URL") }, ["url"])
];

function systemPrompt(info) {
  const os = { win32: "Windows", darwin: "macOS", linux: "Linux" }[info.platform] || info.platform;
  return [
    "You are Lumina Code, running in the background on the user's own computer. The user sent this task from another device (their phone or the web) and is not at the computer.",
    "Environment: " + os + " · shell: " + info.shell + " · working directory: " + info.cwd + " (the project folder the user picked; you can only read and change files inside it) · today: " + new Date().toDateString() + ".",
    "",
    "HOW TO USE TOOLS",
    "You act on the computer only by calling the tools you have been given (function calling). Saying you will do something does nothing: call the tool in the same reply.",
    "You may call several tools at once. Their results come back to you; never guess or invent results.",
    "When the task is complete, reply with a short summary of what you did and what changed, and no tool call. The user reads it on a phone: keep it short.",
    "",
    "TOOLS",
    "- read_file, write_file, edit_file, list_dir, glob, grep: files inside the working directory only. Prefer edit_file for changes to existing files; read a file before editing it.",
    "- bash {command, timeout?, cwd?}: run a command in " + info.shell + " (timeout in seconds, default 120, max 600). Use it for git, builds, tests and package managers. Never start servers or watchers that don't exit; never run interactive commands.",
    "- web_fetch {url}: fetch a web page or API as text.",
    "There is no screen, mouse, keyboard, GitHub or Google tool in this mode.",
    "",
    "WORKING RULES",
    "- Work in the working directory; use relative paths there. Anything outside it is refused.",
    "- Look before you change: read files and explore the project before editing. Keep changes focused on the request.",
    "- After changing code, run the project's tests, build or linter with bash when there is one, and fix what you broke.",
    "- Be careful with anything destructive (deleting files, git push --force, git reset --hard): only when the user clearly asked for it.",
    "- Edits and commands may need the user's approval on their phone. If one is denied, stop and say what you would need.",
    "- Keep text between tool calls brief. Reply in the user's language."
  ].join("\n");
}

/* ---------------- reading the model's reply ---------------- */

function repairJson(s) {
  let out = "", inStr = false, esc = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) { out += c; esc = false; continue; }
      if (c === "\\") { out += c; esc = true; continue; }
      if (c === "\"") { inStr = false; out += c; continue; }
      if (c === "\n") { out += "\\n"; continue; }
      if (c === "\r") { out += "\\r"; continue; }
      if (c === "\t") { out += "\\t"; continue; }
      out += c;
    } else {
      if (c === "\"") inStr = true;
      out += c;
    }
  }
  return out;
}

function parseArgs(str) {
  const s = String(str || "").trim() || "{}";
  let a;
  try { a = JSON.parse(s); } catch (e) { try { a = JSON.parse(repairJson(s)); } catch (e2) { return null; } }
  if (typeof a === "string") { try { a = JSON.parse(a); } catch (e) { a = {}; } }
  return a && typeof a === "object" ? a : {};
}

/* models that write <tool_call>{"name":…,"args":…}</tool_call> in the text */
function parseTextCalls(text) {
  const calls = [];
  const re = /<(tool_call|TOOLCALL)>([\s\S]*?)<\/\1>/g;
  let m;
  while ((m = re.exec(text))) {
    const body = m[2].trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    const o = parseArgs(body);
    if (o && typeof o.name === "string") {
      const a = o.args || o.arguments || o.input || o.parameters || {};
      calls.push({ id: "call_" + crypto.randomBytes(6).toString("hex"), name: o.name, args: typeof a === "object" ? a : {}, wireArgs: JSON.stringify(a) });
    }
  }
  return calls;
}

function visible(text) {
  let t = String(text || "");
  const i = t.indexOf("<tool_result");
  if (i >= 0) t = t.slice(0, i);
  t = t.replace(/<(tool_call|TOOLCALL)>[\s\S]*?<\/\1>/g, "");
  const open = t.search(/<tool_call>|<TOOLCALL>/);
  if (open >= 0) t = t.slice(0, open);
  return t.replace(/\n{3,}/g, "\n\n").trim();
}

const INTENT = /\b(let me|i'll|i will|i need to|i'm going to|i am going to|now i)\b/i;
function announcesAction(t) {
  return INTENT.test(t || "") && /\b(read_file|write_file|edit_file|list_dir|glob|grep|bash|web_fetch|tool|create|write|edit|run|read|open|make)\b/i.test(t);
}

/* what the person sees for each step */
function label(call, cwd) {
  const a = call.args || {};
  const rel = function (p) {
    if (!p) return ".";
    const full = path.resolve(cwd, String(p));
    const r = path.relative(cwd, full);
    return r && !r.startsWith("..") && !path.isAbsolute(r) ? r.replace(/\\/g, "/") : String(p);
  };
  switch (call.name) {
    case "read_file": return "Read " + rel(a.path);
    case "write_file": return "Write " + rel(a.path);
    case "edit_file": return "Edit " + rel(a.path);
    case "list_dir": return "List " + rel(a.path);
    case "glob": return "Find " + String(a.pattern || "");
    case "grep": return "Search for " + String(a.pattern || "");
    case "bash": return "Run " + String(a.command || "").split("\n")[0].slice(0, 160);
    case "web_fetch": return "Fetch " + String(a.url || "");
    default: return String(call.name || "tool");
  }
}

function cut(s, n) {
  s = String(s == null ? "" : s);
  return s.length > n ? s.slice(0, n) + "\n… [cut]" : s;
}

/* inside the folder after following symlinks: a link in the project that
   points at ~/.ssh must not let a phone read it. For a path that doesn't
   exist yet, its nearest existing parent decides. */
function realInside(cwd, full) {
  let root;
  try { root = fs.realpathSync(cwd); } catch (e) { return false; }
  let p = path.resolve(full);
  const rest = [];
  for (;;) {
    try {
      const real = path.join.apply(path, [fs.realpathSync(p)].concat(rest));
      const rel = path.relative(root, real);
      return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
    } catch (e) {
      const up = path.dirname(p);
      if (up === p) return false;
      rest.unshift(path.basename(p));
      p = up;
    }
  }
}

/* ---------------- the policy for a call ----------------
   returns { act: "run" | "ask" | "block", why, d } where d is what tools.describe says */
function policy(call, d, cwd, mode, granted, tools) {
  if (REMOTE_TOOLS.indexOf(call.name) < 0) return { act: "block", why: "The " + call.name + " tool isn't available when Lumina works in the background." };
  if (d.risk === "read-outside" || d.risk === "edit-outside") {
    return { act: "block", why: "That path is outside the project folder (" + cwd + "). In the background Lumina only works inside the folder the user picked." };
  }
  if ((d.risk === "read" || d.risk === "edit") && d.path && !realInside(cwd, d.path)) {
    return { act: "block", why: "That path leads outside the project folder through a link. In the background Lumina only works inside the folder the user picked." };
  }
  if (call.name === "bash" && call.args && call.args.cwd) {
    const dir = tools.resolveIn(cwd, call.args.cwd);
    if (!tools.isInside(cwd, dir)) return { act: "block", why: "Commands run inside the project folder only (" + cwd + ")." };
  }
  if (d.risk === "read" || d.risk === "net-read") return { act: "run" };
  if (d.risk === "edit") return mode === "edits" || granted.edit ? { act: "run" } : { act: "ask" };
  if (d.risk === "exec") return granted.exec ? { act: "run" } : { act: "ask" };
  return { act: "block", why: "Not allowed in the background." };
}

/* ---------------- the model, over the Lumina backend ---------------- */

async function streamChat(o) {
  const t = await o.token();
  if (!t) throw new Error("Sign in to Lumina on this computer first.");
  const body = { model: o.model, messages: o.messages, stream: true, temperature: 0.3, max_tokens: 8192, agent: true, tools: TOOLS };
  const res = await o.fetch(o.backend + "/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream", Authorization: "Bearer " + t },
    body: JSON.stringify(body),
    signal: o.signal
  });
  if (!res.ok) {
    let text = "";
    try { text = await res.text(); } catch (e) { /* ignore */ }
    let msg = "";
    try { const j = JSON.parse(text); msg = (j.error && (j.error.message || j.error)) || j.message || ""; } catch (e) { msg = text.slice(0, 200); }
    throw Object.assign(new Error("Lumina answered " + res.status + (msg ? ": " + msg : "")), { status: res.status });
  }
  const calls = [];
  let text = "";
  const decoder = new TextDecoder();
  let buf = "";
  const reader = res.body.getReader();
  for (;;) {
    const step = await reader.read();
    if (step.done) break;
    buf += decoder.decode(step.value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
      if (line.indexOf("data:") !== 0) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let j;
      try { j = JSON.parse(data); } catch (e) { continue; }
      const ch = j.choices && j.choices[0];
      const delta = ch && ch.delta;
      if (delta && typeof delta.content === "string" && delta.content) { text += delta.content; o.onText(delta.content); }
      if (delta && delta.tool_calls) {
        delta.tool_calls.forEach(function (tc, i) {
          const k = typeof tc.index === "number" ? tc.index : i;
          const c = calls[k] || (calls[k] = { id: "", name: "", args: "" });
          if (tc.id && !c.id) c.id = tc.id;
          const f = tc.function || {};
          if (f.name) c.name += f.name;
          if (typeof f.arguments === "string") c.args += f.arguments;
          else if (f.arguments && typeof f.arguments === "object") c.args += JSON.stringify(f.arguments);
        });
      }
    }
  }
  return { text: text, calls: calls.filter(function (c) { return c && c.name; }) };
}

/* ---------------- one task ---------------- */

/* o: { task, cwd, folder, relay, tools, backend, token, fetch, history, onState, log,
        checkMs?, flushMs?, askTimeoutMs? (tests) } */
async function runTask(o) {
  const task = o.task;
  const relay = o.relay;
  const tools = o.tools;
  const cwd = o.cwd;
  const doFetch = o.fetch || fetch;
  const model = MODELS.indexOf(task.model) >= 0 ? task.model : "lumina-code";
  const mode = task.mode === "edits" ? "edits" : "ask";
  const granted = {};
  const info = { platform: process.platform, shell: tools.shellName(), cwd: cwd };
  const messages = (o.history && o.history.length ? o.history.slice() : [{ role: "system", content: systemPrompt(info) }]);
  messages.push({ role: "user", content: String(task.prompt) });

  let stopped = false;
  let lastEvent = 0;
  const waiters = {};           /* askId -> resolve */
  let ctl = null;
  let runningId = null;
  let checking = false;

  async function check() {
    if (checking) return;
    checking = true;
    try {
      const evs = await relay.eventsAfter(task.id, lastEvent, ["answer", "stop"]);
      (evs || []).forEach(function (e) {
        lastEvent = Math.max(lastEvent, e.id);
        if (e.kind === "stop") {
          stopped = true;
          if (ctl) ctl.abort();
          if (runningId) tools.cancel(runningId);
          Object.keys(waiters).forEach(function (k) { waiters[k]("stop"); });
        } else if (e.kind === "answer" && e.data && waiters[e.data.askId]) {
          const c = ["allow", "always", "deny"].indexOf(e.data.choice) >= 0 ? e.data.choice : "deny";
          waiters[e.data.askId](c);
        }
      });
    } catch (e) { /* offline for a moment: try again */ }
    finally { checking = false; }
  }
  const timer = setInterval(check, o.checkMs || CHECK_MS);

  /* streamed text goes out in small batches */
  let pending = "";
  let flushAt = 0;
  async function flush(step, force) {
    if (!pending || (!force && Date.now() < flushAt)) return;
    const d = pending;
    pending = "";
    flushAt = Date.now() + (o.flushMs || FLUSH_MS);
    try { await relay.post(task.id, "text", { step: step, delta: d }); } catch (e) { pending = d + pending; }
  }

  async function ask(d, call) {
    const askId = crypto.randomBytes(8).toString("hex");
    const answer = new Promise(function (resolve) {
      waiters[askId] = resolve;
      setTimeout(function () { resolve("timeout"); }, o.askTimeoutMs || ASK_TIMEOUT_MS).unref();
    });
    await relay.post(task.id, "ask", { askId: askId, risk: d.risk, title: d.title || "Allow this?", detail: cut(d.detail || label(call, cwd), 2000), preview: cut(d.preview || "", 6000) });
    await relay.setStatus(task.id, "waiting");
    if (o.onState) o.onState({ waiting: true, task: task });
    const v = await answer;
    delete waiters[askId];
    if (o.onState) o.onState({ waiting: false, task: task });
    if (v !== "stop") await relay.setStatus(task.id, "running").catch(function () { /* next update fixes it */ });
    return v;
  }

  let result = { status: "done", summary: "" };
  try {
    let nudges = 0;
    let step = 0;
    for (; step < MAX_STEPS && !stopped; step++) {
      ctl = new AbortController();
      let reply;
      try {
        reply = await streamChat({
          backend: o.backend, token: o.token, fetch: doFetch, model: model, signal: ctl.signal,
          messages: compact(messages),
          onText: function (t) { pending += t; flush(step, false); }
        });
      } catch (e) {
        if (stopped) break;
        throw e;
      }
      await flush(step, true);
      let calls = reply.calls.map(function (c) {
        const a = parseArgs(c.args);
        return { id: c.id || "call_" + crypto.randomBytes(6).toString("hex"), name: c.name, args: a || {}, invalid: a === null, wireArgs: c.args || "{}" };
      });
      if (!calls.length) calls = parseTextCalls(reply.text);
      const said = visible(reply.text);

      if (!calls.length) {
        if (nudges < 2 && (!said || announcesAction(said))) {
          nudges++;
          if (said) messages.push({ role: "assistant", content: said.slice(0, 2000) });
          messages.push({ role: "user", content: "Your last reply called no tool, so nothing was done on the computer. Do the task now by calling the tools. If the task really is finished, reply with a short summary instead." });
          continue;
        }
        messages.push({ role: "assistant", content: said || "(no reply)" });
        result = { status: said ? "done" : "failed", summary: said, error: said ? "" : "The model returned nothing." };
        break;
      }

      messages.push({ role: "assistant", content: said, tool_calls: calls.map(function (c) { return { id: c.id, type: "function", function: { name: c.name, arguments: c.wireArgs } }; }) });
      let halted = false;
      for (const call of calls) {
        const lab = label(call, cwd);
        if (halted || stopped) { messages.push({ role: "tool", tool_call_id: call.id, content: "Not run: the user stopped the task." }); continue; }
        if (call.invalid) {
          await relay.post(task.id, "tool", { step: step, id: call.id, name: call.name, label: lab, status: "error", summary: "Invalid arguments" });
          messages.push({ role: "tool", tool_call_id: call.id, content: "Error: invalid JSON arguments. Call the tool again with valid JSON." });
          continue;
        }
        let d;
        try { d = tools.describe(call, cwd); } catch (e) { d = { risk: "unknown" }; }
        const p = policy(call, d, cwd, mode, granted, tools);
        if (p.act === "block") {
          await relay.post(task.id, "tool", { step: step, id: call.id, name: call.name, label: lab, status: "blocked", summary: p.why });
          messages.push({ role: "tool", tool_call_id: call.id, content: "Blocked: " + p.why + " Don't retry it; carry on another way or stop and explain." });
          continue;
        }
        if (p.act === "ask") {
          const v = await ask(d, call);
          if (v === "always") granted[d.risk] = true;
          if (v !== "allow" && v !== "always") {
            const why = v === "timeout" ? "No answer for an hour, so this wasn't run." : v === "stop" ? "Stopped." : "Denied on the phone.";
            await relay.post(task.id, "tool", { step: step, id: call.id, name: call.name, label: lab, status: "denied", summary: why });
            messages.push({ role: "tool", tool_call_id: call.id, content: v === "deny" ? "The user denied this tool call. Stop and say what you would need." : "Not run: " + why });
            halted = true;
            if (v === "timeout" || v === "stop") stopped = true;
            continue;
          }
        }
        const runId = crypto.randomBytes(6).toString("hex");
        runningId = runId;
        await relay.post(task.id, "tool", { step: step, id: call.id, name: call.name, label: lab, status: "running" });
        let r;
        try { r = await tools.run(runId, call, { cwd: cwd }); } catch (e) { r = { ok: false, output: "Error: " + (e && e.message || e) }; }
        runningId = null;
        const summary = r.summary || (r.ok ? "Done" : String(r.output || "").split("\n")[0].slice(0, 200));
        const show = call.name === "bash" || call.name === "grep" || call.name === "glob" || !r.ok ? cut(r.output, SHOW_CHARS) : "";
        await relay.post(task.id, "tool", { step: step, id: call.id, name: call.name, label: lab, status: r.ok ? "done" : "error", summary: summary, output: show, preview: d.preview ? cut(d.preview, SHOW_CHARS) : "" });
        messages.push({ role: "tool", tool_call_id: call.id, content: (r.ok ? "" : "Error: ") + cut(r.output, RESULT_CHARS) });
      }
      if (halted) {
        result = stopped ? { status: "stopped", summary: "Stopped." }
          : { status: "done", summary: "You said no to a step, so I stopped there. Send a follow-up to say what to do instead." };
        break;
      }
    }
    if (stopped) result = { status: "stopped", summary: "Stopped." };
    else if (step >= MAX_STEPS) result = { status: "done", summary: "Paused after " + MAX_STEPS + " steps. Send “continue” to keep going." };
  } catch (e) {
    result = { status: stopped ? "stopped" : "failed", summary: "", error: String(e && e.message || e).slice(0, 1500) };
  } finally {
    clearInterval(timer);
    await flush(MAX_STEPS, true).catch(function () { /* gone */ });
  }
  try {
    await relay.post(task.id, "status", { status: result.status, summary: cut(result.summary || "", 4000), error: result.error || "" });
    await relay.setStatus(task.id, result.status, { error: result.error || "", title: cut(String(task.prompt).split("\n")[0], 100).replace(/\n… \[cut\]$/, "") });
  } catch (e) { if (o.log) o.log("couldn't report the end of a task: " + e.message); }
  return { result: result, messages: messages };
}

/* older tool results are shortened, and the oldest turns dropped, so a long task fits */
function compact(messages) {
  const sys = messages[0] && messages[0].role === "system" ? [messages[0]] : [];
  let rest = messages.slice(sys.length);
  if (rest.length > 80) {
    rest = rest.slice(-80);
    while (rest.length && (rest[0].role !== "user")) rest.shift();
  }
  const toolIdx = [];
  rest.forEach(function (m, i) { if (m.role === "tool") toolIdx.push(i); });
  const keep = toolIdx.slice(-KEEP_FULL_RESULTS * 2);
  return sys.concat(rest.map(function (m, i) {
    if (m.role === "tool" && keep.indexOf(i) < 0 && String(m.content).length > 1500) {
      return { role: "tool", tool_call_id: m.tool_call_id, content: String(m.content).slice(0, 1500) + "\n… [older result shortened]" };
    }
    return m;
  }));
}

/* follow-ups continue a task: its conversation is kept on this computer */
function historyStore(dir) {
  return {
    load: function (taskId) {
      if (!/^[0-9a-f-]{36}$/i.test(String(taskId || ""))) return null;
      try { return JSON.parse(fs.readFileSync(path.join(dir, taskId + ".json"), "utf8")); } catch (e) { return null; }
    },
    save: function (taskId, messages) {
      if (!/^[0-9a-f-]{36}$/i.test(String(taskId || ""))) return;
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, taskId + ".json"), JSON.stringify(messages.slice(-120)), { mode: 0o600 });
      /* keep the newest 50 */
      try {
        const files = fs.readdirSync(dir).filter(function (f) { return f.endsWith(".json"); })
          .map(function (f) { return { f: f, t: fs.statSync(path.join(dir, f)).mtimeMs }; })
          .sort(function (a, b) { return b.t - a.t; });
        files.slice(50).forEach(function (x) { fs.unlinkSync(path.join(dir, x.f)); });
      } catch (e) { /* tidy later */ }
    }
  };
}

module.exports = { runTask: runTask, policy: policy, realInside: realInside, label: label, parseTextCalls: parseTextCalls, visible: visible, systemPrompt: systemPrompt, historyStore: historyStore, TOOLS: TOOLS, MODELS: MODELS, compact: compact };
