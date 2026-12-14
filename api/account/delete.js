/* Lumina AI — Vercel serverless function: POST /api/account/delete
   Permanently deletes the signed-in user (server/shared.js deleteAccount).
   Needs the SUPABASE_SERVICE_ROLE_KEY env var in Vercel.               */
"use strict";

const shared = require("../../server/shared");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    shared.sendJSON(res, 404, { error: { message: "Use POST /api/account/delete" } });
    return;
  }
  try {
    const r = await shared.deleteAccount(req.headers.authorization);
    res.setHeader("Cache-Control", "no-store");
    shared.sendJSON(res, r.status, r.body);
  } catch (err) {
    await shared.settle(shared.reportError(err, "api/account/delete"));
    shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } });
  }
};
