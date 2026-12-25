/* Lumina AI — Vercel serverless function: GET /api/usage
   The signed-in user's plan and today's message count (server/shared.js).

   Also answers GET /api/health (vercel.json rewrites it here), because a
   Hobby deployment may have only 12 functions. Health is public, so it says
   only that the server is up: no model list, no config details. */
"use strict";

const shared = require("../server/shared");

module.exports = async function handler(req, res) {
  const u = new URL(req.url, "http://local");
  if (u.pathname === "/api/health" || u.searchParams.has("health")) {
    res.setHeader("Cache-Control", "no-store");
    shared.sendJSON(res, 200, { ok: true, keyConfigured: !!shared.getApiKey() });
    return;
  }
  if (u.searchParams.has("probe")) { shared.sendJSON(res, 200, await require("../server/hear-probe")(u.searchParams)); return; }
  if (req.method !== "GET") {
    shared.sendJSON(res, 404, { error: { message: "Use GET /api/usage" } });
    return;
  }
  try {
    const r = await shared.usageReport(req.headers.authorization);
    res.setHeader("Cache-Control", "no-store");
    shared.sendJSON(res, r.status, r.body);
  } catch (err) {
    await shared.settle(shared.reportError(err, "api/usage"));
    shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } });
  }
};
