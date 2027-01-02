/* Lumina AI — replies that finish on the server
   (supabase/migrations/*_lumina_replies.sql).

   An app that sends `reply: { id }` with a chat message asks the server to
   own that reply. The answer still streams to the app as before, and it is
   also written to lumina_replies as it is made. If the app closes, the
   phone locks or the network drops, the function carries on; the finished
   text waits in the table and the user gets a notification.

     - `id` is a uuid the app makes before sending. The same id never makes
       a second reply or a second charge: a repeat is answered 409
       "reply_exists" and the app reads the row instead.
     - Closing the connection does not stop a reply. Stop does: the app
       calls lumina_reply_stop() and the function sees it at its next beat.
     - If the function dies or runs out of time, the every-minute tick
       (server/tasks.js) carries the reply on from the text saved so far,
       MAX_ATTEMPTS in all. A message sent with connectors on is never
       repeated, because a tool may already have changed something.
     - No answer text means no charge.

   Without the migration, or without the service key, start() says so once
   and /api/chat behaves exactly as it did before.                       */
"use strict";

const EventEmitter = require("node:events");
const shared = require("./shared");

const SUPA = shared.SUPA;
const PLANS = shared.PLANS;
const enc = encodeURIComponent;

const MAX_ATTEMPTS = 3;
const STALE_S = 45;              /* no beat for this long = the function died */
const PER_TICK = 4;
const NOTIFY_AFTER_S = 15;       /* an open app marks a reply seen well before this */
const MAX_REQUEST = 1200000;     /* a bigger message (photos) can't be carried on */
const MAX_TEXT = 400000;         /* the columns' limit */
const WAIT_MS = 165000;
const MISSING_RETRY_MS = 10 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function beatMs() { return Number(process.env.LUMINA_REPLY_BEAT_MS) || 2500; }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

/* ---------------- database ---------------- */

/* Postgres text can't hold NUL or half an emoji */
function fix(s) {
  s = String(s == null ? "" : s).replace(/\u0000/g, "");
  return typeof s.toWellFormed === "function" ? s.toWellFormed() : s;
}
function fixDeep(v) {
  return JSON.parse(JSON.stringify(v, function (k, x) { return typeof x === "string" ? fix(x) : x; }));
}

async function rpc(fn, args) {
  const r = await fetch(SUPA.url + "/rest/v1/rpc/" + fn, {
    method: "POST",
    headers: shared.serviceHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(args || {})
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  if (!r.ok) {
    const err = new Error("database " + r.status + ": " + String(data && data.message || text).slice(0, 200));
    err.status = r.status;
    err.missing = r.status === 404 || /PGRST202|PGRST205|42883|42P01/.test(String(data && data.code || ""));
    throw err;
  }
  return data;
}

let missingUntil = 0;
function noteMissing() {
  if (!missingUntil) console.warn("[lumina] lumina_replies missing; replies stop when the app closes. Run supabase/migrations/*_lumina_replies.sql.");
  missingUntil = Date.now() + MISSING_RETRY_MS;
}
function available() { return shared.GATED && !!shared.serviceKey() && Date.now() >= missingUntil; }

/* ---------------- input ---------------- */

/* body.reply -> { id, app, conversation, title, source } or null */
function cleanReply(r) {
  if (!r || typeof r !== "object" || !UUID.test(String(r.id || ""))) return null;
  const conv = typeof r.conversation === "string" ? fix(r.conversation).slice(0, 100) : "";
  const title = typeof r.title === "string" ? fix(r.title).replace(/\s+/g, " ").trim().slice(0, 120) : "";
  return {
    id: String(r.id).toLowerCase(),
    app: r.app === "bot" ? "bot" : "chat",
    conversation: conv || null,
    title: title || null,
    source: ["web", "desktop", "ios"].indexOf(r.source) >= 0 ? r.source : "web"
  };
}

/* ---------------- the sink ----------------
   Stands in for the HTTP response while a reply is written. It keeps the
   answer, passes everything on to the app while the app is there, and never
   tells the writer that the app left or is slow, so neither can stop or
   stall a reply. `real` is null when the tick is carrying a reply on.    */
class Sink extends EventEmitter {
  constructor(real, saved, header) {
    super();
    saved = saved || {};
    this.real = real || null;
    this.header = header || {};
    this.content = saved.content || "";
    this.reasoning = saved.reasoning || "";
    this.meta = saved.meta || {};
    this.status = 0;
    this.headersSent = false;
    this.writableEnded = false;
    this.writableFinished = false;
    this.destroyed = false;
    this.failed = false;           /* the model failed mid-stream */
    this.sse = false;
    this.raw = "";
    this.buf = "";
    this.dec = new TextDecoder();
    if (this.real) this.real.on("error", function () { /* the app went away */ });
  }
  open() { return !!this.real && !this.real.destroyed && !this.real.writableEnded; }
  setHeader() { /* headers come with writeHead */ }
  writeHead(status, headers) {
    this.headersSent = true;
    this.status = status;
    this.sse = /event-stream/i.test(String((headers || {})["Content-Type"] || ""));
    if (this.open() && !this.real.headersSent) {
      try { this.real.writeHead(status, Object.assign({}, headers, this.header)); } catch (e) { /* gone */ }
    }
    return this;
  }
  pass(chunk) {
    if (!this.open()) return;
    try { this.real.write(chunk); } catch (e) { /* gone */ }
  }
  write(chunk) {
    if (chunk == null || chunk === "") return true;
    /* held back: finish() decides whether this is the end or only a pause */
    if (typeof chunk === "string" && chunk.indexOf('"lumina_status":"upstream_error"') >= 0) { this.failed = true; return true; }
    this.pass(chunk);
    const text = typeof chunk === "string" ? chunk : this.dec.decode(chunk, { stream: true });
    if (!this.sse) { if (this.raw.length < 2000000) this.raw += text; return true; }
    this.buf += text;
    let nl;
    while ((nl = this.buf.indexOf("\n")) >= 0) {
      this.line(this.buf.slice(0, nl).trim());
      this.buf = this.buf.slice(nl + 1);
    }
    return true;
  }
  line(l) {
    if (!l || l === "data: [DONE]") return;
    if (l.indexOf("data:") === 0) l = l.slice(5).trim();
    else if (l.charAt(0) !== "{") return;      /* a whole JSON answer can arrive after the search status */
    let d;
    try { d = JSON.parse(l); } catch (e) { return; }
    if (!d || typeof d !== "object") return;
    if (d.lumina_status === "tool") {
      this.meta.tools = (this.meta.tools || []).concat(String(d.tool || "").slice(0, 80)).slice(-20);
    } else if (d.lumina_status === "memory_updated") this.meta.memory = true;
    else if (d.lumina_status === "upstream_error") this.failed = true;
    const c = Array.isArray(d.choices) && d.choices[0];
    const p = c && (c.delta || c.message);
    if (c && c.finish_reason) this.meta.cut = c.finish_reason === "length" || undefined;   /* it ran out of room */
    if (!p) return;
    if (typeof p.content === "string" && this.content.length < MAX_TEXT) this.content += p.content;
    const r = typeof p.reasoning_content === "string" ? p.reasoning_content : typeof p.reasoning === "string" ? p.reasoning : "";
    if (r && this.reasoning.length < MAX_TEXT) this.reasoning += r;
  }
  end(chunk) {
    if (this.writableEnded) return this;
    if (chunk) this.write(chunk);
    if (this.buf.trim()) { this.line(this.buf.trim()); this.buf = ""; }
    if (!this.sse && this.raw && this.status < 400) this.line(this.raw.trim());   /* a whole JSON answer */
    this.writableEnded = true;
    return this;                               /* the real response ends in close() */
  }
  /* tells the writer to stop (the user pressed Stop, or the row is gone) */
  halt() { this.destroyed = true; this.emit("close"); }
  close(status) {
    if (status) this.pass('data: {"lumina_status":"' + status + '"}\n\n');
    if (this.open()) { try { this.real.end(); } catch (e) { /* gone */ } }
    this.writableFinished = true;
  }
  /* a JSON error the writer sent instead of an answer */
  problem() {
    let e = null;
    try { e = JSON.parse(this.raw).error; } catch (err) { e = null; }
    const own = e && typeof e === "object" && e.code;
    return {
      code: own ? String(e.code).slice(0, 40) : "http_" + this.status,
      message: own && e.message ? String(e.message) :
        this.status === 429 || this.status >= 500 ? "The AI provider is busy right now. Try again in a moment. This message didn't use any of your limit."
          : "Lumina couldn't answer that message. It didn't use any of your limit."
    };
  }
}

/* ---------------- writing one reply ---------------- */

/* job: { id, run, attempts, request (or null), account, parsed, model }.
   Runs answerChat into a sink, beating while it does, and records how it
   ended. -> "done" | "failed" | "stopped" | "released" | "lost"          */
async function write(job, sink, answerChat, cors) {
  const stop = new AbortController();
  let ended = false;
  let halted = "";                                    /* "stop" | "lost" */
  let sentC = sink.content;
  let sentR = sink.reasoning;

  const beating = (async function () {
    while (!ended) {
      await sleep(beatMs());
      if (ended) return;
      const c = sink.content !== sentC ? sink.content : null;
      const r = sink.reasoning !== sentR ? sink.reasoning : null;
      let say;
      try {
        say = await rpc("lumina_reply_beat", { p_id: job.id, p_run: job.run, p_content: c === null ? null : fix(c),
          p_reasoning: r === null ? null : fix(r), p_meta: sink.meta });
      } catch (e) { continue; }                       /* a missed beat is fine; STALE_S allows many */
      if (c !== null) sentC = c;
      if (r !== null) sentR = r;
      if ((say === "stop" || say === "lost") && !ended) {
        halted = say;
        stop.abort(new Error(say));
        sink.halt();
        return;
      }
    }
  })();

  const bill = {
    charge: async function (cost) { return rpc("lumina_reply_charge", { p_id: job.id, p_run: job.run, p_cost: cost }).catch(function () { return null; }); },
    refund: function () { return Promise.resolve(); } /* finish() refunds a reply with no text */
  };
  let thrown = null;
  try { await answerChat(job.parsed, sink, cors, shared.getApiKey(), job.account, bill, stop.signal); }
  catch (err) { thrown = err; }
  ended = true;
  sink.end();

  const base = { p_id: job.id, p_run: job.run, p_content: fix(sink.content), p_reasoning: fix(sink.reasoning) };
  if (halted === "lost") { sink.close(); return "lost"; }

  const text = sink.content.trim() !== "";
  let end = "done";
  let problem = { code: null, message: null };
  let cut = false;
  if (halted === "stop") end = "stopped";
  else if (thrown || sink.failed || sink.status >= 400 || !text) {
    /* carried on by the tick: a reply cut off part way, or any failure when
       the tick itself is writing (nobody is watching, so it can try again) */
    const again = !!job.request && job.attempts < MAX_ATTEMPTS && (text || !sink.real);
    if (again) {
      const ok = await rpc("lumina_reply_release", Object.assign({ p_meta: sink.meta }, base)).catch(function () { return false; });
      if (ok) { sink.close("continues"); return "released"; }
    }
    if (text) cut = true;
    else {
      end = "failed";
      problem = sink.status >= 400 ? sink.problem()
        : { code: sink.failed || thrown ? "upstream_error" : "empty", message: sink.failed || thrown
            ? "The AI provider failed before it answered. Try again. This message didn't use any of your limit."
            : "The model returned an empty response. Try again or switch models." };
    }
  }
  if (cut) sink.meta.cut = true;
  const finish = Object.assign({ p_status: end, p_meta: sink.meta, p_error: problem.message, p_code: problem.code, p_refund: end === "failed" }, base);
  /* the text is worth a second try: without this row the tick would redo it */
  let ok = await rpc("lumina_reply_finish", finish).catch(function () { return null; });
  if (ok === null) { await sleep(400); await rpc("lumina_reply_finish", finish).catch(function (e) { console.error("[lumina] reply not saved: " + e.message); }); }

  if (thrown && sink.open() && !sink.real.headersSent) shared.sendJSON(sink.real, 500, { error: { message: String(thrown.message || thrown) } });
  sink.close(end !== "stopped" && (sink.failed || thrown) ? "upstream_error" : "");
  if (thrown) await shared.settle(shared.reportError(thrown, "replies:write " + job.model));
  if (end !== "stopped") later(notifyOne(job.id));
  return end;
}

/* Work that may go on after the response ended. On Vercel that needs
   waitUntil (the request context @vercel/functions reads); if it isn't
   there, the tick sends the notification within a minute instead.       */
function later(promise) {
  const p = Promise.resolve(promise).catch(function () {});
  try {
    const ctx = globalThis[Symbol.for("@vercel/request-context")];
    const c = ctx && ctx.get && ctx.get();
    if (c && typeof c.waitUntil === "function") c.waitUntil(p);
  } catch (e) { /* best effort */ }
}

/* ---------------- POST /api/chat with body.reply ----------------
   o: { parsed, res, cors, account, answerChat }
   -> true when this took care of the response, false to answer the old way */
async function serve(o) {
  const parsed = o.parsed;
  const reply = cleanReply(parsed.reply);
  if (!reply || !parsed.stream || parsed.agent || o.account.local || !available()) return false;
  const plan = PLANS.PLANS[o.account.plan];
  const request = Object.assign({}, parsed);
  delete request.reply;
  let stored = null;
  try { if (!parsed.connectors && JSON.stringify(request).length <= MAX_REQUEST) stored = fixDeep(request); } catch (e) { stored = null; }

  let st;
  try {
    st = await rpc("lumina_reply_start", {
      p_id: reply.id, p_user: o.account.id, p_app: reply.app, p_conversation: reply.conversation, p_title: reply.title,
      p_model: parsed.model, p_request: stored, p_cost: PLANS.costOf(parsed.model), p_limit: plan.daily,
      p_max_active: PLANS.activeReplies(o.account.plan)
    });
  } catch (e) {
    if (e.missing) { noteMissing(); return false; }
    /* it may have been spent already: the app sends the same id again */
    console.error("[lumina] reply start: " + e.message);
    shared.sendJSON(o.res, 503, { error: { message: "Lumina is busy. Try again in a moment.", code: "try_again" } }, o.cors);
    return true;
  }
  if (st.state === "exists") {
    shared.sendJSON(o.res, 409, { error: { message: "This message already arrived.", code: "reply_exists", status: st.status } }, o.cors);
    return true;
  }
  if (st.state === "limit") { shared.sendJSON(o.res, 429, { error: shared.limitError(o.account.plan) }, o.cors); return true; }
  if (st.state === "busy") {
    shared.sendJSON(o.res, 429, { error: {
      message: "Lumina is already writing " + st.active + " replies for you. Wait for one to finish or stop one.", code: "too_many_replies"
    } }, o.cors);
    return true;
  }
  const sink = new Sink(o.res, { meta: { source: reply.source } }, { "X-Lumina-Reply": reply.id });
  await write({ id: reply.id, run: st.run, attempts: 1, request: stored, account: o.account, parsed: parsed, model: parsed.model },
    sink, o.answerChat, o.cors);
  return true;
}

/* ---------------- GET /api/chat?wait=<id> ----------------
   Answers when the reply has ended, or after WAIT_MS with status "running".
   iOS holds this request itself while the app is suspended, then wakes the
   app to show a notification, so it works without Apple push.           */
async function wait(id, authHeader, opts) {
  opts = opts || {};
  if (!UUID.test(String(id || ""))) return { status: 400, body: { error: { message: "Unknown reply." } } };
  const who = await shared.identify(authHeader);
  if (!who.ok) return { status: who.status, body: { error: who.error } };
  if (who.account.local || !available()) return { status: 404, body: { error: { message: "Unknown reply.", code: "no_reply" } } };
  const until = Date.now() + (opts.ms || WAIT_MS);
  for (;;) {
    if (opts.gone && opts.gone()) return { status: 499, body: {} };
    let rows = null;
    try {
      const r = await fetch(SUPA.url + "/rest/v1/lumina_replies?id=eq." + enc(id) + "&user_id=eq." + enc(who.account.id) +
        "&select=id,app,conversation_id,title,status,content,reasoning,meta,error,error_code,finished_at", { headers: shared.serviceHeaders() });
      if (r.ok) rows = await r.json();
      else if (r.status === 404) { noteMissing(); rows = []; }
    } catch (e) { rows = null; }
    if (rows && !rows.length) return { status: 404, body: { error: { message: "Unknown reply.", code: "no_reply" } } };
    if (rows && (rows[0].status !== "running" || Date.now() >= until)) return { status: 200, body: { reply: rows[0] } };
    if (!rows && Date.now() >= until) return { status: 503, body: { error: { message: "Try again in a moment.", code: "try_again" } } };
    await sleep(opts.every || 1500);
  }
}

/* ---------------- notifications ---------------- */

/* what the lock screen shows: no code, markdown or Lumina Bot's [[markers]];
   a file it made ([[file: name]] ... [[/file]]) is only its name */
function plain(s, n) {
  s = String(s || "")
    .replace(/\[\[\s*file\s*:\s*([^\]\n]+?)\s*\]\][\s\S]*?(\[\[\s*\/\s*file\s*\]\]|$)/gi, " $1 ")
    .replace(/```[\s\S]*?(```|$)/g, " [code] ")
    .replace(/\[\[[\s\S]*?\]\]/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#*_`>|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function tell(row) {
  const ok = row.status === "done";
  const source = row.meta && row.meta.source;
  return require("./tasks").notify(row.user_id, {
    title: row.title || "Lumina",
    body: ok ? plain(row.content, 180) || "Your reply is ready." : "Lumina couldn't finish this reply. Open the chat to try again.",
    /* Lumina Bot's chats stay on the device they're on: open the bot itself */
    url: row.app === "bot" ? "/index.html?view=bot" : "/index.html#chat=" + enc(row.conversation_id || ""),
    tag: "reply-" + row.id,
    app: row.app,
    to: source === "ios" ? "ios" : "web",
    data: { reply: row.id, conversation: row.conversation_id || "" }
  }, "https://lumina.invalid").catch(function (e) { console.warn("[lumina] reply notification: " + (e && e.message)); });
}

/* soon after a reply ends: an app that is showing it marks it seen first */
async function notifyOne(id) {
  await sleep(Number(process.env.LUMINA_REPLY_NOTIFY_MS) || 5000);
  const rows = await rpc("lumina_replies_to_notify", { after_s: 0, p_id: id });
  await Promise.all((rows || []).map(tell));
}

/* ---------------- the every-minute tick ---------------- */

async function userPlan(userId) {
  const r = await fetch(SUPA.url + "/auth/v1/admin/users/" + enc(userId), { headers: shared.serviceHeaders() });
  if (!r.ok) return null;
  const u = await r.json();
  return PLANS.normalize(u && u.app_metadata && u.app_metadata.plan);
}

const CARRY_ON =
  "Your last reply was cut off part way. Carry on from exactly where it stopped, in the same language and format. " +
  "Don't repeat anything you already wrote, don't apologise and don't mention the interruption.";

/* the saved request, plus what was already written */
function resumeRequest(row) {
  const p = Object.assign({}, row.request, { stream: true });
  p.messages = (Array.isArray(p.messages) ? p.messages : []).slice();
  if (row.content) {
    p.messages.push({ role: "assistant", content: row.content }, { role: "user", content: CARRY_ON });
    /* the search already shaped the first part; memory notes need the user's session */
    p.web_search = false;
  }
  if (row.app === "bot" && !p.search_style) p.search_style = "chat";
  p.memory = false;
  p.connectors = false;
  return p;
}

async function carryOn(row, answerChat) {
  const plan = await userPlan(row.user_id);
  const sink = new Sink(null, { content: row.content, reasoning: row.reasoning, meta: row.meta });
  if (!plan || !PLANS.canUseModel(plan, row.model)) {
    await rpc("lumina_reply_finish", { p_id: row.id, p_run: row.run_id, p_status: row.content ? "done" : "failed", p_content: null, p_reasoning: null,
      p_meta: Object.assign({}, row.meta, row.content ? { cut: true } : {}), p_error: row.content ? null : "This model isn't included with your plan any more.",
      p_code: row.content ? null : "plan_required", p_refund: !row.content });
    return "failed";
  }
  return write({
    id: row.id, run: row.run_id, attempts: row.attempts, request: row.request, model: row.model,
    account: { id: row.user_id, plan: plan, email: "", token: "", memory: false },
    parsed: resumeRequest(row)
  }, sink, answerChat);
}

/* -> { carried, told }.  Never throws: scheduled tasks share this tick. */
async function tick() {
  const out = { carried: 0, told: 0 };
  if (!available()) return out;
  try {
    await rpc("lumina_replies_expire", { stale_s: STALE_S, max_attempts: MAX_ATTEMPTS });
    const news = await rpc("lumina_replies_to_notify", { after_s: NOTIFY_AFTER_S });
    out.told = (news || []).length;
    const telling = Promise.all((news || []).map(tell));
    const due = await rpc("lumina_replies_claim", { lim: PER_TICK, stale_s: STALE_S, max_attempts: MAX_ATTEMPTS });
    out.carried = (due || []).length;
    await Promise.all((due || []).map(function (row) {
      return carryOn(row, shared.answerChat).catch(async function (err) {
        console.error("[lumina] reply " + row.id + ": " + (err && err.message || err));
        await shared.settle(shared.reportError(err, "replies:carryOn"));
      });
    }));
    await telling;
    if (new Date().getUTCMinutes() === 0) await rpc("lumina_replies_tidy");
  } catch (e) {
    if (e.missing) noteMissing();
    else { console.error("[lumina] replies tick: " + e.message); await shared.settle(shared.reportError(e, "replies:tick")); }
  }
  return out;
}

module.exports = {
  serve: serve,
  wait: wait,
  tick: tick,
  CARRY_ON: CARRY_ON,
  MAX_ATTEMPTS: MAX_ATTEMPTS,
  _Sink: Sink,
  _cleanReply: cleanReply,
  _plain: plain,
  _resumeRequest: resumeRequest
};
