/* Lumina AI — replies that go on without the app (server/replies.js).

   Every chat message is sent with a reply id made here. The server owns
   that reply: it keeps writing when the page closes or the connection
   drops, and keeps the text in lumina_replies. This module is the page's
   side of that:

     rows / follow   read a reply from the server until it has ended
     stop            the Stop button (closing the connection doesn't stop it)
     seen            this page has shown it: no notification needed
     box             messages this device has sent or still has to send. It
                     outlives the page, so a message written offline goes
                     out later, with the same id, and is never sent twice
     notifications   web push in the browser, a native one on the desktop

   js/chat.js drives it. On a server without lumina_replies (or the local
   dev server) chat works as it always did: supported() stays false and
   nothing is ever sent again by itself.                               */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const K_BOX = "lumina.outbox.v1";
  const K_STOPS = "lumina.replies.stops.v1";
  const K_ON = "lumina.replies.on.v1";
  const K_ASKED = "lumina.replies.push.v1";       /* "on" | "off" | "no" (said not now) */
  const FIELDS = "id,conversation_id,status,content,reasoning,meta,error,error_code";
  const POLL_MS = 2000;
  const STOP_FOR_MS = 5 * 60 * 1000;              /* give up on a Stop the server never heard of */

  const desktop = function () { return window.luminaDesktop || null; };
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  function read(k, d) { try { return JSON.parse(localStorage.getItem(k) || "null") || d; } catch (e) { return d; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked or full */ } }
  function offline() { return navigator.onLine === false; }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    const h = Array.prototype.map.call(b, function (x) { return x.toString(16).padStart(2, "0"); }).join("");
    return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
  }

  /* has this server kept a reply for us before? Only then is it safe to
     send the same message again without asking. */
  function supported() { return read(K_ON, 0) === 1; }
  function noteSupport(on) { if (supported() !== !!on) write(K_ON, on ? 1 : 0); }

  /* ---------------- the account's rows ---------------- */

  async function rest(method, path, body) {
    const cfg = LM.supabaseConfig || {};
    const s = LM.auth && LM.auth.isConfigured() ? await LM.auth.getSession() : null;
    if (!s || !s.access_token) throw new Error("not signed in");
    const r = await fetch(cfg.url.replace(/\/+$/, "") + "/rest/v1/" + path, {
      method: method,
      headers: { apikey: cfg.anonKey, Authorization: "Bearer " + s.access_token, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await r.text();
    if (!r.ok) {
      const e = new Error("replies " + r.status);
      e.missing = r.status === 404 || /42P01|PGRST202|PGRST205/.test(text);
      throw e;
    }
    return text ? JSON.parse(text) : null;
  }

  /* -> { id: row } for the ids the server knows. Throws when it can't tell. */
  async function rows(ids) {
    const out = {};
    if (!ids.length) return out;
    let list;
    try { list = await rest("GET", "lumina_replies?select=" + FIELDS + "&id=in.(" + ids.slice(0, 100).join(",") + ")"); }
    catch (e) { if (!e.missing) throw e; noteSupport(false); return out; }
    (list || []).forEach(function (r) { out[r.id] = r; });
    return out;
  }

  /* wait, but not past the moment the connection returns or `signal` fires */
  function pause(ms, signal) {
    return new Promise(function (done) {
      const end = function () {
        clearTimeout(t);
        window.removeEventListener("online", end);
        if (signal) signal.removeEventListener("abort", end);
        done();
      };
      const t = setTimeout(end, ms);
      window.addEventListener("online", end);
      if (signal) signal.addEventListener("abort", end);
    });
  }

  /* reads a reply until it has ended. -> its row, or null when the server
     has no such reply (or `signal` was aborted) */
  async function follow(id, onRow, signal) {
    let misses = 0;
    for (;;) {
      if (signal && signal.aborted) return null;
      let row;
      try { row = (await rows([id]))[id] || null; misses = 0; }
      catch (e) { misses++; await pause(Math.min(30000, 1000 * Math.pow(2, misses)), signal); continue; }
      if (signal && signal.aborted) return null;
      if (!row || row.status !== "running") return row;
      if (onRow) onRow(row);
      await pause(POLL_MS, signal);
    }
  }

  /* ---------------- stop ----------------
     Kept until the server has answered: a Stop pressed offline, or before
     the message got there, still counts.                               */
  let stopping = false;
  function stop(id) {
    const q = read(K_STOPS, {});
    q[id] = Date.now();
    write(K_STOPS, q);
    flushStops();
  }
  async function flushStops() {
    if (stopping) return;
    stopping = true;
    try {
      for (let i = 0; i < 6; i++) {
        const ids = Object.keys(read(K_STOPS, {}));
        if (!ids.length || offline()) return;
        for (const id of ids) {
          let known = null, gone = false;
          try { known = await rest("POST", "rpc/lumina_reply_stop", { p_id: id }); }
          catch (e) { gone = !!e.missing; }
          const q = read(K_STOPS, {});
          if (known || gone || Date.now() - (q[id] || 0) > STOP_FOR_MS) { delete q[id]; write(K_STOPS, q); }
        }
        if (!Object.keys(read(K_STOPS, {})).length) return;
        await sleep(2500);                        /* the message may still be on its way */
      }
    } finally { stopping = false; }
  }

  /* ---------------- seen ---------------- */

  const unseen = new Set();
  let seenTimer = 0;
  function seen(id) {
    unseen.add(id);
    flushSeen();
  }
  function flushSeen() {
    if (document.hidden || !unseen.size || offline()) return;
    clearTimeout(seenTimer);
    seenTimer = setTimeout(function () {
      const ids = Array.from(unseen);
      unseen.clear();
      rest("POST", "rpc/lumina_replies_seen", { p_ids: ids }).catch(function () { /* costs one extra notification */ });
    }, 150);
  }

  /* ---------------- the outbox ----------------
     { replyId: { id, conv, msg, at, sent, tried, opts } }
     sent: the server may have it. tried: it was attempted at least once. */
  const box = {
    all: function () { const b = read(K_BOX, {}); return Object.keys(b).map(function (k) { return b[k]; }); },
    get: function (id) { return read(K_BOX, {})[id] || null; },
    put: function (e) { const b = read(K_BOX, {}); b[e.id] = e; write(K_BOX, b); },
    drop: function (id) { const b = read(K_BOX, {}); if (b[id]) { delete b[id]; write(K_BOX, b); } },
    clear: function () { try { localStorage.removeItem(K_BOX); localStorage.removeItem(K_STOPS); } catch (e) { /* blocked */ } }
  };

  /* one tab at a time looks after a reply */
  function lock(id, fn) {
    if (!navigator.locks || !navigator.locks.request) return Promise.resolve(fn());
    return navigator.locks.request("lumina-reply-" + id, { ifAvailable: true }, function (l) { return l ? fn() : undefined; });
  }

  /* ---------------- notifications ---------------- */

  /* "unsupported" | "ios-install" | "default" | "granted" | "denied" | "native" */
  function pushStatus() {
    if (desktop()) return desktop().replyDone ? "native" : "unsupported";
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const installed = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    if (!navigator.serviceWorker || !("PushManager" in window) || !("Notification" in window)) return ios && !installed ? "ios-install" : "unsupported";
    return Notification.permission;
  }
  function pushOn() {
    const s = pushStatus();
    return s === "native" ? read(K_ASKED, "on") !== "off" : s === "granted" && read(K_ASKED, "") === "on";
  }

  function bytes(b64) {
    const raw = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, function (c) { return c.charCodeAt(0); });
  }
  async function pushApi(method, body) {
    const s = await LM.auth.getSession();
    const r = await fetch("/api/push", {
      method: method,
      headers: { Authorization: "Bearer " + (s && s.access_token || ""), "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined
    });
    const j = await r.json().catch(function () { return {}; });
    if (!r.ok) throw new Error(j.error && j.error.message || "Couldn't turn on notifications.");
    return j;
  }

  /* Call from a tap: browsers only show the question then. -> pushOn() */
  async function setPush(on) {
    const st = pushStatus();
    if (st === "native") { write(K_ASKED, on ? "on" : "off"); return on; }
    if (st === "unsupported" || st === "ios-install") return false;
    if (!on) {
      write(K_ASKED, "off");
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg && await reg.pushManager.getSubscription();
      if (sub) {
        await pushApi("DELETE", { endpoint: sub.endpoint }).catch(function () { /* the server drops dead ones itself */ });
        await sub.unsubscribe();
      }
      return false;
    }
    if (Notification.permission === "default") await Notification.requestPermission();
    if (Notification.permission !== "granted") return false;
    const reg = await navigator.serviceWorker.ready;
    const key = (await pushApi("GET")).publicKey;
    let sub = await reg.pushManager.getSubscription();
    const cur = sub && sub.options && sub.options.applicationServerKey;
    if (cur && String(new Uint8Array(cur)) !== String(bytes(key))) { await sub.unsubscribe(); sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
    await pushApi("POST", sub.toJSON());
    write(K_ASKED, "on");
    return true;
  }

  /* offered once, after a reply went on while Lumina was in the background */
  function shouldAsk() { return pushStatus() === "default" && !read(K_ASKED, "") && supported(); }
  function dontAsk() { write(K_ASKED, "no"); }

  /* a reply ended. With its window in the tray or minimized, the desktop
     app says so itself (desktop/main.js decides) and nobody else has to. */
  async function ended(o) {
    let told = false;
    if (desktop() && desktop().replyDone && pushOn()) {
      try { told = await desktop().replyDone({ conversation: o.conversation, title: o.title, body: o.body, ok: o.ok }); }
      catch (e) { told = false; }
    }
    if (!told) { seen(o.id); return; }
    rest("POST", "rpc/lumina_replies_seen", { p_ids: [o.id] }).catch(function () { /* one extra notification */ });
  }

  document.addEventListener("visibilitychange", flushSeen);
  window.addEventListener("online", function () { flushStops(); flushSeen(); });

  LM.replies = {
    uuid: uuid,
    offline: offline,
    supported: supported,
    noteSupport: noteSupport,
    source: function () { return desktop() ? "desktop" : "web"; },
    rows: rows,
    follow: follow,
    pause: pause,
    stop: stop,
    flushStops: flushStops,
    ended: ended,
    box: box,
    lock: lock,
    pushStatus: pushStatus,
    pushOn: pushOn,
    setPush: setPush,
    shouldAsk: shouldAsk,
    dontAsk: dontAsk
  };
})();
