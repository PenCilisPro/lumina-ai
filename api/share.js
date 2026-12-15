/* Lumina AI — Vercel serverless function: /api/share and /s/<id>
   Share links for chats (server/shares.js). vercel.json rewrites
   /s/<id> here as /api/share?view=<id>.                                 */
"use strict";

const shared = require("../server/shared");
const shares = require("../server/shares");

module.exports = async function handler(req, res) {
  try {
    const u = new URL(req.url, "http://local");
    const view = u.searchParams.get("view");
    if (view !== null && (req.method === "GET" || req.method === "HEAD")) {
      await shares.sharePage(view, res, req.headers);
      return;
    }
    let body = {};
    if (req.method === "POST") {
      try { body = JSON.parse((await shared.readBody(req)) || "{}"); }
      catch (e) { shared.sendJSON(res, 400, { error: { message: "Invalid JSON body" } }); return; }
    }
    const query = { id: u.searchParams.get("id") || "" };
    const r = await shares.shareApi(req.method, query, body, req.headers.authorization, req.headers);
    res.setHeader("Cache-Control", "no-store");
    shared.sendJSON(res, r.status, r.body);
  } catch (err) {
    await shared.settle(shared.reportError(err, "api/share"));
    shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } });
  }
};

module.exports.config = { api: { bodyParser: false } };
