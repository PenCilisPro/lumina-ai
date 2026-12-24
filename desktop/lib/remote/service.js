/* Lumina Code in the background — the service that keeps this computer
   available to your other devices. Used by the desktop app's main process
   (tray mode) and by `lumina serve` in a terminal; both pass in how to get
   the signed-in user's token.
   Every few seconds it tells the relay it's online and picks up new work,
   one task at a time. Work sent while the computer was off waits in the
   queue for up to an hour; older work is marked as missed, not run.  */
"use strict";

const os = require("os");
const path = require("path");
const folders = require("./folders");
const agent = require("./agent");
const { createRelay } = require("./relay");

const FAST_MS = 4000;              /* poll while recently used */
const SLOW_MS = 10000;             /* poll when quiet */
const QUIET_AFTER_MS = 10 * 60 * 1000;
const REREGISTER_MS = 5 * 60 * 1000;
const STALE_MS = 60 * 60 * 1000;   /* queued longer than this: not run */
const TIDY_MS = 60 * 60 * 1000;

/* o: { configFile, historyDir, kind: "desktop"|"cli", supabase: {url,key}, backend, token,
        tools, fetch?, relay?, log?, onChange?(status) } */
function createService(o) {
  const log = o.log || function () { /* quiet */ };
  const relay = o.relay || createRelay({ url: o.supabase.url, key: o.supabase.key, token: o.token, fetch: o.fetch });
  const history = agent.historyStore(o.historyDir);
  let config = folders.load(o.configFile);
  let running = false;
  let stopping = false;
  let timer = null;
  let registeredAt = 0;
  let registeredFolders = "";
  let lastWork = 0;
  let lastTidy = 0;
  let state = { state: "off", task: null, waiting: false, error: "", deviceId: config.deviceId || "" };

  function set(patch) {
    const before = JSON.stringify(state);
    state = Object.assign({}, state, patch);
    if (JSON.stringify(state) !== before && o.onChange) o.onChange(status());
  }

  function status() {
    return Object.assign({}, state, {
      enabled: config.enabled,
      deviceName: config.deviceName || defaultName(),
      folders: config.folders.map(function (f) { return { id: f.id, name: f.name, path: f.path }; })
    });
  }

  function defaultName() {
    return (os.hostname() || "My computer").replace(/\.local$/, "").slice(0, 60) + (o.kind === "cli" ? " (terminal)" : "");
  }

  function persist() { folders.save(o.configFile, config); }

  /* the signed-in account (the token's subject), to tell "removed from my
     phone" apart from "someone else signed in on this computer" */
  async function owner() {
    try {
      const t = await o.token();
      return t ? String(JSON.parse(Buffer.from(String(t).split(".")[1], "base64url").toString("utf8")).sub || "") : "";
    } catch (e) { return ""; }
  }

  /* false: this computer was removed from the account elsewhere (Settings on
     the web or phone), so background work turns itself off */
  async function register(force) {
    const list = JSON.stringify(folders.publicList(config));
    if (!force && config.deviceId && registeredFolders === list && Date.now() - registeredAt < REREGISTER_MS) return true;
    const who = await owner();
    const sameAccount = !!config.deviceId && !!who && config.owner === who;
    const row = await relay.upsertDevice({
      id: config.deviceId, name: config.deviceName || defaultName(), kind: o.kind, platform: process.platform + ";bot",   /* takes Lumina Bot's jobs (agent.js) */
      folders: folders.publicList(config), accepting: config.enabled
    }, { create: !sameAccount });
    if (!row) {
      config.deviceId = "";
      config.enabled = false;
      persist();
      set({ state: "off", deviceId: "", task: null, error: "This computer was removed from your account. Turn background work on again to add it back." });
      return false;
    }
    if (row.id !== config.deviceId || (who && config.owner !== who)) { config.deviceId = row.id; config.owner = who; persist(); }
    registeredAt = Date.now();
    registeredFolders = list;
    set({ deviceId: config.deviceId });
    return true;
  }

  async function fail(task, message) {
    try {
      await relay.post(task.id, "status", { status: "failed", error: message });
      await relay.setStatus(task.id, "failed", { error: message });
    } catch (e) { log("couldn't report a failed task: " + e.message); }
  }

  async function runOne(t) {
    const task = await relay.claim(t.id);
    if (!task) return;                              /* cancelled, or picked up elsewhere */
    lastWork = Date.now();
    if (Date.now() - Date.parse(task.created_at) > STALE_MS) {
      await fail(task, "This computer was offline when you sent this, so it wasn't run. Send it again.");
      return;
    }
    const where = folders.resolve(folders.load(o.configFile), task.folder_id);
    if (where.error) { await fail(task, where.error); return; }
    set({ state: "working", task: { id: task.id, prompt: String(task.prompt).slice(0, 120), folder: where.folder.name }, waiting: false, error: "" });
    log("working in " + where.cwd + ": " + String(task.prompt).split("\n")[0].slice(0, 80));
    const prior = task.parent_id ? history.load(task.parent_id) : null;
    const out = await agent.runTask({
      task: task, cwd: where.cwd, folder: where.folder, relay: relay, tools: o.tools,
      backend: o.backend, token: o.token, fetch: o.fetch, history: prior, log: log,
      onState: function (s) { set({ waiting: !!s.waiting }); }
    });
    history.save(task.id, out.messages);
    lastWork = Date.now();
    log("task " + out.result.status + (out.result.error ? ": " + out.result.error : ""));
  }

  async function tick() {
    config = folders.load(o.configFile);
    if (!config.enabled) { set({ state: "off", task: null, waiting: false }); return SLOW_MS; }
    try {
      if (!(await register(false))) return SLOW_MS;
      const work = await relay.poll(config.deviceId);
      if (state.state !== "online") set({ state: "online", task: null, waiting: false, error: "" });
      for (const t of work || []) {
        if (stopping) break;
        await runOne(t);
        set({ state: "online", task: null, waiting: false });
      }
      if (Date.now() - lastTidy > TIDY_MS) { lastTidy = Date.now(); relay.tidy().catch(function () { /* next hour */ }); }
    } catch (e) {
      if (e.status === 401 || /Sign in/.test(e.message)) { set({ state: "signed-out", task: null, error: "Sign in to Lumina on this computer." }); return 15000; }
      if (/lumina_devices|lumina_device_poll|relation|function/.test(e.message)) {
        set({ state: "error", task: null, error: "The relay isn't set up in Supabase yet (run supabase/migrations/20261212000000_lumina_remote.sql)." });
        return 60000;
      }
      set({ state: "error", task: null, error: e.message });
      return 15000;
    }
    return Date.now() - lastWork < QUIET_AFTER_MS ? FAST_MS : SLOW_MS;
  }

  async function loop() {
    if (!running) return;
    const wait = await tick();
    if (running) timer = setTimeout(loop, wait);
  }

  return {
    start: function () { if (running) return; running = true; stopping = false; loop(); },
    stop: async function () {
      running = false;
      stopping = true;
      if (timer) clearTimeout(timer);
      timer = null;
      o.tools.cancelAll();
    },
    status: status,
    busy: function () { return state.state === "working"; },
    /* settings */
    setEnabled: async function (on) {
      config = folders.load(o.configFile);
      config.enabled = !!on;
      persist();
      if (on) set({ error: "" });
      if (config.deviceId) {
        try { await register(true); } catch (e) { /* shown on the next tick */ }
      }
      if (running) { if (timer) clearTimeout(timer); loop(); }
      return status();
    },
    setName: function (name) {
      config = folders.load(o.configFile);
      config.deviceName = String(name || "").trim().slice(0, 60);
      persist();
      registeredAt = 0;
      return status();
    },
    addFolder: function (dir, name) {
      config = folders.load(o.configFile);
      const f = folders.add(config, dir, name);
      persist();
      registeredAt = 0;
      return f;
    },
    removeFolder: function (idOrPath) {
      config = folders.load(o.configFile);
      const ok = folders.remove(config, idOrPath);
      persist();
      registeredAt = 0;
      return ok;
    },
    /* forget this computer on the relay (Settings → Remove this computer) */
    forget: async function () {
      config = folders.load(o.configFile);
      if (config.deviceId) { try { await relay.removeDevice(config.deviceId); } catch (e) { /* offline: the row ages out */ } }
      config.deviceId = "";
      config.enabled = false;
      persist();
      set({ state: "off", deviceId: "" });
      return status();
    },
    _tick: tick,
    paths: { config: o.configFile, history: o.historyDir, dir: path.dirname(o.configFile) }
  };
}

module.exports = { createService: createService };
