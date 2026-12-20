/* Lumina AI — scheduled tasks (server side).
   A task is a prompt plus a schedule. Every minute Supabase's pg_cron
   POSTs /api/tasks/tick; the tick claims the tasks that are due (see
   supabase/migrations/*_lumina_tasks.sql), runs each prompt on the
   user's chosen model, stores the answer in lumina_task_runs, spends
   the same usage budget as chat, and sends a Web Push notification to
   the user's devices.

   Endpoints (signed-in user, Authorization: Bearer <supabase token>):
     GET    /api/tasks                list tasks + recent runs (no output text)
     GET    /api/tasks?run=<id>       one run, with its output
     POST   /api/tasks                create      body: task fields
     PATCH  /api/tasks?id=<id>        edit        body: task fields and/or {enabled}
     POST   /api/tasks?id=<id>&run=1  run now (within a minute)
     POST   /api/tasks?seen=1         mark all runs read
     DELETE /api/tasks?id=<id>        delete
     GET    /api/push                 { publicKey } for PushManager.subscribe
     POST   /api/push                 save a push subscription
     DELETE /api/push                 forget one       body: { endpoint }
     POST   /api/push                 { apns: "<hex token>", sandbox } an iPhone (Lumina Bot)
     DELETE /api/push                 { apns: "<hex token>" }
   Background jobs live under /api/tasks?jobs=1 / ?job=<id> (server/jobs.js).
   A task with mode "job" starts a background job each time it runs; with
   quiet on, it only notifies when the job finds something worth telling.
   pg_cron only:
     POST   /api/tasks/tick           header X-Lumina-Tick: <secret in lumina_settings>

   All database access uses the service key, always filtered by the
   caller's own user id.                                                */
"use strict";

const crypto = require("crypto");
const shared = require("./shared");
const jobs = require("./jobs");
const apns = require("./apns");

const SUPA = shared.SUPA;
const PLANS = shared.PLANS;

/* models a task may use: the chat models (Code / Guard are Code-tab only) */
const TASK_MODELS = ["lumina-flash", "lumina-comet", "lumina-aurora", "lumina-eclipse", "lumina-aurora-2", "lumina-eclipse-3"];
const SCHEDULES = ["once", "hourly", "daily", "weekdays", "weekly"];
const PER_TICK = 6;          /* tasks run in parallel per tick; the rest wait a minute */
const RUN_TIMEOUT_MS = 48000; /* Vercel stops the tick at 60 s */
const MAX_OUTPUT_TOKENS = 2048;
const JOB_BUDGET_MS = 50000;  /* jobs stop starting steps this long into a tick */

/* ---------------- database (PostgREST with the service key) ---------------- */

async function db(path, opts) {
  opts = opts || {};
  const headers = shared.serviceHeaders({ "Content-Type": "application/json" });
  if (opts.prefer) headers.Prefer = opts.prefer;
  const r = await fetch(SUPA.url + "/rest/v1/" + path, {
    method: opts.method || "GET",
    headers: headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  if (!r.ok) {
    const msg = data && data.message ? data.message : String(text).slice(0, 200);
    const err = new Error("database " + r.status + ": " + msg);
    err.status = r.status;
    err.code = data && data.code;
    throw err;
  }
  return data;
}

const enc = encodeURIComponent;

/* ---------------- settings: tick secret, Web Push keys ---------------- */

const settingsCache = new Map();
async function setting(key) {
  const hit = settingsCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.value;
  const rows = await db("lumina_settings?key=eq." + enc(key) + "&select=value");
  const value = rows && rows[0] ? rows[0].value : null;
  if (value) settingsCache.set(key, { value: value, exp: Date.now() + 5 * 60000 });
  return value;
}

let webpush = null;
function webPush() {
  if (!webpush) webpush = require("web-push");
  return webpush;
}

/* Web Push (VAPID) keys are made once, on first use, and kept in the
   database. Two servers racing both insert-or-ignore, then read back
   whichever pair won, so every server signs with the same keys.      */
async function vapidKeys() {
  let pub = await setting("vapid_public");
  let priv = await setting("vapid_private");
  if (pub && priv) return { publicKey: pub, privateKey: priv };
  const fresh = webPush().generateVAPIDKeys();
  await db("lumina_settings?on_conflict=key", {
    method: "POST",
    prefer: "resolution=ignore-duplicates,return=minimal",
    body: [{ key: "vapid_public", value: fresh.publicKey }, { key: "vapid_private", value: fresh.privateKey }]
  });
  settingsCache.delete("vapid_public");
  settingsCache.delete("vapid_private");
  pub = await setting("vapid_public");
  priv = await setting("vapid_private");
  return { publicKey: pub, privateKey: priv };
}

/* ---------------- validation ---------------- */

function validTz(tz) {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch (e) { return false; }
}

/* -> { ok, row } | { ok: false, message }.  partial: only check fields given */
function cleanTask(input, plan, partial) {
  const b = input || {};
  const row = {};
  const has = function (k) { return Object.prototype.hasOwnProperty.call(b, k); };
  const bad = function (m) { return { ok: false, message: m }; };

  if (!partial || has("title")) {
    const t = String(b.title || "").replace(/\s+/g, " ").trim();
    if (!t) return bad("Give the task a name.");
    row.title = t.slice(0, 80);
  }
  if (!partial || has("prompt")) {
    const p = String(b.prompt || "").trim();
    if (!p) return bad("Write what Lumina should do.");
    if (p.length > 4000) return bad("The instructions are too long (4,000 characters at most).");
    row.prompt = p;
  }
  if (!partial || has("model")) {
    const m = String(b.model || "");
    if (TASK_MODELS.indexOf(m) < 0) return bad("Pick a model for this task.");
    if (!PLANS.canUseModel(plan, m)) {
      return bad(shared.MODELS[m].label + " is included with " + PLANS.PLANS[PLANS.cheapestFor("model", m)].label + ". Pick another model or upgrade.");
    }
    row.model = m;
  }
  if (has("web_search")) row.web_search = !!b.web_search;
  if (!partial || has("schedule")) {
    if (SCHEDULES.indexOf(b.schedule) < 0) return bad("Pick how often the task runs.");
    row.schedule = b.schedule;
  }
  if (has("at_time")) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.at_time))) return bad("Pick a valid time.");
    row.at_time = b.at_time;
  }
  if (has("weekday")) {
    const w = Number(b.weekday);
    if (!(w >= 0 && w <= 6 && Math.floor(w) === w)) return bad("Pick a day of the week.");
    row.weekday = w;
  }
  if (has("run_at")) {
    const d = new Date(b.run_at);
    if (isNaN(d)) return bad("Pick a valid date and time.");
    if (d.getTime() < Date.now() - 5 * 60000) return bad("That time has already passed.");
    row.run_at = d.toISOString();
  }
  if (!partial || has("tz")) {
    if (!validTz(b.tz)) return bad("Unknown time zone.");
    row.tz = b.tz;
  }
  if (has("enabled")) row.enabled = !!b.enabled;
  if (has("mode")) {
    if (["answer", "job"].indexOf(b.mode) < 0) return bad("Unknown task mode.");
    row.mode = b.mode;
  }
  if (has("quiet")) row.quiet = !!b.quiet;
  if (!partial) {
    if (row.schedule === "once" && !row.run_at) return bad("Pick when the task should run.");
    if (row.schedule === "weekly" && row.weekday === undefined) return bad("Pick a day of the week.");
  }
  return { ok: true, row: row };
}

/* ---------------- user API ---------------- */

const RUN_LIST_COLS = "id,task_id,started_at,finished_at,status,error,seen";

function fail(status, message, code) {
  return { status: status, body: { error: { message: message, code: code } } };
}

async function whoForTasks(authHeader) {
  if (!shared.GATED) return { ok: false, res: fail(400, "Scheduled tasks need accounts (Supabase) to be set up on this server.") };
  if (!shared.serviceKey()) {
    console.error("[lumina] SUPABASE_SERVICE_ROLE_KEY is not set; scheduled tasks are unavailable.");
    return { ok: false, res: fail(503, "Scheduled tasks are temporarily unavailable.") };
  }
  const who = await shared.identify(authHeader);
  if (!who.ok) return { ok: false, res: { status: who.status, body: { error: who.error } } };
  return { ok: true, account: who.account };
}

function friendlyDbError(err) {
  /* the migration hasn't been run yet */
  if (err && (err.code === "42P01" || err.code === "PGRST205" || /does not exist|schema cache/i.test(err.message))) {
    console.error("[lumina] scheduled tasks tables missing: run supabase/migrations/*_lumina_tasks.sql. " + err.message);
    return fail(503, "Scheduled tasks aren't set up on the server yet.");
  }
  console.error("[lumina] tasks: " + (err && err.message || err));
  return fail(500, "Something went wrong with scheduled tasks. Please try again.");
}

/* method, query (URLSearchParams), body (object), authHeader -> { status, body } */
async function tasksApi(method, query, body, authHeader) {
  const who = await whoForTasks(authHeader);
  if (!who.ok) return who.res;
  const me = who.account;
  const uid = enc(me.id);
  const id = query.get("id");
  const mine = "id=eq." + enc(id || "") + "&user_id=eq." + uid;

  try {
    if (query.get("jobs") || query.get("job") || query.get("artifact")) {
      return await jobs.api(method, query, body, me);
    }
    if (method === "GET" && query.get("run")) {
      const rows = await db("lumina_task_runs?id=eq." + enc(query.get("run")) + "&user_id=eq." + uid + "&select=*");
      if (!rows.length) return fail(404, "That result no longer exists.");
      return { status: 200, body: { run: rows[0] } };
    }

    if (method === "GET") {
      const tasks = await db("lumina_tasks?user_id=eq." + uid + "&order=created_at.asc&select=*");
      const runs = await db("lumina_task_runs?user_id=eq." + uid + "&order=started_at.desc&limit=60&select=" + RUN_LIST_COLS);
      return {
        status: 200,
        body: { tasks: tasks, runs: runs, limit: PLANS.taskLimit(me.plan), plan: me.plan, models: TASK_MODELS }
      };
    }

    if (method === "POST" && query.get("seen")) {
      await db("lumina_task_runs?user_id=eq." + uid + "&seen=eq.false", { method: "PATCH", body: { seen: true }, prefer: "return=minimal" });
      return { status: 200, body: { ok: true } };
    }

    if (method === "POST" && id && query.get("run")) {
      const rows = await db("lumina_tasks?" + mine + "&select=id,enabled");
      if (!rows.length) return fail(404, "That task no longer exists.");
      if (!rows[0].enabled) await db("lumina_tasks?" + mine, { method: "PATCH", body: { enabled: true }, prefer: "return=minimal" });
      const updated = await db("lumina_tasks?" + mine, {
        method: "PATCH", body: { next_run_at: new Date().toISOString() }, prefer: "return=representation"
      });
      return { status: 200, body: { task: updated[0] } };
    }

    if (method === "POST") {
      const c = cleanTask(body, me.plan, false);
      if (!c.ok) return fail(400, c.message, "invalid");
      const count = await db("lumina_tasks?user_id=eq." + uid + "&select=id");
      const limit = PLANS.taskLimit(me.plan);
      if (!limit) {
        return fail(403, "Scheduled tasks are included with " + PLANS.PLANS[PLANS.cheapestFor("space", "tasks")].label +
          " and above. Upgrade to schedule tasks.", "plan_required");
      }
      if (count.length >= limit) {
        return fail(403, "Your " + PLANS.PLANS[me.plan].label + " plan includes " + limit +
          " scheduled tasks. Delete one or upgrade to add more.", "plan_required");
      }
      c.row.user_id = me.id;
      if (c.row.schedule !== "once") c.row.run_at = null;
      const rows = await db("lumina_tasks", { method: "POST", body: c.row, prefer: "return=representation" });
      return { status: 200, body: { task: rows[0] } };
    }

    if (method === "PATCH" && id) {
      const c = cleanTask(body, me.plan, true);
      if (!c.ok) return fail(400, c.message, "invalid");
      if (!Object.keys(c.row).length) return fail(400, "Nothing to change.");
      const cur = await db("lumina_tasks?" + mine + "&select=schedule,run_at,weekday");
      if (!cur.length) return fail(404, "That task no longer exists.");
      const sched = c.row.schedule || cur[0].schedule;
      if (sched === "once" && !(c.row.run_at || cur[0].run_at)) return fail(400, "Pick when the task should run.", "invalid");
      if (sched === "weekly" && c.row.weekday === undefined && cur[0].weekday === null) return fail(400, "Pick a day of the week.", "invalid");
      /* turning a finished one-off back on needs a time that hasn't passed */
      if (sched === "once" && c.row.enabled && !c.row.run_at && new Date(cur[0].run_at).getTime() < Date.now() - 5 * 60000) {
        return fail(400, "That time has already passed. Pick a new time.", "invalid");
      }
      const rows = await db("lumina_tasks?" + mine, { method: "PATCH", body: c.row, prefer: "return=representation" });
      if (!rows.length) return fail(404, "That task no longer exists.");
      return { status: 200, body: { task: rows[0] } };
    }

    if (method === "DELETE" && id) {
      await db("lumina_tasks?" + mine, { method: "DELETE", prefer: "return=minimal" });
      return { status: 200, body: { ok: true } };
    }

    return fail(404, "Unknown request.");
  } catch (err) {
    return friendlyDbError(err);
  }
}

async function pushApi(method, body, authHeader) {
  const who = await whoForTasks(authHeader);
  if (!who.ok) return who.res;
  const me = who.account;
  try {
    if (method === "GET") {
      const keys = await vapidKeys();
      return { status: 200, body: { publicKey: keys.publicKey } };
    }
    const b = body || {};
    if (b.apns !== undefined) {
      const token = String(b.apns || "").toLowerCase();
      if (!/^[0-9a-f]{32,200}$/.test(token)) return fail(400, "Invalid device token.");
      if (method === "POST") {
        await db("lumina_apns_tokens?on_conflict=token", {
          method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
          body: { token: token, user_id: me.id, sandbox: !!b.sandbox }
        });
        return { status: 200, body: { ok: true, apns: apns.enabled() } };
      }
      if (method === "DELETE") {
        await db("lumina_apns_tokens?token=eq." + enc(token) + "&user_id=eq." + enc(me.id), { method: "DELETE", prefer: "return=minimal" });
        return { status: 200, body: { ok: true } };
      }
    }
    const endpoint = String(b.endpoint || "");
    if (!/^https:\/\/[^\s]{8,}$/.test(endpoint) || endpoint.length > 1000) return fail(400, "Invalid push subscription.");
    if (method === "POST") {
      const k = b.keys || {};
      if (typeof k.p256dh !== "string" || typeof k.auth !== "string" || k.p256dh.length > 200 || k.auth.length > 100) {
        return fail(400, "Invalid push subscription.");
      }
      await db("lumina_push_subs?on_conflict=endpoint", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: { endpoint: endpoint, user_id: me.id, p256dh: k.p256dh, auth: k.auth }
      });
      return { status: 200, body: { ok: true } };
    }
    if (method === "DELETE") {
      await db("lumina_push_subs?endpoint=eq." + enc(endpoint) + "&user_id=eq." + enc(me.id), { method: "DELETE", prefer: "return=minimal" });
      return { status: 200, body: { ok: true } };
    }
    return fail(404, "Unknown request.");
  } catch (err) {
    return friendlyDbError(err);
  }
}

/* ---------------- running a task ---------------- */

function localNow(tz) {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: tz, weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit"
    }).format(new Date());
  } catch (e) { return new Date().toUTCString(); }
}

const TASK_PROMPT =
  "This is a scheduled task the user set up in Lumina. It runs automatically, with no one " +
  "there to answer follow-up questions, and the result is delivered to them later. Do the " +
  "task directly and completely; never ask clarifying questions; if something is ambiguous, " +
  "make a sensible choice and say so in one line. Start with the result itself, not with a " +
  "preamble about the task.";

async function userPlan(userId) {
  const r = await fetch(SUPA.url + "/auth/v1/admin/users/" + enc(userId), { headers: shared.serviceHeaders() });
  if (!r.ok) return null;
  const u = await r.json();
  return PLANS.normalize(u && u.app_metadata && u.app_metadata.plan);
}

/* -> { output } or throws Error(user-facing message) */
async function complete(task) {
  const key = shared.getApiKey();
  if (!key) throw new Error("The AI service isn't configured on the server.");
  const picked = shared.MODELS[task.model];
  const payload = {
    model: picked.id,
    messages: shared.sanitizeMessages([
      { role: "system", content: TASK_PROMPT + "\n\nIt is now " + localNow(task.tz) + " (" + task.tz + ")." },
      { role: "user", content: task.prompt }
    ], false),
    stream: false,
    /* reasoning models think before answering: leave room for the answer */
    max_tokens: picked.minTokens ? Math.max(MAX_OUTPUT_TOKENS, 6000) : MAX_OUTPUT_TOKENS
  };
  if (typeof picked.maxTemperature === "number") payload.temperature = picked.maxTemperature;
  if (picked.reasoning) payload.reasoning_effort = "medium";
  shared.injectPersona(payload, picked.persona);

  if (task.web_search) {
    let results = [];
    try { results = await shared.webSearch(task.prompt.replace(/\s+/g, " ").trim().slice(0, 300)); } catch (e) { results = []; }
    let at = 0;
    while (at < payload.messages.length && payload.messages[at].role === "system") at++;
    payload.messages.splice(at, 0, { role: "system", content: shared.formatSearchBlock(task.prompt.slice(0, 300), results) });
  }

  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, RUN_TIMEOUT_MS);
  try {
    let r = await call();
    if ((r.status === 400 || r.status === 422) && payload.reasoning_effort) {
      delete payload.reasoning_effort;
      r = await call();
    }
    /* same fallback as chat: the primary upstream is unavailable */
    if (!r.ok && picked.fallbackId && [400, 404, 410, 422, 429, 500, 502, 503, 504].indexOf(r.status) >= 0) {
      payload.model = picked.fallbackId;
      r = await call();
    }
    const data = await r.json().catch(function () { return null; });
    if (!r.ok) {
      const msg = data && data.error && (data.error.message || data.error) || ("HTTP " + r.status);
      console.error("[lumina] task " + task.id + " upstream " + r.status + ": " + String(msg).slice(0, 200));
      throw new Error("The AI service returned an error (" + r.status + "). It will try again at the next scheduled time.");
    }
    const msg = data && data.choices && data.choices[0] && data.choices[0].message;
    const out = String(msg && msg.content || "").replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, "").trim();
    if (!out) throw new Error("The model returned an empty answer.");
    return { output: out };
  } catch (err) {
    if (err && err.name === "AbortError") throw new Error("The task took too long to finish. Try a shorter task or a faster model.");
    throw err;
  } finally {
    clearTimeout(timer);
  }

  function call() {
    return fetch(shared.NVIDIA_BASE + "/chat/completions", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", "Accept": "application/json", "Authorization": "Bearer " + key },
      body: JSON.stringify(payload)
    });
  }
}

function snippet(s, n) {
  s = String(s || "")
    .replace(/```[\s\S]*?```/g, " [code] ")
    .replace(/[#*_`>|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

/* Web Push to the user's browsers, and APNs to their iPhones once it's
   set up (server/apns.js). message: { title, body, url, tag, data? } */
async function notify(userId, message, subject) {
  await Promise.all([webNotify(userId, message, subject), iosNotify(userId, message)]);
}

async function iosNotify(userId, message) {
  if (!apns.enabled()) return;
  let tokens;
  try { tokens = await db("lumina_apns_tokens?user_id=eq." + enc(userId) + "&select=token,sandbox"); }
  catch (e) { return; }
  if (!tokens || !tokens.length) return;
  const results = await apns.sendAll(tokens, message).catch(function () { return []; });
  await Promise.all(results.filter(apns.gone).map(function (r) {
    return db("lumina_apns_tokens?token=eq." + enc(r.token), { method: "DELETE", prefer: "return=minimal" }).catch(function () {});
  }));
}

async function webNotify(userId, message, subject) {
  let subs;
  try { subs = await db("lumina_push_subs?user_id=eq." + enc(userId) + "&select=endpoint,p256dh,auth"); }
  catch (e) { return; }
  if (!subs || !subs.length) return;
  const keys = await vapidKeys();
  const wp = webPush();
  await Promise.all(subs.map(async function (s) {
    try {
      await wp.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(message),
        { vapidDetails: { subject: subject, publicKey: keys.publicKey, privateKey: keys.privateKey }, TTL: 24 * 3600, urgency: "normal" }
      );
    } catch (err) {
      /* the device unsubscribed or the subscription expired: forget it */
      if (err && (err.statusCode === 404 || err.statusCode === 410)) {
        await db("lumina_push_subs?endpoint=eq." + enc(s.endpoint), { method: "DELETE", prefer: "return=minimal" }).catch(function () {});
      } else {
        console.warn("[lumina] push failed (" + (err && err.statusCode) + "): " + String(err && err.body || err && err.message || err).slice(0, 160));
      }
    }
  }));
}

async function runTask(task, siteUrl) {
  const runs = await db("lumina_task_runs", {
    method: "POST", prefer: "return=representation", body: { task_id: task.id, user_id: task.user_id }
  });
  const run = runs[0];
  let output = null;
  let error = null;
  let pause = false;
  let started = false;
  try {
    const plan = await userPlan(task.user_id);
    if (!plan) throw new Error("Couldn't look up your account.");
    if (!PLANS.canUseSpace(plan, "tasks")) {
      /* plan no longer includes tasks: say so once and pause, don't fail every run */
      pause = true;
      throw new Error("Scheduled tasks are included with " + PLANS.PLANS[PLANS.cheapestFor("space", "tasks")].label + " and above, so this task was paused.");
    }
    if (!PLANS.canUseModel(plan, task.model)) {
      throw new Error(shared.MODELS[task.model].label + " isn't included with your " + PLANS.PLANS[plan].label + " plan. Edit the task to pick another model.");
    }
    if (task.mode === "job") {
      /* the job spends usage step by step and notifies when it has news */
      const jobId = await jobs.startFromTask(task);
      output = jobId ? "Started a background job (" + jobId + ")." : "The job from the last run is still going, so no new one was started.";
      started = true;
    } else {
      const cost = PLANS.costOf(task.model);
      const used = await db("rpc/lumina_usage_hit_for", { method: "POST", body: { uid: task.user_id, cost: cost } });
      const limit = PLANS.PLANS[plan].daily;
      if (typeof used === "number" && used - cost >= limit) {
        throw new Error("You'd used today's limit on your " + PLANS.PLANS[plan].label + " plan, so this run was skipped. Your limit resets at 00:00 UTC.");
      }
      output = (await complete(task)).output;
    }
  } catch (err) {
    error = String(err && err.message || err).slice(0, 500);
    /* plan and limit messages are expected; anything else is a failure */
    if (!pause && !/limit|included with/i.test(error)) {
      await shared.settle(shared.reportError(err, "tasks:run " + task.model));
    }
  }
  await db("lumina_task_runs?id=eq." + enc(run.id), {
    method: "PATCH", prefer: "return=minimal",
    body: { status: error ? "error" : "ok", output: output, error: error, finished_at: new Date().toISOString() }
  });
  if (pause) {
    await db("lumina_tasks?id=eq." + enc(task.id), { method: "PATCH", body: { enabled: false }, prefer: "return=minimal" }).catch(function () {});
  }
  /* a started job sends its own notification when it finishes */
  if (!started || error) await notify(task.user_id, {
    title: error ? task.title + " didn't run" : task.title,
    body: error ? snippet(error, 140) : snippet(output, 160),
    url: "/index.html#task-run=" + run.id,
    tag: "lumina-task-" + task.id
  }, siteUrl);
  return { id: run.id, ok: !error };
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

/* POST /api/tasks/tick (pg_cron, every minute) */
async function tick(headers) {
  const started = Date.now();
  if (!shared.GATED || !shared.serviceKey()) return fail(503, "Scheduled tasks aren't configured.");
  let secret;
  try { secret = await setting("tick_secret"); } catch (e) { return friendlyDbError(e); }
  if (!secret || !safeEqual(headers["x-lumina-tick"], secret)) return fail(401, "Not allowed.");

  const host = String(headers["x-forwarded-host"] || headers.host || "").replace(/[^a-z0-9.:-]/gi, "");
  const siteUrl = host ? "https://" + host : "https://lumina.invalid";

  try {
    /* housekeeping: a run whose function was killed mid-way never finishes */
    await db("lumina_task_runs?status=eq.running&started_at=lt." + enc(new Date(Date.now() - 5 * 60000).toISOString()), {
      method: "PATCH", prefer: "return=minimal",
      body: { status: "error", error: "The run was interrupted. It will try again at the next scheduled time.", finished_at: new Date().toISOString() }
    });
    /* keep 60 days of results */
    await db("lumina_task_runs?started_at=lt." + enc(new Date(Date.now() - 60 * 86400000).toISOString()), {
      method: "DELETE", prefer: "return=minimal"
    });
    const due = await db("rpc/lumina_tasks_claim", { method: "POST", body: { lim: PER_TICK } });
    /* background jobs move forward in the same tick, alongside the tasks */
    const jobRun = jobs.advanceDue(started + JOB_BUDGET_MS).catch(async function (err) {
      console.error("[lumina] jobs tick failed: " + (err && err.message || err));
      await shared.settle(shared.reportError(err, "jobs:tick"));
      return [];
    });
    const results = await Promise.all((due || []).map(function (t) {
      return runTask(t, siteUrl).catch(async function (err) {
        console.error("[lumina] task " + t.id + " failed: " + (err && err.message || err));
        await shared.settle(shared.reportError(err, "tasks:tick"));
        return { id: null, ok: false };
      });
    }));
    const moved = await jobRun;
    return { status: 200, body: { ran: results.length, ok: results.filter(function (r) { return r.ok; }).length, jobs: moved.length } };
  } catch (err) {
    return friendlyDbError(err);
  }
}

module.exports = {
  tasksApi: tasksApi,
  pushApi: pushApi,
  tick: tick,
  notify: notify,
  /* exported for tests */
  _cleanTask: cleanTask,
  _complete: complete,
  _snippet: snippet
};
