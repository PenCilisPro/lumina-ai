/* Lumina AI — app shell: sidebar, conversation list (pinned/date groups),
   search with debounce, context menu, mobile drawer, keyboard shortcuts. */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const ui = LM.ui;

  const DAY = 86400000;

  let els = {};

  function bucketOf(conv) {
    if (conv.pinned) return "Pinned";
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (conv.updatedAt >= startToday) return "Today";
    if (conv.updatedAt >= startToday - DAY) return "Yesterday";
    if (conv.updatedAt >= startToday - 6 * DAY) return "Previous 7 days";
    return "Older";
  }

  const BUCKET_ORDER = ["Pinned", "Today", "Yesterday", "Previous 7 days", "Older"];

  function snippetFor(conv, query) {
    const q = query.toLowerCase();
    for (let i = conv.messages.length - 1; i >= 0; i--) {
      const content = conv.messages[i].content || "";
      const idx = content.toLowerCase().indexOf(q);
      if (idx >= 0) {
        const start = Math.max(0, idx - 24);
        const frag = content.slice(start, idx + query.length + 36).replace(/\s+/g, " ").trim();
        return (start > 0 ? "…" : "") + frag + (idx + query.length + 36 < content.length ? "…" : "");
      }
    }
    return "";
  }

  /* The sidebar lists whichever history belongs to the open space: chat
     conversations normally, Lumina Code sessions while Code is open.
     Both are kept apart and edited through the same small interface.  */
  const CHAT_SRC = {
    list: function () { return LM.storage.listConversations(); },
    get: function (id) { return LM.storage.getConversation(id); },
    save: function (c) { LM.storage.saveConversation(c); },
    remove: function (id) { LM.storage.deleteConversation(id); },
    isActive: function (id) { return LM.chat.isActive(id); },
    open: function (id) { LM.chat.openConversation(id); },
    fresh: function () { LM.chat.newChat(); },
    newLabel: "New chat",
    search: "Search conversations...",
    empty: "No conversations yet.<br>Start a new chat to begin."
  };

  function codeSrc() {
    const s = LM.code.sessions;
    return {
      list: s.list, get: s.get, save: s.save, remove: s.remove,
      isActive: s.isActive, open: s.open, fresh: s.fresh,
      newLabel: "New session",
      search: "Search sessions...",
      empty: "No Lumina Code sessions yet."
    };
  }

  function source() {
    return document.body.dataset.view === "code" && LM.code && LM.code.sessions ? codeSrc() : CHAT_SRC;
  }

  function tr(s) { return LM.i18n && LM.i18n.t ? LM.i18n.t(s) : s; }

  function convItemHtml(conv, query, src) {
    const active = src.isActive(conv.id) ? " active" : "";
    const title = ui.escapeHtml(conv.title || "Untitled");
    const pin = conv.pinned ? '<svg class="icon pin-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z"/></svg>' : "";
    const snippet = query ? '<span class="conv-snippet">' + ui.escapeHtml(snippetFor(conv, query)) + "</span>" : "";
    return (
      '<div class="conv-item' + active + '" data-id="' + conv.id + '" role="button" tabindex="0" aria-label="' + title + '">' +
        pin +
        '<span class="conv-title">' + title + "</span>" +
        (src !== CHAT_SRC ? "" : LM.chat.isRunning(conv.id) ? '<span class="conv-live" role="img" aria-label="Lumina is replying" title="Lumina is replying"></span>'
          : LM.chat.isFresh(conv.id) ? '<span class="conv-new" role="img" aria-label="New reply" title="New reply"></span>' : "") +
        snippet +
        '<button type="button" class="conv-menu-btn" data-menu="' + conv.id + '" aria-label="Conversation options" aria-haspopup="menu">' +
          '<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>' +
        "</button>" +
      "</div>"
    );
  }

  function refreshSidebar() {
    const list = els.list;
    const query = els.search.value.trim();
    const src = source();
    const convs = src.list();
    renderTopTitle();
    if (els.newLabel) els.newLabel.textContent = tr(src.newLabel);
    if (els.search.placeholder !== tr(src.search)) {
      els.search.placeholder = tr(src.search);
      els.search.setAttribute("aria-label", tr(src.search.replace(/\.+$/, "")));
    }

    if (query) {
      const q = query.toLowerCase();
      const matches = convs.filter(function (c) {
        if ((c.title || "").toLowerCase().indexOf(q) >= 0) return true;
        return c.messages.some(function (m) {
          return (m.content || "").toLowerCase().indexOf(q) >= 0;
        });
      });
      if (!matches.length) {
        list.innerHTML = '<div class="conv-empty">No conversations match “' + ui.escapeHtml(query) + "”.</div>";
        return;
      }
      let html = '<div class="conv-group-label">Search results (' + matches.length + ")</div>";
      matches.forEach(function (c) { html += convItemHtml(c, query, src); });
      list.innerHTML = html;
      return;
    }

    /* chat projects sit on top; their chats are listed under them (js/projects.js) */
    const projects = src === CHAT_SRC && LM.projects
      ? LM.projects.sidebarHtml(function (c) { return convItemHtml(c, "", src); }) : "";
    const loose = projects ? convs.filter(function (c) { return !LM.projects.inProject(c); }) : convs;

    if (!loose.length) {
      list.innerHTML = projects + (convs.length ? "" : '<div class="conv-empty">' + src.empty + "</div>");
      return;
    }

    const groups = {};
    loose.forEach(function (c) {
      const b = bucketOf(c);
      (groups[b] = groups[b] || []).push(c);
    });
    let html = projects;
    BUCKET_ORDER.forEach(function (b) {
      if (!groups[b] || !groups[b].length) return;
      html += '<div class="conv-group-label">' + b + "</div>";
      groups[b].forEach(function (c) { html += convItemHtml(c, "", src); });
    });
    list.innerHTML = html;
  }

  /* ---------------- context menu ---------------- */

  let menuEl = null;

  function closeMenu() {
    if (menuEl) { menuEl.remove(); menuEl = null; }
    document.removeEventListener("click", onDocClickForMenu, true);
  }

  function onDocClickForMenu() { closeMenu(); }

  function openMenu(convId, anchor) {
    closeMenu();
    const src = source();
    const conv = src.get(convId);
    if (!conv) return;
    menuEl = document.createElement("div");
    menuEl.className = "ctx-menu";
    menuEl.setAttribute("role", "menu");
    menuEl.innerHTML =
      '<button type="button" role="menuitem" data-act="rename">' +
        '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg> Rename</button>' +
      '<button type="button" role="menuitem" data-act="pin">' +
        '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z"/></svg>' +
        (conv.pinned ? "Unpin" : "Pin") + "</button>" +
      (src === CHAT_SRC && LM.projects ? '<button type="button" role="menuitem" data-act="project">' +
        '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>' +
        (LM.projects.projectOf(conv) ? "Move to another project" : "Move to project") + "</button>" : "") +
      (src === CHAT_SRC && LM.share && LM.share.available() && LM.share.shareable(conv)
        ? '<button type="button" role="menuitem" data-act="share">' +
          '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 8 5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg> Share</button>'
        : "") +
      '<button type="button" role="menuitem" class="danger" data-act="delete">' +
        '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg> Delete</button>';

    document.body.appendChild(menuEl);
    const rect = anchor.getBoundingClientRect();
    const mw = menuEl.offsetWidth, mh = menuEl.offsetHeight;
    let x = Math.min(rect.left, window.innerWidth - mw - 8);
    let y = rect.bottom + 6;
    if (y + mh > window.innerHeight - 8) y = rect.top - mh - 6;
    menuEl.style.left = Math.max(8, x) + "px";
    menuEl.style.top = Math.max(8, y) + "px";

    menuEl.addEventListener("click", function (e) {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      e.stopPropagation();
      const act = btn.dataset.act;
      const rect = menuEl.getBoundingClientRect();
      closeMenu();
      if (act === "rename") renameConversation(conv, src);
      else if (act === "pin") togglePin(conv, src);
      else if (act === "project") LM.projects.openMoveMenu(conv, { left: rect.left, top: rect.top - 6, bottom: rect.top - 6 });
      else if (act === "share") LM.share.share(conv);
      else if (act === "delete") deleteConversation(conv, src);
    });

    setTimeout(function () { document.addEventListener("click", onDocClickForMenu, true); }, 0);
  }

  async function renameConversation(conv, src) {
    const name = await ui.modal.prompt({
      title: "Rename conversation",
      label: "Conversation name",
      value: conv.title,
      confirmLabel: "Rename"
    });
    if (name == null) return;
    const trimmed = name.trim();
    if (!trimmed) { ui.toast("Name can't be empty.", "warn"); return; }
    conv.title = trimmed;
    src.save(conv);
    refreshSidebar();
    ui.toast("Conversation renamed.", "ok");
  }

  function togglePin(conv, src) {
    conv.pinned = !conv.pinned;
    src.save(conv);
    refreshSidebar();
  }

  async function deleteConversation(conv, src) {
    if (LM.storage.getSettings().chat.confirmDelete) {
      const ok = await ui.modal.confirm({
        title: "Delete conversation?",
        body: "“" + conv.title + "” will be permanently deleted. This cannot be undone.",
        confirmLabel: "Delete",
        danger: true
      });
      if (!ok) return;
    }
    if (src === CHAT_SRC) {
      const fileIds = [];
      (conv.messages || []).forEach(function (m) {
        (m.attachments || []).forEach(function (a) { fileIds.push(a.id); });
      });
      if (LM.attach) LM.attach.removeStored(fileIds);
      const wasActive = src.isActive(conv.id);
      src.remove(conv.id);
      if (wasActive) src.fresh();
    } else {
      src.remove(conv.id);   /* drops its files and starts a fresh session if it was open */
    }
    refreshSidebar();
    ui.toast("Conversation deleted.", "ok");
  }

  /* ---------------- drawer (mobile) ---------------- */

  function openDrawer() {
    els.sidebar.classList.add("open");
    els.overlay.classList.add("show");
    els.menuBtn.setAttribute("aria-expanded", "true");
  }
  function closeDrawer() {
    els.sidebar.classList.remove("open", "swiped");
    els.overlay.classList.remove("show");
    els.menuBtn.setAttribute("aria-expanded", "false");
  }
  function toggleDrawer() {
    if (els.sidebar.classList.contains("open")) closeDrawer();
    else openDrawer();
  }

  /* ---------------- drawer swipe (mobile) ----------------
     Swipe right anywhere on the chat to pull the sidebar out; swipe left
     on the open sidebar or the dimmed backdrop to push it away. The
     drawer follows the finger, then snaps open or shut from wherever it
     was let go, based on distance and flick speed.                      */

  const SWIPE = { lock: 10, coast: 250 };

  function isDrawerMode() { return window.innerWidth <= 860; }

  /* a touch inside something that scrolls sideways (code blocks, tables,
     the attachment tray) belongs to that element, not to the drawer */
  function scrollsSideways(el, stop) {
    for (; el && el !== stop && el !== document.body; el = el.parentElement) {
      if (el.scrollWidth > el.clientWidth + 1) {
        const ox = getComputedStyle(el).overflowX;
        if (ox === "auto" || ox === "scroll") return true;
      }
    }
    return false;
  }

  function initDrawerSwipe() {
    const sb = els.sidebar;
    const ov = els.overlay;
    let g = null;

    function width() { return sb.getBoundingClientRect().width || 300; }

    function blocked(target) {
      if (!isDrawerMode()) return true;
      if (document.querySelector(".modal-backdrop:not([hidden]), dialog[open]")) return true;
      if (target.closest("input, textarea, select, [contenteditable='true'], .dd-menu, .pop-panel, .mp-panel, .attach-menu, .space-menu, .acct-menu, .tabbar")) return true;
      return false;
    }

    document.addEventListener("touchstart", function (e) {
      if (e.touches.length !== 1 || g) return;
      const t = e.touches[0];
      const open = sb.classList.contains("open");
      const target = e.target;
      if (blocked(target)) return;
      if (open) {
        if (!sb.contains(target) && target !== ov) return;
      } else {
        if (!target.closest(".main")) return;
        if (scrollsSideways(target, document.querySelector(".main"))) return;
      }
      g = { x0: t.clientX, y0: t.clientY, open: open, w: width(), active: false, dx: 0, samples: [] };
    }, { passive: true });

    document.addEventListener("touchmove", function (e) {
      if (!g) return;
      const t = e.touches[0];
      const dx = t.clientX - g.x0;
      const dy = t.clientY - g.y0;
      if (!g.active) {
        if (Math.abs(dx) < SWIPE.lock && Math.abs(dy) < SWIPE.lock) return;
        /* mostly vertical, or the wrong way: let the page scroll */
        if (Math.abs(dy) > Math.abs(dx) * 0.8 || (g.open ? dx > 0 : dx < 0)) { g = null; return; }
        g.active = true;
        g.x0 = t.clientX; /* start tracking from here: no jump */
        sb.classList.add("dragging");
        ov.classList.add("dragging");
        const ae = document.activeElement;
        if (ae && ae.blur && ae !== document.body) ae.blur();
      }
      if (e.cancelable) e.preventDefault();
      const d = t.clientX - g.x0;
      /* position of the drawer's right edge, 0 (shut) … w (open) */
      let pos = g.open ? g.w + d : d;
      if (pos > g.w) pos = g.w + (pos - g.w) * 0.15; /* rubber band past full */
      if (pos < 0) pos = 0;
      g.pos = pos;
      g.samples.push({ x: t.clientX, t: performance.now() });
      if (g.samples.length > 6) g.samples.shift();
      if (!g.raf) {
        g.raf = requestAnimationFrame(function () {
          if (!g) return;
          g.raf = 0;
          sb.style.transform = "translate3d(" + (g.pos - g.w) + "px,0,0)";
          ov.style.opacity = String(Math.min(1, g.pos / g.w));
        });
      }
    }, { passive: false });

    function end() {
      if (!g) return;
      const s = g;
      g = null;
      if (!s.active) return;
      if (s.raf) cancelAnimationFrame(s.raf);
      let v = 0;
      if (s.samples.length > 1) {
        const a = s.samples[0];
        const b = s.samples[s.samples.length - 1];
        /* a finger that stopped before lifting isn't a flick */
        if (b.t - a.t > 0 && performance.now() - b.t < 90) v = (b.x - a.x) / (b.t - a.t);
      }
      /* where the drawer would coast to at this speed decides it, so a
         gentle flick works as well as a long drag */
      const projected = (s.pos || 0) + v * SWIPE.coast;
      const shouldOpen = projected > s.w / 2;
      /* drop the inline position and the no-transition class in the
         same frame, so the CSS transition runs from where the finger left */
      /* rows were already on screen under the finger: no fade-in replay */
      if (shouldOpen) sb.classList.add("swiped");
      sb.classList.remove("dragging");
      ov.classList.remove("dragging");
      sb.style.transform = "";
      ov.style.opacity = "";
      if (shouldOpen) openDrawer(); else closeDrawer();
      /* the finger lifted over the backdrop: don't let that count as a tap */
      if (s.active) {
        const swallow = function (ev) { ev.stopPropagation(); ev.preventDefault(); };
        document.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(function () { document.removeEventListener("click", swallow, true); }, 350);
      }
      if (navigator.vibrate && shouldOpen !== s.open) { try { navigator.vibrate(6); } catch (e) { /* ignore */ } }
    }
    document.addEventListener("touchend", end, { passive: true });
    document.addEventListener("touchcancel", end, { passive: true });

    /* leaving drawer mode (rotate, resize) with the drawer open */
    window.addEventListener("resize", ui.debounce(function () {
      if (!isDrawerMode() && sb.classList.contains("open")) closeDrawer();
    }, 150));
  }

  /* ---------------- sidebar collapse (desktop) ---------------- */

  const K_SIDE = "lumina.sidebar.collapsed";

  function setSideCollapsed(on, animate) {
    const app = document.querySelector(".app");
    if (!animate) app.classList.add("no-side-anim");
    app.classList.toggle("side-collapsed", on);
    els.sidebar.inert = on && window.innerWidth > 860;
    document.querySelectorAll("[data-side-toggle]").forEach(function (b) {
      b.setAttribute("aria-expanded", on ? "false" : "true");
    });
    try { localStorage.setItem(K_SIDE, on ? "1" : "0"); } catch (e) { /* private mode */ }
    if (!animate) requestAnimationFrame(function () { app.classList.remove("no-side-anim"); });
  }

  function toggleSide() {
    if (window.innerWidth <= 860) { toggleDrawer(); return; }
    const on = !document.querySelector(".app").classList.contains("side-collapsed");
    setSideCollapsed(on, true);
    const target = document.querySelector(on ? ".side-reopen [data-side-toggle]" : ".sidebar [data-side-toggle]");
    if (target) target.focus({ preventScroll: true });
  }

  /* ---------------- Lumina switcher (top bar) ---------------- */

  const SPACE_NAMES = { chat: "Lumina", code: "Lumina Code", bot: "Lumina Bot" };

  /* phones: the top bar names the open chat or Code session and shows
     today's usage, e.g. "Trip to Japan · 23%". Bot keeps
     the space name. Usage isn't shown where it isn't tracked.          */
  function renderTopTitle() {
    const btn = document.getElementById("space-btn");
    if (!btn) return;
    const v = document.body.dataset.view || "chat";
    let title = null;
    if (v === "chat" && LM.chat) {
      const c = LM.chat.conversation;
      title = c && c.messages && c.messages.length ? c.title : tr("New chat");
    } else if (v === "code" && LM.code && LM.code.session) {
      const s = LM.code.session;
      title = s.messages.length ? s.title : tr("New session");
    }
    btn.classList.toggle("titled", title !== null);
    if (title === null) return;
    const pct = LM.account && LM.account.usedPct && !LM.account.state.local ? LM.account.usedPct() : null;
    btn.querySelector(".top-title-name").textContent = title || "Untitled";
    /* a new chat's bar stays quiet until there's something to count */
    btn.querySelector(".top-title-pct").textContent = pct === null || (v === "chat" && !pct) ? "" : "· " + pct + "%";
  }

  function renderSpaceMenu() {
    const cur = document.body.dataset.view || "chat";
    document.getElementById("space-name").textContent = SPACE_NAMES[cur];
    els.spaceOpts.forEach(function (o) {
      const v = o.dataset.view;
      o.setAttribute("aria-checked", v === cur ? "true" : "false");
      const locked = LM.account && !LM.account.canSpace(v);
      const badge = o.querySelector(".space-badge");
      badge.hidden = !locked;
      badge.textContent = locked ? LM.plans.PLANS[LM.plans.cheapestFor("space", v)].label : "";
      o.classList.toggle("locked", !!locked);
    });
    renderTabbar();
  }

  /* ---------------- bottom tab bar (phones) ---------------- */

  const TAB_ORDER = ["chat", "code", "bot"];

  function renderTabbar() {
    const bar = document.getElementById("tabbar");
    if (!bar) return;
    const cur = document.body.dataset.view || "chat";
    /* every space has a tab; hide the pill if one ever doesn't */
    const ti = TAB_ORDER.indexOf(cur);
    bar.style.setProperty("--tab-i", String(Math.max(0, ti)));
    bar.classList.toggle("no-current", ti < 0);
    bar.querySelectorAll(".tab").forEach(function (t) {
      const v = t.dataset.view;
      if (v === cur) t.setAttribute("aria-current", "page"); else t.removeAttribute("aria-current");
      const lock = t.querySelector(".tab-lock");
      const locked = v !== "chat" && LM.account && !LM.account.canSpace(v);
      if (lock) lock.hidden = !locked;
      t.classList.toggle("locked", !!locked);
      t.setAttribute("aria-label", t.textContent.trim() + (locked ? " (" + LM.plans.PLANS[LM.plans.cheapestFor("space", v)].label + ")" : ""));
    });
  }

  function initTabbar() {
    const bar = document.getElementById("tabbar");
    if (!bar) return;
    /* drag along the bar: the highlight follows the finger and the tab
       under it opens on release (like the iOS tab bar). A plain tap
       still goes through the click handler below.                     */
    const pill = bar.querySelector(".tab-pill");
    const tabs = Array.prototype.slice.call(bar.querySelectorAll(".tab"));
    let drag = null;
    let swallowClick = false;
    bar.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const r = bar.getBoundingClientRect();
      drag = { x0: e.clientX, id: e.pointerId, active: false, slot: (r.width - 10) / tabs.length, left: r.left + 5, i: -1 };
    });
    bar.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.active) {
        if (Math.abs(e.clientX - drag.x0) < 8) return;
        drag.active = true;
        try { bar.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        bar.classList.add("dragging");
        /* a short glide to the finger, then it stays glued to it */
        setTimeout(function () { if (drag && drag.active) bar.classList.add("following"); }, 140);
      }
      /* pill centred under the finger, kept inside the bar */
      const max = drag.slot * (tabs.length - 1);
      const x = Math.max(0, Math.min(max, e.clientX - drag.left - drag.slot / 2));
      pill.style.transform = "translateX(" + x + "px) scale(1.06)";
      /* slot widths measured when the finger went down: nothing is measured
         while it moves */
      const i = Math.max(0, Math.min(tabs.length - 1, Math.floor((e.clientX - drag.left) / drag.slot)));
      if (i !== drag.i) {
        drag.i = i;
        tabs.forEach(function (t, k) { t.classList.toggle("hover", k === i); });
        if (navigator.vibrate) { try { navigator.vibrate(3); } catch (err) { /* ignore */ } }
      }
    });
    function endDrag(e, cancelled) {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      const d = drag;
      drag = null;
      if (!d.active) return;
      swallowClick = true;
      setTimeout(function () { swallowClick = false; }, 350);
      const v = !cancelled && d.i >= 0 ? tabs[d.i].dataset.view : null;
      /* point the highlight at its new tab before letting go of the finger's
         position, so it slides on from there instead of starting back */
      if (v && !(LM.account && !LM.account.canSpace(v))) bar.style.setProperty("--tab-i", String(TAB_ORDER.indexOf(v)));
      bar.classList.remove("dragging", "following");
      tabs.forEach(function (t) { t.classList.remove("hover"); });
      pill.style.transform = "";
      if (v && v !== (document.body.dataset.view || "chat")) switchView(v);
      renderTabbar();
    }
    bar.addEventListener("pointerup", function (e) { endDrag(e, false); });
    bar.addEventListener("pointercancel", function (e) { endDrag(e, true); });

    bar.addEventListener("click", function (e) {
      if (swallowClick) { swallowClick = false; return; }
      const t = e.target.closest(".tab");
      if (!t) return;
      const v = t.dataset.view;
      if (v === (document.body.dataset.view || "chat")) {
        /* tapping the current tab scrolls it back to the top, like iOS */
        const view = document.getElementById("view-" + v);
        const sc = view && (view.querySelector("#messages, .bot-list, .term-log") || view);
        if (sc && sc.scrollTo) sc.scrollTo({ top: v === "chat" ? sc.scrollHeight : 0, behavior: "smooth" });
        return;
      }
      if (navigator.vibrate) { try { navigator.vibrate(5); } catch (err) { /* ignore */ } }
      switchView(v);
    });
    /* the keyboard needs the room: tuck the bar away while it's on screen.
       Focus alone isn't enough (iOS doesn't open the keyboard for focus
       that didn't come from a tap), so also require the visible area to
       have shrunk the way it does when a keyboard is up.               */
    const typing = function (el) { return !!(el && el.matches && el.matches("input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable='true']") && !el.closest("dialog")); };
    const vv = window.visualViewport;
    let tallest = 0;
    const update = function () {
      const h = vv ? vv.height : window.innerHeight;
      tallest = Math.max(tallest, h, window.innerHeight);
      const shrunk = tallest - h > 150 || tallest - window.innerHeight > 150;
      document.body.classList.toggle("kb-open", typing(document.activeElement) && shrunk);
    };
    document.addEventListener("focusin", function () { setTimeout(update, 50); setTimeout(update, 400); });
    document.addEventListener("focusout", function () { setTimeout(update, 60); });
    if (vv) vv.addEventListener("resize", update);
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", function () { tallest = 0; setTimeout(update, 400); });
    update();
    renderTabbar();
  }

  function setSpaceMenu(open) {
    if (open === !els.spaceMenu.hidden) return;
    els.spaceBtn.setAttribute("aria-expanded", open ? "true" : "false");
    els.spaceBtn.classList.toggle("open", open);
    if (open) {
      renderSpaceMenu();
      els.spaceMenu.hidden = false;
      requestAnimationFrame(function () { els.spaceMenu.classList.add("in"); });
      const f = els.spaceMenu.querySelector('[aria-checked="true"]') || els.spaceOpts[0];
      f.focus({ preventScroll: true });
    } else {
      els.spaceMenu.classList.remove("in");
      els.spaceMenu.hidden = true;
    }
  }

  function initSpaceMenu() {
    els.spaceBtn = document.getElementById("space-btn");
    els.spaceMenu = document.getElementById("space-menu");
    els.spaceOpts = Array.prototype.slice.call(els.spaceMenu.querySelectorAll(".space-opt"));
    els.spaceBtn.addEventListener("click", function () { setSpaceMenu(els.spaceMenu.hidden); });
    els.spaceMenu.addEventListener("click", function (e) {
      const o = e.target.closest(".space-opt");
      if (!o) return;
      setSpaceMenu(false);
      switchView(o.dataset.view);
    });
    els.spaceMenu.addEventListener("keydown", function (e) {
      const i = els.spaceOpts.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        els.spaceOpts[(i + (e.key === "ArrowDown" ? 1 : els.spaceOpts.length - 1)) % els.spaceOpts.length].focus();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setSpaceMenu(false);
        els.spaceBtn.focus();
      } else if (e.key === "Tab") {
        setSpaceMenu(false);
      }
    });
    els.spaceBtn.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { e.preventDefault(); setSpaceMenu(true); }
    });
    document.addEventListener("pointerdown", function (e) {
      if (!els.spaceMenu.hidden && !document.getElementById("space-switch").contains(e.target)) setSpaceMenu(false);
    });
    renderSpaceMenu();
  }

  /* ---------------- init ---------------- */

  function init() {
    els = {
      sidebar: document.getElementById("sidebar"),
      overlay: document.getElementById("sidebar-overlay"),
      menuBtn: document.getElementById("menu-btn"),
      newChat: document.getElementById("new-chat-btn"),
      search: document.getElementById("search-input"),
      list: document.getElementById("conversation-list"),
      newLabel: document.getElementById("new-chat-label")
    };

    /* "New" means a new Lumina Code session while Code is open */
    function startNewChat() {
      if (document.body.dataset.view === "code" && LM.code && LM.code.sessions) { LM.code.sessions.fresh(); return; }
      switchView("chat");
      LM.chat.newChat();
    }
    els.newChat.addEventListener("click", startNewChat);
    const topNew = document.getElementById("topbar-new");
    if (topNew) topNew.addEventListener("click", startNewChat);
    els.menuBtn.addEventListener("click", toggleDrawer);
    document.querySelectorAll("[data-side-toggle]").forEach(function (b) { b.addEventListener("click", toggleSide); });
    document.querySelectorAll("[data-new-chat]").forEach(function (b) { b.addEventListener("click", startNewChat); });
    let collapsed = false;
    try { collapsed = localStorage.getItem(K_SIDE) === "1"; } catch (e) { /* private mode */ }
    setSideCollapsed(collapsed, false);
    window.addEventListener("resize", ui.debounce(function () {
      els.sidebar.inert = document.querySelector(".app").classList.contains("side-collapsed") && window.innerWidth > 860;
    }, 150));
    els.overlay.addEventListener("click", closeDrawer);
    document.getElementById("sidebar-close").addEventListener("click", closeDrawer);
    initDrawerSwipe();

    els.search.addEventListener("input", ui.debounce(refreshSidebar, 200));
    els.search.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { els.search.value = ""; refreshSidebar(); els.search.blur(); }
    });

    els.list.addEventListener("click", function (e) {
      const menuBtn = e.target.closest("[data-menu]");
      if (menuBtn) {
        e.stopPropagation();
        openMenu(menuBtn.dataset.menu, menuBtn);
        return;
      }
      const item = e.target.closest(".conv-item");
      if (item) {
        source().open(item.dataset.id);
      }
    });
    els.list.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" && e.key !== " ") return;
      const item = e.target.closest(".conv-item");
      if (item) { e.preventDefault(); source().open(item.dataset.id); }
    });

    document.addEventListener("keydown", function (e) {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        els.search.focus();
        els.search.select();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        toggleSide();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        startNewChat();
      } else if (mod && !e.shiftKey && e.key.toLowerCase() === "u") {
        /* Ctrl/⌘+U: add photos & files to whichever space is open */
        e.preventDefault();
        const v = document.body.dataset.view || "chat";
        const target = v === "code" ? LM.code : v === "bot" ? LM.bot : LM.chat;
        if (target && target.openFiles) target.openFiles();
      } else if (mod && e.key.toLowerCase() === "j") {
        e.preventDefault();
        switchView(document.getElementById("view-code").hidden ? "code" : "chat");
      } else if (e.key === "Escape") {
        if (menuEl) { closeMenu(); }
        else if (els.sidebar.classList.contains("open")) closeDrawer();
      }
    });

    /* view switching: Chat <-> Lumina Code terminal <-> Lumina Bot */
    els.viewChat = document.getElementById("view-chat");
    els.viewCode = document.getElementById("view-code");
    els.viewBot = document.getElementById("view-bot");
    initSpaceMenu();
    initTabbar();

    /* plan loaded or changed: drop out of a space the plan doesn't include */
    document.addEventListener("lumina:usage", renderTopTitle);
    document.addEventListener("lumina:plan", function () {
      renderSpaceMenu();
      renderTopTitle();
      const v = document.body.dataset.view || "chat";
      if (v !== "chat" && !LM.account.canSpace(v)) switchView("chat");
    });

    refreshSidebar();
  }

  function switchView(v) {
    if (!els.viewChat || !els.viewCode) return;
    if (v !== "chat" && LM.account && !LM.account.canSpace(v)) {
      const need = LM.plans.PLANS[LM.plans.cheapestFor("space", v)].label;
      LM.account.upgrade(SPACE_NAMES[v] + " is included with " + need + " and above.");
      return;
    }
    const prev = document.body.dataset.view || "chat";
    els.viewChat.hidden = v !== "chat";
    els.viewCode.hidden = v !== "code";
    if (els.viewBot) els.viewBot.hidden = v !== "bot";
    document.body.dataset.view = v;
    if (prev !== v) {
      const shown = v === "code" ? els.viewCode : v === "bot" ? els.viewBot : els.viewChat;
      if (shown) {
        shown.classList.remove("view-enter");
        void shown.offsetWidth;
        shown.classList.add("view-enter");
      }
    }
    if (els.spaceOpts) renderSpaceMenu(); else renderTabbar();
    renderTopTitle();
    if (LM.share) LM.share.refresh();
    /* the sidebar follows the space: Code has its own history */
    if ((prev === "code") !== (v === "code")) { els.search.value = ""; refreshSidebar(); }
    if (v === "code") {
      LM.code.setVisible(true);
    } else if (v === "bot" && LM.bot) {
      LM.bot.onVisible();
    } else {
      const composerInput = document.getElementById("composer-input");
      if (composerInput && !(LM.device && LM.device.mobile)) composerInput.focus();
    }
  }

  LM.app = {
    init: init,
    refreshSidebar: refreshSidebar,
    setActiveConversation: function () { refreshSidebar(); },
    openDrawer: openDrawer,
    closeDrawer: closeDrawer,
    switchView: switchView
  };
})();
