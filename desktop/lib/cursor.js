/* The agent's presence on screen: a transparent, click-through, always-on-top
   window over the primary display. While Lumina Code controls the computer it
   draws a neon blue and purple glow around the screen edge and its own
   labelled cursor, which glides to the spot before the real mouse moves and
   pulses on a click. It never takes focus or mouse events.
   start() raises it, stop() (hide) removes it. It also goes away on its own
   if nobody calls stop() for a long while.
   Everything here is cosmetic: if the overlay can't be made (some Linux
   compositors), the action still runs, just without it.                */
"use strict";

const { BrowserWindow, screen } = require("electron");

const GLIDE_MS = 380;
const FAILSAFE_MS = 120000;

const PAGE = "<!doctype html><meta charset=utf-8><style>" +
  "@property --a{syntax:'<angle>';inherits:false;initial-value:0deg}" +
  "html,body{margin:0;height:100%;overflow:hidden;background:transparent;pointer-events:none}" +
  "#g{position:fixed;inset:0;opacity:0;transition:opacity .35s;" +
  "box-shadow:inset 0 0 26px 3px rgba(34,211,238,.8),inset 0 0 90px 14px rgba(168,85,247,.5);" +
  "animation:p 2.2s ease-in-out infinite alternate}" +
  "#g::before{content:'';position:absolute;inset:0;padding:3px;" +
  "background:conic-gradient(from var(--a),#22d3ee,#6366f1,#a855f7,#22d3ee);" +
  "-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;" +
  "mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0);animation:s 4s linear infinite}" +
  "@keyframes s{to{--a:360deg}}" +
  "@keyframes p{from{filter:brightness(.8)}to{filter:brightness(1.25)}}" +
  "body.on #g{opacity:1}body.off #g,body.off #c,body.off .r{visibility:hidden}" +
  "#c{position:fixed;left:0;top:0;opacity:0;transform:translate(-100px,-100px);will-change:transform;" +
  "transition:transform " + GLIDE_MS + "ms cubic-bezier(.22,.8,.3,1),opacity .2s}" +
  "#c svg{display:block;margin:-14px 0 0 -20px;filter:drop-shadow(0 0 6px rgba(99,102,241,.9)) drop-shadow(0 2px 4px rgba(0,0,0,.45))}" +
  "#c b{position:absolute;left:6px;top:14px;font:600 11px/1 system-ui,sans-serif;color:#fff;" +
  "background:linear-gradient(90deg,#22d3ee,#a855f7);padding:4px 8px;border-radius:999px;white-space:nowrap;" +
  "box-shadow:0 0 10px rgba(99,102,241,.7)}" +
  ".r{position:fixed;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;border:2px solid #22d3ee;" +
  "box-shadow:0 0 8px #a855f7;animation:r .5s ease-out forwards}" +
  "@keyframes r{to{transform:scale(3.2);opacity:0}}" +
  "</style><body><div id=g></div><div id=c><svg width=22 height=26 viewBox='0 0 22 26'>" +
  "<defs><linearGradient id=k x1=0 y1=0 x2=1 y2=1><stop offset=0 stop-color='#2b2a78'/><stop offset=1 stop-color='#5b21b6'/></linearGradient>" +
  "<linearGradient id=e x1=0 y1=0 x2=0 y2=1><stop offset=0 stop-color='#22d3ee'/><stop offset=.5 stop-color='#6366f1'/><stop offset=1 stop-color='#c026d3'/></linearGradient></defs>" +
  "<path d='M2 1.5L20 14 9.5 16.2 4.2 24.5 2 23z' fill='url(#k)' stroke='#fff' stroke-width='1.6' stroke-linejoin='round'/>" +
  "<path d='M2 1.5L5.6 4v17.6l-1.4 2.9L2 23z' fill='url(#e)'/>" +
  "</svg><b>Lumina</b></div><script>" +
  "var c=document.getElementById('c');" +
  "window.glow=function(){document.body.className='on'};" +
  "window.go=function(x,y){c.style.opacity=1;c.style.transform='translate('+x+'px,'+y+'px)'};" +
  "window.pulse=function(x,y){var r=document.createElement('i');r.className='r';r.style.left=x+'px';r.style.top=y+'px';" +
  "document.body.appendChild(r);setTimeout(function(){r.remove()},600)};" +
  "window.shot=function(off){document.body.className=off?'off':'on'};" +
  "</script>";

let win = null;
let ready = null;
let failsafe = null;
let lastDisplayId = null;

function destroy() {
  clearTimeout(failsafe);
  failsafe = null;
  const w = win;
  win = null;
  ready = null;
  if (w && !w.isDestroyed()) w.destroy();
}

function arm() {
  clearTimeout(failsafe);
  failsafe = setTimeout(destroy, FAILSAFE_MS);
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
    if (win && !win.isDestroyed()) {
      win.showInactive();
      return win.webContents.executeJavaScript("glow()");
    }
  });
  return ready;
}

/* physical screen pixels (what the input scripts use) -> overlay CSS pixels */
function toOverlay(px, py) {
  const d = screen.getPrimaryDisplay();
  const f = d.scaleFactor || 1;
  return { x: Math.round(px / f - d.bounds.x), y: Math.round(py / f - d.bounds.y) };
}

/* Raise the glow (and keep it up) for the whole time the agent has control. */
async function start() {
  try { await ensure(); arm(); } catch (e) { /* cosmetic only */ }
}

/* Glide to a physical point; resolves when the cursor has arrived. */
async function glide(px, py) {
  try {
    await ensure();
    if (!win || win.isDestroyed()) return;
    const p = toOverlay(px, py);
    await win.webContents.executeJavaScript("go(" + p.x + "," + p.y + ")");
    await new Promise(function (r) { setTimeout(r, GLIDE_MS + 40); });
    arm();
  } catch (e) { /* cosmetic only */ }
}

async function pulse(px, py) {
  try {
    if (!win || win.isDestroyed()) return;
    const p = toOverlay(px, py);
    await win.webContents.executeJavaScript("pulse(" + p.x + "," + p.y + ")");
    arm();
  } catch (e) { /* cosmetic only */ }
}

/* Hide the glow and cursor while a screenshot is taken so the model sees the
   real screen, then bring them back. */
async function hideForShot() {
  try {
    if (!win || win.isDestroyed()) return;
    await ready;
    await win.webContents.executeJavaScript("shot(true)");
    await new Promise(function (r) { setTimeout(r, 120); });   /* let the compositor drop it */
  } catch (e) { /* cosmetic only */ }
}

async function showAfterShot() {
  try {
    if (!win || win.isDestroyed()) return;
    await win.webContents.executeJavaScript("shot(false)");
  } catch (e) { /* cosmetic only */ }
}

module.exports = { start: start, glide: glide, pulse: pulse, hide: destroy, hideForShot: hideForShot, showAfterShot: showAfterShot };
