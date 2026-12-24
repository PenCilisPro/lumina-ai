/* Lumina AI — share links for chats (server side).

     GET    /api/share            signed in: { available, shares: [{ id, url, title, conversationId, messageCount, createdAt }] }
                                  available = false until the lumina_shares
                                  migration is run; the app hides Share then.
     POST   /api/share            signed in, body { conversationId, title, model, messages }
                                  -> 200 { id, url } | 400 | 401 | 429 | 503
     DELETE /api/share?id=<id>    signed in, turns one of your links off -> 200 { ok, removed }
     GET    /s/<id>               anyone: the shared chat as a read-only page
                                  (Vercel rewrites it to /api/share?view=<id>)

   A share is a snapshot: the messages are copied when the owner presses
   Share and never change after. Only the text of user and assistant turns
   is kept; photos, files, reasoning, connector/tool details and error
   messages are dropped here, before anything is stored.

   Owner calls run with the owner's own Supabase token, so row-level
   security (supabase/migrations/*_lumina_shares.sql) keeps everyone to
   their own links. The public page reads one share through the
   lumina_share_get(id) SQL function with the anon key; the table itself
   can't be listed by anyone else.                                       */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");
const shared = require("./shared");

const ID_RE = /^[A-Za-z0-9_-]{22,64}$/;
const MAX_MESSAGES = 400;
const MAX_MESSAGE_CHARS = 60000;
const MAX_TOTAL_CHARS = 900000;

function fail(status, message, code) {
  const error = { message: message };
  if (code) error.code = code;
  return { status: status, body: { error: error } };
}

function isMissing(status, detail) {
  return status === 404 || /PGRST20[25]|42P01|42883|does not exist|schema cache/.test(detail || "");
}

function text(v, max) {
  if (typeof v !== "string") return "";
  return v.replace(/\u0000/g, "").trim().slice(0, max);
}

/* ---------------- cleaning a chat before it is stored ---------------- */

/* Inline pictures (data: URLs) are photos from the device or generated
   images; they stay out of the link. Remote https pictures the reply
   itself linked to are kept, as in the chat. */
function stripInlineImages(s) {
  return s
    .replace(/!\[([^\]]*)\]\(\s*data:[^)]*\)/gi, function (m, alt) { return alt ? "*(picture: " + alt.slice(0, 80) + ")*" : "*(picture)*"; })
    .replace(/data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]{200,}/gi, "*(file left out)*");
}

/* -> { messages, count } or { error } */
function cleanMessages(list) {
  if (!Array.isArray(list)) return { error: "Nothing to share." };
  const out = [];
  let total = 0;
  for (const m of list.slice(-MAX_MESSAGES)) {
    if (!m || typeof m !== "object") continue;
    const role = m.role === "user" ? "user" : m.role === "assistant" ? "assistant" : null;
    if (!role) continue;
    let content = typeof m.content === "string" ? stripInlineImages(m.content.replace(/\u0000/g, "")) : "";
    content = content.trim().slice(0, MAX_MESSAGE_CHARS);
    const files = Array.isArray(m.attachments) ? m.attachments.length : 0;
    if (!content && !files) continue;
    if (role === "assistant" && m.error && !content) continue; /* a failed reply */
    const row = { role: role, content: content };
    if (files) row.files = Math.min(files, 50);  /* only how many, never names */
    total += content.length;
    if (total > MAX_TOTAL_CHARS) return { error: "This chat is too long to share. Try a shorter one." };
    out.push(row);
  }
  if (!out.length) return { error: "This chat has no messages to share yet." };
  if (!out.some(function (m) { return m.role === "assistant"; })) return { error: "Share a chat once Lumina has replied." };
  return { messages: out, count: out.length };
}

/* ---------------- the public address ---------------- */

/* LUMINA_PUBLIC_URL (e.g. https://lumina.example.com) wins; otherwise
   the host the request came in on. The desktop app forwards /api/* to the
   hosted site, so its links point at the website too. */
function publicOrigin(headers) {
  const env = String(process.env.LUMINA_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (/^https?:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(env)) return env;
  headers = headers || {};
  const host = String(headers["x-forwarded-host"] || headers.host || "").split(",")[0].trim();
  if (!/^[A-Za-z0-9.-]+(:\d+)?$/.test(host)) return "";
  let proto = String(headers["x-forwarded-proto"] || "").split(",")[0].trim();
  if (proto !== "http" && proto !== "https") proto = /^(localhost|127\.|\[?::1)/.test(host) ? "http" : "https";
  return proto + "://" + host;
}

/* ---------------- Supabase calls ---------------- */

async function rest(method, query, token, body, prefer) {
  const headers = {
    apikey: shared.SUPA.anon,
    Authorization: "Bearer " + (token || shared.SUPA.anon),
    "Content-Type": "application/json"
  };
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(shared.SUPA.url + "/rest/v1/" + query, {
    method: method,
    headers: headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const detail = await r.text();
  return { ok: r.ok, status: r.status, detail: detail };
}

/* ---------------- owner API ---------------- */

/* -> { status, body } */
async function shareApi(method, query, body, authHeader, headers) {
  if (!shared.GATED) return fail(400, "Share links need accounts (Supabase) to be set up on this server.");
  const who = await shared.identify(authHeader);
  if (!who.ok) return { status: who.status, body: { error: who.error } };
  if (who.account.local) return fail(400, "Share links need accounts (Supabase) to be set up on this server.");
  const token = who.account.token;
  const origin = publicOrigin(headers);
  const urlFor = function (id) { return origin + "/s/" + id; };
  query = query || {};

  if (method === "GET") {
    let r;
    try {
      r = await rest("GET", "lumina_shares?select=id,conversation_id,title,message_count,created_at&order=created_at.desc&limit=500", token);
    } catch (e) { return fail(502, "Couldn't load your shared links. Please try again."); }
    if (!r.ok) {
      if (isMissing(r.status, r.detail)) return { status: 200, body: { available: false, shares: [] } };
      return fail(502, "Couldn't load your shared links. Please try again.");
    }
    const rows = JSON.parse(r.detail || "[]");
    return {
      status: 200,
      body: {
        available: true,
        shares: rows.map(function (s) {
          return {
            id: s.id,
            url: urlFor(s.id),
            title: s.title,
            conversationId: s.conversation_id,
            messageCount: s.message_count,
            createdAt: s.created_at
          };
        })
      }
    };
  }

  if (method === "POST") {
    body = body && typeof body === "object" ? body : {};
    const conversationId = text(body.conversationId, 100);
    if (!conversationId) return fail(400, "Say which chat to share.");
    const cleaned = cleanMessages(body.messages);
    if (cleaned.error) return fail(400, cleaned.error);
    const id = crypto.randomBytes(16).toString("base64url"); /* 22 characters, 128 random bits */
    const row = {
      id: id,
      user_id: who.account.id,
      conversation_id: conversationId,
      title: text(body.title, 200) || "Shared chat",
      model: text(body.model, 80),
      messages: cleaned.messages,
      message_count: cleaned.count
    };
    let r;
    try { r = await rest("POST", "lumina_shares", token, row, "return=minimal"); }
    catch (e) { return fail(502, "Couldn't make the link. Please try again."); }
    if (r.ok) return { status: 200, body: { id: id, url: urlFor(id) } };
    if (isMissing(r.status, r.detail)) return fail(503, "Share links aren't switched on yet.", "shares_not_set_up");
    if (/lumina_share_limit|share limit/.test(r.detail)) return fail(429, "You have 500 shared links. Delete some in Settings → Data controls first.", "share_limit");
    if (/lumina_shares_size|23514/.test(r.detail)) return fail(400, "This chat is too long to share. Try a shorter one.");
    return fail(502, "Couldn't make the link. Please try again.");
  }

  if (method === "DELETE") {
    const id = String(query.id || (body && body.id) || "");
    if (!ID_RE.test(id)) return fail(400, "That isn't a share link.");
    let r;
    try { r = await rest("DELETE", "lumina_shares?id=eq." + encodeURIComponent(id), token, undefined, "return=representation"); }
    catch (e) { return fail(502, "Couldn't turn the link off. Please try again."); }
    if (!r.ok) {
      if (isMissing(r.status, r.detail)) return fail(503, "Share links aren't switched on yet.", "shares_not_set_up");
      return fail(502, "Couldn't turn the link off. Please try again.");
    }
    let removed = 0;
    try { removed = (JSON.parse(r.detail || "[]") || []).length; } catch (e) { removed = 0; }
    return { status: 200, body: { ok: true, removed: removed } };
  }

  return fail(405, "Use GET, POST or DELETE.");
}

/* ---------------- the public page ---------------- */

let markdown = null, katexLib = null;
function katex() {
  if (!katexLib) {
    /* read, not require()d: the bundler that packs this function only carries the files vercel.json lists */
    const box = { module: { exports: {} }, console: { warn: function () {} } };
    box.exports = box.module.exports;
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "vendor", "katex", "katex.min.js"), "utf8"), box, { filename: "katex.min.js", timeout: 3000 });
    katexLib = box.module.exports;
  }
  return katexLib;
}
function md() {
  if (markdown) return markdown;
  const ui = {
    escapeHtml: function (s) {
      return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
    }
  };
  const sandbox = { LM: { ui: ui } };
  sandbox.window = sandbox;
  /* formulas as MathML, which every browser draws by itself: this page
     allows no scripts, no fonts and no inline styles */
  sandbox.LM.math = {
    html: function (tex, display, raw) {
      let out = "";
      try { out = katex().renderToString(tex, { output: "mathml", displayMode: !!display, throwOnError: true, trust: false, strict: "ignore", maxSize: 12, maxExpand: 300, macros: {} }); } catch (e) { out = ""; }
      return '<span class="math' + (display ? " math-d" : "") + '">' + (out || ui.escapeHtml(raw || tex)) + "</span>";
    }
  };
  const context = vm.createContext(sandbox);
  ["study.js", "markdown.js"].forEach(function (f) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", f), "utf8"), context, { filename: f, timeout: 2000 });
  });
  markdown = { render: sandbox.LM.markdown.render, esc: ui.escapeHtml };
  return markdown;
}

async function fetchShare(id) {
  if (!ID_RE.test(id) || !shared.GATED) return { missing: true };
  let r;
  try { r = await rest("POST", "rpc/lumina_share_get", null, { share_id: id }); }
  catch (e) { return { error: true }; }
  if (!r.ok) return isMissing(r.status, r.detail) ? { missing: true } : { error: true };
  let data = null;
  try { data = JSON.parse(r.detail || "null"); } catch (e) { data = null; }
  return data && Array.isArray(data.messages) ? { share: data } : { missing: true };
}

const LOGO = '<img class="sh-logo" src="/assets/lumina-logo.svg" alt="" width="26" height="26">';

function snippet(s, n) {
  const t = String(s || "")
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`|~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t;
}

function page(opts) {
  const e = md().esc;
  const origin = opts.origin || "";
  const image = origin + "/assets/share-card.png";
  return '<!DOCTYPE html>\n<html lang="en">\n<head>\n' +
    '<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n' +
    '<title>' + e(opts.title) + '</title>\n' +
    '<meta name="description" content="' + e(opts.description) + '">\n' +
    '<meta name="robots" content="noindex, nofollow">\n' +
    '<meta name="theme-color" content="#0b0b12">\n' +
    '<meta property="og:type" content="article">\n' +
    '<meta property="og:site_name" content="Lumina AI">\n' +
    '<meta property="og:title" content="' + e(opts.title) + '">\n' +
    '<meta property="og:description" content="' + e(opts.description) + '">\n' +
    (opts.url ? '<meta property="og:url" content="' + e(opts.url) + '">\n' : "") +
    (origin ? '<meta property="og:image" content="' + e(image) + '">\n' +
      '<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n' : "") +
    '<meta name="twitter:card" content="summary_large_image">\n' +
    '<meta name="twitter:title" content="' + e(opts.title) + '">\n' +
    '<meta name="twitter:description" content="' + e(opts.description) + '">\n' +
    (origin ? '<meta name="twitter:image" content="' + e(image) + '">\n' : "") +
    '<link rel="icon" type="image/svg+xml" href="/assets/lumina-logo.svg">\n' +
    '<link rel="stylesheet" href="/css/share.css">\n' +
    '</head>\n<body>\n' +
    '<header class="sh-top"><a class="sh-brand" href="/landing.html">' + LOGO + '<span>Lumina</span></a>' +
    '<a class="sh-cta sh-cta-small" href="/index.html">Try Lumina</a></header>\n' +
    '<main class="sh-main">\n' + opts.body + '\n</main>\n' +
    '<footer class="sh-foot"><div class="sh-foot-card">' +
    '<p class="sh-foot-title">Made with Lumina AI</p>' +
    '<p class="sh-foot-text">Chat, search the web, read photos and PDFs, and write code. Free to start.</p>' +
    '<a class="sh-cta" href="/index.html">Try Lumina free</a></div>' +
    '<p class="sh-legal">This is a copy of a chat someone shared. Lumina can make mistakes. <a href="/terms.html">Terms</a> · <a href="/privacy.html">Privacy</a></p>' +
    '</footer>\n</body>\n</html>\n';
}

function renderShare(share, origin) {
  const m = md();
  const e = m.esc;
  const msgs = share.messages;
  const firstUser = msgs.find(function (x) { return x.role === "user" && x.content; });
  const firstReply = msgs.find(function (x) { return x.role === "assistant" && x.content; });
  const title = (share.title || "Shared chat") + " · Lumina";
  const description = snippet((firstUser && firstUser.content) || (firstReply && firstReply.content) || "A chat with Lumina AI.", 180);
  let date = "";
  try {
    date = new Date(share.created_at).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
  } catch (e2) { date = ""; }

  let body = '<div class="sh-head"><h1>' + e(share.title || "Shared chat") + '</h1>' +
    '<p class="sh-meta">' + (share.model ? e(share.model) + " · " : "") +
    (date ? "Shared " + e(date) + " · " : "") + msgs.length + (msgs.length === 1 ? " message" : " messages") + '</p></div>\n';
  body += '<div class="sh-log">\n';
  for (const msg of msgs) {
    const files = msg.files ? '<p class="sh-files">' + msg.files + (msg.files === 1 ? " file" : " files") + ' attached (not shared)</p>' : "";
    if (msg.role === "user") {
      body += '<div class="sh-msg sh-user"><div class="sh-bubble">' + files + (msg.content ? m.render(msg.content) : "") + '</div></div>\n';
    } else {
      body += '<div class="sh-msg sh-ai"><div class="sh-avatar" aria-hidden="true">' + LOGO + '</div>' +
        '<div class="sh-text md">' + files + m.render(msg.content || "") + '</div></div>\n';
    }
  }
  body += '</div>';
  return page({ title: title, description: description, origin: origin, url: origin ? origin + "/s/" + share.id : "", body: body });
}

function goneBody() {
  return '<div class="sh-gone"><h1>This link isn\'t available</h1>' +
    '<p>The person who shared it may have turned it off, or the address is wrong.</p></div>';
}

/* Writes the page. Shares never change, but a deleted link should stop
   working quickly, so caches keep it for 30 seconds at most. */
async function sharePage(id, res, headers) {
  const origin = publicOrigin(headers);
  const r = await fetchShare(String(id || ""));
  let status = 200;
  let html;
  if (r.share) {
    html = renderShare(r.share, origin);
  } else if (r.error) {
    status = 502;
    html = page({ title: "Lumina", description: "A chat shared from Lumina AI.", origin: origin,
      body: '<div class="sh-gone"><h1>Couldn\'t open this chat</h1><p>Please try again in a moment.</p></div>' });
  } else {
    status = 404;
    html = page({ title: "Link not available · Lumina", description: "A chat shared from Lumina AI.", origin: origin, body: goneBody() });
  }
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": status === 200 ? "public, max-age=0, s-maxage=30" : "no-store",
    "X-Robots-Tag": "noindex, nofollow",
    "Referrer-Policy": "no-referrer",
    /* shared text is someone else's words: no scripts at all on this page */
    "Content-Security-Policy": "default-src 'none'; style-src 'self'; img-src 'self' https: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
  });
  res.end(html);
}

module.exports = {
  shareApi: shareApi,
  sharePage: sharePage,
  cleanMessages: cleanMessages,
  publicOrigin: publicOrigin,
  renderShare: renderShare,
  ID_RE: ID_RE
};
