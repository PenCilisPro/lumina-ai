/* window.luminaDesktop: the bridge the bundled UI uses to reach the computer (js/agent.js, js/auth.js).
   The website never has it. */
(function () {
  if (window.luminaDesktop || !window.__TAURI_INTERNALS__) return;
  var inv = window.__TAURI_INTERNALS__.invoke;
  window.luminaDesktop = {
    info: function () { return inv("info"); },
    pickFolder: function () { return inv("pick_folder"); },
    setCwd: function (dir) { return inv("set_cwd", { dir: dir == null ? "" : String(dir) }); },
    describe: function (call) { return inv("describe", { call: call }); },
    run: function (id, call) { return inv("run", { id: String(id), call: call }); },
    cancel: function (id) { return inv("cancel", { id: String(id) }); },
    secretSet: function (key, value) { return inv("secret_set", { key: String(key), value: value == null ? "" : String(value) }); },
    githubCheck: function () { return inv("github_check"); },
    googleConnect: function () { return inv("google_connect"); },
    googleDisconnect: function () { return inv("google_disconnect"); },
    openPath: function (p) { return inv("open_path", { path: p == null ? "." : String(p) }); },
    computerBegin: function () { return inv("computer_begin"); },
    computerEnd: function () { return inv("computer_end"); },
    authRedirectUrl: function () { return inv("auth_redirect_url"); },
    authGoogle: function (url) { return inv("auth_google", { authUrl: String(url || "") }); },
    authCancel: function () { return inv("auth_cancel"); }
  };
  /* Updates install only while nothing is streaming: chat, bot and Lumina Code all mark
     their composer with .generating. Report changes, and every 30s in case one was missed. */
  var last = null, sent = 0;
  setInterval(function () {
    var busy = !!document.querySelector(".generating");
    if (busy === last && Date.now() - sent < 30000) return;
    last = busy; sent = Date.now();
    inv("ui_busy", { busy: busy }).catch(function () {});
  }, 2000);
})();
