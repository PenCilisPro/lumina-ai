/* ==========================================================================
   Lumina AI — bundled local dev server (plain Node, zero dependencies)
   --------------------------------------------------------------------------
   Serves the frontend and the /api/chat + /api/health endpoints from one
   origin. The proxy logic itself lives in server/shared.js so the exact
   same code also powers the Vercel serverless functions in api/.

   Run:  npm start   (or: node server/server.js)
   Key:  server/.env (NVIDIA_API_KEY=...) or the NVIDIA_API_KEY env var.
   ========================================================================== */

"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const shared = require("./shared");

const ROOT = path.join(__dirname, "..");
const PORT = process.env.PORT || 8399;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".md": "text/markdown; charset=utf-8",
  ".woff2": "font/woff2",
  ".webp": "image/webp",
  ".webmanifest": "application/manifest+json"
};

/* Static file serving via an explicit allowlist: every servable route is
   hardcoded below and pre-resolved to an absolute path at startup from
   these literals only — request input never reaches the filesystem path,
   so path traversal is impossible by construction. Unknown paths -> 404. */
const STATIC_ROUTES = [
  "/", "index.html",
  "/index.html", "index.html",
  "/login.html", "login.html",
  "/cli.html", "cli.html",
  "/landing.html", "landing.html",
  "/settings.html", "settings.html",
  "/marketplace.html", "marketplace.html",
  "/css/market.css", "css/market.css",
  "/js/updates.js", "js/updates.js",
  "/js/market-page.js", "js/market-page.js",
  "/js/market-plugins.js", "js/market-plugins.js",
  "/js/connector-catalog.js", "js/connector-catalog.js",
  "/assets/registry/index.json", "assets/registry/index.json",
  "/assets/registry/part-0.json", "assets/registry/part-0.json",
  "/assets/registry/part-1.json", "assets/registry/part-1.json",
  "/assets/registry/part-2.json", "assets/registry/part-2.json",
  "/assets/registry/part-3.json", "assets/registry/part-3.json",
  "/assets/registry/part-4.json", "assets/registry/part-4.json",
  "/assets/registry/part-5.json", "assets/registry/part-5.json",
  "/assets/registry/part-6.json", "assets/registry/part-6.json",
  "/assets/registry/part-7.json", "assets/registry/part-7.json",
  "/assets/registry/part-8.json", "assets/registry/part-8.json",
  "/assets/registry/part-9.json", "assets/registry/part-9.json",
  "/assets/registry/part-10.json", "assets/registry/part-10.json",
  "/assets/registry/part-11.json", "assets/registry/part-11.json",
  "/assets/registry/part-12.json", "assets/registry/part-12.json",
  "/assets/registry/part-13.json", "assets/registry/part-13.json",
  "/assets/registry/part-14.json", "assets/registry/part-14.json",
  "/assets/registry/part-15.json", "assets/registry/part-15.json",
  "/changelog.html", "changelog.html",
  "/privacy.html", "privacy.html",
  "/terms.html", "terms.html",
  "/errors.html", "errors.html",
  "/js/errors.js", "js/errors.js",
  "/js/errors-page.js", "js/errors-page.js",
  "/css/errors.css", "css/errors.css",
  "/js/connectors.js", "js/connectors.js",
  "/css/skills.css", "css/skills.css",
  "/js/brand-icons.js", "js/brand-icons.js",
  "/js/market.js", "js/market.js",
  "/js/sidepane.js", "js/sidepane.js",
  "/js/skills-builtin.js", "js/skills-builtin.js",
  "/js/skills-settings.js", "js/skills-settings.js",
  "/js/memory-settings.js", "js/memory-settings.js",
  "/js/skills-ui.js", "js/skills-ui.js",
  "/js/skills.js", "js/skills.js",
  "/js/plugins.js", "js/plugins.js",
  "/README.md", "README.md",
  "/package.json", "package.json",
  "/assets/lumina-logo.svg", "assets/lumina-logo.svg",
  "/assets/share-card.png", "assets/share-card.png",
  "/assets/styles/none.jpg", "assets/styles/none.jpg",
  "/assets/styles/illustration.jpg", "assets/styles/illustration.jpg",
  "/assets/styles/anime.jpg", "assets/styles/anime.jpg",
  "/assets/styles/3d.jpg", "assets/styles/3d.jpg",
  "/assets/styles/watercolor.jpg", "assets/styles/watercolor.jpg",
  "/assets/styles/pixel.jpg", "assets/styles/pixel.jpg",
  "/assets/icons/icon-192.png", "assets/icons/icon-192.png",
  "/assets/icons/icon-512.png", "assets/icons/icon-512.png",
  "/assets/icons/icon-maskable-512.png", "assets/icons/icon-maskable-512.png",
  "/assets/icons/apple-touch-icon.png", "assets/icons/apple-touch-icon.png",
  "/assets/icons/favicon-32.png", "assets/icons/favicon-32.png",
  "/manifest.webmanifest", "manifest.webmanifest",
  "/sw.js", "sw.js",
  "/js/pwa.js", "js/pwa.js",
  "/js/mobile.js", "js/mobile.js",
  "/css/main.css", "css/main.css",
  "/css/chat.css", "css/chat.css",
  "/css/settings.css", "css/settings.css",
  "/css/themes.css", "css/themes.css",
  "/css/code.css", "css/code.css",
  "/css/picker.css", "css/picker.css",
  "/css/bot.css", "css/bot.css",
  "/css/bot-pages.css", "css/bot-pages.css",
  "/css/motion.css", "css/motion.css",
  "/css/auth.css", "css/auth.css",
  "/css/landing.css", "css/landing.css",
  "/css/stage.css", "css/stage.css",
  "/css/phone.css", "css/phone.css",
  "/css/share.css", "css/share.css",
  "/js/share.js", "js/share.js",
  "/js/i18n.js", "js/i18n.js",
  "/js/i18n/th.js", "js/i18n/th.js",
  "/js/config.js", "js/config.js",
  "/js/ui.js", "js/ui.js",
  "/js/plans.js", "js/plans.js",
  "/js/account.js", "js/account.js",
  "/css/account.css", "css/account.css",
  "/js/picker.js", "js/picker.js",
  "/js/greeting.js", "js/greeting.js",
  "/js/context.js", "js/context.js",
  "/js/storage.js", "js/storage.js",
  "/js/themes.js", "js/themes.js",
  "/js/markdown.js", "js/markdown.js",
  "/js/landing.js", "js/landing.js",
  "/js/login.js", "js/login.js",
  "/assets/night-moon.webp", "assets/night-moon.webp",
  "/assets/glass-moon.webp", "assets/glass-moon.webp",
  "/assets/fonts/figtree.woff2", "assets/fonts/figtree.woff2",
  "/assets/fonts/figtree-ext.woff2", "assets/fonts/figtree-ext.woff2",
  "/assets/fonts/anuphan-thai.woff2", "assets/fonts/anuphan-thai.woff2",
  "/js/math.js", "js/math.js",
  "/js/study.js", "js/study.js",
  "/css/study.css", "css/study.css",
  "/js/vendor/katex/katex.min.js", "js/vendor/katex/katex.min.js",
  "/js/vendor/katex/katex.min.css", "js/vendor/katex/katex.min.css",
  "/js/vendor/katex/fonts/KaTeX_AMS-Regular.woff2", "js/vendor/katex/fonts/KaTeX_AMS-Regular.woff2",
  "/js/vendor/katex/fonts/KaTeX_Caligraphic-Bold.woff2", "js/vendor/katex/fonts/KaTeX_Caligraphic-Bold.woff2",
  "/js/vendor/katex/fonts/KaTeX_Caligraphic-Regular.woff2", "js/vendor/katex/fonts/KaTeX_Caligraphic-Regular.woff2",
  "/js/vendor/katex/fonts/KaTeX_Fraktur-Bold.woff2", "js/vendor/katex/fonts/KaTeX_Fraktur-Bold.woff2",
  "/js/vendor/katex/fonts/KaTeX_Fraktur-Regular.woff2", "js/vendor/katex/fonts/KaTeX_Fraktur-Regular.woff2",
  "/js/vendor/katex/fonts/KaTeX_Main-Bold.woff2", "js/vendor/katex/fonts/KaTeX_Main-Bold.woff2",
  "/js/vendor/katex/fonts/KaTeX_Main-BoldItalic.woff2", "js/vendor/katex/fonts/KaTeX_Main-BoldItalic.woff2",
  "/js/vendor/katex/fonts/KaTeX_Main-Italic.woff2", "js/vendor/katex/fonts/KaTeX_Main-Italic.woff2",
  "/js/vendor/katex/fonts/KaTeX_Main-Regular.woff2", "js/vendor/katex/fonts/KaTeX_Main-Regular.woff2",
  "/js/vendor/katex/fonts/KaTeX_Math-BoldItalic.woff2", "js/vendor/katex/fonts/KaTeX_Math-BoldItalic.woff2",
  "/js/vendor/katex/fonts/KaTeX_Math-Italic.woff2", "js/vendor/katex/fonts/KaTeX_Math-Italic.woff2",
  "/js/vendor/katex/fonts/KaTeX_SansSerif-Bold.woff2", "js/vendor/katex/fonts/KaTeX_SansSerif-Bold.woff2",
  "/js/vendor/katex/fonts/KaTeX_SansSerif-Italic.woff2", "js/vendor/katex/fonts/KaTeX_SansSerif-Italic.woff2",
  "/js/vendor/katex/fonts/KaTeX_SansSerif-Regular.woff2", "js/vendor/katex/fonts/KaTeX_SansSerif-Regular.woff2",
  "/js/vendor/katex/fonts/KaTeX_Script-Regular.woff2", "js/vendor/katex/fonts/KaTeX_Script-Regular.woff2",
  "/js/vendor/katex/fonts/KaTeX_Size1-Regular.woff2", "js/vendor/katex/fonts/KaTeX_Size1-Regular.woff2",
  "/js/vendor/katex/fonts/KaTeX_Size2-Regular.woff2", "js/vendor/katex/fonts/KaTeX_Size2-Regular.woff2",
  "/js/vendor/katex/fonts/KaTeX_Size3-Regular.woff2", "js/vendor/katex/fonts/KaTeX_Size3-Regular.woff2",
  "/js/vendor/katex/fonts/KaTeX_Size4-Regular.woff2", "js/vendor/katex/fonts/KaTeX_Size4-Regular.woff2",
  "/js/vendor/katex/fonts/KaTeX_Typewriter-Regular.woff2", "js/vendor/katex/fonts/KaTeX_Typewriter-Regular.woff2",
  "/th.html", "th.html",
  "/js/api.js", "js/api.js",
  "/js/ai.js", "js/ai.js",
  "/js/chat.js", "js/chat.js",
  "/js/projects.js", "js/projects.js",
  "/css/projects.css", "css/projects.css",
  "/js/runner.js", "js/runner.js",
  "/js/agent.js", "js/agent.js",
  "/js/code.js", "js/code.js",
  "/js/bot.js", "js/bot.js",
  "/js/docs.js", "js/docs.js",
  "/js/docs-sheet.js", "js/docs-sheet.js",
  "/js/docs-files.js", "js/docs-files.js",
  "/js/bot-files.js", "js/bot-files.js",
  "/js/bot-work.js", "js/bot-work.js",
  "/js/bot-core.js", "js/bot-core.js",
  "/js/bot-avatar.js", "js/bot-avatar.js",
  "/js/bot-sound.js", "js/bot-sound.js",
  "/js/bot-store.js", "js/bot-store.js",
  "/js/bot-ui.js", "js/bot-ui.js",
  "/js/bot-pages.js", "js/bot-pages.js",
  "/js/bot-emoji.js", "js/bot-emoji.js",
  "/js/sync.js", "js/sync.js",
  "/js/replies.js", "js/replies.js",
  "/js/remote.js", "js/remote.js",
  "/js/computer-settings.js", "js/computer-settings.js",
  "/js/tasks.js", "js/tasks.js",
  "/js/images.js", "js/images.js",
  "/css/tasks.css", "css/tasks.css",
  "/css/images.css", "css/images.css",
  "/js/attach.js", "js/attach.js",
  "/js/app.js", "js/app.js",
  "/js/settings.js", "js/settings.js",
  "/js/supabase-config.js", "js/supabase-config.js",
  "/js/auth.js", "js/auth.js",
  "/js/vendor/supabase.js", "js/vendor/supabase.js"
];

const ROOT_PREFIX = ROOT.replace(/[\\/]+$/, "") + "/";
const STATIC_PATHS = new Map();
for (let i = 0; i < STATIC_ROUTES.length; i += 2) {
  STATIC_PATHS.set(STATIC_ROUTES[i], ROOT_PREFIX + STATIC_ROUTES[i + 1]);
}

function serveStatic(req, res, pathname) {
  const filePath = STATIC_PATHS.get(pathname);
  if (!filePath) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
    return;
  }
  fs.stat(filePath, function (err, stat) {
    if (err || !stat.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "Content-Length": stat.size,
      "Cache-Control": "no-cache",
      "Access-Control-Allow-Origin": "*"
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer(function (req, res) {
  const url = new URL(req.url, "http://" + (req.headers.host || "localhost"));
  const pathname = url.pathname;

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization"
    });
    res.end();
    return;
  }

  if (pathname === "/api/health" && req.method === "GET") {
    shared.sendJSON(res, 200, {
      ok: true,
      provider: "nvidia-nim",
      keyConfigured: !!shared.getApiKey()
    });
    return;
  }

  if (pathname === "/api/usage" && req.method === "GET") {
    shared.usageReport(req.headers.authorization)
      .then(function (r) { shared.sendJSON(res, r.status, r.body); })
      .catch(function (err) { shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } }); });
    return;
  }

  if (pathname === "/api/account/delete" && req.method === "POST") {
    shared.deleteAccount(req.headers.authorization)
      .then(function (r) { shared.sendJSON(res, r.status, r.body); })
      .catch(function (err) { shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } }); });
    return;
  }

  /* share links: /api/share (owner) and /s/<id> (public read-only page) */
  if (pathname.startsWith("/s/") && (req.method === "GET" || req.method === "HEAD")) {
    require("./shares").sharePage(decodeURIComponent(pathname.slice(3)), res, req.headers)
      .catch(function (err) { shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } }); });
    return;
  }
  if (pathname === "/api/share") {
    const shares = require("./shares");
    (req.method === "POST" ? shared.readBody(req) : Promise.resolve(""))
      .then(function (raw) {
        let body;
        try { body = JSON.parse(raw || "{}"); }
        catch (e) { shared.sendJSON(res, 400, { error: { message: "Invalid JSON body" } }); return null; }
        return shares.shareApi(req.method, { id: url.searchParams.get("id") || "" }, body, req.headers.authorization, req.headers);
      })
      .then(function (r) { if (r) shared.sendJSON(res, r.status, r.body); })
      .catch(function (err) { shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } }); });
    return;
  }

  if (pathname === "/api/report") {
    const reports = require("./reports");
    (req.method === "POST" ? shared.readBody(req) : Promise.resolve(""))
      .then(function (raw) {
        let body;
        try { body = JSON.parse(raw || "{}"); }
        catch (e) { shared.sendJSON(res, 400, { error: { message: "Invalid JSON body" } }); return null; }
        return reports.reportApi(req.method, body, req.headers.authorization);
      })
      .then(function (r) { if (r) shared.sendJSON(res, r.status, r.body); })
      .catch(function (err) { shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } }); });
    return;
  }

  if (pathname === "/api/speak") {
    (req.method === "POST" ? shared.readBody(req) : Promise.resolve(""))
      .then(function (raw) { return require("./speak").speakApi(req.method, raw, req.headers.authorization, req.url); })
      .then(function (r) {
        if (!r.audio) { shared.sendJSON(res, r.status, r.body); return; }
        res.writeHead(200, { "Content-Type": "audio/wav", "Cache-Control": "no-store" });
        res.end(r.audio);
      })
      .catch(function (err) { shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } }); });
    return;
  }

  /* scheduled tasks: /api/tasks, /api/tasks/tick (pg_cron), /api/push */
  if (pathname === "/api/tasks" || pathname === "/api/tasks/tick" || pathname === "/api/push") {
    const tasks = require("./tasks");
    const query = new URL(req.url, "http://localhost").searchParams;
    const needsBody = req.method === "POST" || req.method === "PATCH" || req.method === "DELETE";
    (needsBody ? shared.readBody(req) : Promise.resolve(""))
      .then(function (raw) {
        let body;
        try { body = JSON.parse(raw || "{}"); }
        catch (e) { shared.sendJSON(res, 400, { error: { message: "Invalid JSON body" } }); return null; }
        if (pathname === "/api/tasks/tick") {
          return req.method === "POST" ? tasks.tick(req.headers) : { status: 404, body: { error: { message: "Use POST" } } };
        }
        if (pathname === "/api/push") return tasks.pushApi(req.method, body, req.headers.authorization);
        return tasks.tasksApi(req.method, query, body, req.headers.authorization);
      })
      .then(function (r) { if (r) shared.sendJSON(res, r.status, r.body); })
      .catch(function (err) { shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } }); });
    return;
  }

  if (pathname === "/api/connectors" || pathname === "/api/connectors/callback" || pathname === "/oauth/client.json") {
    const connectors = require("./connectors");
    const query = pathname === "/oauth/client.json" ? new URLSearchParams("cimd=1") : url.searchParams;
    if (pathname === "/api/connectors/callback") {
      connectors.callback(query, req.headers)
        .then(function (r) { res.writeHead(r.status, { "Content-Type": "text/html; charset=utf-8" }); res.end(r.html); })
        .catch(function (err) { shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } }); });
      return;
    }
    (req.method === "POST" || req.method === "PATCH" ? shared.readBody(req) : Promise.resolve(""))
      .then(function (raw) {
        let body;
        try { body = JSON.parse(raw || "{}"); }
        catch (e) { return { status: 400, body: { error: { message: "Invalid JSON body" } } }; }
        return connectors.api(req.method, query, body, req.headers.authorization, req.headers);
      })
      .then(function (r) { shared.sendJSON(res, r.status, r.body); })
      .catch(function (err) { shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } }); });
    return;
  }

  if (pathname === "/api/images" && req.method === "POST") {
    shared.readBody(req)
      .then(function (raw) {
        let body;
        try { body = JSON.parse(raw || "{}"); }
        catch (e) { return { status: 400, body: { error: { message: "Invalid JSON body" } } }; }
        return require("./images").generate(body, req.headers.authorization);
      })
      .then(function (r) { shared.sendJSON(res, r.status, r.body); })
      .catch(function (err) { shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } }); });
    return;
  }

  if (pathname === "/api/chat" && req.method === "GET" && url.searchParams.get("wait")) {
    require("./replies").wait(url.searchParams.get("wait"), req.headers.authorization, { gone: function () { return res.destroyed; } })
      .then(function (r) { shared.sendJSON(res, r.status, r.body); })
      .catch(function (err) { shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } }); });
    return;
  }

  if (pathname === "/api/chat" && req.method === "POST") {
    shared.readBody(req)
      .then(function (raw) {
        let parsed;
        try { parsed = JSON.parse(raw || "{}"); }
        catch (e) { shared.sendJSON(res, 400, { error: { message: "Invalid JSON body" } }); return; }
        return shared.proxyChat(parsed, res, { authorization: req.headers.authorization });
      })
      .catch(function (err) {
        try { shared.sendJSON(res, 500, { error: { message: String(err && err.message || err) } }); } catch (e) { /* headers sent */ }
      });
    return;
  }

  if (pathname.startsWith("/api/")) {
    shared.sendJSON(res, 404, { error: { message: "Unknown API endpoint" } });
    return;
  }

  serveStatic(req, res, pathname);
});

server.listen(PORT, function () {
  console.log("Lumina backend running on http://localhost:" + PORT);
  console.log("  NVIDIA key: " + (shared.getApiKey() ? "configured" : "MISSING — set NVIDIA_API_KEY in server/.env"));
  console.log("  Models: " + Object.keys(shared.MODELS).map(function (k) { return k + " -> " + shared.MODELS[k].id; }).join(", "));
});

/* availability guard: a stray stream error must never take the backend down */
process.on("uncaughtException", function (err) {
  console.error("[uncaught]", err && (err.stack || err.message || err));
});
process.on("unhandledRejection", function (err) {
  console.error("[unhandledRejection]", err && (err.stack || err.message || err));
});
