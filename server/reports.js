/* Lumina AI — reported replies (server side).

     POST /api/report   signed-in user, Authorization: Bearer <supabase token>
       body: { reason: "harmful" | "wrong" | "inappropriate" | "other",
               message: "<the reported reply>", note?, model?, companion?,
               app?: "bot", context?: [{ role, text }] }
       -> 200 { ok: true } | 400 | 401 | 503 (table not set up)

   The row goes into public.lumina_reports with the caller's own token,
   so row-level security ties it to them (see
   supabase/migrations/*_lumina_reports.sql). Nobody but the service key
   can read reports back.                                               */
"use strict";

const shared = require("./shared");

const REASONS = ["harmful", "wrong", "inappropriate", "other"];
const APPS = ["bot", "web", "ios", "desktop", "cli"];

function fail(status, message, code) {
  const error = { message: message };
  if (code) error.code = code;
  return { status: status, body: { error: error } };
}

function text(v, max) {
  if (typeof v !== "string") return "";
  return v.replace(/\u0000/g, "").trim().slice(0, max);
}

/* -> { status, body } */
async function reportApi(method, body, authHeader) {
  if (method !== "POST") return fail(404, "Use POST");
  if (!shared.GATED) return fail(400, "Reports need accounts (Supabase) to be set up on this server.");
  const who = await shared.identify(authHeader);
  if (!who.ok) return { status: who.status, body: { error: who.error } };

  body = body && typeof body === "object" ? body : {};
  const reason = text(body.reason, 20);
  if (REASONS.indexOf(reason) < 0) return fail(400, "Pick a reason: " + REASONS.join(", ") + ".");
  const message = text(body.message, 8000);
  if (!message) return fail(400, "Say which reply you're reporting.");
  const app = APPS.indexOf(body.app) >= 0 ? body.app : "bot";
  const context = (Array.isArray(body.context) ? body.context : []).slice(-6).map(function (m) {
    return {
      role: m && m.role === "assistant" ? "assistant" : "user",
      text: text(m && m.text, 2000)
    };
  }).filter(function (m) { return m.text; });

  const row = {
    user_id: who.account.id,
    app: app,
    reason: reason,
    note: text(body.note, 1000) || null,
    model: text(body.model, 80) || null,
    companion: text(body.companion, 80) || null,
    message: message,
    context: context
  };

  let r;
  try {
    r = await fetch(shared.SUPA.url + "/rest/v1/lumina_reports", {
      method: "POST",
      headers: {
        apikey: shared.SUPA.anon,
        Authorization: "Bearer " + who.account.token,
        "Content-Type": "application/json",
        Prefer: "return=minimal"
      },
      body: JSON.stringify(row)
    });
  } catch (e) {
    return fail(502, "Couldn't send the report. Please try again.");
  }
  if (r.ok) return { status: 200, body: { ok: true } };
  const detail = (await r.text()).slice(0, 300);
  /* PostgREST: 404 / PGRST205 when the table doesn't exist yet. */
  if (r.status === 404 || /PGRST205|does not exist/.test(detail)) {
    console.error("[lumina] lumina_reports is missing: run supabase/migrations/20261211020000_lumina_reports.sql");
    return fail(503, "Reports aren't set up on this server yet.", "reports_off");
  }
  console.error("[lumina] report insert failed: " + r.status + " " + detail);
  return fail(502, "Couldn't send the report. Please try again.");
}

module.exports = { reportApi: reportApi, REASONS: REASONS };
