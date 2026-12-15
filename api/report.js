/* Lumina AI — Vercel serverless function: /api/report
   Reported replies (server/reports.js).                                */
"use strict";

const shared = require("../server/shared");
const reports = require("../server/reports");

module.exports = async function handler(req, res) {
  try {
    let body = {};
    if (req.method === "POST") {
      try { body = JSON.parse((await shared.readBody(req)) || "{}"); }
      catch (e) { shared.sendJSON(res, 400, { error: { message: "Invalid JSON body" } }); return; }
    }
    const r = await reports.reportApi(req.method, body, req.headers.authorization);
    res.setHeader("Cache-Control", "no-store");
    shared.sendJSON(res, r.status, r.body);
  } catch (err) {
    await shared.settle(shared.reportError(err, "api/report"));
    shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } });
  }
};

module.exports.config = { api: { bodyParser: false } };
