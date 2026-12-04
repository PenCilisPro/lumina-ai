/* Lumina AI — Vercel serverless function: GET /api/health
   Public, so it says only that the server is up: no model list, no
   config details. */
"use strict";

const shared = require("../server/shared");

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  shared.sendJSON(res, 200, { ok: true, keyConfigured: !!shared.getApiKey() });
};
