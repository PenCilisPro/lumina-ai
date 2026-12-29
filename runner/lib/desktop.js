/* The VM's live screen: who is watching, who has control, and what
   Lumina's cursor is doing.

   A signed-in app asks for a viewer session (POST /v1/desktop). The
   session id goes in the viewer page's address (#s=…) and lets that page
   open two WebSockets on the runner:
     /v1/desktop/vnc?s=…&mode=watch|control   the screen itself (VNC)
     /v1/desktop/events?s=…                   Lumina's cursor, who has control
   A session must be used within 2 minutes and ends after 30 idle minutes.

   Control: one screen at a time can hold it, per user. While someone
   holds it, Lumina's tools wait (/v1/run answers 409), so Lumina never
   fights you for the mouse. Closing that screen hands control back.   */
"use strict";

const crypto = require("crypto");

function createDesktop(opts) {
  opts = opts || {};
  const now = opts.now || Date.now;
  const FIRST_USE_MS = opts.firstUseMs || 2 * 60 * 1000;
  const IDLE_MS = opts.idleMs || 30 * 60 * 1000;
  const MAX_SESSIONS = 6;      /* per user */
  const MAX_SOCKETS = 6;       /* per user, both kinds */

  const sessions = new Map();  /* id -> { uid, created, used, seen } */
  const control = new Map();   /* uid -> { ws, since } */
  const events = new Map();    /* uid -> Set(ws) */
  const screens = new Map();   /* uid -> Set(ws) */
  const busy = new Map();      /* uid -> last agent activity */

  function prune() {
    const t = now();
    for (const [id, s] of sessions) {
      const live = (screens.get(s.uid) || new Set()).size + (events.get(s.uid) || new Set()).size;
      if ((!s.used && t - s.created > FIRST_USE_MS) || (!live && t - s.seen > IDLE_MS)) sessions.delete(id);
    }
  }

  function create(uid) {
    prune();
    const mine = Array.from(sessions.entries()).filter(function (e) { return e[1].uid === uid; });
    if (mine.length >= MAX_SESSIONS) {
      mine.sort(function (a, b) { return a[1].seen - b[1].seen; });
      sessions.delete(mine[0][0]);
    }
    const id = crypto.randomBytes(24).toString("base64url");
    sessions.set(id, { uid: uid, created: now(), used: false, seen: now() });
    return id;
  }

  /* -> uid or null */
  function use(id) {
    prune();
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{20,64}$/.test(id)) return null;
    const s = sessions.get(id);
    if (!s) return null;
    s.used = true;
    s.seen = now();
    return s.uid;
  }

  function endUser(uid) {
    for (const [id, s] of sessions) if (s.uid === uid) sessions.delete(id);
    [screens.get(uid), events.get(uid)].forEach(function (set) {
      if (set) Array.from(set).forEach(function (ws) { ws.close(4004, "Your workspace was reset"); });
    });
    control.delete(uid);
  }

  function socketCount(uid) {
    return (screens.get(uid) || new Set()).size + (events.get(uid) || new Set()).size;
  }

  function add(map, uid, ws) {
    if (!map.has(uid)) map.set(uid, new Set());
    map.get(uid).add(ws);
  }
  function remove(map, uid, ws) {
    const set = map.get(uid);
    if (set) { set.delete(ws); if (!set.size) map.delete(uid); }
  }

  function broadcast(uid, msg) {
    const set = events.get(uid);
    if (!set) return;
    const data = JSON.stringify(msg);
    set.forEach(function (ws) { try { ws.send(data); } catch (e) { /* closed */ } });
  }

  function controlState(uid) {
    const c = control.get(uid);
    return { type: "control", held: !!c, since: c ? c.since : null };
  }

  /* a VNC socket opened; mode "control" takes control from any other */
  function screenOpened(uid, ws, mode) {
    add(screens, uid, ws);
    if (mode === "control") {
      const prev = control.get(uid);
      control.set(uid, { ws: ws, since: now() });
      if (prev && prev.ws !== ws) prev.ws.close(4001, "You took control on another screen");
      broadcast(uid, controlState(uid));
    }
  }

  function screenClosed(uid, ws) {
    remove(screens, uid, ws);
    const c = control.get(uid);
    if (c && c.ws === ws) { control.delete(uid); broadcast(uid, controlState(uid)); }
  }

  function eventsOpened(uid, ws) {
    add(events, uid, ws);
    ws.sendJSON(controlState(uid));
    const b = busy.get(uid);
    if (b && now() - b.at < 15000) ws.sendJSON(b.msg);
  }
  function eventsClosed(uid, ws) { remove(events, uid, ws); }

  /* Lumina is about to act on the screen: tell everyone watching */
  function agentAction(uid, args) {
    const a = args || {};
    const msg = { type: "agent", action: String(a.action || ""), at: now() };
    if (a.x != null && a.y != null && isFinite(a.x) && isFinite(a.y)) { msg.x = Number(a.x); msg.y = Number(a.y); }
    if (a.action === "type") msg.text = String(a.text || "").slice(0, 80);
    if (a.action === "key") msg.keys = String(a.keys || "").slice(0, 40);
    busy.set(uid, { at: now(), msg: msg });
    broadcast(uid, msg);
  }

  function agentDone(uid, ok) { broadcast(uid, { type: "agent-done", ok: !!ok, at: now() }); }

  return {
    create: create, use: use, endUser: endUser, socketCount: socketCount, MAX_SOCKETS: MAX_SOCKETS,
    controlled: function (uid) { return control.has(uid); },
    controlState: controlState,
    watching: function (uid) { return (screens.get(uid) || new Set()).size > 0; },
    screenOpened: screenOpened, screenClosed: screenClosed,
    eventsOpened: eventsOpened, eventsClosed: eventsClosed,
    agentAction: agentAction, agentDone: agentDone, broadcast: broadcast,
    users: function () { return Array.from(new Set(Array.from(screens.keys()).concat(Array.from(events.keys())))); },
    ping: function () {
      [screens, events].forEach(function (map) {
        map.forEach(function (set) { set.forEach(function (w) { try { w.ping(); } catch (e) { /* closed */ } }); });
      });
    }
  };
}

module.exports = { createDesktop: createDesktop };
