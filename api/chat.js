/* Lumina AI — Vercel serverless function: POST /api/chat
   Shares its logic with server/shared.js (used by the local dev server). */
"use strict";

const shared = require("../server/shared");

module.exports = async function handler(req, res) {
  /* No CORS: the website calls this same-origin, the desktop app through
     its own main process and the iPhone app natively, so other websites'
     scripts get nothing here. */
  if (req.method !== "POST") {
    shared.sendJSON(res, 404, { error: { message: "Use POST /api/chat" } });
    return;
  }

  try {
    const raw = await shared.readBody(req);
    let parsed;
    try { parsed = JSON.parse(raw || "{}"); }
    catch (e) {
      shared.sendJSON(res, 400, { error: { message: "Invalid JSON body" } });
      return;
    }
    await shared.proxyChat(parsed, res, { authorization: req.headers.authorization });
  } catch (err) {
    await shared.settle(shared.reportError(err, "api/chat"));
    try { shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } }); } catch (e) { /* headers sent */ }
  }
};

module.exports.config = { api: { bodyParser: false } };
module.exports.maxDuration = 180;
