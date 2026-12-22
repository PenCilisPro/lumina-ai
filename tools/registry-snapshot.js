#!/usr/bin/env node
/* Builds assets/registry/ : the marketplace's long list, from the official
   MCP registry (registry.modelcontextprotocol.io, data is CC0).

     node tools/registry-snapshot.js             read the registry again
     node tools/registry-snapshot.js saved.json  use a saved copy (an array
                                                 of the registry's entries)

   Lumina's pages never call the registry; it asks list makers to keep a
   copy and refresh it now and then. Reading it takes about a minute and
   1,000 requests, so don't run this more than once a day.

   The registry checks who owns a name, not what a server does, and it
   allows adult content. So an entry gets in only when:
     - it is active and has a Streamable HTTP address that needs no setup
       (no placeholders, no required keys): Lumina can try to connect
     - its publisher proved they own a domain (not only a GitHub account)
       and the server runs on that same domain, so "run by example.com"
       is true. Free hosting domains anyone can get don't count
     - that domain lists at most 5 servers (the rest are mass-made)
     - it has a title and a real description, with no adult or gambling words
     - Lumina's own list (server/connectors.js) doesn't have it already
   Nothing here connects to the servers, so whether one works is unknown.  */
"use strict";
const fs = require("fs");
const path = require("path");
const { CATALOG } = require("../server/connectors");

const OUT = path.join(__dirname, "..", "assets", "registry");
const API = "https://registry.modelcontextprotocol.io/v0.1/servers?limit=100&version=latest";
const PARTS = 16;
const MAX_PER_DOMAIN = 5;
/* only let in apps they have approved, so Connect would always fail */
const CLOSED = ["mcp.figma.com", "mcp.gamma.app", "mcp.strava.com", "mcp.render.com"];
/* domains where anyone can get a name in a minute: they prove nothing */
const SHARED = new RegExp("(^|\\.)(" + [
  "workers.dev", "pages.dev", "vercel.app", "netlify.app", "onrender.com", "railway.app", "fly.dev", "herokuapp.com", "replit.app", "repl.co",
  "lovable.app", "web.app", "firebaseapp.com", "run.app", "supabase.co", "github.io", "gitlab.io", "glitch.me", "surge.sh", "deno.dev", "deno.net",
  "azurewebsites.net", "cloudfront.net", "amazonaws.com", "on.aws", "convex.site", "convex.cloud", "modal.run", "hf.space", "ngrok.io", "ngrok.app",
  "ngrok-free.app", "ngrok-free.dev", "trycloudflare.com", "lhr.life", "base44.app", "bubbleapps.io", "webflow.io", "wixsite.com", "framer.app",
  "framer.website", "smithery.ai", "mcpize.run", "mcp.ai", "val.run", "koyeb.app", "code.run", "zeabur.app", "sevalla.app", "leapcell.dev",
  "leapcell.app", "bolt.host", "v0.build", "emergent.host", "emergentagent.com", "manus.space", "chatgpt.site", "duckdns.org", "azurecontainerapps.io",
  "ondigitalocean.app", "apify.actor", "blogspot.com", "wordpress.com", "myshopify.com", "sslip.io", "nip.io", "ts.net"
].map(function (d) { return d.replace(/\./g, "\\."); }).join("|") + ")$", "i");
const ADULT = /\b(porn\w*|xxx|nsfw|escorts?|onlyfans|hentai|erotic\w*|camgirls?|sex(ual|y)?|casinos?|bet(s|ting)?|sportsbooks?|sweepstakes|gambl\w*|poker|roulette|slot machines?|wager\w*|lotter(y|ies))\b/i;

const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

/* the list is in name order, so six readers start at six places in it */
async function readAll() {
  const starts = ["", "com.m", "io.github.a", "io.github.g", "io.github.m", "io.github.s", ""];
  const all = new Map();
  await Promise.all(starts.slice(0, -1).map(async function (start, i) {
    const end = starts[i + 1];
    let cursor = start ? start + ":0" : "";
    for (;;) {
      let j = null;
      for (let k = 0; k < 5 && !j; k++) {
        try {
          const r = await fetch(API + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""), { signal: AbortSignal.timeout(30000) });
          if (r.ok) j = await r.json();
        } catch (e) { /* try again */ }
        if (!j) await sleep(1000 * (k + 1));
      }
      if (!j) throw new Error("The registry stopped answering at " + (cursor || "the start") + ".");
      (j.servers || []).forEach(function (x) { all.set(x.server.name, x); });
      cursor = (j.metadata && j.metadata.nextCursor) || "";
      if (!cursor || (end && cursor > end)) return;
    }
  }));
  return Array.from(all.values());
}

/* plain text, one line, no control or direction-changing characters */
function clean(s, max) {
  s = String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, " ").replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1).trim() + "…" : s;
}
const same = function (u) { return u.replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase(); };

/* registry entries -> { rows: [[domain, title, description, url]], why: counts } */
function pick(entries) {
  const why = {};
  const no = function (k) { why[k] = (why[k] || 0) + 1; };
  const mine = new Set(CATALOG.map(function (c) { return same(c.url); }));
  const seen = new Set(), perDomain = {}, kept = [];
  entries.forEach(function (x) {
    const s = x.server || {};
    const meta = (x._meta || {})["io.modelcontextprotocol.registry/official"] || {};
    if (meta.status !== "active") return no("not active");
    const remote = (s.remotes || []).filter(function (r) { return r.type === "streamable-http"; })[0];
    if (!remote) return no("runs only on your own computer, or old connection type");
    let u;
    try { u = new URL(remote.url); } catch (e) { return no("needs setup"); }
    if (u.protocol !== "https:" || u.username || u.password || u.port || /[{}]/.test(remote.url) || remote.variables ||
      (remote.headers || []).some(function (h) { return h.isRequired; })) return no("needs setup");
    const ns = String(s.name || "").split("/")[0].toLowerCase();
    const domain = ns.split(".").reverse().join(".");
    const host = u.hostname.toLowerCase();
    if (/^(io|com)\.git(hub|lab)\./.test(ns) || !/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(domain) || (host !== domain && !host.endsWith("." + domain)) || SHARED.test(domain)) return no("publisher didn't prove they run it");
    if (CLOSED.indexOf(host) >= 0) return no("only lets in approved apps");
    if (mine.has(same(remote.url))) return no("already in Lumina's list");
    if (seen.has(same(remote.url))) return no("same address twice");
    const title = clean(s.title, 60), desc = clean(s.description, 110);
    if (!title || desc.length < 25) return no("no title or description");
    if (ADULT.test(title + " " + desc + " " + domain.replace(/[.-]/g, " "))) return no("adult or gambling");
    seen.add(same(remote.url));
    const site = domain.split(".").slice(/\.(com?|org|net|gov|ac|edu)\.[a-z]{2}$/.test(domain) ? -3 : -2).join(".");
    perDomain[site] = (perDomain[site] || 0) + 1;
    kept.push({ site: site, row: [domain.replace(/^www\./, ""), title, desc, remote.url], at: meta.updatedAt || meta.publishedAt || "" });
  });
  const rows = kept.filter(function (k) { const ok = perDomain[k.site] <= MAX_PER_DOMAIN; if (!ok) no("mass-made"); return ok; })
    .sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : a.row[0] < b.row[0] ? -1 : 1; })
    .map(function (k) { return k.row; });
  return { rows: rows, why: why };
}

module.exports = { pick: pick, clean: clean };

if (require.main === module) (async function () {
  const saved = process.argv[2];
  const entries = saved ? JSON.parse(fs.readFileSync(saved, "utf8")) : await readAll();
  const day = (saved ? fs.statSync(saved).mtime : new Date()).toISOString().slice(0, 10);
  const r = pick(entries);
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const size = Math.ceil(r.rows.length / PARTS);
  for (let i = 0; i < PARTS; i++) {
    fs.writeFileSync(path.join(OUT, "part-" + i + ".json"), "[\n" + r.rows.slice(i * size, (i + 1) * size).map(function (x) { return JSON.stringify(x); }).join(",\n") + "\n]\n");
  }
  fs.writeFileSync(path.join(OUT, "index.json"), JSON.stringify({ source: "https://registry.modelcontextprotocol.io", read: day, listed: entries.length, count: r.rows.length, parts: PARTS }) + "\n");
  console.log(entries.length + " in the registry, " + r.rows.length + " kept, " + PARTS + " files");
  console.log(r.why);
})().catch(function (e) { console.error(e.message); process.exit(1); });
