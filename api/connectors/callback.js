/* Lumina AI — Vercel serverless function: GET /api/connectors/callback
   Every connector sign-in (GitHub, Google, MCP) lands here (server/connectors.js). */
"use strict";

const shared = require("../../server/shared");
const connectors = require("../../server/connectors");

module.exports = async function handler(req, res) {
  let r;
  try {
    r = await connectors.callback(new URL(req.url, "http://localhost").searchParams, req.headers);
  } catch (err) {
    await shared.settle(shared.reportError(err, "api/connectors/callback"));
    r = { status: 500, html: "<!DOCTYPE html><p>Something went wrong. Try again from Settings → Connectors.</p>" };
  }
  res.writeHead(r.status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  res.end(r.html);
};
