/* Lumina AI — Vercel serverless function: /api/connectors
   GitHub, Google Workspace and MCP connections (server/connectors.js). */
"use strict";

const shared = require("../../server/shared");
const connectors = require("../../server/connectors");

module.exports = async function handler(req, res) {
  try {
    let body = {};
    if (req.method === "POST" || req.method === "PATCH") {
      try { body = JSON.parse((await shared.readBody(req)) || "{}"); }
      catch (e) { shared.sendJSON(res, 400, { error: { message: "Invalid JSON body" } }); return; }
    }
    const query = new URL(req.url, "http://localhost").searchParams;
    const r = await connectors.api(req.method, query, body, req.headers.authorization, req.headers);
    res.setHeader("Cache-Control", "no-store");
    shared.sendJSON(res, r.status, r.body);
  } catch (err) {
    await shared.settle(shared.reportError(err, "api/connectors"));
    shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } });
  }
};

module.exports.config = { api: { bodyParser: false } };
