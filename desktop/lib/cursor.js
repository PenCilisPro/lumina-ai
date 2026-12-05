/* The agent's cursor: a transparent, click-through, always-on-top window
   over the primary display. Before Lumina Code moves or clicks the real
   mouse, a labelled cursor glides to the spot and pulses on a click, so you
   can see what it is doing. It never takes focus or mouse events, and it
   goes away a few seconds after the last action.
   Everything here is cosmetic: if the overlay can't be made (some Linux
   compositors), the action still runs, just without the cursor.        */
"use strict";

const { BrowserWindow, screen } = require("electron");

const GLIDE_MS = 380;
const IDLE_MS = 4000;

const PAGE = "<!doctype html><meta charset=utf-8><style>" +
  "html,body{margin:0;height:100%;overflow:hidden;background:transparent;pointer-events:none}" +
  "#c{position:fixed;left:0;top:0;opacity:0;transform:translate(-100px,-100px);will-change:transform;" +
  "transition:transform " + GLIDE_MS + "ms cubic-bezier(.22,.8,.3,1),opacity .2s}" +
  "#c svg{display:block;filter:drop-shadow(0 2px 4px rgba(0,0,0,.45))}" +
  "#c b{position:absolute;left:18px;top:20px;font:600 11px/1 system-ui,sans-serif;color:#fff;" +
  "background:#7c6cf0;padding:4px 8px;border-radius:999px;white-space:nowrap}" +
  ".r{position:fixed;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;border:2px solid #7c6cf0;" +
  "animation:r .5s ease-out forwards}" +
  "@keyframes r{to{transform:scale(3.2);opacity:0}}" +
  "</style><div id=c><svg width=22 height=26 viewBox='0 0 22 26'>" +
  "<path d='M2 1.5v19l5.2-4.6 3.4 7.6 3.1-1.4-3.4-7.5 7-.3z' fill='#7c6cf0' stroke='#fff' stroke-width='1.6' stroke-linejoin='round'/>" +
  "</svg><b>Lumina</b></div><script>" +
  "var c=document.getElementById('c');" +
  "window.go=function(x,y){c.style.opacity=1;c.style.transform='translate('+x+'px,'+y+'px)'};" +
  "window.pulse=function(x,y){var r=document.createElement('i');r.className='r';r.style.left=x+'px';r.style.top=y+'px';" +
  "document.body.appendChild(r);setTimeout(function(){r.remove()},600)};" +
  "</script>";

let win = null;
let ready = null;
let idle = null;
let lastDisplayId = null;

function destroy() {
  clearTimeout(idle);
  idle = null;
  const w = win;
  win = null;
  ready = null;
  if (w && !w.isDestroyed()) w.destroy();
}

function ensure() {
  const d = screen.getPrimaryDisplay();
  if (win && !win.isDestroyed() && lastDisplayId === d.id) return ready;
  destroy();
  lastDisplayId = d.id;
  const b = d.bounds;
  win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    transparent: true, frame: false, hasShadow: false, resizable: false, movable: false,
    focusable: false, skipTaskbar: true, show: false, fullscreenable: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, "screen-saver");
  if (process.platform === "darwin") win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.on("closed", function () { win = null; ready = null; });
  ready = win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(PAGE)).then(function () {
    if (win && !win.isDestroyed()) win.showInactive();
  });
  return ready;
}

/* physical screen pixels (what the input scripts use) -> overlay CSS pixels */
function toOverlay(px, py) {
  const d = screen.getPrimaryDisplay();
  const f = d.scaleFactor || 1;
  return { x: Math.round(px / f - d.bounds.x), y: Math.round(py / f - d.bounds.y) };
}

/* Glide to a physical point; resolves when the cursor has arrived.
   click: also pulse there once it has arrived (call after the glide). */
async function glide(px, py) {
  try {
    await ensure();
    if (!win || win.isDestroyed()) return;
    const p = toOverlay(px, py);
    await win.webContents.executeJavaScript("go(" + p.x + "," + p.y + ")");
    await new Promise(function (r) { setTimeout(r, GLIDE_MS + 40); });
    clearTimeout(idle);
    idle = setTimeout(destroy, IDLE_MS);
  } catch (e) { /* cosmetic only */ }
}

async function pulse(px, py) {
  try {
    if (!win || win.isDestroyed()) return;
    const p = toOverlay(px, py);
    await win.webContents.executeJavaScript("pulse(" + p.x + "," + p.y + ")");
    clearTimeout(idle);
    idle = setTimeout(destroy, IDLE_MS);
  } catch (e) { /* cosmetic only */ }
}

module.exports = { glide: glide, pulse: pulse, hide: destroy };
