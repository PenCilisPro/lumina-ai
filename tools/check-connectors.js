#!/usr/bin/env node
/* Checks that every service in the marketplace still answers, the way
   Lumina itself would connect (server/connectors.js):

     node tools/check-connectors.js            all of them
     node tools/check-connectors.js linear     only these ids

   For each one: does it speak MCP without a sign-in (then our list must say
   open: true, or it must publish a sign-in we can ask for), or ask for one, and
   if it asks, does it publish a sign-in Lumina can use? Nothing is signed
   in to, and no app is registered with anyone. Exits 1 if something in
   the list can't be used. Needs open network access.                    */
"use strict";
const { CATALOG } = require("../server/connectors");

const only = process.argv.slice(2);
const HEAD = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" };
const INIT = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Lumina link check", version: "1" } } });

async function getJSON(url) {
  try {
    const r = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
    return r.ok ? await r.json() : null;
  } catch (e) { return null; }
}
function wellKnown(base, name) {
  const u = new URL(base), p = u.pathname.replace(/\/+$/, "");
  return (p ? [u.origin + "/.well-known/" + name + p] : []).concat(u.origin + "/.well-known/" + name);
}
async function first(urls) { for (const u of urls) { const j = await getJSON(u); if (j) return j; } return null; }

/* -> { ok, how } */
async function check(c) {
  let r;
  if (c.google) {
    /* Lumina's own tools on a Google API: is it there, asking for a sign-in? */
    try { r = await fetch(c.url + "v1/courses", { signal: AbortSignal.timeout(15000) }); }
    catch (e) { return { ok: false, how: "no answer (" + e.name + ")" }; }
    return { ok: r.status === 401 || r.status === 403, how: "Google API, answered " + r.status };
  }
  try { r = await fetch(c.url, { method: "POST", headers: HEAD, body: INIT, redirect: "error", signal: AbortSignal.timeout(15000) }); }
  catch (e) { return { ok: false, how: "no answer (" + ((e.cause && e.cause.code) || e.name) + ")" }; }
  if (r.ok) {
    const t = await r.text();
    if (!/"protocolVersion"/.test(t)) return { ok: false, how: "answers, but not as an MCP server" };
    if (c.open) return { ok: true, how: "open" };
    /* it let us in, though our list says you sign in: is there a sign-in? */
    const p = await first(wellKnown(c.url, "oauth-protected-resource"));
    if (!p || !p.authorization_servers || !p.authorization_servers.length) return { ok: false, how: "open, with no sign-in: mark it open: true" };
    const s = await signIn(c, p);
    return { ok: s.ok, how: "open until you use a tool, then " + s.how };
  }
  if (r.status !== 401) return { ok: false, how: "answered " + r.status };
  const hint = /resource_metadata="([^"]+)"/i.exec(r.headers.get("www-authenticate") || "");
  const prm = await first((hint ? [hint[1]] : []).concat(wellKnown(c.url, "oauth-protected-resource")));
  return signIn(c, prm);
}

async function signIn(c, prm) {
  const issuer = (prm && prm.authorization_servers && prm.authorization_servers[0]) || new URL(c.url).origin;
  const as = await first(wellKnown(issuer, "oauth-authorization-server").concat(wellKnown(issuer, "openid-configuration")));
  if (!as) return { ok: !!c.app, how: "asks for a sign-in, but doesn't say where" };
  if (as.client_id_metadata_document_supported) return { ok: true, how: "sign-in" };
  if (as.registration_endpoint) return { ok: true, how: "sign-in (registers)" };
  return { ok: !!c.app, how: "sign-in needs your own app" + (c.app ? "" : ": mark it app: true") };
}

(async function () {
  const list = CATALOG.filter(function (c) { return !only.length || only.indexOf(c.id) >= 0; });
  const out = [];
  let next = 0;
  await Promise.all(Array.from({ length: 12 }, async function () {
    while (next < list.length) {
      const c = list[next++];
      const r = await check(c);
      if (r.ok && c.open && r.how !== "open") { r.ok = false; r.how += ", but the list says no sign-in"; }
      out.push(Object.assign({ id: c.id }, r));
    }
  }));
  out.sort(function (a, b) { return a.ok - b.ok || a.id.localeCompare(b.id); });
  out.forEach(function (x) { console.log((x.ok ? "ok    " : "FAIL  ") + x.id.padEnd(18) + x.how); });
  const bad = out.filter(function (x) { return !x.ok; }).length;
  console.log("\n" + (out.length - bad) + " of " + out.length + " can be used");
  process.exit(bad ? 1 : 0);
})();
