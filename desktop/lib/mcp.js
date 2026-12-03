/* MCP (Model Context Protocol) client for Lumina Code.
   Connects to MCP servers the user adds, the same kinds Claude Code and
   Codex use:
     - stdio: a local program (npx …, uvx …, docker …) speaking
       newline-delimited JSON-RPC on stdin/stdout
     - http:  a remote "Streamable HTTP" endpoint (JSON or SSE replies)
   Config lives in <userData>/mcp.json as { mcpServers: { name: {...} } },
   the same shape as Claude Code's .mcp.json. Tokens are NOT stored there:
   an http server can name a secret ("bearerSecret") that is read from
   lib/secrets.js when it connects.
   The agent calls tools as mcp__<server>__<tool>; lib/tools.js routes
   those here and asks the user first unless the server marks the tool
   read-only.                                                         */
"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn, spawnSync } = require("child_process");
const secrets = require("./secrets");

const PROTOCOL = "2025-06-18";
const CLIENT = { name: "lumina-desktop", version: "1" };
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const INIT_TIMEOUT = 120000;   /* first `uvx`/`npx` run downloads the server */
const CALL_TIMEOUT = 120000;

let file = null;
let config = { mcpServers: {} };
const conns = new Map();       /* name -> Connection */

/* ---------------- presets ---------------- */

const PRESETS = {
  github: {
    desc: "GitHub's official MCP server (repos, issues, pull requests, Actions). Uses your /github login token.",
    needs: "github_token",
    config: { type: "http", url: "https://api.githubcopilot.com/mcp/", bearerSecret: "github_token" }
  },
  google: {
    desc: "Google Workspace MCP server (Gmail, Drive, Docs, Sheets, Calendar…). Needs uv installed and your /google setup client.",
    needs: "google_client_id",
    config: {
      command: "uvx", args: ["workspace-mcp", "--tool-tier", "core"],
      secretEnv: { GOOGLE_OAUTH_CLIENT_ID: "google_client_id", GOOGLE_OAUTH_CLIENT_SECRET: "google_client_secret" },
      env: { OAUTHLIB_INSECURE_TRANSPORT: "1" }
    }
  }
};

/* ---------------- config file ---------------- */

function init(dir) {
  file = path.join(dir, "mcp.json");
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    config = { mcpServers: (raw && typeof raw.mcpServers === "object" && raw.mcpServers) || {} };
  } catch (e) { config = { mcpServers: {} }; }
}

function persist() {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(config, null, 2), { mode: 0o600 });
}

/* ---------------- one connection ---------------- */

class Connection {
  constructor(name, cfg) {
    this.name = name;
    this.cfg = cfg;
    this.status = "connecting";
    this.error = "";
    this.tools = [];
    this.serverInfo = null;
    this.nextId = 1;
    this.pending = new Map();
    this.log = "";
    this.child = null;
    this.sessionId = "";
    this.ready = this.start().then(
      () => { this.status = "connected"; },
      (e) => { this.status = "failed"; this.error = String(e && e.message || e).slice(0, 600); this.close(); }
    );
  }

  isHttp() { return this.cfg.type === "http" || this.cfg.type === "streamable-http" || (!!this.cfg.url && !this.cfg.command); }

  async start() {
    if (!this.isHttp()) this.spawnChild();
    const init = await this.request("initialize", {
      protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT
    }, INIT_TIMEOUT);
    this.serverInfo = init && init.serverInfo || null;
    this.protocol = init && init.protocolVersion || PROTOCOL;
    await this.notify("notifications/initialized");
    let cursor;
    const tools = [];
    for (let page = 0; page < 20; page++) {
      const r = await this.request("tools/list", cursor ? { cursor: cursor } : {}, 30000);
      (r && r.tools || []).forEach(function (t) { tools.push(t); });
      cursor = r && r.nextCursor;
      if (!cursor) break;
    }
    this.tools = tools.filter(function (t) { return t && typeof t.name === "string"; });
  }

  /* ---- stdio ---- */
  spawnChild() {
    const c = this.cfg;
    const env = Object.assign({}, process.env, c.env || {});
    Object.keys(c.secretEnv || {}).forEach(function (k) { const v = secrets.get(c.secretEnv[k]); if (v) env[k] = v; });
    const missing = Object.keys(c.secretEnv || {}).filter(function (k) { return !env[k]; });
    if (missing.length) throw new Error("Missing " + missing.join(", ") + ". Set it up first (see /mcp).");
    const args = (c.args || []).map(String);
    /* npx/uvx are .cmd shims on Windows: run them through cmd.exe */
    const win = process.platform === "win32";
    const quoted = function (s) { return /[\s"&|<>^]/.test(s) ? "\"" + s.replace(/"/g, "\"\"") + "\"" : s; };
    const child = win
      ? spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", [c.command].concat(args).map(quoted).join(" ")], { cwd: c.cwd || os.homedir(), env: env, windowsHide: true, windowsVerbatimArguments: true })
      : spawn(c.command, args, { cwd: c.cwd || os.homedir(), env: env });
    this.child = child;
    let buf = "";
    child.stdout.on("data", (d) => {
      buf += d.toString("utf8");
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) { try { this.onMessage(JSON.parse(line)); } catch (e) { this.addLog(line); } }
      }
    });
    child.stderr.on("data", (d) => this.addLog(d.toString("utf8")));
    child.on("error", (e) => this.fail(new Error("Could not start " + c.command + ": " + e.message)));
    child.on("exit", (code) => {
      this.child = null;
      if (this.status !== "closed") {
        const tail = this.log.trim().split("\n").slice(-6).join("\n");
        this.fail(new Error(c.command + " exited (code " + code + ")" + (tail ? ":\n" + tail : "")));
        if (this.status === "connected") { this.status = "failed"; this.error = "The server stopped. /mcp restart " + this.name; }
      }
    });
  }

  addLog(s) { this.log = (this.log + s).slice(-8000); }

  fail(err) {
    this.pending.forEach(function (p) { p.reject(err); });
    this.pending.clear();
  }

  onMessage(msg) {
    if (Array.isArray(msg)) { msg.forEach((m) => this.onMessage(m)); return; }
    if (!msg || typeof msg !== "object") return;
    if (msg.id != null && (msg.result !== undefined || msg.error !== undefined)) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || ("MCP error " + msg.error.code)));
      else p.resolve(msg.result);
      return;
    }
    /* server -> client requests: answer ping, refuse the rest */
    if (msg.id != null && msg.method) {
      const reply = msg.method === "ping"
        ? { jsonrpc: "2.0", id: msg.id, result: {} }
        : { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Not supported by Lumina" } };
      this.send(reply).catch(function () {});
    }
    if (msg.method === "notifications/tools/list_changed") {
      this.request("tools/list", {}, 30000).then((r) => { this.tools = (r && r.tools) || this.tools; }).catch(function () {});
    }
  }

  async send(obj) {
    if (this.isHttp()) return this.httpPost(obj);
    if (!this.child) throw new Error("Server is not running.");
    this.child.stdin.write(JSON.stringify(obj) + "\n");
  }

  request(method, params, timeout) {
    const id = this.nextId++;
    const p = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(method + " timed out after " + Math.round((timeout || CALL_TIMEOUT) / 1000) + "s")); }, timeout || CALL_TIMEOUT);
      this.pending.set(id, {
        resolve: function (v) { clearTimeout(timer); resolve(v); },
        reject: function (e) { clearTimeout(timer); reject(e); }
      });
    });
    this.send({ jsonrpc: "2.0", id: id, method: method, params: params || {} }).catch((e) => {
      const q = this.pending.get(id);
      if (q) { this.pending.delete(id); q.reject(e); }
    });
    return p;
  }

  notify(method, params) {
    return this.send({ jsonrpc: "2.0", method: method, params: params || {} }).catch(function () {});
  }

  /* ---- Streamable HTTP ---- */
  async httpPost(obj) {
    const c = this.cfg;
    const headers = Object.assign({ "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, c.headers || {});
    if (c.bearerSecret) {
      const t = secrets.get(c.bearerSecret);
      if (!t) throw new Error("No token saved for this server. " + (c.bearerSecret === "github_token" ? "Run /github login first." : "Run /mcp token " + this.name + "."));
      headers.Authorization = "Bearer " + t;
    }
    if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
    if (this.protocol) headers["MCP-Protocol-Version"] = this.protocol;
    const r = await fetch(c.url, { method: "POST", headers: headers, body: JSON.stringify(obj), signal: AbortSignal.timeout(CALL_TIMEOUT) });
    const sid = r.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;
    if (r.status === 202 || r.status === 204) return;
    if (!r.ok) {
      const body = (await r.text().catch(function () { return ""; })).slice(0, 300);
      const err = new Error("HTTP " + r.status + (r.status === 401 || r.status === 403 ? " (the token was refused)" : "") + (body ? ": " + body : ""));
      if (obj.id != null) { const p = this.pending.get(obj.id); if (p) { this.pending.delete(obj.id); p.reject(err); } return; }
      throw err;
    }
    const type = r.headers.get("content-type") || "";
    if (/text\/event-stream/i.test(type)) {
      /* read SSE events until our reply arrives */
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buf += dec.decode(chunk.value, { stream: true }).replace(/\r\n/g, "\n");
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const ev = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const data = ev.split("\n").filter(function (l) { return l.indexOf("data:") === 0; }).map(function (l) { return l.slice(5).replace(/^ /, ""); }).join("\n");
          if (data) { try { this.onMessage(JSON.parse(data)); } catch (e) { /* not JSON */ } }
        }
        if (obj.id != null && !this.pending.has(obj.id)) { try { reader.cancel(); } catch (e) { /* done */ } break; }
      }
      return;
    }
    const text = await r.text();
    if (text.trim()) this.onMessage(JSON.parse(text));
  }

  async callTool(tool, args) {
    await this.ready;
    if (this.status !== "connected") throw new Error("MCP server " + this.name + " is not connected: " + this.error);
    return this.request("tools/call", { name: tool, arguments: args || {} }, CALL_TIMEOUT);
  }

  close() {
    const was = this.status;
    this.status = was === "failed" ? "failed" : "closed";
    this.fail(new Error("Server closed."));
    if (this.child) {
      const pid = this.child.pid;
      try {
        if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"]);
        else this.child.kill("SIGTERM");
      } catch (e) { /* gone */ }
      this.child = null;
    }
    if (this.isHttp() && this.sessionId && this.cfg.url) {
      const h = Object.assign({}, this.cfg.headers || {}, { "Mcp-Session-Id": this.sessionId });
      if (this.cfg.bearerSecret && secrets.get(this.cfg.bearerSecret)) h.Authorization = "Bearer " + secrets.get(this.cfg.bearerSecret);
      fetch(this.cfg.url, { method: "DELETE", headers: h }).catch(function () {});
    }
  }
}

/* ---------------- public ---------------- */

function connect(name) {
  const cfg = config.mcpServers[name];
  if (!cfg || cfg.disabled) return null;
  const old = conns.get(name);
  if (old) old.close();
  const c = new Connection(name, cfg);
  conns.set(name, c);
  return c;
}

function startAll() { Object.keys(config.mcpServers).forEach(function (n) { connect(n); }); }
function stopAll() { conns.forEach(function (c) { c.close(); }); conns.clear(); }

function validName(name) {
  if (!NAME_RE.test(String(name || ""))) throw new Error("Server names use lowercase letters, numbers and dashes (e.g. github, my-db).");
}

/* add({name, preset}) | add({name, command, args, env}) | add({name, url, token}) */
async function add(o) {
  const name = String(o.name || o.preset || "").toLowerCase();
  validName(name);
  let cfg;
  if (o.preset) {
    const p = PRESETS[o.preset];
    if (!p) throw new Error("No preset called " + o.preset + ". Presets: " + Object.keys(PRESETS).join(", "));
    if (p.needs && !secrets.get(p.needs)) {
      throw new Error(o.preset === "github" ? "Run /github login first: the GitHub MCP server uses that token." : "Run /google setup first: the Google Workspace MCP server uses that OAuth client.");
    }
    cfg = JSON.parse(JSON.stringify(p.config));
  } else if (o.url) {
    let u;
    try { u = new URL(String(o.url)); } catch (e) { throw new Error("Not a valid URL."); }
    if (u.protocol !== "https:" && !(u.protocol === "http:" && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname))) throw new Error("Use an https:// URL (http:// only for localhost).");
    cfg = { type: "http", url: u.href };
    if (o.token) { secrets.set("mcp_" + name, String(o.token).trim()); cfg.bearerSecret = "mcp_" + name; }
  } else if (o.command) {
    cfg = { command: String(o.command), args: (o.args || []).map(String) };
    if (o.env && Object.keys(o.env).length) cfg.env = o.env;
  } else {
    throw new Error("Give a preset, a command or a URL.");
  }
  config.mcpServers[name] = cfg;
  persist();
  const c = connect(name);
  await c.ready;
  return summary(c);
}

function remove(name) {
  const c = conns.get(name);
  if (c) c.close();
  conns.delete(name);
  if (!config.mcpServers[name]) return false;
  delete config.mcpServers[name];
  secrets.set("mcp_" + name, "");
  persist();
  return true;
}

async function restart(name) {
  const c = connect(name);
  if (!c) throw new Error("No MCP server called " + name + ".");
  await c.ready;
  return summary(c);
}

/* a saved token changed (e.g. /github login): reconnect servers using it */
function secretChanged(key) {
  Object.keys(config.mcpServers).forEach(function (n) {
    const c = config.mcpServers[n];
    const uses = c.bearerSecret === key || Object.keys(c.secretEnv || {}).some(function (k) { return c.secretEnv[k] === key; });
    if (uses) connect(n);
  });
}

function setToken(name, token) {
  const cfg = config.mcpServers[name];
  if (!cfg || !(cfg.url)) throw new Error("No HTTP MCP server called " + name + ".");
  secrets.set("mcp_" + name, String(token || "").trim());
  cfg.bearerSecret = "mcp_" + name;
  persist();
}

function summary(c) {
  const cfg = config.mcpServers[c.name] || {};
  return {
    name: c.name,
    status: c.status,
    error: c.error,
    transport: c.isHttp() ? "http" : "stdio",
    target: c.isHttp() ? cfg.url : [cfg.command].concat(cfg.args || []).join(" "),
    server: c.serverInfo ? (c.serverInfo.name || "") + (c.serverInfo.version ? " " + c.serverInfo.version : "") : "",
    tools: c.tools.map(function (t) {
      return { name: t.name, description: t.description || "", inputSchema: t.inputSchema || {}, readOnly: !!(t.annotations && t.annotations.readOnlyHint) };
    })
  };
}

function list() {
  return Object.keys(config.mcpServers).map(function (n) {
    const c = conns.get(n);
    if (c) return summary(c);
    const cfg = config.mcpServers[n];
    return { name: n, status: cfg.disabled ? "disabled" : "stopped", error: "", transport: cfg.url ? "http" : "stdio", target: cfg.url || cfg.command, tools: [] };
  });
}

/* name like mcp__github__get_me -> { server, tool } */
function split(full) {
  const m = /^mcp__([a-z0-9-]+)__(.+)$/.exec(String(full || ""));
  return m ? { server: m[1], tool: m[2] } : null;
}

function findTool(full) {
  const s = split(full);
  if (!s) return null;
  const c = conns.get(s.server);
  if (!c) return { server: s.server, tool: s.tool, conn: null, def: null };
  return { server: s.server, tool: s.tool, conn: c, def: c.tools.find(function (t) { return t.name === s.tool; }) || null };
}

function cap(s, n) { s = String(s); return s.length > n ? s.slice(0, n) + "\n… [cut]" : s; }

async function call(full, args) {
  const f = findTool(full);
  if (!f) return { ok: false, output: "Not an MCP tool name." };
  if (!f.conn) return { ok: false, output: "No MCP server called " + f.server + ". Connected servers: " + (Array.from(conns.keys()).join(", ") || "none") + "." };
  let r;
  try { r = await f.conn.callTool(f.tool, args); }
  catch (e) { return { ok: false, output: "MCP " + f.server + "/" + f.tool + " failed: " + e.message }; }
  const parts = [];
  let image = null;
  (r && r.content || []).forEach(function (c) {
    if (c.type === "text") parts.push(c.text);
    else if (c.type === "image" && c.data) { if (!image) image = "data:" + (c.mimeType || "image/png") + ";base64," + c.data; parts.push("[image]"); }
    else if (c.type === "resource" && c.resource) parts.push(c.resource.text != null ? c.resource.text : "[resource " + (c.resource.uri || "") + "]");
    else if (c.type === "resource_link") parts.push("[resource " + (c.uri || "") + "]");
    else parts.push(JSON.stringify(c));
  });
  if (!parts.length && r && r.structuredContent) parts.push(JSON.stringify(r.structuredContent, null, 1));
  const out = { ok: !(r && r.isError), output: cap(parts.join("\n") || "(no output)", 40000), summary: (r && r.isError ? "Error" : "Done") };
  if (image) out.image = image;
  return out;
}

/* the full input schema of one tool, for the model when it's unsure */
function schema(full) {
  const f = findTool(full);
  if (!f || !f.def) return { ok: false, output: "Unknown MCP tool " + full + "." };
  return { ok: true, output: JSON.stringify({ name: full, description: f.def.description || "", inputSchema: f.def.inputSchema || {} }, null, 1), summary: "Schema" };
}

function isReadOnly(full) {
  const f = findTool(full);
  return !!(f && f.def && f.def.annotations && f.def.annotations.readOnlyHint);
}

function connectedNames() {
  return Array.from(conns.values()).filter(function (c) { return c.status === "connected"; }).map(function (c) { return c.name; });
}

module.exports = {
  init: init, startAll: startAll, stopAll: stopAll, add: add, remove: remove, restart: restart, setToken: setToken, secretChanged: secretChanged,
  list: list, call: call, schema: schema, isReadOnly: isReadOnly, split: split, connectedNames: connectedNames,
  presets: function () { return Object.keys(PRESETS).map(function (k) { return { name: k, desc: PRESETS[k].desc }; }); }
};
