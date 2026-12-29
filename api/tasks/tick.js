/* Lumina AI — Vercel serverless function: POST /api/tasks/tick
   Called every minute by Supabase pg_cron (see supabase/migrations/
   *_lumina_tasks.sql) to run the scheduled tasks that are due.         */
"use strict";

const shared = require("../../server/shared");
const tasks = require("../../server/tasks");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    shared.sendJSON(res, 404, { error: { message: "Use POST /api/tasks/tick" } });
    return;
  }
  try {
    const r = await tasks.tick(req.headers);
    res.setHeader("Cache-Control", "no-store");
    shared.sendJSON(res, r.status, r.body);
  } catch (err) {
    await shared.settle(shared.reportError(err, "api/tasks/tick"));
    shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } });
  }
};

module.exports.config = { api: { bodyParser: false } };
module.exports.maxDuration = 180;   /* a reply carried on by server/replies.js can take that long */
