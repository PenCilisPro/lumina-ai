/* Lumina AI — service worker.
   - App shell (HTML/CSS/JS/icons) is cached so the app still opens
     offline. Everything is network first; the cache is the fallback.
   - Never touches /api/* (chat must always hit the server), non-GET
     requests, or other origins (Supabase auth, pdf.js CDN).
   Language packs (js/i18n/*.js) are cached the first time they load.
   Bump VERSION whenever the shell list changes.                         */
const VERSION = "lumina-v8";
const SHELL = [
  "/index.html", "/landing.html", "/login.html", "/settings.html", "/changelog.html",
  "/manifest.webmanifest", "/js/i18n.js",
  "/css/themes.css", "/css/main.css", "/css/chat.css", "/css/code.css", "/css/picker.css", "/css/account.css", "/css/bot.css",
  "/css/settings.css", "/css/auth.css", "/css/landing.css", "/css/motion.css", "/css/glass.css",
  "/js/mobile.js", "/js/config.js", "/js/supabase-config.js", "/js/auth.js", "/js/vendor/supabase.js",
  "/js/ui.js", "/js/plans.js", "/js/account.js", "/js/picker.js", "/js/greeting.js", "/js/context.js", "/js/storage.js", "/js/themes.js", "/js/markdown.js", "/js/api.js",
  "/js/attach.js", "/js/ai.js", "/js/chat.js", "/js/code.js", "/js/bot.js", "/js/app.js",
  "/js/settings.js", "/js/pwa.js",
  "/assets/lumina-logo.svg", "/assets/icons/icon-192.png", "/assets/icons/icon-512.png",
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

  /* static files: always fresh when online (so new HTML never runs old JS
     after a deploy); the cached copy is only the offline fallback */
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
