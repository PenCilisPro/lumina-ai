/* Lumina AI — Apple push (APNs) for Lumina Bot on iPhone.

   Off until all four are set in the server's environment:
     APNS_KEY      the .p8 key's PEM text (newlines may be written as \n)
     APNS_KEY_ID   the key's 10-character id
     APNS_TEAM_ID  the Apple developer team id
     APNS_TOPIC    the app's bundle id (com.example.luminabot)
   Push needs a paid Apple developer team: a free Personal Team can't add
   the Push Notifications capability, so the app can't get a token. Until
   then Lumina Bot picks up job news itself (background refresh and when
   it opens; ios-bot/LuminaBot/Core/JobStore.swift).

   Tokens are saved by POST /api/push { apns: "<hex>", sandbox } and kept
   in lumina_apns_tokens. A token Apple says is gone is deleted.        */
"use strict";

const crypto = require("crypto");
const http2 = require("http2");

function config() {
  const key = String(process.env.APNS_KEY || "").replace(/\\n/g, "\n").trim();
  const keyId = String(process.env.APNS_KEY_ID || "").trim();
  const teamId = String(process.env.APNS_TEAM_ID || "").trim();
  const topic = String(process.env.APNS_TOPIC || "").trim();
  if (!key || !keyId || !teamId || !topic) return null;
  return { key: key, keyId: keyId, teamId: teamId, topic: topic };
}

function enabled() { return !!config(); }

function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/* Apple accepts one provider token for up to an hour; make a new one
   every 50 minutes. */
let cached = null;
function providerToken(c, now) {
  now = now || Date.now();
  if (cached && cached.keyId === c.keyId && now - cached.at < 50 * 60000) return cached.jwt;
  const iat = Math.floor(now / 1000);
  const head = b64url(JSON.stringify({ alg: "ES256", kid: c.keyId }));
  const body = b64url(JSON.stringify({ iss: c.teamId, iat: iat }));
  const sig = crypto.sign("sha256", Buffer.from(head + "." + body), { key: c.key, dsaEncoding: "ieee-p1363" });
  const jwt = head + "." + body + "." + b64url(sig);
  cached = { keyId: c.keyId, at: now, jwt: jwt };
  return jwt;
}

function cap(s, n) {
  s = String(s || "");
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

/* The notification Lumina Bot shows. `data` rides along for the app
   (e.g. { job: "<id>" } opens that job). */
function payload(message) {
  const m = message || {};
  const out = {
    aps: { alert: { title: cap(m.title, 120), body: cap(m.body, 240) }, sound: "default", "thread-id": cap(m.tag || "lumina", 64) }
  };
  if (m.data && typeof m.data === "object") out.lumina = m.data;
  return out;
}

/* -> [{ token, status, reason }] */
function sendAll(tokens, message) {
  const c = config();
  if (!c || !tokens || !tokens.length) return Promise.resolve([]);
  const body = JSON.stringify(payload(message));
  const groups = { prod: [], sandbox: [] };
  tokens.forEach(function (t) { (t.sandbox ? groups.sandbox : groups.prod).push(t.token); });
  return Promise.all(Object.keys(groups).filter(function (k) { return groups[k].length; }).map(function (k) {
    return sendHost(k === "sandbox" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com", groups[k], body, c);
  })).then(function (lists) { return [].concat.apply([], lists); });
}

function sendHost(origin, tokens, body, c) {
  return new Promise(function (resolve) {
    let session;
    const results = [];
    let left = tokens.length;
    const done = function () { if (--left <= 0) { try { session.close(); } catch (e) { /* closed */ } resolve(results); } };
    try { session = http2.connect(origin); }
    catch (e) { resolve(tokens.map(function (t) { return { token: t, status: 0, reason: String(e.message || e) }; })); return; }
    session.on("error", function () { /* each request reports its own failure */ });
    session.setTimeout(10000, function () { try { session.destroy(); } catch (e) { /* gone */ } });
    tokens.forEach(function (token) {
      let status = 0;
      let text = "";
      let req;
      try {
        req = session.request({
          ":method": "POST",
          ":path": "/3/device/" + token,
          "authorization": "bearer " + providerToken(c),
          "apns-topic": c.topic,
          "apns-push-type": "alert",
          "apns-priority": "10",
          "content-type": "application/json"
        });
      } catch (e) {
        results.push({ token: token, status: 0, reason: String(e.message || e) });
        done();
        return;
      }
      req.on("response", function (h) { status = h[":status"]; });
      req.on("data", function (d) { text += d; });
      req.on("end", function () {
        let reason = "";
        try { reason = text ? JSON.parse(text).reason || "" : ""; } catch (e) { reason = text.slice(0, 80); }
        results.push({ token: token, status: status, reason: reason });
        done();
      });
      req.on("error", function (e) {
        results.push({ token: token, status: status, reason: String(e.message || e) });
        done();
      });
      req.end(body);
    });
  });
}

/* Apple's answer means the token will never work again. */
function gone(result) {
  return result.status === 410 || /BadDeviceToken|Unregistered|DeviceTokenNotForTopic/.test(result.reason || "");
}

module.exports = { enabled: enabled, sendAll: sendAll, gone: gone, _payload: payload, _providerToken: providerToken };
