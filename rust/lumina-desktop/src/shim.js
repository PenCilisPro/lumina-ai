/* window.luminaDesktop — same surface the Electron preload exposed, so the UI is unchanged. */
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
    openPath: function (p) { return inv("open_path", { path: p == null ? "." : String(p) }); }
  };
})();
