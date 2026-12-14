/* Lumina AI — Vercel serverless function: GET /api/usage
   The signed-in user's plan and today's message count (server/shared.js). */
"use strict";

const shared = require("../server/shared");

module.exports = async function handler(req, res) {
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
