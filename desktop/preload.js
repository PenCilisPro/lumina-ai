/* Lumina desktop — the bridge the bundled UI uses to reach the computer.
   Exposed as window.luminaDesktop; the web build never has it.        */
"use strict";
const { contextBridge, ipcRenderer } = require("electron");

function call(name) {
  return function () {
    return ipcRenderer.invoke.apply(ipcRenderer, [name].concat(Array.prototype.slice.call(arguments)));
  };
}

contextBridge.exposeInMainWorld("luminaDesktop", {
  info: call("desktop:info"),
  pickFolder: call("desktop:pickFolder"),
  setCwd: call("desktop:setCwd"),
  describe: call("desktop:describe"),
  run: call("desktop:run"),
  cancel: call("desktop:cancel"),
  computerBegin: call("desktop:computerBegin"),
  computerEnd: call("desktop:computerEnd"),
  onComputerStop: function (cb) { ipcRenderer.on("desktop:computerStop", function () { cb(); }); },
  secretSet: call("desktop:secretSet"),
  githubCheck: call("desktop:githubCheck"),
  googleConnect: call("desktop:googleConnect"),
  googleDisconnect: call("desktop:googleDisconnect"),
  authRedirectUrl: call("desktop:authRedirectUrl"),
  authGoogle: call("desktop:authGoogle"),
  authCancel: call("desktop:authCancel"),
  openPath: call("desktop:openPath"),
  /* a chat reply finished while the window was away (js/replies.js) */
  replyDone: call("desktop:replyDone"),
  onOpenChat: function (cb) { ipcRenderer.on("desktop:openChat", function (e, id) { cb(id); }); },
  /* Lumina Bot: an event in the calendar app; the window, from a notification */
  openEvent: call("desktop:openEvent"),
  show: call("desktop:show"),
  files: { pdf: call("files:pdf") },
  /* Lumina Bot: jobs with files in an allowed folder (js/bot-work.js) */
  work: {
    folders: call("work:folders"),
    addFolder: call("work:addFolder"),
    start: call("work:start"),
    events: call("work:events"),
    answer: call("work:answer"),
    stop: call("work:stop"),
    onEvent: function (cb) { ipcRenderer.on("work:event", function (e, id, ev) { cb(id, ev); }); }
  },
  /* Lumina's own voice (js/tts.js) */
  voice: {
    status: call("voice:status"),
    prepare: call("voice:prepare"),
    warm: call("voice:warm"),
    say: call("voice:say"),
    skip: call("voice:skip"),
    onStatus: function (cb) { ipcRenderer.on("voice:status", function (e, st) { cb(st); }); },
    onAudio: function (cb) { ipcRenderer.on("voice:audio", function (e, m) { cb(m); }); }
  },
  /* updates: Settings → About and the corner button (js/updates.js) */
  updates: {
    status: call("update:status"),
    check: call("update:check"),
    install: call("update:install"),
    download: call("update:download"),
    onStatus: function (cb) { ipcRenderer.on("update:status", function (e, st) { cb(st); }); },
    onOpenSettings: function (cb) { ipcRenderer.on("update:openSettings", function () { cb(); }); }
  },
  /* background mode: work sent from the phone or the web */
  remote: {
    status: call("remote:status"),
    setEnabled: call("remote:setEnabled"),
    addFolder: call("remote:addFolder"),
    removeFolder: call("remote:removeFolder"),
    setName: call("remote:setName"),
    forget: call("remote:forget"),
    setTray: call("remote:setTray"),
    setLoginStart: call("remote:setLoginStart"),
    onStatus: function (cb) { ipcRenderer.on("remote:status", function (e, st) { cb(st); }); },
    onOpenSettings: function (cb) { ipcRenderer.on("remote:openSettings", function () { cb(); }); }
  }
});
