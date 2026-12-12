/* Lumina AI — Images (client). Desktop app (Tauri) only.
   An "Images" space: describe a picture, pick a shape and a style, and
   Lumina generates it (POST /api/images, server/images.js; same plans
   and usage budget as the iOS app). Generated images are kept on this
   computer (IndexedDB "lumina-images"), newest first, and open in a
   viewer to download, reuse or delete.                                */
(function () {
  "use strict";
  window.LM = window.LM || {};
  const ui = LM.ui;
  const esc = ui.escapeHtml;

  /* the website and the Electron app don't show this space */
  const DESKTOP = !!(window.luminaDesktop && window.__TAURI_INTERNALS__);

  const API = "/api/images";
  const MAX_PROMPT = 1000;

  const ASPECTS = [
    { id: "1:1", label: "Square", w: 1, h: 1 },
    { id: "16:9", label: "Wide", w: 16, h: 9 },
    { id: "9:16", label: "Tall", w: 9, h: 16 },
    { id: "4:3", label: "Landscape", w: 4, h: 3 },
    { id: "3:4", label: "Portrait", w: 3, h: 4 }
  ];
  const STYLES = [
    /* "Auto" is the model's own look, which is already photographic, so
       there's no separate Photo style (the server still accepts "photo"
       from older apps) */
    { id: "none", label: "Auto" },
    { id: "illustration", label: "Illustration" },
    { id: "anime", label: "Anime" },
    { id: "3d", label: "3D" },
    { id: "watercolor", label: "Watercolor" },
    { id: "pixel", label: "Pixel art" }
  ];
  const IDEAS = [
    "A lighthouse on a cliff at dusk, waves crashing, warm light in the window",
    "A cozy reading nook in a treehouse, rain on the windows",
    "A red fox curled up asleep in fresh snow, morning light",
    "A futuristic night market in Bangkok, neon signs reflecting on wet streets"
  ];

  const ICON = {
    spark: '<svg class="icon"><use href="#i-sparkle"/></svg>',
    image: '<svg class="icon"><use href="#i-image"/></svg>',
    trash: '<svg class="icon"><use href="#i-trash"/></svg>',
    close: '<svg class="icon"><use href="#i-close"/></svg>',
    download: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>',
    copy: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
    redo: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>',
    edit: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>'
  };

  const state = {
    items: [],          /* newest first: { id, prompt, aspect, style, seed, width, height, created, blob } */
    loaded: false,
    pending: null,      /* { prompt, aspect } while generating */
    aspect: "1:1",
    style: "none"
  };
  const urls = new Map(); /* id -> object URL */
  let root = null;
  let viewer = null;

  /* ---------------- IndexedDB ---------------- */

  const DB_NAME = "lumina-images";
  const STORE = "images";
  let dbPromise = null;

  function db() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!("indexedDB" in window)) { reject(new Error("no indexedDB")); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore(STORE, { keyPath: "id" }); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    dbPromise.catch(function () { dbPromise = null; });
    return dbPromise;
  }

  function idb(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (resolve, reject) {
        const tx = d.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = function () { resolve(req && req.result); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error); };
      });
    });
  }

  const store = {
    all: function () { return idb("readonly", function (s) { return s.getAll(); }).catch(function () { return []; }); },
    put: function (item) { return idb("readwrite", function (s) { return s.put(item); }); },
    remove: function (id) { return idb("readwrite", function (s) { return s.delete(id); }); }
  };

  /* ---------------- api ---------------- */

  async function token() {
    try {
      if (!LM.auth || !LM.auth.isConfigured()) return "";
      const s = await LM.auth.getSession();
      return s && s.access_token ? s.access_token : "";
    } catch (e) { return ""; }
  }

  async function requestImage(prompt, aspect, style) {
    const t = await token();
    const headers = { "Content-Type": "application/json" };
    if (t) headers.Authorization = "Bearer " + t;
    let r;
    try {
      r = await fetch(API, { method: "POST", headers: headers, body: JSON.stringify({ prompt: prompt, aspect: aspect, style: style }) });
    } catch (e) {
      throw new Error("You're offline. Check your connection and try again.");
    }
    const data = await r.json().catch(function () { return {}; });
    if (!r.ok || !data.image) {
      const err = new Error((data.error && data.error.message) ||
        (r.status === 504 ? "The image service is slow right now. Try again in a moment." : "Image generation failed (" + r.status + ")."));
      err.code = data.error && data.error.code;
      throw err;
    }
    return data;
  }

  /* ---------------- helpers ---------------- */

  function aspectOf(id) { return ASPECTS.find(function (a) { return a.id === id; }) || ASPECTS[0]; }
  function styleLabel(id) { const s = STYLES.find(function (x) { return x.id === id; }); return s ? s.label : ""; }

  function urlOf(item) {
    if (!urls.has(item.id)) urls.set(item.id, URL.createObjectURL(item.blob));
    return urls.get(item.id);
  }

  function dropUrl(id) {
    const u = urls.get(id);
    if (u) { URL.revokeObjectURL(u); urls.delete(id); }
  }

  function fileName(item) {
    const slug = String(item.prompt || "image").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "image";
    const ext = item.blob && item.blob.type === "image/png" ? "png" : item.blob && item.blob.type === "image/webp" ? "webp" : "jpg";
    return "lumina-" + slug + "." + ext;
  }

  function when(ts) {
    return new Date(ts).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }

  /* ---------------- page ---------------- */

  function shell() {
    root.innerHTML =
      '<div class="im-wrap">' +
        '<header class="im-head"><h1>Images</h1><p>Describe a picture and Lumina will make it. Your images are kept on this computer.</p></header>' +
        '<form class="im-composer" novalidate>' +
          '<label class="im-sr" for="im-prompt">Describe your image</label>' +
          '<textarea id="im-prompt" rows="3" maxlength="' + MAX_PROMPT + '" placeholder="A lighthouse on a cliff at dusk, waves crashing, warm light in the window"></textarea>' +
          '<div class="im-styles" role="radiogroup" aria-label="Style">' +
            STYLES.map(function (s) {
              return '<button type="button" class="im-style-card" role="radio" data-style="' + s.id + '" aria-checked="false">' +
                '<img src="assets/styles/' + s.id + '.jpg" alt="" loading="lazy" decoding="async" width="256" height="256">' +
                "<span>" + esc(s.label) + "</span></button>";
            }).join("") +
          "</div>" +
          '<div class="im-controls">' +
            '<div class="im-chips" role="radiogroup" aria-label="Shape">' +
              ASPECTS.map(function (a) {
                return '<button type="button" class="im-chip" role="radio" data-aspect="' + a.id + '" aria-checked="false" title="' + esc(a.label) + " " + a.id + '">' +
                  '<i class="im-shape" style="aspect-ratio:' + a.w + "/" + a.h + '"></i><span>' + a.id + "</span></button>";
              }).join("") +
            "</div>" +
            '<button type="submit" class="btn btn-primary im-go">' + ICON.spark + "<span>Generate</span></button>" +
          "</div>" +
        "</form>" +
        '<div class="im-body"></div>' +
      "</div>";
  }

  function syncControls() {
    root.querySelectorAll(".im-chip").forEach(function (c) {
      c.setAttribute("aria-checked", c.dataset.aspect === state.aspect ? "true" : "false");
    });
    root.querySelectorAll(".im-style-card").forEach(function (c) {
      c.setAttribute("aria-checked", c.dataset.style === state.style ? "true" : "false");
    });
    const go = root.querySelector(".im-go");
    go.disabled = !!state.pending;
    go.querySelector("span").textContent = state.pending ? "Generating…" : "Generate";
  }

  function tile(item) {
    const a = aspectOf(item.aspect);
    return '<button type="button" class="im-tile" data-id="' + esc(item.id) + '" style="aspect-ratio:' + a.w + "/" + a.h + '" aria-label="Open image: ' + esc(item.prompt) + '">' +
      '<img src="' + urlOf(item) + '" alt="' + esc(item.prompt) + '" loading="lazy" decoding="async">' +
      '<span class="im-cap">' + esc(item.prompt) + "</span></button>";
  }

  function pendingTile() {
    const a = aspectOf(state.pending.aspect);
    return '<div class="im-tile im-pending" style="aspect-ratio:' + a.w + "/" + a.h + '" role="status" aria-label="Generating image">' +
      '<span class="im-pending-label">' + ICON.spark + "Creating…</span>" +
      '<span class="im-cap">' + esc(state.pending.prompt) + "</span></div>";
  }

  function render() {
    if (!root) return;
    syncControls();
    const body = root.querySelector(".im-body");
    if (!state.loaded) { body.innerHTML = ""; return; }
    if (!state.items.length && !state.pending) {
      body.innerHTML =
        '<div class="im-empty"><div class="im-empty-icon">' + ICON.image + "</div>" +
        "<h2>Nothing here yet</h2><p>Try one of these, or write your own above.</p>" +
        '<div class="im-ideas">' + IDEAS.map(function (p) {
          return '<button type="button" class="im-idea" data-idea="' + esc(p) + '">' + esc(p) + "</button>";
        }).join("") + "</div></div>";
      return;
    }
    body.innerHTML = '<div class="im-grid">' + (state.pending ? pendingTile() : "") + state.items.map(tile).join("") + "</div>" +
      '<p class="im-foot">Each image uses your daily limit like a few chat messages. Images stay on this computer until you delete them.</p>';
  }

  /* ---------------- generate ---------------- */

  async function generate(prompt, aspect, style) {
    prompt = String(prompt || "").trim();
    if (!prompt) {
      ui.toast("Describe the image you want first.", "warn");
      root.querySelector("#im-prompt").focus();
      return;
    }
    if (state.pending) return;
    if (LM.account && !LM.account.canSpace("images")) {
      LM.account.upgrade("Images is included with " + LM.plans.PLANS[LM.plans.cheapestFor("space", "images")].label + " and above.");
      return;
    }
    state.pending = { prompt: prompt, aspect: aspect };
    render();
    try {
      const d = await requestImage(prompt, aspect, style);
      const blob = await (await fetch(d.image)).blob();
      const item = {
        id: ui.uid(), prompt: prompt, aspect: d.aspect || aspect, style: d.style || style,
        seed: d.seed, width: d.width, height: d.height, created: Date.now(), blob: blob
      };
      state.items.unshift(item);
      store.put(item).catch(function () {
        ui.toast("Couldn't save this image on this computer. Download it to keep it.", "warn");
      });
    } catch (e) {
      if (e.code === "plan_required" && LM.account) LM.account.upgrade(e.message);
      else ui.toast(e.message, "error");
    } finally {
      state.pending = null;
      render();
      if (LM.account && LM.account.refresh) LM.account.refresh();
    }
  }

  /* ---------------- viewer ---------------- */

  function openViewer(item) {
    if (!viewer) {
      viewer = document.createElement("dialog");
      viewer.className = "im-viewer";
      viewer.addEventListener("click", function (e) {
        if (e.target === viewer) { viewer.close(); return; }
        const b = e.target.closest("[data-v]");
        if (b) viewerAct(b.dataset.v);
      });
      document.body.appendChild(viewer);
    }
    viewer.dataset.id = item.id;
    const a = aspectOf(item.aspect);
    viewer.innerHTML =
      '<div class="im-v-inner">' +
        '<button type="button" class="icon-btn im-v-close" data-v="close" aria-label="Close">' + ICON.close + "</button>" +
        '<div class="im-v-stage"><img src="' + urlOf(item) + '" alt="' + esc(item.prompt) + '" style="aspect-ratio:' + a.w + "/" + a.h + '"></div>' +
        '<div class="im-v-side">' +
          '<p class="im-v-prompt">' + esc(item.prompt) + "</p>" +
          '<p class="im-v-meta">' + esc(a.label + " · " + a.id) + (item.style && item.style !== "none" ? " · " + esc(styleLabel(item.style)) : "") +
            " · " + esc(when(item.created)) + "</p>" +
          '<div class="im-v-actions">' +
            '<button type="button" class="btn btn-primary" data-v="download">' + ICON.download + "<span>Download</span></button>" +
            '<button type="button" class="btn" data-v="again">' + ICON.redo + "<span>Generate again</span></button>" +
            '<button type="button" class="btn" data-v="reuse">' + ICON.edit + "<span>Edit prompt</span></button>" +
            '<button type="button" class="btn" data-v="copy">' + ICON.copy + "<span>Copy prompt</span></button>" +
            '<button type="button" class="btn im-v-del" data-v="delete">' + ICON.trash + "<span>Delete</span></button>" +
          "</div>" +
        "</div>" +
      "</div>";
    if (!viewer.open) viewer.showModal();
  }

  async function viewerAct(name) {
    const item = state.items.find(function (i) { return i.id === viewer.dataset.id; });
    if (name === "close" || !item) { viewer.close(); return; }
    if (name === "download") {
      const a = document.createElement("a");
      a.href = urlOf(item);
      a.download = fileName(item);
      document.body.appendChild(a);
      a.click();
      a.remove();
    } else if (name === "copy") {
      await ui.copyText(item.prompt);
      ui.toast("Prompt copied.", "ok");
    } else if (name === "reuse") {
      viewer.close();
      useSettings(item);
      const input = root.querySelector("#im-prompt");
      input.value = item.prompt;
      input.focus();
      root.scrollTo({ top: 0, behavior: "smooth" });
    } else if (name === "again") {
      viewer.close();
      useSettings(item);
      root.querySelector("#im-prompt").value = item.prompt;
      root.scrollTo({ top: 0, behavior: "smooth" });
      generate(item.prompt, item.aspect, item.style);
    } else if (name === "delete") {
      viewer.close();
      const yes = await ui.modal.confirm({ title: "Delete this image?", body: "It will be removed from this computer.", confirmLabel: "Delete", danger: true });
      if (!yes) return;
      state.items = state.items.filter(function (i) { return i.id !== item.id; });
      dropUrl(item.id);
      store.remove(item.id).catch(function () { /* best effort */ });
      render();
    }
  }

  function useSettings(item) {
    state.aspect = aspectOf(item.aspect).id;
    state.style = STYLES.some(function (s) { return s.id === item.style; }) ? item.style : "none";
    syncControls();
  }

  /* ---------------- lifecycle ---------------- */

  async function load() {
    const all = await store.all();
    state.items = (all || []).filter(function (i) { return i && i.blob; })
      .sort(function (a, b) { return b.created - a.created; });
    state.loaded = true;
    render();
  }

  function onVisible() {
    if (!state.loaded) load(); else render();
    if (!(LM.device && LM.device.mobile)) {
      const input = root && root.querySelector("#im-prompt");
      if (input) input.focus({ preventScroll: true });
    }
  }

  function onHidden() {
    if (viewer && viewer.open) viewer.close();
  }

  /* Images lives inside Creations (js/creations.js), which calls
     init({ embed: true }) and places the returned element itself. */
  function init(opts) {
    if (!DESKTOP || !LM.app || !LM.app.registerView) return null;
    const embed = !!(opts && opts.embed);
    root = document.createElement("div");
    root.id = "view-images";
    root.className = "view-images";
    root.hidden = true;
    if (!embed) {
      document.querySelector("main.main").insertBefore(root, document.getElementById("tabbar"));
      LM.app.registerView("images", { label: "Images", hint: "Turn a description into a picture", icon: "i-image", el: root, onVisible: onVisible, onHidden: onHidden });
    }
    const actions = document.querySelector(".side-actions");
    if (!embed && actions && !document.getElementById("images-btn")) {
      const b = document.createElement("button");
      b.id = "images-btn";
      b.className = "side-item";
      b.type = "button";
      b.innerHTML = '<svg class="icon"><use href="#i-image"/></svg> Images';
      actions.appendChild(b);
    }
    shell();
    const form = root.querySelector(".im-composer");
    const input = root.querySelector("#im-prompt");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      generate(input.value, state.aspect, state.style);
    });
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !(LM.device && LM.device.mobile)) {
        e.preventDefault();
        form.requestSubmit();
      }
    });
    root.addEventListener("click", function (e) {
      const chip = e.target.closest(".im-chip");
      if (chip) { state.aspect = chip.dataset.aspect; syncControls(); return; }
      const card = e.target.closest(".im-style-card");
      if (card) { state.style = card.dataset.style; syncControls(); return; }
      const idea = e.target.closest(".im-idea");
      if (idea) { input.value = idea.dataset.idea; input.focus(); return; }
      const t = e.target.closest(".im-tile[data-id]");
      if (t) {
        const item = state.items.find(function (i) { return i.id === t.dataset.id; });
        if (item) openViewer(item);
      }
    });

    const btn = document.getElementById("images-btn");
    if (btn) btn.addEventListener("click", function () { LM.app.switchView("images"); LM.app.closeDrawer(); });
    render();
    return root;
  }

  /* for Creations: the saved images, newest first, and a way to open one */
  async function list() {
    if (!state.loaded) { try { await load(); } catch (e) { return []; } }
    return state.items.slice();
  }
  function openById(id) {
    const item = state.items.find(function (i) { return i.id === id; });
    if (item) openViewer(item);
  }

  LM.images = { init: init, onVisible: onVisible, onHidden: onHidden, list: list, open: openById };
})();
