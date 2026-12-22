/* Lumina AI — chats saved to your account and synced across devices.
   Conversations still live in localStorage (fast, works offline); this
   module mirrors them to Supabase (supabase/migrations/*_lumina_
   conversations.sql) with the user's own session, so RLS keeps every
   user to their own rows.

   - Pull: on start, when the app comes back to the foreground, and
     every 45 s while visible: rows changed since the last pull.
   - Push: a moment after any local change (debounced while a reply
     streams), and when the app goes to the background.
   - Conflicts: the newest edit wins (updatedAt, ms). The database drops
     a write older than what it holds; pulls only replace local chats
     that are older than the server copy.
   - Deletes travel as markers (deleted = true) so other devices drop
     the chat too.
   - Signing in with a different account on the same device clears the
     previous account's chats from the device (they stay in that
     account) instead of uploading them into the new one.          */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const TABLE = "lumina_conversations";
  const K_STATE = "lumina.sync.v1";
  const PULL_EVERY = 45000;
  const PUSH_DELAY = 1500;
  const PUSH_MAX_WAIT = 8000;
  const BATCH = 20;
  const MAX_ROW_CHARS = 2500000;

  const K_DELETES = "lumina.sync.deletes.v1"; /* written by js/storage.js */
  let st = null;        /* { owner, cursor, pushed: {id: updatedAt} } — written only here */
  let uid = "";
  let token = "";
  let disabled = false;
  let started = false;
  let pushTimer = 0;
  let firstDirtyAt = 0;
  let pulling = null;
  let pushing = null;
  let pullTimer = 0;
  let warnedSize = false;

  /* ---------------- state ---------------- */

  function loadState() {
    try { st = JSON.parse(localStorage.getItem(K_STATE) || "null"); } catch (e) { st = null; }
    if (!st || typeof st !== "object") st = {};
    st.pushed = st.pushed && typeof st.pushed === "object" ? st.pushed : {};
    st.owner = st.owner || null;
    st.cursor = st.cursor || null;
  }
  function readDeletes() {
    try { return JSON.parse(localStorage.getItem(K_DELETES) || "{}") || {}; } catch (e) { return {}; }
  }
  function writeDeletes(q) {
    try { localStorage.setItem(K_DELETES, JSON.stringify(q)); } catch (e) { /* ignore */ }
  }

  function saveState() {
    try { localStorage.setItem(K_STATE, JSON.stringify(st)); } catch (e) { /* storage full: sync resumes next time */ }
  }

  /* ---------------- REST ---------------- */

  async function freshToken() {
    const s = await LM.auth.getSession();
    if (!s || !s.access_token || !s.user) return false;
    if (uid && s.user.id !== uid) return false; /* account changed under us: restart handles it */
    token = s.access_token;
    return true;
  }

  async function rest(method, query, body, prefer, keepalive) {
    const cfg = LM.supabaseConfig || {};
    const headers = {
      apikey: cfg.anonKey,
      Authorization: "Bearer " + token,
      "Content-Type": "application/json"
    };
    if (prefer) headers.Prefer = prefer;
    const r = await fetch(cfg.url.replace(/\/+$/, "") + "/rest/v1/" + TABLE + query, {
      method: method,
      headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      keepalive: !!keepalive
    });
    if (!r.ok) {
      const t = await r.text().catch(function () { return ""; });
      const err = new Error("sync " + r.status + ": " + t.slice(0, 200));
      err.status = r.status;
      /* table not created yet: stay local-only quietly */
      if (r.status === 404 || /42P01|PGRST205|does not exist|schema cache/.test(t)) err.missing = true;
      throw err;
    }
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  }

  function stop(err) {
    if (err && err.missing) {
      disabled = true;
      console.warn("[lumina] chat sync is off: run supabase/migrations/*_lumina_conversations.sql");
    } else if (err) {
      console.warn("[lumina] chat sync: " + (err.message || err));
    }
  }

  /* ---------------- pull ---------------- */

  /* a reply is being written into this chat on this page */
  function busy(id) { return !!(LM.chat && LM.chat.isRunning && LM.chat.isRunning(id)); }

  async function pull() {
    if (disabled || !uid) return;
    if (pulling) return pulling;
    pulling = (async function () {
      if (!(await freshToken())) return;
      const touched = [];
      let removedOpen = false;
      let changedOpen = false;
      const openId = LM.chat && LM.chat.conversation ? LM.chat.conversation.id : null;
      let hold = null;   /* rows passed over because a reply is running: read again next time */
      /* small overlap on the first page so a write that landed in the same
         instant as the last pull isn't missed (applying twice is harmless) */
      let since = st.cursor ? new Date(new Date(st.cursor).getTime() - 5000).toISOString() : null;
      let op = "gte";
      for (let page = 0; page < 50; page++) {
        const rows = await rest("GET",
          "?select=id,data,updated_at,deleted,synced_at&user_id=eq." + encodeURIComponent(uid) +
          (since ? "&synced_at=" + op + "." + encodeURIComponent(since) : "") +
          "&order=synced_at.asc&limit=200");
        for (const row of rows) {
          const id = row.id;
          if (busy(id)) { hold = hold || row.synced_at; continue; }
          const remoteAt = Number(row.updated_at) || 0;
          const local = LM.storage.getConversation(id);
          const localAt = local ? (local.updatedAt || 0) : 0;
          const pendingDelete = readDeletes()[id];
          if (row.deleted) {
            if (local && localAt <= remoteAt) {
              LM.storage.removeRemote(id);
              touched.push(id);
              if (id === openId) removedOpen = true;
            }
            delete st.pushed[id];
          } else if (pendingDelete && pendingDelete >= remoteAt) {
            /* deleted here after the last edit anywhere: the delete wins */
          } else if (row.data && (!local || localAt < remoteAt)) {
            if (pendingDelete) { const q = readDeletes(); delete q[id]; writeDeletes(q); }
            const conv = row.data;
            conv.id = id;
            conv.updatedAt = remoteAt;
            LM.storage.applyRemote(conv);
            st.pushed[id] = remoteAt;
            touched.push(id);
            if (id === openId) changedOpen = true;
          } else if (local && localAt === remoteAt) {
            st.pushed[id] = remoteAt;
          }
        }
        if (rows.length) st.cursor = rows[rows.length - 1].synced_at;
        if (rows.length < 200) break;
        since = st.cursor;
        op = "gt";
      }
      if (hold) st.cursor = hold;
      saveState();
      if (touched.length && LM.app) {
        LM.app.refreshSidebar();
        if (removedOpen && LM.chat) LM.chat.newChat();
        else if (changedOpen && LM.chat && !busy(openId) && document.body.dataset.view === "chat") LM.chat.openConversation(openId);
      }
    })().catch(stop).finally(function () {
      pulling = null;
      if (LM.chat && LM.chat.resume) LM.chat.resume();   /* replies that finished on the server */
    });
    return pulling;
  }

  /* ---------------- push ---------------- */

  function dirtyRows() {
    const rows = [];
    LM.storage.listConversations().forEach(function (c) {
      const at = c.updatedAt || 0;
      if (st.pushed[c.id] >= at) return;
      const data = JSON.parse(JSON.stringify(c));
      delete data.updatedAt;
      (data.messages || []).forEach(function (m) { delete m.streaming; delete m.statusText; delete m.connectionLost; });
      const size = JSON.stringify(data).length;
      if (size > MAX_ROW_CHARS) {
        if (!warnedSize) { warnedSize = true; console.warn("[lumina] a chat is too large to sync and stays on this device: " + c.id); }
        return;
      }
      rows.push({ user_id: uid, id: c.id, data: data, updated_at: at, deleted: false });
    });
    const q = readDeletes();
    Object.keys(q).forEach(function (id) {
      rows.push({ user_id: uid, id: id, data: null, updated_at: q[id], deleted: true });
    });
    return rows;
  }

  async function push(keepalive) {
    if (disabled || !uid) return;
    if (pushing) { schedulePush(); return pushing; }
    clearTimeout(pushTimer);
    pushTimer = 0;
    firstDirtyAt = 0;
    pushing = (async function () {
      if (!(await freshToken())) return;
      const rows = dirtyRows();
      for (let i = 0; i < rows.length; i += BATCH) {
        const batch = rows.slice(i, i + BATCH);
        await rest("POST", "?on_conflict=user_id,id", batch, "resolution=merge-duplicates,return=minimal", keepalive && JSON.stringify(batch).length < 60000);
        /* synchronous read-modify-write: a delete queued meanwhile survives */
        const q = readDeletes();
        batch.forEach(function (r) {
          if (r.deleted) {
            delete st.pushed[r.id];
            if (q[r.id] === r.updated_at) delete q[r.id];
          } else st.pushed[r.id] = r.updated_at;
        });
        writeDeletes(q);
        saveState();
      }
    })().catch(function (err) { stop(err); if (!disabled) schedulePush(15000); })
      .finally(function () { pushing = null; });
    return pushing;
  }

  function schedulePush(delay) {
    if (disabled || !uid) return;
    const now = Date.now();
    if (!firstDirtyAt) firstDirtyAt = now;
    clearTimeout(pushTimer);
    /* a streaming reply saves constantly: don't let that postpone forever */
    const wait = Math.max(0, Math.min(delay || PUSH_DELAY, firstDirtyAt + PUSH_MAX_WAIT - now));
    pushTimer = setTimeout(function () { push(false); }, wait);
  }

  /* deletes are queued by js/storage.js (K_DELETES) */
  function onLocalChange() {
    if (st) schedulePush();
  }

  /* ---------------- lifecycle ---------------- */

  function schedulePull() {
    clearTimeout(pullTimer);
    pullTimer = setTimeout(function () {
      if (!document.hidden) pull().then(function () { return push(false); });
      schedulePull();
    }, PULL_EVERY);
  }

  async function start() {
    if (started || !LM.auth || !LM.auth.isConfigured() || !LM.storage) return;
    let s = null;
    try { s = await LM.auth.getSession(); } catch (e) { s = null; }
    if (!s || !s.user || !s.access_token) {
      /* opened offline with a sign-in that needs renewing: start once it can be */
      window.addEventListener("online", function () { start(); }, { once: true });
      return;
    }
    started = true;
    uid = s.user.id;
    token = s.access_token;
    loadState();

    if (st.owner && st.owner !== uid) {
      /* another account used this device: its chats stay in its account */
      LM.storage.forgetLocal();
      if (LM.replies) LM.replies.box.clear();
      st = { owner: uid, cursor: null, pushed: {} };
      if (LM.chat) LM.chat.newChat();
      if (LM.app) LM.app.refreshSidebar();
    } else if (!st.owner) {
      st.owner = uid; /* first sync on this device: its chats move into the account */
    }
    saveState();
    LM.storage.onChange = onLocalChange;

    await pull();
    await push(false);
    schedulePull();

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) push(true);
      else pull().then(function () { return push(false); });
    });
    window.addEventListener("online", function () { pull().then(function () { return push(false); }); });
  }

  LM.sync = {
    start: start,
    pull: pull,
    push: push,
    /* for Settings: "Saved to your account" vs "On this device only" */
    isOn: function () { return started && !disabled; }
  };
})();
