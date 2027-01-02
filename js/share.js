/* Lumina AI — share links for chats (client side).

   Share (top bar, or a chat's ⋯ menu in the sidebar) makes a read-only
   snapshot of the open chat at a public link, /s/<id>, through
   /api/share (server/shares.js). Messages sent later are not added.
   Only the text of the chat goes into the link: photos, files and
   thinking stay out.

   Settings → Data controls → Shared links lists your links; deleting one
   turns it off for everyone.

   Everything here stays hidden until the server says sharing is switched
   on (the lumina_shares migration has been run) and you're signed in.  */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const ui = function () { return LM.ui; };
  let state = null;          /* null = unknown, { available, shares } once loaded */
  let loading = null;

  function url() {
    const b = (LM.config && LM.config.backend) || {};
    return b.shareUrl || "/api/share";
  }

  async function token() {
    try {
      const s = LM.auth && LM.auth.getSession ? await LM.auth.getSession() : null;
      return s && s.access_token ? s.access_token : "";
    } catch (e) { return ""; }
  }

  async function call(method, query, body) {
    const t = await token();
    if (!t) { const e = new Error("Sign in to share chats."); e.code = "sign_in"; throw e; }
    const headers = { Authorization: "Bearer " + t };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let r;
    try {
      r = await fetch(url() + (query || ""), { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      throw new Error("You seem to be offline. Try again when you're connected.");
    }
    let data = null;
    try { data = await r.json(); } catch (e) { data = null; }
    if (!r.ok) {
      const err = new Error((data && data.error && data.error.message) || "Something went wrong. Please try again.");
      err.code = data && data.error && data.error.code;
      err.status = r.status;
      throw err;
    }
    return data || {};
  }

  /* -> { available, shares }; never throws */
  function load(force) {
    if (state && !force) return Promise.resolve(state);
    if (loading) return loading;
    loading = call("GET")
      .then(function (d) { state = { available: !!d.available, shares: Array.isArray(d.shares) ? d.shares : [] }; return state; })
      .catch(function () { state = { available: false, shares: [] }; return state; })
      .then(function (s) { loading = null; refresh(); return s; });
    return loading;
  }

  function available() { return !!(state && state.available); }

  function sharesFor(convId) {
    return state ? state.shares.filter(function (s) { return s.conversationId === convId; }) : [];
  }

  /* ---------------- the top-bar button ---------------- */

  function shareable(conv) {
    return !!(conv && Array.isArray(conv.messages) &&
      conv.messages.some(function (m) { return m.role === "assistant" && m.content && !m.streaming; }));
  }

  function refresh() {
    const btn = document.getElementById("share-btn");
    if (!btn) return;
    const chat = LM.chat;
    const view = document.body.dataset.view || "chat";
    const show = available() && view === "chat" && chat && shareable(chat.conversation);
    btn.hidden = !show;
    btn.disabled = !!(chat && chat.generating);
  }

  /* ---------------- making a link ---------------- */

  function snapshot(conv) {
    return {
      conversationId: conv.id,
      title: conv.title || "",
      model: conv.model || "",
      messages: (conv.messages || []).filter(function (m) { return !m.streaming && !m.pending && !m.compact; }).map(function (m) {
        return {
          role: m.role,
          content: typeof m.content === "string" ? (m.role === "assistant" ? LM.jobs.plain(m.content) : m.content) : "",
          attachments: Array.isArray(m.attachments) ? m.attachments.map(function () { return {}; }) : undefined,
          error: m.error ? true : undefined
        };
      })
    };
  }

  async function share(conv) {
    const u = ui();
    if (!conv) return;
    if (LM.chat && LM.chat.generating && LM.chat.conversation === conv) {
      u.toast("Wait for the reply to finish, then share.", "warn");
      return;
    }
    if (!shareable(conv)) { u.toast("Share a chat once Lumina has replied.", "warn"); return; }
    await load();
    if (!available()) { u.toast("Sharing isn't switched on yet.", "warn"); return; }

    const before = sharesFor(conv.id).length;
    const ok = await u.modal.open({
      title: "Share this chat?",
      bodyHtml:
        "<p>Anyone with the link can read this chat as it is now, without signing in. Messages you send later aren't added.</p>" +
        "<p class=\"share-note\">Photos, files and Lumina's thinking stay out of the link. Your name and account aren't shown.</p>" +
        (before ? "<p class=\"share-note\">You shared this chat before. That link stays as it was until you delete it in Settings → Data controls.</p>" : ""),
      confirmLabel: before ? "Create new link" : "Create link"
    });
    if (!ok) return;

    let made;
    try {
      made = await call("POST", "", snapshot(conv));
    } catch (e) {
      if (e.code === "shares_not_set_up") { state = { available: false, shares: [] }; refresh(); }
      u.toast(e.message, "error");
      return;
    }
    if (state) {
      state.shares.unshift({ id: made.id, url: made.url, title: conv.title || "", conversationId: conv.id,
        messageCount: (conv.messages || []).length, createdAt: new Date().toISOString() });
    }
    const copied = await u.copyText(made.url).then(function (r) { return r !== false; }).catch(function () { return false; });
    const again = await u.modal.open({
      title: copied ? "Link copied" : "Your link is ready",
      bodyHtml:
        '<label class="modal-label">Anyone with this link can read the chat</label>' +
        '<input type="text" class="modal-input share-url" readonly aria-label="Share link" value="' + u.escapeHtml(made.url) + '">',
      input: made.url,
      confirmLabel: "Copy link",
      cancelLabel: "Done"
    });
    if (again != null) {
      const ok2 = await u.copyText(made.url).then(function (r) { return r !== false; }).catch(function () { return false; });
      u.toast(ok2 ? "Link copied." : "Couldn't copy. Select the link and copy it.", ok2 ? "ok" : "warn");
    }
  }

  async function remove(id) {
    await call("DELETE", "?id=" + encodeURIComponent(id));
    if (state) state.shares = state.shares.filter(function (s) { return s.id !== id; });
  }

  /* ---------------- Settings → Data controls → Shared links ---------------- */

  function fmtDate(iso) {
    try { return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }); }
    catch (e) { return ""; }
  }

  async function renderSettings(root) {
    if (!root) return;
    const u = ui();
    const box = root.closest("[data-share-section]") || root;
    const s = await load(true);
    if (!s.available) { box.hidden = true; return; }
    box.hidden = false;
    if (!s.shares.length) {
      root.innerHTML = '<p class="section-desc">You haven\'t shared any chats. Use Share at the top of a chat to make a link.</p>';
      return;
    }
    root.innerHTML = '<ul class="share-list">' + s.shares.map(function (x) {
      return '<li class="share-row" data-id="' + u.escapeHtml(x.id) + '">' +
        '<div class="share-info"><b>' + u.escapeHtml(x.title || "Shared chat") + "</b>" +
        "<small>" + u.escapeHtml(fmtDate(x.createdAt)) + " · " + (x.messageCount || 0) + " messages</small></div>" +
        '<div class="share-acts">' +
          '<a class="btn btn-ghost btn-sm" href="' + u.escapeHtml(x.url) + '" target="_blank" rel="noopener">Open</a>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-share-copy>Copy link</button>' +
          '<button type="button" class="btn btn-ghost btn-sm share-del" data-share-del>Delete</button>' +
        "</div></li>";
    }).join("") + "</ul>";

    root.onclick = async function (e) {
      const row = e.target.closest(".share-row");
      if (!row) return;
      const item = (state.shares || []).find(function (x) { return x.id === row.dataset.id; });
      if (!item) return;
      if (e.target.closest("[data-share-copy]")) {
        const ok = await u.copyText(item.url).then(function (r) { return r !== false; }).catch(function () { return false; });
        u.toast(ok ? "Link copied." : "Couldn't copy the link.", ok ? "ok" : "warn");
      } else if (e.target.closest("[data-share-del]")) {
        const yes = await u.modal.confirm({
          title: "Delete this link?",
          body: "Anyone who opens “" + (item.title || "Shared chat") + "” by this link will see that it's no longer available. Your chat itself stays.",
          confirmLabel: "Delete link",
          danger: true
        });
        if (!yes) return;
        try {
          await remove(item.id);
          u.toast("Link deleted.", "ok");
        } catch (err) {
          u.toast(err.message, "error");
        }
        renderSettings(root);
      }
    };
  }

  function init() {
    const btn = document.getElementById("share-btn");
    if (btn) {
      btn.addEventListener("click", function () { share(LM.chat && LM.chat.conversation); });
      refresh();
    }
    /* only ask the server once someone is signed in */
    token().then(function (t) { if (t) load(); });
  }

  LM.share = {
    init: init,
    load: load,
    available: available,
    refresh: refresh,
    share: share,
    shareable: shareable,
    remove: remove,
    renderSettings: renderSettings
  };
})();
