/* Lumina AI — service worker.
   - App shell (HTML/CSS/JS/icons) is cached so the app still opens
     offline. Pages are network first. Content-hashed bundles are cache
     first; icons, vendor and language files are served from cache and
     refreshed in the background; other files are network first.
   - Never touches /api/* (chat must always hit the server), non-GET
     requests, or other origins (Supabase auth, pdf.js CDN).
   Language packs (js/i18n/*.js) are cached the first time they load.
   Bump VERSION whenever the shell list changes (the production build
   in tools/build.js sets it from the bundle hashes automatically).                                            */
const VERSION = "lumina-v47";
const SHELL = [
  "/index.html", "/landing.html", "/th.html", "/login.html", "/settings.html", "/marketplace.html", "/changelog.html",
  "/manifest.webmanifest", "/js/i18n.js",
  "/css/themes.css", "/css/main.css", "/css/chat.css", "/css/study.css", "/css/jobs.css", "/css/code.css", "/css/picker.css", "/css/account.css", "/css/bot.css", "/css/bot-pages.css",
  "/css/settings.css", "/css/market.css", "/css/auth.css", "/css/landing.css", "/css/stage.css", "/css/motion.css", "/css/phone.css",
  "/js/errors.js", "/js/mobile.js", "/js/config.js", "/js/supabase-config.js", "/js/auth.js", "/js/vendor/supabase.js",
  "/js/ui.js", "/js/plans.js", "/js/account.js", "/js/picker.js", "/js/greeting.js", "/js/context.js", "/js/storage.js", "/js/themes.js", "/js/math.js", "/js/study.js", "/js/jobs.js", "/js/jobs-ui.js", "/js/markdown.js", "/js/api.js",
  "/js/whisper.js", "/js/attach.js", "/js/ai.js", "/js/chat.js", "/js/projects.js", "/css/projects.css", "/js/runner.js", "/js/agent.js", "/js/code.js", "/js/bot.js", "/js/docs.js", "/js/docs-style.js", "/js/docs-sheet.js", "/js/docs-files.js", "/js/bot-files.js", "/js/bot-work.js", "/js/bot-core.js", "/js/bot-avatar.js", "/js/bot-sound.js", "/js/bot-store.js", "/js/bot-ui.js", "/js/bot-pages.js", "/js/bot-emoji.js", "/js/sidepane.js", "/js/app.js",
  "/js/settings.js", "/js/memory-settings.js", "/js/connectors.js", "/js/skills.js", "/js/plugins.js", "/js/skills-settings.js", "/js/brand-icons.js", "/js/market.js", "/js/market-page.js", "/js/updates.js", "/js/market-plugins.js", "/js/connector-catalog.js", "/js/skills-builtin.js", "/js/skills-ui.js", "/css/skills.css", "/privacy.html", "/terms.html", "/js/pwa.js", "/js/landing.js", "/js/login.js", "/js/sync.js", "/js/replies.js", "/js/remote.js", "/js/computer-settings.js",
  "/js/tts.js", "/js/voice.js", "/css/voice.css",
  "/assets/lumina-logo.svg", "/assets/night-moon.webp", "/assets/glass-moon.webp", "/assets/fonts/figtree.woff2", "/assets/fonts/figtree-ext.woff2", "/assets/fonts/anuphan-thai.woff2", "/assets/icons/icon-192.png", "/assets/icons/icon-512.png",
  "/assets/icons/apple-touch-icon.png", "/assets/icons/favicon-32.png"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(VERSION)
      .then(function (c) { return c.addAll(SHELL); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (event) {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf("/api/") === 0) return;
  if (url.pathname.indexOf("/s/") === 0) return; /* shared chats: always fresh, never kept offline */

  /* pages: fresh when online, cached when offline */
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then(function (res) {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then(function (c) { c.put(url.pathname === "/" ? "/index.html" : url.pathname, copy); });
          }
          return res;
        })
        .catch(function () {
          return caches.match(url.pathname === "/" ? "/index.html" : url.pathname)
            .then(function (hit) { return hit || caches.match("/index.html"); });
        })
    );
    return;
  }

  /* content-hashed bundles (production build) never change: cache first */
  if (/^\/(js|css)\/b-[0-9a-f]{10}\.(js|css)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(url.pathname).then(function (hit) {
        return hit || fetch(req).then(function (res) {
          /* asked for while a new version was going up: the browser keeps that "not found" for a year, so look past it */
          return res.ok ? res : fetch(url.pathname, { cache: "reload" });
        }).then(function (res) {
          if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(function (c) { c.put(url.pathname, copy); }); }
          return res;
        });
      })
    );
    return;
  }

  /* icons, the Supabase library and language packs change rarely: serve
     the cached copy at once and refresh it in the background */
  if (/^\/(assets\/|js\/vendor\/|js\/i18n\/)/.test(url.pathname)) {
    event.respondWith(
      caches.open(VERSION).then(function (c) {
        return c.match(url.pathname).then(function (hit) {
          const fresh = fetch(req).then(function (res) {
            if (res.ok && res.type === "basic") c.put(url.pathname, res.clone());
            return res;
          });
          if (hit) { event.waitUntil(fresh.catch(function () {})); return hit; }
          return fresh;
        });
      })
    );
    return;
  }

  /* other static files (unbundled source in local dev): always fresh when
     online, so new HTML never runs old JS; the cache is the offline fallback */
  event.respondWith(
    fetch(req)
      .then(function (res) {
        if (res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(VERSION).then(function (c) { c.put(url.pathname, copy); });
        }
        return res;
      })
      .catch(function () { return caches.match(url.pathname); })
  );
});

/* ---------------- notifications: a finished reply or scheduled task ---------------- */

self.addEventListener("push", function (event) {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data && event.data.text() }; }
  event.waitUntil(self.registration.showNotification(data.title || "Lumina", {
    body: data.body || "Your reply is ready.",
    icon: "/assets/icons/icon-192.png",
    badge: "/assets/icons/icon-192.png",
    tag: data.tag || "lumina-task",
    renotify: true,
    data: { url: data.url || "/index.html" }
  }));
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/index.html";
  const m = /#task-run=([0-9a-f-]+)/i.exec(url);
  const chat = /#chat=([^&]+)/.exec(url);
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      const app = list.find(function (c) { return new URL(c.url).origin === self.location.origin && /\/(index\.html)?$/.test(new URL(c.url).pathname); });
      if (app) {
        if (m) app.postMessage({ type: "lumina-task-run", id: m[1] });
        if (chat) app.postMessage({ type: "lumina-chat", id: decodeURIComponent(chat[1]) });
        return app.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});
