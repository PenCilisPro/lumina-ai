/* Lumina AI — Vercel serverless function: /api/speak
   Natural voices for the website and the iPhone apps (server/speak.js). */
"use strict";

const shared = require("../server/shared");
const voices = require("../server/speak");

module.exports = async function handler(req, res) {
  try {
    res.setHeader("Cache-Control", "no-store");
    const r = await voices.speakApi(req.method, req.method === "POST" ? await shared.readBody(req) : "", req.headers.authorization, req.url);
    if (r.audio) {
      res.statusCode = 200;
      res.setHeader("Content-Type", "audio/wav");
      res.end(r.audio);
      return;
    }
    shared.sendJSON(res, r.status, r.body);
  } catch (err) {
    await shared.settle(shared.reportError(err, "api/speak"));
    shared.sendJSON(res, 500, { error: { message: "Couldn't make the voice." } });
  }
};

module.exports.config = { api: { bodyParser: false } };
