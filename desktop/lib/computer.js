/* Computer use for Lumina Code: screenshots, mouse and keyboard.
   Screenshots come from Electron (desktopCapturer). Input goes through
   the OS: PowerShell + user32 on Windows, xdotool on Linux, osascript +
   cliclick on macOS. Text and keys reach the scripts as environment
   variables, never pasted into the script source.
   Coordinates the model gives are in screenshot pixels; they are scaled
   back to real screen pixels here.                                    */
"use strict";

const { desktopCapturer, screen } = require("electron");
const { execFile } = require("child_process");
const cursor = require("./cursor");

const SHOT_MAX_W = 1280;
let acting = false;    /* true while we send input ourselves */
let lastShot = null;   /* { w, h, physW, physH, ox, oy } */

function display() {
  const d = screen.getPrimaryDisplay();
  return {
    physW: Math.round(d.size.width * d.scaleFactor),
    physH: Math.round(d.size.height * d.scaleFactor),
    ox: Math.round(d.bounds.x * d.scaleFactor),
    oy: Math.round(d.bounds.y * d.scaleFactor)
  };
}

async function screenshot() {
  await cursor.hideForShot();   /* keep the glow and cursor out of the picture the model sees */
  try { return await capture(); } finally { cursor.showAfterShot(); }
}

async function capture() {
  const d = display();
  const scale = Math.min(1, SHOT_MAX_W / d.physW);
  const w = Math.round(d.physW * scale), h = Math.round(d.physH * scale);
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: w, height: h } });
  const primary = String(screen.getPrimaryDisplay().id);
  const src = sources.find(function (s) { return s.display_id === primary; }) || sources[0];
  if (!src) throw new Error("No screen available to capture.");
  const img = src.thumbnail;
  const size = img.getSize();
  lastShot = { w: size.width, h: size.height, physW: d.physW, physH: d.physH, ox: d.ox, oy: d.oy };
  return { dataUrl: "data:image/jpeg;base64," + img.toJPEG(70).toString("base64"), width: size.width, height: size.height };
}

function toScreen(x, y) {
  const s = lastShot || Object.assign({ w: display().physW, h: display().physH }, display());
  return {
    x: Math.round(s.ox + Number(x) * s.physW / s.w),
    y: Math.round(s.oy + Number(y) * s.physH / s.h)
  };
}

function exec(file, args, env) {
  return new Promise(function (resolve, reject) {
    execFile(file, args, { env: Object.assign({}, process.env, env || {}), windowsHide: true, timeout: 20000 }, function (err, stdout, stderr) {
      if (err) reject(new Error((stderr || err.message || "").toString().trim().slice(0, 400)));
      else resolve(String(stdout || "").trim());
    });
  });
}

/* ---------------- Windows ---------------- */

const WIN_PRELUDE =
  "$ErrorActionPreference='Stop';" +
  "Add-Type -AssemblyName System.Windows.Forms;" +
  "Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class LI{" +
  "[DllImport(\"user32.dll\")]public static extern bool SetProcessDPIAware();" +
  "[DllImport(\"user32.dll\")]public static extern bool SetCursorPos(int x,int y);" +
  "[DllImport(\"user32.dll\")]public static extern void mouse_event(uint f,int dx,int dy,int d,UIntPtr e);}';" +
  "[void][LI]::SetProcessDPIAware();";

const WIN_ACTIONS = {
  move: "[void][LI]::SetCursorPos([int]$env:LX,[int]$env:LY);",
  click: "[void][LI]::SetCursorPos([int]$env:LX,[int]$env:LY);Start-Sleep -m 40;[LI]::mouse_event(2,0,0,0,[UIntPtr]::Zero);[LI]::mouse_event(4,0,0,0,[UIntPtr]::Zero);",
  double_click: "[void][LI]::SetCursorPos([int]$env:LX,[int]$env:LY);Start-Sleep -m 40;1..2|%{[LI]::mouse_event(2,0,0,0,[UIntPtr]::Zero);[LI]::mouse_event(4,0,0,0,[UIntPtr]::Zero);Start-Sleep -m 60};",
  right_click: "[void][LI]::SetCursorPos([int]$env:LX,[int]$env:LY);Start-Sleep -m 40;[LI]::mouse_event(8,0,0,0,[UIntPtr]::Zero);[LI]::mouse_event(16,0,0,0,[UIntPtr]::Zero);",
  scroll: "[void][LI]::SetCursorPos([int]$env:LX,[int]$env:LY);[LI]::mouse_event(2048,0,0,[int]$env:LD,[UIntPtr]::Zero);",
  type: "[System.Windows.Forms.SendKeys]::SendWait($env:LT);",
  key: "[System.Windows.Forms.SendKeys]::SendWait($env:LT);",
  cursor_position: "$p=[System.Windows.Forms.Cursor]::Position;Write-Output \"$($p.X),$($p.Y)\";"
};

/* SendKeys treats + ^ % ~ ( ) { } [ ] as syntax: wrap each in braces */
function sendKeysText(t) {
  return String(t).replace(/[+^%~(){}[\]]/g, function (c) { return "{" + c + "}"; }).replace(/\r?\n/g, "{ENTER}");
}

const SK_NAMES = {
  enter: "{ENTER}", return: "{ENTER}", tab: "{TAB}", esc: "{ESC}", escape: "{ESC}", backspace: "{BACKSPACE}",
  delete: "{DELETE}", del: "{DELETE}", up: "{UP}", down: "{DOWN}", left: "{LEFT}", right: "{RIGHT}", home: "{HOME}",
  end: "{END}", pageup: "{PGUP}", pagedown: "{PGDN}", space: " ", insert: "{INSERT}"
};
function sendKeysCombo(combo) {
  const parts = String(combo).toLowerCase().split("+").map(function (s) { return s.trim(); }).filter(Boolean);
  let mods = "";
  let key = "";
  parts.forEach(function (p) {
    if (p === "ctrl" || p === "control") mods += "^";
    else if (p === "shift") mods += "+";
    else if (p === "alt") mods += "%";
    else if (p === "win" || p === "super" || p === "cmd" || p === "meta") key = "^{ESC}";   /* SendKeys has no Win key: Ctrl+Esc opens Start */
    else if (/^f([1-9]|1[0-6])$/.test(p)) key = "{" + p.toUpperCase() + "}";
    else key = SK_NAMES[p] || (p.length === 1 ? sendKeysText(p) : "{" + p.toUpperCase() + "}");
  });
  return mods + (mods && key.length > 1 && key.charAt(0) !== "{" ? "(" + key + ")" : key);
}

async function winAct(a, pt) {
  const env = { LX: String(pt.x), LY: String(pt.y) };
  if (a.action === "type") env.LT = sendKeysText(a.text || "");
  if (a.action === "key") env.LT = sendKeysCombo(a.keys || a.text || "");
  if (a.action === "scroll") env.LD = String(-Math.round(Number(a.amount || 3)) * 120 * (a.direction === "up" ? -1 : 1));
  /* -EncodedCommand: the script's quotes can't be mangled by argument quoting */
  const script = Buffer.from(WIN_PRELUDE + WIN_ACTIONS[a.action], "utf16le").toString("base64");
  return exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", script], env);
}

/* ---------------- Linux (xdotool) ---------------- */

async function linuxAct(a, pt) {
  const mv = ["mousemove", String(pt.x), String(pt.y)];
  switch (a.action) {
    case "move": return exec("xdotool", mv);
    case "click": return exec("xdotool", mv.concat(["click", "1"]));
    case "double_click": return exec("xdotool", mv.concat(["click", "--repeat", "2", "1"]));
    case "right_click": return exec("xdotool", mv.concat(["click", "3"]));
    case "scroll": return exec("xdotool", mv.concat(["click", "--repeat", String(Math.abs(a.amount || 3)), a.direction === "up" ? "4" : "5"]));
    case "type": return exec("xdotool", ["type", "--delay", "8", "--", String(a.text || "")]);
    case "key": return exec("xdotool", ["key", "--", String(a.keys || "").replace(/\bctrl\b/gi, "ctrl").replace(/\benter\b/gi, "Return")]);
    case "cursor_position": return exec("xdotool", ["getmouselocation", "--shell"]);
  }
}

/* ---------------- macOS (osascript + cliclick) ---------------- */

async function macAct(a, pt) {
  const at = pt.x + "," + pt.y;
  switch (a.action) {
    case "move": return exec("cliclick", ["m:" + at]);
    case "click": return exec("cliclick", ["c:" + at]);
    case "double_click": return exec("cliclick", ["dc:" + at]);
    case "right_click": return exec("cliclick", ["rc:" + at]);
    case "type": return exec("osascript", ["-e", "tell application \"System Events\" to keystroke (system attribute \"LT\")"], { LT: String(a.text || "") });
    case "key": {
      const parts = String(a.keys || "").toLowerCase().split("+");
      const k = parts.pop();
      const mods = parts.map(function (m) { return { cmd: "command down", ctrl: "control down", alt: "option down", shift: "shift down" }[m]; }).filter(Boolean);
      const codes = { enter: 36, return: 36, tab: 48, esc: 53, escape: 53, backspace: 51, delete: 117, up: 126, down: 125, left: 123, right: 124, space: 49 };
      const press = codes[k] != null ? "key code " + codes[k] : "keystroke \"" + k.replace(/["\\]/g, "") + "\"";
      return exec("osascript", ["-e", "tell application \"System Events\" to " + press + (mods.length ? " using {" + mods.join(", ") + "}" : "")]);
    }
    case "scroll": throw new Error("Scrolling is not supported on macOS yet; use keys (pagedown/pageup).");
    case "cursor_position": return exec("cliclick", ["p"]);
  }
}

/* ---------------- public ---------------- */

function describe(a) {
  switch (a.action) {
    case "click": case "double_click": case "right_click": case "move":
      return a.action.replace("_", " ") + " at (" + a.x + ", " + a.y + ")";
    case "type": return "type: " + String(a.text || "").slice(0, 200);
    case "key": return "press: " + String(a.keys || "");
    case "scroll": return "scroll " + (a.direction || "down") + " at (" + a.x + ", " + a.y + ")";
    default: return String(a.action || "");
  }
}

const ACTIONS = ["screenshot", "move", "click", "double_click", "right_click", "scroll", "type", "key", "cursor_position"];

async function act(a) {
  if (ACTIONS.indexOf(a.action) < 0) return { ok: false, output: "Unknown computer action. Use one of: " + ACTIONS.join(", ") };
  if (a.action === "screenshot") {
    const s = await screenshot();
    return { ok: true, output: "Screenshot " + s.width + "x" + s.height + ". Click coordinates are pixels of this picture: x 0-" + (s.width - 1) + ", y 0-" + (s.height - 1) + ".", image: s.dataUrl, summary: s.width + "×" + s.height };
  }
  const needsPoint = ["move", "click", "double_click", "right_click", "scroll"].indexOf(a.action) >= 0;
  if (needsPoint && (a.x == null || a.y == null)) return { ok: false, output: a.action + " needs x and y (screenshot pixels)." };
  if (needsPoint) {
    /* a point outside the picture means the model is guessing the screen size: tell it, don't click somewhere random */
    if (!lastShot) return { ok: false, output: "Take a screenshot first: coordinates are pixels in the latest screenshot." };
    const x = Number(a.x), y = Number(a.y);
    if (!(x >= 0 && x < lastShot.w && y >= 0 && y < lastShot.h)) {
      return { ok: false, output: "(" + a.x + ", " + a.y + ") is outside the screenshot, which is " + lastShot.w + "x" + lastShot.h + ". Valid x is 0-" + (lastShot.w - 1) + ", valid y is 0-" + (lastShot.h - 1) + ". Pick a point inside the picture you were given." };
    }
  }
  const pt = needsPoint ? toScreen(a.x, a.y) : { x: 0, y: 0 };
  const fn = process.platform === "win32" ? winAct : process.platform === "darwin" ? macAct : linuxAct;
  acting = true;   /* our own synthesized keys (Esc) must not trip the stop shortcut */
  try {
    if (needsPoint) await cursor.glide(pt.x, pt.y);   /* show where it is going before it acts */
    const out = await fn(a, pt);
    if (/click/.test(a.action)) cursor.pulse(pt.x, pt.y);
    /* give the UI a moment to react before the next screenshot */
    await new Promise(function (r) { setTimeout(r, 350); });
    return { ok: true, output: (out ? out + "\n" : "") + "Done: " + describe(a) + ". Take a screenshot to see the result.", summary: "Done" };
  } catch (e) {
    const hint = process.platform === "linux" ? " (needs xdotool)" : process.platform === "darwin" ? " (needs cliclick: brew install cliclick, and Accessibility permission)" : "";
    return { ok: false, output: "Computer action failed" + hint + ": " + e.message };
  } finally { acting = false; }
}

module.exports = { act: act, describe: describe, start: cursor.start, stop: cursor.hide, isActing: function () { return acting; } };
