/* Lumina Code in the background — the relay between your devices.
   Three Supabase tables (supabase/migrations/20261212000000_lumina_remote.sql),
   reached with the signed-in user's own token through PostgREST, so Row
   Level Security decides everything: a user only ever sees and writes
   their own devices, tasks and events.
     lumina_devices        this computer: name, allowed folders, last seen
     lumina_remote_tasks   work sent to a device: folder id, prompt, status
     lumina_remote_events  what happens in a task, in order: text, tool
                           steps, approval questions and their answers
   Plain HTTPS polling, no websocket: the computer asks for new work every
   few seconds and that keeps it marked online.                        */
"use strict";

const ONLINE_MS = 45 * 1000;

function createRelay(o) {
  const url = String(o.url || "").replace(/\/+$/, "");
  const key = String(o.key || "");
  const getToken = o.token;                    /* async () => access token or "" */
  const doFetch = o.fetch || fetch;
  if (!url || !key) throw new Error("Supabase isn't configured for Lumina.");

  async function req(method, pathAndQuery, body, prefer) {
    const t = await getToken();
    if (!t) throw Object.assign(new Error("Sign in to Lumina on this computer first."), { status: 401 });
    const headers = { apikey: key, Authorization: "Bearer " + t };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (prefer) headers.Prefer = prefer;
    const r = await doFetch(url + "/rest/v1/" + pathAndQuery, {
      method: method,
      headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000)
    });
    const text = await r.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    if (!r.ok) {
      const msg = (data && (data.message || data.error_description || data.error)) || ("HTTP " + r.status);
      throw Object.assign(new Error("Relay: " + msg), { status: r.status });
    }
    return data;
  }

  const q = encodeURIComponent;

  return {
    /* register or update this computer; returns its row */
    /* create: false → returns null when the row is gone instead of adding a new one */
    upsertDevice: async function (d, opts) {
      const row = { name: d.name, kind: d.kind, platform: d.platform, folders: d.folders, accepting: d.accepting !== false, last_seen: new Date().toISOString() };
      if (d.id) {
        const got = await req("PATCH", "lumina_devices?id=eq." + q(d.id), row, "return=representation");
        if (Array.isArray(got) && got.length) return got[0];
        if (opts && opts.create === false) return null;
        /* the row was deleted (or belongs to another account): make a new one */
      }
      const made = await req("POST", "lumina_devices", row, "return=representation");
      return made[0];
    },
    removeDevice: function (id) { return req("DELETE", "lumina_devices?id=eq." + q(id)); },
    listDevices: function () { return req("GET", "lumina_devices?select=*&order=last_seen.desc"); },

    tidy: function () { return req("POST", "rpc/lumina_remote_tidy", {}); },
    /* heartbeat + new work in one round trip */
    poll: function (deviceId) { return req("POST", "rpc/lumina_device_poll", { p_device: deviceId }); },

    /* take a queued task; null if another run got it first or it was cancelled */
    claim: async function (taskId) {
      const got = await req("PATCH", "lumina_remote_tasks?id=eq." + q(taskId) + "&status=eq.queued",
        { status: "running", updated_at: new Date().toISOString() }, "return=representation");
      return Array.isArray(got) && got.length ? got[0] : null;
    },
    setStatus: function (taskId, status, extra) {
      return req("PATCH", "lumina_remote_tasks?id=eq." + q(taskId), Object.assign({ status: status, updated_at: new Date().toISOString() }, extra || {}));
    },
    getTask: async function (taskId) {
      const got = await req("GET", "lumina_remote_tasks?id=eq." + q(taskId) + "&select=*");
      return Array.isArray(got) && got.length ? got[0] : null;
    },
    /* the other side's events: answers, follow-up messages, stop */
    eventsAfter: function (taskId, afterId, kinds) {
      return req("GET", "lumina_remote_events?task_id=eq." + q(taskId) + "&id=gt." + Number(afterId || 0) +
        (kinds ? "&kind=in.(" + kinds.join(",") + ")" : "") + "&order=id.asc&limit=200");
    },
    post: async function (taskId, kind, data) {
      const got = await req("POST", "lumina_remote_events", { task_id: taskId, kind: kind, data: data || {} }, "return=representation");
      return got && got[0];
    }
  };
}

function isOnline(device, now) {
  return !!(device && device.last_seen && (now || Date.now()) - Date.parse(device.last_seen) < ONLINE_MS);
}

module.exports = { createRelay: createRelay, isOnline: isOnline, ONLINE_MS: ONLINE_MS };
