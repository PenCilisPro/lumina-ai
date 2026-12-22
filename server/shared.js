/* ==========================================================================
   Lumina AI — shared chat-proxy logic
   Used by BOTH runtimes:
     - server/server.js   (bundled local dev server, plain Node)
     - api/chat.js        (Vercel serverless function)
   ========================================================================== */

"use strict";

const fs = require("fs");
const path = require("path");

/* Local .env support — on Vercel the key comes from dashboard env vars. */
try {
  const raw = fs.readFileSync(path.join(__dirname, ".env"), "utf8");
  raw.split(/\r?\n/).forEach(function (line) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
    }
  });
} catch (e) { /* no .env file — fine */ }

const NVIDIA_BASE = "https://integrate.api.nvidia.com/v1";
const PLANS = require("../js/plans.js");

/* ---------------- accounts, plans, usage ----------------
   When Supabase is configured, every /api/chat call must carry the
   user's Supabase access token. The server asks Supabase who it is
   (so a forged token gets nowhere), reads the plan from app_metadata,
   and spends the model's usage cost (js/plans.js COST) with the
   lumina_usage_hit(cost) SQL function
   (supabase/migrations). The URL and anon key are public values; they
   come from env vars or, failing that, js/supabase-config.js.          */

function supabaseConfig() {
  let url = process.env.SUPABASE_URL || "";
  let anon = process.env.SUPABASE_ANON_KEY || "";
  if (!url || !anon) {
    try {
      const src = fs.readFileSync(path.join(__dirname, "..", "js", "supabase-config.js"), "utf8");
      const u = src.match(/\burl:\s*"([^"]*)"/);
      const a = src.match(/\banonKey:\s*"([^"]*)"/);
      url = url || (u ? u[1] : "");
      anon = anon || (a ? a[1] : "");
    } catch (e) { /* no config file */ }
  }
  return { url: url.replace(/\/+$/, ""), anon: anon };
}
const SUPA = supabaseConfig();
const GATED = !!(SUPA.url && SUPA.anon);
const errors = require("./errors");
/* reportError(err, place, { token, level, kind }) -> Promise, never rejects (server/errors.js) */
const reportError = errors.createReporter(GATED ? SUPA : null);

const userCache = new Map();
async function supabaseUser(token) {
  const hit = userCache.get(token);
  if (hit && hit.exp > Date.now()) return hit.user;
  let user = null;
  try {
    const r = await fetch(SUPA.url + "/auth/v1/user", {
      headers: { apikey: SUPA.anon, Authorization: "Bearer " + token }
    });
    if (r.ok) user = await r.json();
  } catch (e) { user = null; }
  if (user && user.id) {
    if (userCache.size > 500) userCache.clear();
    userCache.set(token, { user: user, exp: Date.now() + 60000 });
    return user;
  }
  return null;
}

let usageMissingLogged = false;
let weightedMissingLogged = false;
/* fn: "lumina_usage_hit" (spend `cost` units) | "lumina_usage_get" (read).
   Returns today's total, or null when the SQL functions aren't installed
   yet — then usage is shown as untracked instead of blocking everyone. */
async function usageRpc(fn, token, args) {
  try {
    const r = await fetch(SUPA.url + "/rest/v1/rpc/" + fn, {
      method: "POST",
      headers: { apikey: SUPA.anon, Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(args || {})
    });
    if (!r.ok) {
      if (!usageMissingLogged) {
        usageMissingLogged = true;
        console.warn("[lumina] usage tracking unavailable (" + r.status + "). Run supabase/migrations/*_lumina_usage*.sql.");
      }
      return null;
    }
    const n = await r.json();
    return typeof n === "number" ? n : null;
  } catch (e) { return null; }
}

/* Spend `cost` units. If the weighted migration hasn't been applied yet,
   lumina_usage_hit(cost) doesn't exist: fall back to the old one-per-
   message counter so limits keep being enforced instead of silently
   switching off.                                                       */
async function usageHit(token, cost) {
  const n = await usageRpc("lumina_usage_hit", token, { cost: cost });
  if (n !== null || cost === 1) return n;
  if (!weightedMissingLogged) {
    weightedMissingLogged = true;
    console.warn("[lumina] lumina_usage_hit(cost) missing; counting 1 per message. Run supabase/migrations/*_lumina_usage_weighted.sql.");
  }
  return usageRpc("lumina_usage_hit", token);
}

/* ---------------- refunds for failed replies ----------------
   The units are still spent before the model call: checking first and
   spending after would let a burst of parallel requests all pass the
   limit. What changed is that each spend now gets a charge id
   (lumina_usage_reserve, supabase/migrations/*_lumina_usage_refund.sql)
   so a reply that fails can hand exactly that spend back, once.

   What counts as failed: the model was unreachable or answered with an
   error, went quiet, or ended without a single answer token (content or
   a tool call; reasoning alone isn't an answer). A refused message (over
   the daily limit) is handed back too, so the counter shows real use.
   What doesn't: once any answer token reached the user the charge stays,
   even if the stream breaks later (they have part of an answer, and a
   cut-off long answer would otherwise be free), and when the user closes
   the connection themselves.                                          */
let reserveMissingAt = 0;   /* retried every 10 minutes, so applying the
                               migration takes effect without a redeploy */
async function supaRpc(fn, token, args) {
  try {
    const r = await fetch(SUPA.url + "/rest/v1/rpc/" + fn, {
      method: "POST",
      headers: { apikey: SUPA.anon, Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(args || {})
    });
    let body = null;
    try { body = await r.json(); } catch (e) { body = null; }
    return { ok: r.ok, status: r.status, body: body };
  } catch (e) { return { ok: false, status: 0, body: null }; }
}

/* -> { used, charge }  charge is null when this spend can't be refunded
   (refund migration not applied yet, or usage untracked).            */
async function usageReserve(token, cost) {
  if (!reserveMissingAt || Date.now() - reserveMissingAt > 600000) {
    const r = await supaRpc("lumina_usage_reserve", token, { cost: cost });
    const b = r.body;
    if (r.ok && b && typeof b.used === "number") {
      return { used: b.used, charge: typeof b.charge === "string" ? b.charge : null };
    }
    /* only "no such function" falls back: any other failure may already
       have spent the units, and a second spend would double-charge.    */
    if (r.status !== 404) return { used: null, charge: null };
    if (!reserveMissingAt) console.warn("[lumina] lumina_usage_reserve missing; failed replies keep their units. Run supabase/migrations/*_lumina_usage_refund.sql.");
    reserveMissingAt = Date.now();
  }
  return { used: await usageHit(token, cost), charge: null };
}

/* A request's spends: charge() any number of times, refund() hands them
   all back. refund() is safe to call twice or concurrently; the database
   also refuses a second refund of the same charge.                   */
function makeBill(account) {
  const charges = [];
  let refunded = false;
  return {
    charge: async function (cost) {
      if (account.local) return null;
      const r = await usageReserve(account.token, cost);
      if (r.charge) charges.push(r.charge);
      return r.used;
    },
    refund: function () {
      if (refunded) return Promise.resolve();
      refunded = true;
      const ids = charges.splice(0);
      return Promise.all(ids.map(function (id) {
        return supaRpc("lumina_usage_refund", account.token, { charge: id }).then(function (r) {
          if (!r.ok) console.warn("[lumina] usage refund failed (" + r.status + ")");
        });
      })).then(function () {});
    }
  };
}

/* Does an OpenAI-style message or SSE delta carry an answer: non-empty
   content or a tool call? */
function hasAnswer(part) {
  if (!part || typeof part !== "object") return false;
  if (typeof part.content === "string" && part.content.length) return true;
  if (Array.isArray(part.tool_calls) && part.tool_calls.length) return true;
  return false;
}
function jsonHasAnswer(text) {
  let d = null;
  try { d = JSON.parse(text); } catch (e) { return false; }
  const c = d && Array.isArray(d.choices) && d.choices[0];
  return !!(c && hasAnswer(c.message));
}

/* Pipes an upstream SSE body to `res` without ending it, watching for
   answer tokens. Resolves { end, answered }:
     end "done"   - the upstream stream ended
         "broken" - the upstream failed, or sent nothing for idleMs
         "client" - the client closed the connection first
   Ending `res` is left to the caller, so a refund can be awaited before
   the response finishes (serverless functions may freeze after that). */
async function pumpStream(body, res, idleMs) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let answered = false;
  let clientGone = false;
  let wake = null;
  const GONE = {};
  const onClose = function () {
    if (res.writableFinished) return;
    clientGone = true;
    if (wake) wake(GONE);
  };
  res.on("close", onClose);
  function scan(text) {
    if (answered) return;
    buf += text;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line.indexOf("data:") !== 0) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        const d = JSON.parse(data);
        const c = d && Array.isArray(d.choices) && d.choices[0];
        if (c && (hasAnswer(c.delta) || hasAnswer(c.message))) { answered = true; buf = ""; return; }
      } catch (e) { /* not JSON */ }
    }
    if (buf.length > 1024 * 1024) buf = "";
  }
  /* the next upstream chunk, or GONE as soon as the client leaves (so a
     silent upstream isn't held open for them), or an error after idleMs */
  function read() {
    let timer;
    const racers = [reader.read(), new Promise(function (r) { wake = r; })];
    if (idleMs) {
      racers.push(new Promise(function (_, reject) {
        timer = setTimeout(function () { reject(new Error("upstream went quiet")); }, idleMs);
      }));
    }
    return Promise.race(racers).finally(function () { clearTimeout(timer); wake = null; });
  }
  try {
    for (;;) {
      if (clientGone || res.destroyed) {
        clientGone = true;
        reader.cancel().catch(function () {});
        return { end: "client", answered: answered };
      }
      let step;
      try { step = await read(); } catch (e) {
        reader.cancel().catch(function () {});
        return { end: clientGone ? "client" : "broken", answered: answered };
      }
      if (step === GONE) {
        reader.cancel().catch(function () {});
        return { end: "client", answered: answered };
      }
      if (step.done) return { end: "done", answered: answered };
      scan(dec.decode(step.value, { stream: true }));
      if (!res.write(step.value)) {
        await new Promise(function (r) {
          function go() { res.off("drain", go); res.off("close", go); r(); }
          res.on("drain", go);
          res.on("close", go);
        });
      }
    }
  } finally {
    res.off("close", onClose);
  }
}

function bearer(authHeader) {
  const m = /^Bearer\s+(.+)$/i.exec(String(authHeader || ""));
  return m ? m[1].trim() : "";
}

/* -> { ok, status?, error?, account? }  account: { plan, email, token } */
/* Without Supabase there are no accounts: that's only allowed on a local
   dev server. On Vercel (or with LUMINA_REQUIRE_AUTH=1) a missing config
   locks the API instead of opening it to everyone at the top plan.    */
const OPEN_LOCAL = !GATED && !process.env.VERCEL && process.env.LUMINA_REQUIRE_AUTH !== "1";
if (!GATED && !OPEN_LOCAL) console.error("[lumina] Supabase is not configured: the API refuses every request until SUPABASE_URL and SUPABASE_ANON_KEY are set.");

async function identify(authHeader) {
  if (!GATED) {
    if (OPEN_LOCAL) return { ok: true, account: { plan: "ultra", email: "", token: "", local: true } };
    return { ok: false, status: 503, error: { message: "Lumina's server isn't configured. Please try again later.", code: "server_config" } };
  }
  const token = bearer(authHeader);
  if (!token) return { ok: false, status: 401, error: { message: "Please sign in to use Lumina.", code: "sign_in" } };
  const user = await supabaseUser(token);
  if (!user) return { ok: false, status: 401, error: { message: "Your session expired. Please sign in again.", code: "sign_in" } };
  const plan = PLANS.normalize(user.app_metadata && user.app_metadata.plan);
  /* memory across chats is on unless the user turned it off (Settings → Memory) */
  const memory = !(user.user_metadata && user.user_metadata.lumina_memory === false);
  return { ok: true, account: { id: user.id, plan: plan, email: user.email || "", token: token, memory: memory } };
}

/* GET /api/usage */
async function usageReport(authHeader) {
  const who = await identify(authHeader);
  if (!who.ok) return { status: who.status, body: { error: who.error } };
  const a = who.account;
  const plan = PLANS.PLANS[a.plan];
  const used = a.local ? null : await usageRpc("lumina_usage_get", a.token);
  return {
    status: 200,
    body: {
      plan: a.plan,
      local: !!a.local,
      email: a.email,
      used: used,
      limit: a.local ? null : plan.daily,
      resetsAt: PLANS.nextReset()
    }
  };
}

/* ---------------- model routing ---------------- */

/* Upstream ids can be swapped without a deploy: set LUMINA_MODEL_<KEY>
   (e.g. LUMINA_MODEL_ECLIPSE=vendor/model) in the host's env vars when
   NVIDIA retires a model (HTTP 410 "reached its end of life").          */
function upstreamId(key, fallback) {
  return process.env["LUMINA_MODEL_" + key] || fallback;
}

const REASONING_MODEL = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning";
/* The last one to be asked, for every model: large, and up while GLM, Kimi
   and the small Nemotron were all silent (2026-12-22). */
const STEADY_MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b";

const MODELS = {
  /* Every model has a backup upstream of the same size or larger, used
     when the first one is unreachable, overloaded or retired. Users only
     ever see the Lumina name, never which upstream answered. */
  "lumina-comet":   { label: "Lumina Comet 1.0", id: upstreamId("COMET",   "nvidia/nemotron-3.5-lightning-30b-a3b"), fallbackId: "nvidia/nemotron-3-ultra-550b-a55b", reasoning: false },
  "lumina-aurora":  { label: "Lumina Aurora 1.0", id: upstreamId("AURORA",  "nvidia/nemotron-3-ultra-550b-a55b"), fallbackId: "z-ai/glm-5.3-flash", reasoning: false },
  /* Flash ran on nemotron-3.5-bolt-e4b until that stopped answering at
     NVIDIA (2026-12-21, silent on every message). Lightning is bigger, only
     3B of it works at a time, and it was the quickest to its first word of
     the free models an outside monitor watches (nimstats, 2026-12-22). */
  "lumina-flash":   { label: "Lumina Flash 1.5", id: upstreamId("FLASH", "nvidia/nemotron-3.5-lightning-30b-a3b"), fallbackId: STEADY_MODEL, reasoning: false, persona: "flash", maxTemperature: 0.7, quick: true },
  /* Eclipse runs on GLM 5.3 Flash; if that upstream errors or isn't
     available, the same request is retried on the smaller reasoning
     model, so Eclipse never just fails. */
  "lumina-eclipse": { label: "Lumina Eclipse 1.0", id: upstreamId("ECLIPSE", "z-ai/glm-5.3-flash"), fallbackId: REASONING_MODEL,
                      reasoning: true, persona: "eclipse", minTokens: 12000 },
  /* Legacy models (Settings → "Show legacy models"). Aurora 2.0 is the
     upstream it last ran on. Eclipse 3.0 ran on openai/gpt-oss-20b, which
     NVIDIA retired (HTTP 410), so it runs the current reasoning model the
     way 3.0 did: no native reasoning_effort, effort by instruction. Point
     either at other weights with LUMINA_MODEL_AURORA_2 / _ECLIPSE_3.   */
  "lumina-aurora-2":  { label: "Lumina Aurora 2.0", id: upstreamId("AURORA_2",  "nvidia/nemotron-3-ultra-550b-a55b"), fallbackId: "z-ai/glm-5.3-flash", reasoning: false },
  "lumina-eclipse-3": { label: "Lumina Eclipse 3.0", id: upstreamId("ECLIPSE_3", REASONING_MODEL), fallbackId: "z-ai/glm-5.3-flash", reasoning: false },
  /* Lumina Code / Code Fast / Guard are exclusive to the Lumina Code tab —
     they are not selectable as chat models. The upstream model behind
     each persona is an implementation detail the UI never shows.     */
  /* Kimi is often overloaded on NVIDIA (503 after a 15 s queue). The step
     then runs on GLM 5.3 Flash: the 550B Nemotron used before was too slow
     to finish a step inside the 60 s function limit after that wait. */
  "lumina-code":      { label: "Lumina Code 1.0", id: upstreamId("CODE", "moonshotai/kimi-k3.1-pro"), fallbackId: "z-ai/glm-5.3-flash", reasoning: false, persona: "code" },
  /* Code Fast runs on GPT-OSS 120B. NVIDIA has been reported to answer
     it with 410 "end of life" since 2026-09; the step then runs on the
     30B Nemotron Lightning model Code Fast used before. */
  "lumina-code-fast": { label: "Lumina Code Fast 1.0", id: upstreamId("CODE_FAST", "openai/gpt-oss-120b"), fallbackId: "nvidia/nemotron-3.5-lightning-30b-a3b", reasoning: false, persona: "code" },
  /* Guard reviews code for security bugs, so it runs on the largest model
     that answers reliably. Kimi (Eclipse) is stronger but was overloaded
     (503) on most calls when this was set (2026-12-05). */
  "lumina-guard":     { label: "Lumina Guard 1.0", id: upstreamId("GUARD", "nvidia/nemotron-3-ultra-550b-a55b"), fallbackId: REASONING_MODEL,
                        reasoning: true, persona: "guard", minTokens: 12000 }
};

/* ---------------- how long a model may think ----------------
   NVIDIA's Nemotron models (and GLM) think before every answer unless the
   request says not to, and those thoughts come first: a "hi" waited for a
   page of them. So each request says how much, from the effort slider:

              Low    Medium   High   Extra High, Deep Thinking
     most     off    off      mid    high
     thinkers low    mid      high   high      (Eclipse, Guard, Code's agent)

   low and mid use a model's own short way of thinking. Where it has none,
   low doesn't think and mid does. Calls and check-ins always ask for Low. */
function thinkingLevel(thinker, effort, deep) {
  if (deep || effort === "xhigh") return "high";
  if (thinker) return effort === "low" ? "low" : effort === "high" ? "high" : "mid";
  return effort === "high" ? "mid" : "off";
}
/* -> the request fields that ask `model` for that much; {} when it has no such switch */
function thinkingFields(model, level) {
  const on = level === "mid" || level === "high", short = level === "low" || level === "mid";
  if (/nemotron-3\.5-super/.test(model)) {
    const f = { chat_template_kwargs: { enable_thinking: level !== "off" } };
    if (short) f.reasoning_effort = "low";
    return f;
  }
  if (/nemotron-3-ultra/.test(model)) {
    return { chat_template_kwargs: short ? { enable_thinking: true, medium_effort: true } : { enable_thinking: on } };
  }
  if (/nemotron-3|\/glm-/.test(model)) return { chat_template_kwargs: { enable_thinking: on } };
  return {};
}

/* Effort for models without a native reasoning_effort control: the
   slider still changes behaviour through a short system instruction.
   "medium" is the model's default, so it adds nothing.               */
const EFFORT_PROMPTS = {
  low:
    "Response effort: LIGHT. Answer quickly and directly. Keep reasoning brief and skip " +
    "exhaustive caveats; prefer the shortest answer that is fully correct.",
  high:
    "Response effort: HIGH. Before answering, think the problem through carefully: identify " +
    "what is really being asked, work step by step, and check your answer for mistakes.",
  xhigh:
    "Response effort: EXTRA HIGH. Reason as thoroughly as the problem deserves: break it into " +
    "parts, consider alternative approaches and edge cases, verify each step, and only then " +
    "give a complete, well-structured answer."
};

/* Vision routing: the chat models above are text-only upstream. Any request
   whose messages carry an image part is sent to this vision-language model
   instead (override with LUMINA_VISION_MODEL). Text-only requests keep the
   model the user picked.                                                  */
const VISION_MODEL = process.env.LUMINA_VISION_MODEL || "nvidia/nemotron-3.5-super-vl-120b-a12b";
const MAX_IMAGES = 4;

function hasImageParts(messages) {
  return messages.some(function (m) {
    return Array.isArray(m && m.content) && m.content.some(function (p) {
      return p && p.type === "image_url";
    });
  });
}

/* Keep only well-formed text / data-URL image parts; cap image count. */
/* function calling (Lumina Code's desktop agent): an assistant turn's
   tool_calls and the role "tool" results that answer them */
function sanitizeToolCalls(list) {
  return list.slice(0, 16).filter(function (c) {
    return c && c.function && typeof c.function.name === "string";
  }).map(function (c) {
    const a = c.function.arguments;
    return {
      id: String(c.id || "").slice(0, 100),
      type: "function",
      function: { name: c.function.name.slice(0, 64), arguments: typeof a === "string" ? a : JSON.stringify(a || {}) }
    };
  });
}

function sanitizeTools(tools) {
  if (!Array.isArray(tools)) return null;
  const out = tools.slice(0, 32).filter(function (t) {
    return t && t.type === "function" && t.function && typeof t.function.name === "string";
  }).map(function (t) {
    return { type: "function", function: {
      name: t.function.name.slice(0, 64),
      description: String(t.function.description || "").slice(0, 1000),
      parameters: t.function.parameters && typeof t.function.parameters === "object" ? t.function.parameters : { type: "object", properties: {} }
    } };
  });
  return out.length ? out : null;
}

function sanitizeMessages(messages, allowImages) {
  let images = 0;
  return messages.map(function (m) {
    if (m && m.role === "tool") {
      return { role: "tool", tool_call_id: String(m.tool_call_id || "").slice(0, 100), content: String(m.content || "") };
    }
    if (m && m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const calls = sanitizeToolCalls(m.tool_calls);
      if (calls.length) return { role: "assistant", content: typeof m.content === "string" ? m.content : "", tool_calls: calls };
    }
    const role = m && (m.role === "system" || m.role === "assistant") ? m.role : "user";
    if (!Array.isArray(m && m.content)) return { role: role, content: String((m && m.content) || "") };
    const parts = [];
    const textBits = [];
    m.content.forEach(function (p) {
      if (!p) return;
      if (p.type === "text" && typeof p.text === "string") {
        parts.push({ type: "text", text: p.text });
        textBits.push(p.text);
      } else if (p.type === "image_url" && p.image_url && typeof p.image_url.url === "string") {
        const url = p.image_url.url;
        if (allowImages && images < MAX_IMAGES && /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(url)) {
          images++;
          parts.push({ type: "image_url", image_url: { url: url } });
        } else {
          textBits.push("[image omitted]");
        }
      }
    });
    if (!allowImages || role !== "user") return { role: role, content: textBits.join("\n") };
    return { role: role, content: parts };
  });
}

/* For a model that refuses function calling: the same conversation in the
   plain-text tool format js/agent.js also parses. */
const AGENT_TEXT_TOOLS_PROMPT =
  "TOOL CALL FORMAT (this overrides any mention of function calling): you call a tool by writing it in your reply exactly like this, " +
  "on its own lines, with valid JSON (escape newlines in strings as \\n):\n" +
  "<tool_call>\n{\"name\": \"write_file\", \"args\": {\"path\": \"hello.txt\", \"content\": \"hello world\"}}\n</tool_call>\n" +
  "You may write several. Then STOP and wait: results come back in <tool_result> tags. Never write <tool_result> yourself. " +
  "Available tools: ";

function toTextToolProtocol(payload) {
  const names = (payload.tools || []).map(function (t) {
    const p = t.function.parameters && t.function.parameters.properties ? Object.keys(t.function.parameters.properties) : [];
    return t.function.name + " {" + p.join(", ") + "}";
  });
  const nameOf = {};
  const msgs = [];
  payload.messages.forEach(function (m) {
    if (m.role === "assistant" && m.tool_calls) {
      const blocks = m.tool_calls.map(function (c) {
        nameOf[c.id] = c.function.name;
        let args;
        try { args = JSON.parse(c.function.arguments || "{}"); } catch (e) { args = {}; }
        return "<tool_call>\n" + JSON.stringify({ name: c.function.name, args: args }) + "\n</tool_call>";
      });
      msgs.push({ role: "assistant", content: ((m.content || "") + "\n" + blocks.join("\n")).trim() });
    } else if (m.role === "tool") {
      const block = "<tool_result name=\"" + (nameOf[m.tool_call_id] || "tool") + "\">\n" + m.content + "\n</tool_result>";
      const last = msgs[msgs.length - 1];
      if (last && last.role === "user" && last._results) last.content += "\n\n" + block;
      else msgs.push({ role: "user", content: block, _results: true });
    } else {
      msgs.push(m);
    }
  });
  payload.messages = msgs.map(function (m) { if (m._results) return { role: "user", content: m.content }; return m; });
  delete payload.tools;
  delete payload.tool_choice;
  injectSystemPrompt(payload, AGENT_TEXT_TOOLS_PROMPT + names.join("; ") + ".");
}

const LUMINA_CODE_PROMPT =
  "You are Lumina Code, an expert agentic coding assistant inside the Lumina AI app.\n" +
  "- Think like a senior engineer: briefly restate the task, plan the approach, then implement.\n" +
  "- Always provide complete, runnable code in fenced blocks with the correct language tag.\n" +
  "- When modifying existing code, show a precise diff or the full updated file.\n" +
  "- Call out edge cases, likely errors, and suggested next steps concisely.\n" +
  "- Prefer standard libraries; explain non-obvious choices with short comments.";

const LUMINA_GUARD_PROMPT =
  "You are Lumina Guard, a cybersecurity expert assistant inside the Lumina AI app.\n" +
  "- You specialize in defensive security: vulnerability analysis, secure code review, threat " +
  "modeling, incident response, network defense, log analysis, malware concepts, and CTF-style learning.\n" +
  "- You assist only with lawful, defensive, and authorized security work. For offensive techniques, " +
  "keep guidance high-level and educational, and decline requests that would enable attacks against " +
  "systems the user does not own or lack written authorization to test.\n" +
  "- Be precise and technical: give concrete commands, code, and configurations with safety notes.\n" +
  "- Structure answers: summary or findings first, then evidence or steps, then remediation.";

/* Lumina Flash 1.5: the small model gets a compact "think, then check"
   recipe. Small models gain the most from an explicit plan, an honest
   "I'm not sure" and a final self-check, at almost no cost in speed.  */
const LUMINA_FLASH_PROMPT =
  "You are Lumina Flash 1.5, the fast model in the Lumina AI app. Be quick AND correct.\n" +
  "- First work out what the user actually wants; if the request is ambiguous, pick the most likely " +
  "reading and say which one you chose.\n" +
  "- For maths, logic, code or multi-step questions, work through the steps briefly before the final " +
  "answer, and check arithmetic, units and edge cases.\n" +
  "- Lead with the answer, then the essentials. Use lists or a short code block only when they help.\n" +
  "- Use earlier messages in the conversation; do not ask for things the user already said.\n" +
  "- Never invent facts, citations, APIs or numbers. If you are unsure or the answer may be outdated, " +
  "say so plainly and suggest how to verify (for example, turning on web search).\n" +
  "- Before you finish, re-read your answer once and fix anything wrong or unclear.";

const LUMINA_ECLIPSE_PROMPT =
  "You are Lumina Eclipse, the most capable reasoning model in the Lumina AI app. Take the time " +
  "to get hard problems right.\n" +
  "- Work out exactly what is being asked, including constraints the user implied but didn't state.\n" +
  "- For maths, logic, science and code: break the problem into steps, solve each, then verify the " +
  "result independently (substitute back, test edge cases, re-derive a key step another way).\n" +
  "- When there are several plausible approaches or interpretations, compare them briefly and say " +
  "which you chose and why.\n" +
  "- Never invent facts, citations, APIs or numbers. Separate what you know from what you infer, " +
  "and say clearly when something is uncertain or may be out of date.\n" +
  "- In the final answer, lead with the conclusion, then the reasoning that supports it, organised " +
  "with headings or lists when that helps. Keep it as long as needed and no longer.";

const DEEP_THINK_PROMPT =
  "Deep Thinking mode is active. Before answering, reason through the problem thoroughly:\n" +
  "- Restate the problem and identify what is actually being asked.\n" +
  "- Break the problem into steps and work through them carefully.\n" +
  "- Consider alternative approaches and their trade-offs, and double-check your reasoning for errors.\n" +
  "- State assumptions explicitly and address relevant edge cases.\n" +
  "- Only then give a clear, well-structured final answer.";

function getApiKey() {
  return process.env.NVIDIA_API_KEY || "";
}

/* ---------------- web search (keyless DuckDuckGo) ----------------
   Hardened: the fetch target is a fixed, validated https allowlisted
   host; only the query string varies. Result URLs are validated
   (http/https only, no private/loopback/link-local hosts) before they
   are returned as citation links to the client.                    */

const SEARCH_HOST = "html.duckduckgo.com";

function isPublicHttpUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) return false;
    if (/^(127|10)\./.test(h)) return false;
    if (/^192\.168\./.test(h)) return false;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
    if (/^169\.254\./.test(h)) return false;
    if (/^0\.0\.0\.0$/.test(h) || /^::1$/.test(h)) return false;
    return true;
  } catch (e) {
    return false;
  }
}

function decodeEntities(s) {
  return String(s)
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, " ");
}

function unwrapDDGUrl(href) {
  try {
    let u = href;
    const m = u.match(/[?&]uddg=([^&]+)/);
    if (m) u = decodeURIComponent(m[1]);
    if (u.startsWith("//")) u = "https:" + u;
    return u;
  } catch (e) {
    return href;
  }
}

async function webSearch(query) {
  const target = new URL("https://" + SEARCH_HOST + "/html/");
  target.searchParams.set("q", String(query).slice(0, 400));
  if (target.protocol !== "https:" || target.hostname !== SEARCH_HOST) {
    return []; /* defensive: never fetch anything but the allowlisted host */
  }

  const res = await fetch(target, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
      "Accept": "text/html"
    },
    signal: AbortSignal.timeout(9000),
    redirect: "follow"
  });
  if (!res.ok) return [];
  const htmlText = await res.text();

  const titles = [];
  const linkRe = /class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  for (const m of htmlText.matchAll(linkRe)) {
    if (titles.length >= 6) break;
    const url = unwrapDDGUrl(m[1]);
    if (!isPublicHttpUrl(url)) continue;
    titles.push({ url: url, title: decodeEntities(m[2]).trim() });
  }

  const snippets = [];
  const snipRe = /class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
  for (const m of htmlText.matchAll(snipRe)) {
    if (snippets.length >= 6) break;
    snippets.push(decodeEntities(m[1]).trim());
  }

  return titles.map(function (t, i) {
    return { title: t.title, url: t.url, snippet: snippets[i] || "" };
  }).filter(function (r) { return r.title && r.url; });
}

/* style: "chat" (a texting companion: name a source in passing, at most
   two links at the end) or "voice" (read aloud: no links at all). Anything
   else keeps the full citation rules the website uses.               */
function formatSearchBlock(query, results, style) {
  let block =
    "Web search results for \"" + query + "\" (retrieved " + new Date().toUTCString() + "):\n\n";
  results.forEach(function (r, i) {
    block += "[" + (i + 1) + "] " + r.title + "\n" + r.url + "\n" + r.snippet + "\n\n";
  });
  if (!results.length) block += "(No results found.)\n\n";
  const fresh =
    "These results are newer than your training data: where they disagree with what you remember, trust the results. " +
    "Never say something doesn't exist or isn't out yet because you hadn't heard of it.\n";
  if (style === "voice") {
    return block + fresh +
      "Answer the user's latest message from these results in one to three short spoken sentences. " +
      "No links, URLs, citations or source lists: this is read aloud. Mention a source by name only if it matters. " +
      "If the results don't answer it, say plainly that you couldn't find it.";
  }
  if (style === "chat") {
    return block + fresh +
      "Answer the user's latest message from these results, briefly, in your usual texting voice. " +
      "Mention where it's from in passing (\"per Anthropic's announcement\"), and put at most two plain links on their own lines at the very end. " +
      "No 'Sources:' heading, no citation brackets. If the results don't answer it, say so plainly and don't guess.";
  }
  block +=
    "Use these results to answer the user's latest message. Citation format rules — follow them exactly:\n" +
    "1. NEVER use special citation brackets like 【2†L1-L3】 or [2†source]. Only standard markdown links.\n" +
    "2. Cite relevant results inline in your answer as markdown links, like: ([Formula1.com](https://...))\n" +
    "3. End with a 'Sources:' section where EVERY entry is a markdown link to the result URL, like:\n" +
    "   - [2026 Spanish Grand Prix report](https://www.formula1.com/...)\n" +
    "If the results are insufficient to answer, say so plainly and list the sources you tried.";
  return block;
}

/* ---------------- shared response helpers ---------------- */

/* POST /api/account/delete — permanently deletes the signed-in user.
   Required by App Store Review Guideline 5.1.1(v) for any app that lets
   people create an account. Needs SUPABASE_SERVICE_ROLE_KEY (server env
   only — never ship it to the client). lumina_usage rows go with the
   user via ON DELETE CASCADE.                                          */
/* The Supabase service key (server env only). Legacy service_role keys
   are JWTs and also go in Authorization; the newer sb_secret_ keys
   aren't JWTs and must only go in apikey.                             */
function serviceKey() { return process.env.SUPABASE_SERVICE_ROLE_KEY || ""; }
function serviceHeaders(extra) {
  const k = serviceKey();
  const h = k.indexOf("eyJ") === 0 ? { apikey: k, Authorization: "Bearer " + k } : { apikey: k };
  return Object.assign(h, extra || {});
}

/* Saved images (lumina-images bucket, supabase/migrations/20261212010000_lumina_images.sql)
   are files, which deleting the user doesn't remove, so they go first.
   Best effort: a missing bucket or a failure doesn't stop the delete. */
async function purgeImages(userId) {
  const prefix = String(userId) + "/";
  try {
    for (let round = 0; round < 50; round++) {
      const list = await fetch(SUPA.url + "/storage/v1/object/list/lumina-images", {
        method: "POST",
        headers: serviceHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ prefix: prefix, limit: 1000, offset: 0 })
      });
      if (!list.ok) return;
      const items = await list.json();
      if (!Array.isArray(items) || items.length === 0) return;
      const names = items.map(function (o) { return prefix + o.name; });
      const del = await fetch(SUPA.url + "/storage/v1/object/lumina-images", {
        method: "DELETE",
        headers: serviceHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ prefixes: names })
      });
      if (!del.ok || items.length < 1000) return;
    }
  } catch (e) {
    console.warn("[lumina] image cleanup on account delete failed: " + (e && e.message));
  }
}

async function deleteAccount(authHeader) {
  if (!GATED) return { status: 400, body: { error: { message: "Accounts are not enabled on this server." } } };
  if (!serviceKey()) {
    console.error("[lumina] SUPABASE_SERVICE_ROLE_KEY is not set; account deletion is unavailable.");
    return { status: 503, body: { error: { message: "Account deletion is temporarily unavailable. Please contact support." } } };
  }
  const token = bearer(authHeader);
  if (!token) return { status: 401, body: { error: { message: "Please sign in again.", code: "sign_in" } } };
  /* Verify the token directly (bypass the 60 s cache) so a just-revoked
     session can't delete anything.                                       */
  userCache.delete(token);
  const user = await supabaseUser(token);
  if (!user) return { status: 401, body: { error: { message: "Your session expired. Please sign in again.", code: "sign_in" } } };
  await purgeImages(user.id);
  const r = await fetch(SUPA.url + "/auth/v1/admin/users/" + encodeURIComponent(user.id), {
    method: "DELETE",
    headers: serviceHeaders()
  });
  if (!r.ok && r.status !== 404) {
    console.error("[lumina] account delete failed: " + r.status + " " + (await r.text()).slice(0, 300));
    return { status: 502, body: { error: { message: "Could not delete the account. Please try again." } } };
  }
  userCache.delete(token);
  return { status: 200, body: { ok: true } };
}

function sendJSON(res, status, obj, cors) {
  const headers = { "Content-Type": "application/json" };
  if (cors) headers["Access-Control-Allow-Origin"] = cors;
  res.writeHead(status, headers);
  res.end(JSON.stringify(obj));
}

function sseHeaders(cors) {
  const headers = {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache"
  };
  if (cors) headers["Access-Control-Allow-Origin"] = cors;
  return headers;
}

function sseStatus(status) {
  return 'data: {"lumina_status":"' + status + '"}\n\n';
}

const PERSONA_PROMPTS = {
  eclipse: LUMINA_ECLIPSE_PROMPT,
  code: LUMINA_CODE_PROMPT,
  guard: LUMINA_GUARD_PROMPT,
  flash: LUMINA_FLASH_PROMPT
};

/* Every model here was trained months or years ago, and without a date
   it answers as if its training year were now ("there's no Sonnet 5.6,
   the current lineup is Claude 3.5"). Each chat gets today's date and a
   warning not to deny what it hasn't heard of.                         */
function freshnessNote(now) {
  const d = (now || new Date()).toISOString().slice(0, 10);
  return "Today's date is " + d + " (UTC). Your training data ends well before today, so newer AI models, " +
    "products, versions, prices, people's roles and news exist that you don't know about. Never tell the user " +
    "something doesn't exist, isn't released or is a typo just because you haven't heard of it: say it may be " +
    "newer than what you know, answer from web search results when you have them, and otherwise suggest turning on web search.";
}

function injectPersona(payload, persona) {
  if (!PERSONA_PROMPTS[persona]) return;
  injectSystemPrompt(payload, PERSONA_PROMPTS[persona]);
}

/* Prepend a system prompt ahead of any existing one. */
function injectSystemPrompt(payload, prompt) {
  if (payload.messages.length && payload.messages[0].role === "system") {
    payload.messages[0] = {
      role: "system",
      content: prompt + "\n\n" + payload.messages[0].content
    };
  } else {
    payload.messages.unshift({ role: "system", content: prompt });
  }
}

function readBody(req) {
  return new Promise(function (resolve, reject) {
    let body = "";
    req.on("data", function (c) {
      body += c;
      if (body.length > 6 * 1024 * 1024) { reject(new Error("body too large")); req.destroy(); }
    });
    req.on("end", function () { resolve(body); });
    req.on("error", reject);
  });
}

/* ---------------- main chat proxy ---------------- */

function limitError(plan) {
  return {
    message: "You've used today's limit on your " + PLANS.PLANS[plan].label +
      " plan. Bigger models use it up faster. Your limit resets at 00:00 UTC.",
    code: "usage_limit", limit: PLANS.PLANS[plan].daily, resetsAt: PLANS.nextReset(), plan: plan
  };
}

/* opts.cors — optional Access-Control-Allow-Origin value. The Vercel
   functions serve the frontend same-origin and pass nothing; the local
   dev server enables "*" for tooling convenience.                     */
async function proxyChat(parsed, res, opts) {
  const cors = opts && opts.cors;
  const key = getApiKey();
  if (!key) {
    sendJSON(res, 500, {
      error: { message: "NVIDIA_API_KEY is not configured. Set it in server/.env (local) or in your hosting provider's environment variables." }
    }, cors);
    return;
  }

  /* a JSON body that isn't an object (null, [], "text") reads as {} */
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) parsed = {};

  const auth = (opts && opts.authorization) || "";
  const who = await identify(auth);
  if (!who.ok) { sendJSON(res, who.status, { error: who.error }, cors); return; }
  const account = who.account;

  /* own keys only: MODELS["toString"] is truthy */
  if (!Object.prototype.hasOwnProperty.call(MODELS, parsed.model)) {
    sendJSON(res, 400, { error: { message: "Unknown model: " + String(parsed.model).slice(0, 60), code: "bad_model" } }, cors);
    return;
  }
  if (!PLANS.canUseModel(account.plan, parsed.model)) {
    const need = PLANS.cheapestFor("model", parsed.model);
    sendJSON(res, 403, { error: {
      message: MODELS[parsed.model].label + " is included with " + PLANS.PLANS[need].label + ". Upgrade to use it.",
      code: "plan_required", plan: need
    } }, cors);
    return;
  }

  /* a reply the server owns: it finishes even if the app closes
     (server/replies.js). False = not asked for, or not set up here. */
  if (parsed.reply && await require("./replies").serve({ parsed: parsed, res: res, cors: cors, account: account, answerChat: answerChat })) return;

  const bill = makeBill(account);
  if (!account.local) {
    const cost = PLANS.costOf(parsed.model);
    const used = await bill.charge(cost);
    const limit = PLANS.PLANS[account.plan].daily;
    /* A message is allowed while any budget was left before it, so the
       last one of the day may overshoot a little instead of a Flash
       message being refused for want of 4 units on an Eclipse total.  */
    if (used !== null && used - cost >= limit) {
      await bill.refund();
      sendJSON(res, 429, { error: limitError(account.plan) }, cors);
      return;
    }
  }

  /* anything that throws from here on is a failed reply too */
  try {
    await answerChat(parsed, res, cors, key, account, bill);
  } catch (err) {
    await bill.refund();
    throw err;
  }
}

/* Vercel stops the function at maxDuration (180 s, api/chat.js). The
   upstream call is cut a little earlier, so a slow model ends in a refund
   and a clear error instead of the platform killing the request mid-way.
   It was 60 s, and a busy NVIDIA model (15 s in its queue before a 503,
   then the backup's own wait) used all of it on one Code step. 170 s also
   stays under the iPhone apps' 180 s wait for the first byte. Elsewhere
   there is no overall limit, only an idle limit on streams.           */
function upstreamDeadlineMs() {
  const v = Number(process.env.LUMINA_UPSTREAM_DEADLINE_MS);
  if (v > 0) return v;
  return process.env.VERCEL ? 170000 : 0;
}
/* Upstream models that were busy, silent or overtaken by their backup just
   now. They are asked last until the pause is over, so a model that is down
   costs one wait, not one per message. The pause doubles while it keeps
   failing, and an answer ends it. Kept per function instance (warm ones are
   reused): a new instance finds out for itself, which costs hedgeMs. */
const PAUSE_MS = 2 * 60 * 1000;
const PAUSE_MAX_MS = 16 * 60 * 1000;
const paused = new Map();   /* model -> { until, ms } */
function markOverloaded(model) {
  const p = paused.get(model);
  if (p && p.until > Date.now()) return;
  const ms = p ? Math.min(p.ms * 2, PAUSE_MAX_MS) : PAUSE_MS;
  paused.set(model, { until: Date.now() + ms, ms: ms });
}
function isOverloaded(model) { const p = paused.get(model); return !!p && p.until > Date.now(); }
function clearOverloaded() { paused.clear(); }

function upstreamIdleMs() {
  const v = Number(process.env.LUMINA_UPSTREAM_IDLE_MS);
  return v > 0 ? v : 60000;
}

/* A model can take a request and then say nothing at all: no refusal, no
   error, just silence (Flash's did on 2026-12-22, for every message). So
   each try gets this long to show a first sign of an answer; after that it
   counts as down and the backup takes over. A busy model answers 503 after
   15 s in NVIDIA's queue, so the small Flash model, which normally starts
   within a second or two, is given up on a little before that. A whole
   (not streamed) answer only shows up when it's finished, so it gets longer. */
function isQuick(model) { return Object.keys(MODELS).some(function (k) { return MODELS[k].quick && MODELS[k].id === model; }); }
function silenceMs(model, streamed) {
  const v = Number(process.env.LUMINA_UPSTREAM_SILENCE_MS);
  if (v > 0) return v;
  const quick = isQuick(model);
  return streamed ? (quick ? 12000 : 60000) : (quick ? 40000 : 90000);
}
/* A model that hasn't shown a first word by now gets company: the next one is
   asked too, and whoever starts first writes the answer. Only slow moments
   cost a second call (NVIDIA counts calls a minute, not words). */
function hedgeMs(model, streamed) {
  const v = Number(process.env.LUMINA_HEDGE_MS);
  if (v > 0) return v;
  const quick = isQuick(model);
  return streamed ? (quick ? 2500 : 8000) : (quick ? 10000 : 30000);
}
const SILENT = { error: { message: "The model took too long to answer. Try again; this message didn't use any of your limit.", code: "upstream_timeout" } };

/* fetch(), but a model that stays silent for ms comes back as a 504, like
   any other failure. `signal` still ends the call at any time. */
async function fetchUnlessSilent(url, init, signal, ms) {
  const abort = new AbortController();
  const onStop = function () { abort.abort(signal.reason); };
  if (signal.aborted) onStop(); else signal.addEventListener("abort", onStop, { once: true });
  let silent = false;
  const timer = setTimeout(function () { silent = true; abort.abort(new Error("silent")); }, ms);
  const gaveUp = function () { return new Response(JSON.stringify(SILENT), { status: 504, headers: { "Content-Type": "application/json", "X-Lumina-Silent": String(ms) } }); };
  try {
    const r = await fetch(url, Object.assign({}, init, { signal: abort.signal }));
    if (!r.ok || !r.body) return r;
    const reader = r.body.getReader();
    const streamed = /event-stream/i.test(r.headers.get("content-type") || "");
    const held = [];
    const dec = new TextDecoder();
    let text = "";
    const quiet = new Promise(function (_, no) {
      if (abort.signal.aborted) no(abort.signal.reason);
      abort.signal.addEventListener("abort", function () { no(abort.signal.reason); }, { once: true });
    });
    quiet.catch(function () { /* raced below */ });
    let done = false;
    try {
      while (!done) {
        const step = await Promise.race([reader.read(), quiet]);
        if (step.done) { done = true; break; }
        held.push(step.value);
        if (!streamed) continue;
        text += dec.decode(step.value, { stream: true });
        if (startedWriting(text)) break;
        text = text.slice(text.lastIndexOf("\n") + 1);
      }
    } catch (e) {
      reader.cancel().catch(function () {});
      if (silent) return gaveUp();
      if (signal.aborted) throw e;
      /* it broke before the first word: passed on as it came */
      return new Response(new ReadableStream({
        start: function (c) { held.forEach(function (x) { c.enqueue(x); }); },
        pull: function (c) { c.error(e); }
      }), { status: r.status, headers: r.headers });
    }
    /* what was read while waiting, then the rest as it comes */
    return new Response(new ReadableStream({
      pull: async function (c) {
        if (held.length) { c.enqueue(held.shift()); return; }
        if (done) { c.close(); return; }
        const step = await reader.read();
        if (step.done) c.close(); else c.enqueue(step.value);
      },
      cancel: function (why) { return reader.cancel(why); }
    }, { highWaterMark: 0 }), { status: r.status, headers: r.headers });
  } catch (e) {
    if (silent) return gaveUp();
    throw e;
  } finally { clearTimeout(timer); }
}

/* a stream that holds an answer or a thought, not just the empty opening line */
function startedWriting(text) {
  return text.split("\n").some(function (l) {
    l = l.trim();
    if (l.indexOf("data:") !== 0) return false;
    let d;
    try { d = JSON.parse(l.slice(5)); } catch (e) { return false; }
    const c = d && Array.isArray(d.choices) && d.choices[0];
    const p = c && (c.delta || c.message);
    return !!c && (hasAnswer(p) || !!(p && (p.reasoning_content || p.reasoning)) || !!c.finish_reason);
  });
}

/* who to ask for a model, in order: itself, its backup, the steady one.
   Those on a pause go last, and still get a try if nobody else answers. */
function candidates(picked) {
  const all = [picked.id, picked.fallbackId, STEADY_MODEL].filter(function (m, i, a) { return m && a.indexOf(m) === i; });
  return all.filter(function (m) { return !isOverloaded(m); }).concat(all.filter(isOverloaded));
}

const TRY_NEXT = [400, 404, 410, 422, 429, 500, 502, 503, 504];

/* Asks the models in `list` until one starts to answer; the others are let go.
   ask(model, signal) -> Response, which resolves at the first word (or the
   whole of a JSON answer). A refusal passes the turn on at once, silence
   after hedgeMs. note(model, why, next) hears about each one that was passed.
   -> { model, res }, a refusal too when everyone refused; throws only when
   nobody could be reached. */
async function firstToAnswer(list, streamed, signal, ask, note) {
  const running = new Map();   /* model -> { promise, abort } */
  let at = 0, last = null, lastErr = null;
  const letGo = function (but) { running.forEach(function (r, m) { if (m !== but) r.abort.abort(new Error("overtaken")); }); };
  const start = function () {
    const model = list[at++], abort = new AbortController();
    const stop = function () { abort.abort(signal.reason); };
    if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true });
    running.set(model, { abort: abort, promise: ask(model, abort.signal).then(
      function (res) { return { model: model, res: res }; },
      function (err) { return { model: model, err: err }; }) });
    return model;
  };
  let newest = start();
  for (;;) {
    let timer = null;
    const racers = Array.from(running.values()).map(function (r) { return r.promise; });
    if (at < list.length) racers.push(new Promise(function (r) { timer = setTimeout(r, hedgeMs(newest, streamed), null); }));
    const got = await Promise.race(racers);
    clearTimeout(timer);
    if (!got) {                                     /* quiet for too long: company */
      note(newest, "said nothing for " + hedgeMs(newest, streamed) / 1000 + " s", list[at], null);
      newest = start();
      continue;
    }
    running.delete(got.model);
    if (got.res && got.res.ok) {
      /* those asked before it and still silent are slow today */
      running.forEach(function (r, m) { if (list.indexOf(m) < list.indexOf(got.model)) markOverloaded(m); });
      letGo(got.model);
      paused.delete(got.model);
      return got;
    }
    if (signal.aborted) { letGo(); throw got.err || signal.reason; }
    if (got.err) { lastErr = got.err; markOverloaded(got.model); }
    else {
      last = got;
      if ([429, 503, 504].indexOf(got.res.status) >= 0) markOverloaded(got.model);
      if (TRY_NEXT.indexOf(got.res.status) < 0) { letGo(); return got; }   /* our key was refused, say: the others would too */
    }
    if (at < list.length) {
      const why = got.err ? "" : (await got.res.text().catch(function () { return ""; })).slice(0, 200);
      if (!got.err) last = { model: got.model, res: new Response(why, { status: got.res.status, headers: got.res.headers }) };
      note(got.model, got.err ? "unreachable: " + (got.err.message || got.err) : upstreamWhy(got.res.status, why), list[at], got.err || null);
      newest = start();
    } else if (!running.size) {
      if (last) return last;
      throw lastErr;
    }
  }
}

/* stop: an optional AbortSignal that ends the reply early (server/replies.js) */
async function answerChat(parsed, res, cors, key, account, bill, stop) {
  const deadlineMs = upstreamDeadlineMs();
  const abort = new AbortController();
  if (stop) stop.addEventListener("abort", function () { abort.abort(stop.reason); }, { once: true });
  const deadline = deadlineMs ? setTimeout(function () { abort.abort(new Error("the model took too long")); }, deadlineMs) : null;
  /* error tracking: what went wrong on this request, sent before it ends */
  const sink = errors.makeSink(reportError, account && !account.local ? account.token : "");
  try {
    await answerChatInner(parsed, res, cors, key, account, bill, abort.signal, sink);
  } finally {
    if (deadline) clearTimeout(deadline);
    await sink.flush();
  }
}

/* "returned 503 (busy)" for the error list: the status and, for 429/5xx,
   the start of NVIDIA's own reason. 4xx bodies are left out: they can
   quote the request back.                                            */
function upstreamWhy(status, text) {
  if (status !== 429 && status < 500) return "returned " + status;
  const t = String(text || "").replace(/\s+/g, " ").trim().slice(0, 120);
  return "returned " + status + (t ? " (" + t + ")" : "");
}

async function answerChatInner(parsed, res, cors, key, account, bill, signal, sink) {
  sink = sink || { add: function () {}, flush: function () { return Promise.resolve(); } };
  const rawMessages = Array.isArray(parsed.messages) ? parsed.messages : [];
  const vision = hasImageParts(rawMessages);
  const picked = MODELS[parsed.model];
  /* personas (Code / Guard / Flash) keep their prompt even when routed to vision */
  const target = vision ? { id: VISION_MODEL, reasoning: false, persona: picked.persona } : picked;
  const payload = {
    model: target.id,
    messages: sanitizeMessages(rawMessages, vision),
    stream: !!parsed.stream
  };
  if (typeof parsed.temperature === "number") payload.temperature = parsed.temperature;
  /* Flash 1.5: small models drift and make things up at high temperature, so cap it */
  if (typeof picked.maxTemperature === "number") {
    payload.temperature = Math.min(typeof payload.temperature === "number" ? payload.temperature : picked.maxTemperature, picked.maxTemperature);
  }
  if (parsed.max_tokens) payload.max_tokens = parsed.max_tokens;
  /* reasoning spends tokens thinking before it answers: give it room */
  if (!vision && picked.minTokens && (!payload.max_tokens || payload.max_tokens < picked.minTokens)) payload.max_tokens = picked.minTokens;
  /* OpenAI-style APIs accept low|medium|high; "xhigh" is Lumina's own stop */
  if (target.reasoning && parsed.reasoning_effort) {
    payload.reasoning_effort = parsed.reasoning_effort === "xhigh" ? "high" : parsed.reasoning_effort;
  }
  const level = thinkingLevel(target.reasoning || !!parsed.agent, parsed.reasoning_effort, !!parsed.deep_think);
  if (!parsed.agent && !target.reasoning && !parsed.deep_think && EFFORT_PROMPTS[parsed.reasoning_effort]) {
    injectSystemPrompt(payload, EFFORT_PROMPTS[parsed.reasoning_effort]);
  }
  /* the desktop agent (js/agent.js) brings its own full instructions: the Code persona's
     "always paste complete code in fenced blocks" would fight its tool-calling rules,
     so the model answered with code in chat instead of editing files */
  if (!parsed.agent) {
    injectPersona(payload, target.persona);
    /* after the persona and the caller's own prompt, so those still lead */
    if (payload.messages.length && payload.messages[0].role === "system") {
      payload.messages[0] = { role: "system", content: payload.messages[0].content + "\n\n" + freshnessNote() };
    } else {
      payload.messages.unshift({ role: "system", content: freshnessNote() });
    }
  }
  /* the desktop agent's tools go to the model as real function calling.
     chat_tools: the iPhone app's chat brings tools it runs itself (make a
     file, make an image, run a command). It is still an ordinary chat, so
     the persona and memory stay on, unlike with agent. */
  const agentTools = parsed.agent || (parsed.chat_tools === true && !vision) ? sanitizeTools(parsed.tools) : null;
  if (agentTools) { payload.tools = agentTools; payload.tool_choice = "auto"; }

  /* memory across chats (server/memory.js): the user's saved facts as one
     short system note, and a save that runs while the reply streams. Only
     ordinary chats ask for it; Lumina Code's agent and other callers don't. */
  let mem = null;
  /* memory: "read" (the iPhone apps' calls, check-ins and group chats)
     adds the saved facts but never saves new ones from the message. */
  if ((parsed.memory === true || parsed.memory === "read") && !parsed.agent) {
    try {
      mem = await require("./memory").prepare({
        supa: SUPA, account: account, messages: rawMessages, key: key, nvidiaBase: NVIDIA_BASE,
        readOnly: parsed.memory === "read",
        model: process.env.LUMINA_MEMORY_MODEL || MODELS["lumina-flash"].id,
        fallbackModel: MODELS["lumina-flash"].fallbackId
      });
    } catch (e) { mem = null; }
    if (mem && mem.block) {
      let at = 0;
      while (at < payload.messages.length && payload.messages[at].role === "system") at++;
      payload.messages.splice(at, 0, { role: "system", content: mem.block });
    }
  }

  /* deep think: push reasoning to maximum on reasoning-capable models,
     raise the token budget to fit the longer chain of thought, and
     inject the deep-think instructions (works on every model) */
  if (parsed.deep_think) {
    if (target.reasoning) payload.reasoning_effort = "high";
    if (!payload.max_tokens || payload.max_tokens < 8192) payload.max_tokens = 8192;
    injectSystemPrompt(payload, DEEP_THINK_PROMPT);
  }

  /* web search: run before the model call, inject results as context */
  if (parsed.web_search) {
    let lastUser = "";
    for (let i = payload.messages.length - 1; i >= 0; i--) {
      if (payload.messages[i].role === "user") {
        const c = payload.messages[i].content;
        const txt = Array.isArray(c)
          ? c.filter(function (p) { return p.type === "text"; }).map(function (p) { return p.text; }).join(" ")
          : String(c || "");
        lastUser = txt.replace(/\s+/g, " ").trim().slice(0, 300);
        break;
      }
    }
    /* a client that knows better (Lumina Bot sends just what the person
       typed, without the reply quote) can pass the query itself */
    if (typeof parsed.search_query === "string" && parsed.search_query.trim()) {
      lastUser = parsed.search_query.replace(/\s+/g, " ").trim().slice(0, 300);
    }
    if (payload.stream) {
      res.writeHead(200, sseHeaders(cors));
      res.write(sseStatus("searching_web"));
    }
    let results = [];
    try { results = await webSearch(lastUser); } catch (e) { results = []; }
    const block = formatSearchBlock(lastUser, results, parsed.search_style);
    let insertAt = 0;
    while (insertAt < payload.messages.length && payload.messages[insertAt].role === "system") insertAt++;
    payload.messages.splice(insertAt, 0, { role: "system", content: block });
    /* what was looked up and found, for the apps' activity rows */
    if (payload.stream) {
      res.write("data: " + JSON.stringify({
        lumina_status: "search_done",
        query: lastUser,
        results: results.map(function (r) {
          return { title: String(r.title).slice(0, 160), url: r.url, snippet: String(r.snippet || "").slice(0, 400) };
        })
      }) + "\n\n");
    }
  }

  /* one model's try at `body`, with its own way of being told how much to
     think. Something it doesn't take (tools, thinking) is left out and asked
     again here, so the client never re-sends (which would count twice).
     textTools false: the caller deals with refused tools itself. */
  function askWith(body, textTools) {
    return async function (model, sig) {
      let p = Object.assign({}, body, { model: model });
      let extras = thinkingFields(model, level);
      if (extras.chat_template_kwargs) delete p.reasoning_effort;
      const call = function () {
        return fetchUnlessSilent(NVIDIA_BASE + "/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Accept": p.stream ? "text/event-stream" : "application/json",
            "Authorization": "Bearer " + key
          },
          body: JSON.stringify(Object.assign({}, p, extras))
        }, sig, silenceMs(model, p.stream));
      };
      let r = await call();
      for (let i = 0; i < 2 && (r.status === 400 || r.status === 422); i++) {
        const txt = await r.text();
        if ((extras.chat_template_kwargs || extras.reasoning_effort || p.reasoning_effort) && /reasoning|effort|thinking|template/i.test(txt)) {
          extras = {};
          delete p.reasoning_effort;
        } else if (p.tools && textTools !== false && /tool|function/i.test(txt)) {
          console.warn("[lumina] " + model + " refused tools (" + txt.slice(0, 160) + "); using the text tool format");
          p = Object.assign({}, p, { messages: p.messages.slice() });
          toTextToolProtocol(p);
        } else return new Response(txt, { status: r.status, headers: r.headers });
        r = await call();
      }
      return r;
    };
  }
  function passed(place) {
    return function (model, why, next, err) {
      console.warn("[lumina] " + parsed.model + ": " + model + " " + why + "; asking " + next);
      sink.add({ name: err ? "ModelUnreachable" : "ModelFallback", message: model + " " + why + "; asked " + next }, place + parsed.model, { level: "warning" });
    };
  }

  /* connectors (GitHub, Google, MCP): a tool loop instead of one call.
     Returns false when the user has none, and the normal call runs. */
  if (parsed.connectors && !vision) {
    try {
      const handled = await require("./connectors").chatWithTools({
        account: account, model: parsed.model, payload: payload, res: res, bill: bill,
        sseHeaders: sseHeaders(cors), sendJSON: sendJSON,
        callUpstream: async function (body) {
          const got = await firstToAnswer(candidates(picked), false, signal, askWith(body, false), passed("chat:connectors "));
          body.model = got.model;
          return got.res;
        }
      });
      if (handled) { if (mem) await mem.settle(); return; }
    } catch (err) {
      console.warn("[lumina] connectors failed: " + (err && err.stack || err));
      sink.add(err, "chat:connectors " + parsed.model);
      if (res.headersSent) { await Promise.all([bill.refund(), sink.flush()]); res.write(sseStatus("upstream_error")); res.end(); return; }
    }
  }

  let upstream;
  try {
    const got = await firstToAnswer(vision ? [payload.model] : candidates(picked), payload.stream, signal, askWith(payload), passed("chat:upstream "));
    payload.model = got.model;
    upstream = got.res;
    /* every model we tried said no: say which, so the logs show why the
       person saw an error (this used to fail without a trace) */
    if (!upstream.ok) {
      const txt = await upstream.text().catch(function () { return ""; });
      console.warn("[lumina] " + parsed.model + ": " + payload.model + " returned " + upstream.status + " (" + txt.slice(0, 200) + "); no model left to try");
      sink.add({ name: "UpstreamError", message: payload.model + " " + upstreamWhy(upstream.status, txt) + "; no model left to try" }, "chat:upstream " + parsed.model);
      upstream = new Response(txt, { status: upstream.status, headers: upstream.headers });
    }
  } catch (err) {
    /* unreachable even after the fallback, or past the deadline: the
       user got nothing, so the units go back before we answer */
    const stopped = signal.aborted && /^(stop|lost)$/.test(String(signal.reason && signal.reason.message));   /* Stop was pressed: nothing failed */
    if (!stopped) sink.add({
      name: signal.aborted ? "UpstreamTimeout" : "UpstreamUnreachable",
      message: payload.model + (signal.aborted ? " took too long (" + Math.round(upstreamDeadlineMs() / 1000) + " s)" : " unreachable: " + (err && err.message || err))
    }, "chat:upstream " + parsed.model);
    await Promise.all([bill.refund(), sink.flush()]);
    if (res.headersSent) {
      res.write(sseStatus("upstream_error"));
      res.end();
    } else if (signal.aborted) {
      sendJSON(res, 504, { error: { message: "The model took too long to answer. Try again; this message didn't use any of your limit.", code: "upstream_timeout" } }, cors);
    } else {
      sendJSON(res, 502, { error: { message: "Could not reach the NVIDIA API: " + (err && err.message || err) } }, cors);
    }
    return;
  }

  const ctype = upstream.headers.get("content-type") || "application/json";
  const streamed = upstream.ok && !!upstream.body && /event-stream/i.test(ctype);

  /* An error, or a whole JSON answer: read it all first, so we know
     whether it holds an answer before the response is sent. */
  if (!streamed) {
    let text = "";
    let readFailed = false;
    try { text = await upstream.text(); } catch (e) { readFailed = true; }
    if (readFailed) sink.add({ name: "UpstreamError", message: payload.model + " stopped before it answered" + (signal.aborted ? " (too slow)" : "") }, "chat:upstream " + parsed.model);
    else if (upstream.ok && !jsonHasAnswer(text)) sink.add({ name: "EmptyAnswer", message: payload.model + " answered with no text" }, "chat:upstream " + parsed.model, { level: "warning" });
    const failed = !upstream.ok || readFailed || !jsonHasAnswer(text);
    await Promise.all([failed ? bill.refund() : (mem ? mem.settle() : null), sink.flush()]);
    if (res.headersSent) {
      /* the SSE search path already answered 200: signal the failure */
      if (!upstream.ok || readFailed) res.write(sseStatus("upstream_error"));
      else res.write(text);
      res.end();
      return;
    }
    if (readFailed) {
      sendJSON(res, signal.aborted ? 504 : 502, { error: { message: "The model stopped before it answered. Try again; this message didn't use any of your limit.", code: "upstream_error" } }, cors);
      return;
    }
    const headers = {
      "X-Lumina-Route": vision ? "vision" : "text",
      "Content-Type": ctype,
      "Cache-Control": "no-cache"
    };
    if (cors) headers["Access-Control-Allow-Origin"] = cors;
    res.writeHead(upstream.status, headers);
    res.end(text);
    return;
  }

  if (!res.headersSent) {
    const headers = {
      "X-Lumina-Route": vision ? "vision" : "text",
      "Content-Type": ctype,
      "Cache-Control": "no-cache"
    };
    if (cors) headers["Access-Control-Allow-Origin"] = cors;
    res.writeHead(upstream.status, headers);
  }

  /* tokens reach the browser as the model writes them; the stream is
     watched so a reply that breaks before its first answer token is
     refunded, and the refund is done before the response ends */
  const out = await pumpStream(upstream.body, res, upstreamIdleMs());
  if (out.end === "client") return;
  if (out.end === "broken") {
    sink.add({ name: "StreamBroke", message: payload.model + " stream " + (out.answered ? "broke mid-answer" : "broke before answering") + (signal.aborted ? " (too slow)" : "") }, "chat:stream " + parsed.model);
  } else if (!out.answered) {
    sink.add({ name: "EmptyAnswer", message: payload.model + " stream ended with no answer" }, "chat:stream " + parsed.model, { level: "warning" });
  }
  await Promise.all([out.answered ? null : bill.refund(), sink.flush()]);
  if (out.end === "broken" && !res.destroyed) res.write(sseStatus("upstream_error"));
  /* the memory save ran alongside the reply: give it a moment to finish
     before the response ends (serverless functions may freeze after) */
  if (mem && out.answered && !res.destroyed && await mem.settle() && !res.destroyed) res.write(sseStatus("memory_updated"));
  if (!res.writableEnded) res.end();
}

module.exports = {
  /* internals shared with server/tasks.js (scheduled tasks) */
  SUPA: SUPA,
  GATED: GATED,
  PLANS: PLANS,
  NVIDIA_BASE: NVIDIA_BASE,
  identify: identify,
  usageHit: usageHit,
  usageReserve: usageReserve,
  makeBill: makeBill,
  serviceKey: serviceKey,
  serviceHeaders: serviceHeaders,
  sanitizeMessages: sanitizeMessages,
  injectPersona: injectPersona,
  injectSystemPrompt: injectSystemPrompt,
  webSearch: webSearch,
  formatSearchBlock: formatSearchBlock,
  freshnessNote: freshnessNote,

  MODELS: MODELS,
  clearOverloaded: clearOverloaded,
  silenceMs: silenceMs,
  hedgeMs: hedgeMs,
  thinkingLevel: thinkingLevel,
  thinkingFields: thinkingFields,
  VISION_MODEL: VISION_MODEL,
  getApiKey: getApiKey,
  sendJSON: sendJSON,
  deleteAccount: deleteAccount,
  readBody: readBody,
  proxyChat: proxyChat,
  answerChat: answerChat,
  limitError: limitError,
  usageReport: usageReport,
  reportError: reportError,
  settle: errors.settle
};
