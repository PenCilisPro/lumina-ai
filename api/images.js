/* Lumina AI — Vercel serverless function: POST /api/images
   Shares its logic with server/images.js (used by the local dev server). */
"use strict";

const shared = require("../server/shared");
const images = require("../server/images");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    shared.sendJSON(res, 404, { error: { message: "Use POST /api/images" } });
    return;
  }
  try {
    const raw = await shared.readBody(req);
    let body;
    try { body = JSON.parse(raw || "{}"); }
    catch (e) {
      shared.sendJSON(res, 400, { error: { message: "Invalid JSON body" } });
      return;
    }
    const r = await images.generate(body, req.headers.authorization);
    shared.sendJSON(res, r.status, r.body);
  } catch (err) {
    await shared.settle(shared.reportError(err, "api/images"));
    shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } });
  }
};

module.exports.config = { api: { bodyParser: false } };
module.exports.maxDuration = 60;
