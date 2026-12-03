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
  secretSet: call("desktop:secretSet"),
  githubCheck: call("desktop:githubCheck"),
  googleConnect: call("desktop:googleConnect"),
  googleDisconnect: call("desktop:googleDisconnect"),
  openPath: call("desktop:openPath"),
  mcpList: call("desktop:mcpList"),
  mcpPresets: call("desktop:mcpPresets"),
  mcpAdd: call("desktop:mcpAdd"),
  mcpRemove: call("desktop:mcpRemove"),
  mcpRestart: call("desktop:mcpRestart"),
  mcpToken: call("desktop:mcpToken"),
  skillsList: call("desktop:skillsList"),
  skillsInstall: call("desktop:skillsInstall"),
  skillsInstallText: call("desktop:skillsInstallText"),
  skillsRemove: call("desktop:skillsRemove"),
  skillsOpenFolder: call("desktop:skillsOpenFolder")
});
