/* Lumina AI — Vercel serverless function: /api/push
   Web Push subscriptions for scheduled-task notifications
   (server/tasks.js pushApi).                                           */
"use strict";

const shared = require("../server/shared");
const tasks = require("../server/tasks");

module.exports = async function handler(req, res) {
  try {
    let body = {};
    if (req.method === "POST" || req.method === "DELETE") {
      try { body = JSON.parse((await shared.readBody(req)) || "{}"); }
      catch (e) { shared.sendJSON(res, 400, { error: { message: "Invalid JSON body" } }); return; }
    }
    const r = await tasks.pushApi(req.method, body, req.headers.authorization);
    res.setHeader("Cache-Control", "no-store");
    shared.sendJSON(res, r.status, r.body);
  } catch (err) {
    await shared.settle(shared.reportError(err, "api/push"));
    shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } });
  }
};

module.exports.config = { api: { bodyParser: false } };
