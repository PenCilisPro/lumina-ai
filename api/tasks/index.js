/* Lumina AI — Vercel serverless function: /api/tasks
   The signed-in user's scheduled tasks (server/tasks.js tasksApi).     */
"use strict";

const shared = require("../../server/shared");
const tasks = require("../../server/tasks");

module.exports = async function handler(req, res) {
  try {
    const url = new URL(req.url, "http://x");
    let body = {};
    if (req.method === "POST" || req.method === "PATCH") {
      try { body = JSON.parse((await shared.readBody(req)) || "{}"); }
      catch (e) { shared.sendJSON(res, 400, { error: { message: "Invalid JSON body" } }); return; }
    }
    const r = await tasks.tasksApi(req.method, url.searchParams, body, req.headers.authorization);
    res.setHeader("Cache-Control", "no-store");
    shared.sendJSON(res, r.status, r.body);
  } catch (err) {
    await shared.settle(shared.reportError(err, "api/tasks"));
    shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } });
  }
};

module.exports.config = { api: { bodyParser: false } };
