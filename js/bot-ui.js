/* Lumina AI — Lumina Bot: the small parts its screens share: icons, sheets,
   pop-up menus and the emoji picker.                                      */
(function () {
  "use strict";
  window.LM = window.LM || {};

  const C = LM.botCore, S = LM.botStore, tr = C.tr;
  const esc = function (s) { return LM.ui.escapeHtml(s); };

  const PATHS = {
    phone: '<path d="M5 3h3.5l1.8 4.6-2.3 1.6a12 12 0 0 0 6.8 6.8l1.6-2.3L21 15.500V19a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z"/>',
    more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400"/>',
    moon: '<path d="M20 14.500A8.500 8.500 0 1 1 9.500 4a7 7 0 0 0 10.500 10.500z"/><path d="M17 3v4M15 5h4"/>',
    list: '<path d="M11 6h10M11 12h10M11 18h10"/><path d="m3 6 1.500 1.500L7.500 4.500M3 12l1.500 1.500 3-3M3 18l1.500 1.500 3-3"/>',
    bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2.500 7 2.500 7h-17S6 15 6 9z"/><path d="M10 20a2.200 2.200 0 0 0 4 0"/>',
    sparkle: '<path d="M11 4l1.900 5.100L18 11l-5.100 1.900L11 18l-1.900-5.100L4 11l5.100-1.900z"/><path d="M19 3v4M17 5h4M19 17v3M17.500 18.500h3"/>',
    person: '<circle cx="12" cy="12" r="9.500"/><circle cx="12" cy="10" r="3"/><path d="M6 19a6.500 6.500 0 0 1 12 0"/>',
    smile: '<circle cx="12" cy="12" r="9"/><path d="M8.500 14.500a4.500 4.500 0 0 0 7 0M9 9.500h.010M15 9.500h.010"/>',
    reply: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v4"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2.500"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    flag: '<path d="M5 21V4M5 4h12l-2 4 2 4H5"/>',
    chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="10" y="10" width="4" height="4"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.800 10.600c.700.600.800 1.400.800 2.400h6c0-1 .100-1.800.800-2.400A6 6 0 0 0 12 3z"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/>',
    wave: '<path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4"/>',
    palette: '<path d="M12 3a9 9 0 1 0 0 18c1.500 0 2-1 1.500-2.200-.600-1.500.300-2.800 2-2.800H18a3 3 0 0 0 3-3c0-5.500-4-10-9-10z"/><path d="M7.500 12h.010M9.500 8h.010M14.500 8h.010M17 11.500h.010"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.500 2"/>',
    calendar: '<rect x="3.500" y="5" width="17" height="15.500" rx="2.500"/><path d="M3.500 10h17M8 3v4M16 3v4"/>',
    plug: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.010"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
    folder: '<path d="M4 7.5A1.5 1.5 0 0 1 5.5 6h3.6a1.5 1.5 0 0 1 1.1.5l1.2 1.3h7.1A1.5 1.5 0 0 1 20 9.300v8.200a1.5 1.5 0 0 1-1.500 1.500h-13A1.5 1.5 0 0 1 4 17.500z"/>',
    pencil: '<path d="M4 20l1-4.500L16.500 4 20 7.500 8.500 19z"/>',
    history: '<path d="M3.500 12a8.500 8.500 0 1 0 2.500-6L3.500 8.500"/><path d="M3.500 3.500v5h5M12 7.500V12l3 2"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18z"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2.500"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    right: '<path d="m9 6 6 6-6 6"/>',
    left: '<path d="m15 6-6 6 6 6"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    group: '<circle cx="9" cy="9" r="3.500"/><path d="M2.500 19a6.500 6.500 0 0 1 13 0M16 5.800a3.500 3.500 0 0 1 0 6.400M18 14.500a6.500 6.500 0 0 1 3.500 4.500"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4"/>',
    play: '<path d="M7 4.500v15l12-7.500z"/>',
    star: '<path d="m12 3.500 2.600 5.400 5.900.800-4.300 4.100 1.100 5.900L12 16.900l-5.300 2.800 1.100-5.900L3.500 9.700l5.900-.800z"/>',
    camera: '<path d="M14.500 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3.500"/>'
  };
  function icon(name, cls) {
    return '<svg class="icon' + (cls ? " " + cls : "") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + PATHS[name] + "</svg>";
  }

  /* ---------- sheets ---------- */

  /* A dialog over the bot. o: { title, html, cls, label, onClose, done: false (no Done button) }
     -> { el, body, close } */
  function sheet(o) {
    const prev = document.activeElement;
    const root = document.createElement("div");
    root.className = "bsheet" + (o.cls ? " " + o.cls : "");
    root.setAttribute("data-no-i18n", "");
    root.innerHTML = '<div class="bsheet-back"></div><div class="bsheet-card" role="dialog" aria-modal="true" tabindex="-1" aria-label="' + esc(o.label || o.title || "") + '">' +
      (o.title ? '<header class="bsheet-head"><h3>' + esc(o.title) + '</h3><button type="button" class="bsheet-x" aria-label="' + esc(tr("Close")) + '">' + icon("close") + "</button></header>" : "") +
      '<div class="bsheet-body">' + (o.html || "") + "</div></div>";
    document.body.appendChild(root);
    const card = root.querySelector(".bsheet-card");
    let open = true;
    function close() {
      if (!open) return;
      open = false;
      document.removeEventListener("keydown", onKey, true);
      root.classList.add("closing");
      setTimeout(function () { root.remove(); }, 160);
      if (o.onClose) o.onClose();
      if (prev && prev.isConnected && prev.focus) prev.focus();
    }
    function onKey(e) {
      if (menuEl || Array.from(document.querySelectorAll(".bsheet:not(.closing)")).pop() !== root) return; /* only the top one */
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key !== "Tab") return;
      const all = Array.from(card.querySelectorAll("button, input, select, textarea, a[href]")).filter(function (x) { return !x.disabled && x.offsetParent; });
      if (!all.length) return;
      const first = all[0], last = all[all.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === card)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    document.addEventListener("keydown", onKey, true);
    root.querySelector(".bsheet-back").addEventListener("click", close);
    const x = root.querySelector(".bsheet-x");
    if (x) x.addEventListener("click", close);
    if (LM.botAvatar) LM.botAvatar.paint(root);
    card.focus();
    return { el: root, body: root.querySelector(".bsheet-body"), close: close };
  }

  /* The same as sheet(), but in a wide window it opens beside the chat and the
     chat stays usable. One at a time: a new one takes the place of the last. */
  const wide = window.matchMedia("(min-width: 861px)");
  let side = null;
  function panel(o) {
    const root = document.getElementById("bot-side");
    if (!root || !wide.matches) return sheet(o);
    const prev = side ? side.prev : document.activeElement;
    if (side) side.close(true);
    root.className = "bot-side" + (o.cls ? " " + o.cls : "");
    root.setAttribute("aria-label", o.label || o.title || "");
    root.innerHTML = '<header class="bot-side-head"><h3>' + esc(o.title || "") + '</h3><button type="button" class="bsheet-x" aria-label="' + esc(tr("Close")) + '" title="' + esc(tr("Close")) + '">' + icon("close") + '</button></header><div class="bot-side-body">' + (o.html || "") + "</div>";
    root.hidden = false;
    const me = { prev: prev, el: root, body: root.querySelector(".bot-side-body"), close: function (swap) {
      if (side !== me) return;
      const had = root.contains(document.activeElement);
      side = null;
      if (o.onClose) o.onClose();
      if (swap === true) return;
      root.hidden = true;
      root.innerHTML = "";
      if (had && prev && prev.isConnected && prev.focus) prev.focus();
    } };
    side = me;
    root.querySelector(".bsheet-x").addEventListener("click", me.close);
    if (LM.botAvatar) LM.botAvatar.paint(root);
    return me;
  }
  function closePanel() { if (side) side.close(); }
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && side && !e.defaultPrevented && !menuEl && !document.querySelector(".bsheet, .modal-backdrop:not([hidden]), .voice-bar:not([hidden])") && side.el.offsetParent) { e.preventDefault(); side.close(); }
  });

  function confirm(title, body, yes) {
    return LM.ui.modal.confirm({ title: title, body: body, confirmLabel: yes, cancelLabel: tr("Cancel"), danger: true });
  }

  /* ---------- pop-up menus ---------- */

  let menuEl = null;
  function closeMenu() {
    if (!menuEl) return;
    const m = menuEl;
    menuEl = null;
    document.removeEventListener("pointerdown", onOut, true);
    document.removeEventListener("keydown", onMenuKey, true);
    m.el.remove();
    if (m.from && m.from.setAttribute) m.from.setAttribute("aria-expanded", "false");
    if (m.onClose) m.onClose();
  }
  function onOut(e) { if (menuEl && !menuEl.el.contains(e.target) && !(menuEl.from && menuEl.from.contains && menuEl.from.contains(e.target))) closeMenu(); }
  function onMenuKey(e) {
    const all = Array.from(menuEl.el.querySelectorAll("button:not(:disabled)"));
    const i = all.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); const f = menuEl.from; closeMenu(); if (f && f.focus) f.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); all[(i + 1) % all.length].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); all[(i - 1 + all.length) % all.length].focus(); }
  }
  /* html placed at a point or under a button, kept inside the window */
  function popover(at, html, cls, onClose) {
    closeMenu();
    const el = document.createElement("div");
    el.className = "bmenu" + (cls ? " " + cls : "");
    el.setAttribute("data-no-i18n", "");
    el.innerHTML = html;
    document.body.appendChild(el);
    const from = at.getBoundingClientRect ? at : null;
    const r = from ? from.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y };
    const w = el.offsetWidth, h = el.offsetHeight, pad = 8;
    let x = from && r.left + w > innerWidth - pad ? r.right - w : r.left;
    let y = r.bottom + 6;
    if (y + h > innerHeight - pad) y = r.top - h - 6 >= pad ? r.top - h - 6 : innerHeight - h - pad;
    el.style.left = Math.max(pad, Math.min(x, innerWidth - w - pad)) + "px";
    el.style.top = Math.max(pad, y) + "px";
    menuEl = { el: el, from: from, onClose: onClose };
    if (from) from.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", onOut, true);
    document.addEventListener("keydown", onMenuKey, true);
    return el;
  }
  /* items: [{ label, icon, danger, on (checked), note, act }] or null for a line; head: html above them */
  function menu(at, items, head) {
    const el = popover(at, (head || "") + '<div role="menu">' + items.map(function (it, i) {
      if (!it) return '<div class="bmenu-sep" role="separator"></div>';
      return '<button type="button" role="menuitem" data-i="' + i + '" class="bmenu-item' + (it.danger ? " danger" : "") + '">' + (it.html || icon(it.icon)) +
        '<span class="bmenu-text"><span>' + esc(it.label) + "</span>" + (it.note ? "<small>" + esc(it.note) + "</small>" : "") + "</span>" + (it.on ? icon("check", "bmenu-check") : "") + "</button>";
    }).join("") + "</div>");
    el.addEventListener("click", function (e) {
      const b = e.target.closest("[data-i]");
      if (!b) return;
      closeMenu();
      items[+b.dataset.i].act();
    });
    const f = el.querySelector(".bmenu-item");
    if (f && !head) f.focus();
    LM.botAvatar.paint(el);
    return el;
  }

  /* ---------- emoji ---------- */

  let emojiReady = null;
  function loadEmoji() {
    if (LM.botEmoji) return Promise.resolve(LM.botEmoji);
    emojiReady = emojiReady || new Promise(function (ok, no) {
      const s = document.createElement("script");
      s.src = "js/bot-emoji.js";
      s.onload = function () { ok(LM.botEmoji); };
      s.onerror = function () { emojiReady = null; no(new Error("emoji")); };
      document.head.appendChild(s);
    });
    return emojiReady;
  }
  const pairs = function (g) {
    return g.pairs || (g.pairs = g.list.split("|").map(function (x) { const i = x.indexOf(" "); return [x.slice(0, i), x.slice(i + 1)]; }));
  };
  const grid = function (l) {
    return '<div class="emo-grid">' + l.map(function (p) { return '<button type="button" data-emo="' + p[0] + '" aria-label="' + esc(p[1] || p[0]) + '" title="' + esc(p[1] || "") + '">' + p[0] + "</button>"; }).join("") + "</div>";
  };
  function pickEmoji(onPick) {
    const s = sheet({ title: tr("More emoji"), cls: "emo-sheet", html:
      '<input class="emo-search" type="text" autocomplete="off" placeholder="' + esc(tr("Search emoji")) + '" aria-label="' + esc(tr("Search emoji")) + '"><div class="emo-scroll"></div><div class="emo-tabs"></div>' });
    const q = s.body.querySelector("input"), box = s.body.querySelector(".emo-scroll"), tabs = s.body.querySelector(".emo-tabs");
    loadEmoji().then(function (groups) {
      function paint() {
        const words = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        tabs.hidden = !!words.length;
        if (words.length) {
          const hit = [], seen = {};
          groups.forEach(function (g) { pairs(g).forEach(function (p) { if (!seen[p[0]] && words.every(function (w) { return p[1].indexOf(w) >= 0; })) { seen[p[0]] = 1; hit.push(p); } }); });
          box.innerHTML = hit.length ? grid(hit) : '<p class="bot-none">' + esc(tr("No emoji found")) + "</p>";
          return;
        }
        const recent = S.emoji.recent();
        box.innerHTML = (recent.length ? "<h4>" + esc(tr("Recently used")) + "</h4>" + grid(recent.map(function (e) { return [e, ""]; })) : "") +
          groups.map(function (g) { return '<h4 id="emo-' + g.id + '">' + esc(tr(g.name)) + "</h4>" + grid(pairs(g)); }).join("");
      }
      tabs.innerHTML = groups.map(function (g) { return '<button type="button" data-tab="' + g.id + '" aria-label="' + esc(tr(g.name)) + '" title="' + esc(tr(g.name)) + '">' + pairs(g)[0][0] + "</button>"; }).join("");
      paint();
      q.addEventListener("input", paint);
      tabs.addEventListener("click", function (e) {
        const b = e.target.closest("[data-tab]");
        if (b) box.scrollTop = box.querySelector("#emo-" + b.dataset.tab).offsetTop - box.offsetTop;
      });
      q.focus();
    }, function () { box.innerHTML = '<p class="bot-none">' + esc(tr("Couldn't load the emoji. Check your connection and try again.")) + "</p>"; });
    box.addEventListener("click", function (e) {
      const b = e.target.closest("[data-emo]");
      if (b) { s.close(); onPick(b.dataset.emo); }
    });
  }

  LM.botUI = { esc: esc, icon: icon, sheet: sheet, panel: panel, closePanel: closePanel, confirm: confirm, popover: popover, menu: menu, closeMenu: closeMenu, pickEmoji: pickEmoji };
})();
