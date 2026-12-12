#!/usr/bin/env node
/* Lumina's mouse, keyboard and screenshots on the VM's screen, inside the
   user's container. The runner pipes one JSON action to stdin:
     { action, x?, y?, text?, keys?, direction?, amount? }
   and gets one JSON result back: { ok, output, summary?, image? }.
   Same actions and answers as the desktop app (desktop/lib/computer.js).
   Screenshots are the real screen size, so their pixels are screen pixels.
   The pointer glides to its target, so whoever watches sees it move. */
"use strict";

const { execFileSync, spawnSync } = require("child_process");
const fs = require("fs");

const DIR = "/tmp/.lumina-desktop";
const SHOT = DIR + "/shot.jpg";
const LAST = DIR + "/last-shot.json";
const ACTIONS = ["screenshot", "move", "click", "double_click", "right_click", "scroll", "type", "key", "cursor_position"];
const POINT = ["move", "click", "double_click", "right_click", "scroll"];
const ENV = Object.assign({}, process.env, { DISPLAY: ":1" });

function x(cmd, args) {
  return execFileSync(cmd, args, { env: ENV, timeout: 20000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

function ensureScreen() {
  const r = spawnSync("sh", ["/opt/lumina/desktop.sh"], { env: process.env, timeout: 30000, encoding: "utf8" });
  if (r.status !== 0) throw new Error(String(r.stdout || r.stderr || "the screen didn't start").trim().slice(0, 300));
}

function screenSize() {
  const m = /dimensions:\s+(\d+)x(\d+)/.exec(x("xdpyinfo", []));
  return m ? { w: Number(m[1]), h: Number(m[2]) } : { w: 1280, h: 800 };
}

function lastShot() {
  try { return JSON.parse(fs.readFileSync(LAST, "utf8")); } catch (e) { return null; }
}

/* glide in small steps from where the pointer is now */
function glide(tx, ty) {
  let cx = tx, cy = ty;
  try {
    const o = x("xdotool", ["getmouselocation", "--shell"]);
    cx = Number(/X=(\d+)/.exec(o)[1]); cy = Number(/Y=(\d+)/.exec(o)[1]);
  } catch (e) { /* jump straight there */ }
  const dist = Math.hypot(tx - cx, ty - cy);
  const steps = Math.min(24, Math.max(1, Math.round(dist / 40)));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;   /* ease in-out */
    x("xdotool", ["mousemove", String(Math.round(cx + (tx - cx) * e)), String(Math.round(cy + (ty - cy) * e))]);
    if (i < steps) sleep(14);
  }
}

const KEY = {
  enter: "Return", return: "Return", tab: "Tab", esc: "Escape", escape: "Escape", backspace: "BackSpace",
  delete: "Delete", del: "Delete", up: "Up", down: "Down", left: "Left", right: "Right", home: "Home", end: "End",
  pageup: "Prior", pagedown: "Next", space: "space", insert: "Insert",
  ctrl: "ctrl", control: "ctrl", shift: "shift", alt: "alt", win: "super", super: "super", cmd: "ctrl", meta: "super"
};
function keyCombo(s) {
  return String(s || "").trim().split(/\s+/).map(function (combo) {
    return combo.split("+").map(function (p) {
      const k = p.trim();
      return KEY[k.toLowerCase()] || (/^f([1-9]|1[0-2])$/i.test(k) ? k.toUpperCase() : k);
    }).join("+");
  }).filter(Boolean);
}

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

function act(a) {
  if (ACTIONS.indexOf(a.action) < 0) return { ok: false, output: "Unknown computer action. Use one of: " + ACTIONS.join(", ") };
  ensureScreen();
  if (a.action === "screenshot") {
    spawnSync("rm", ["-f", SHOT]);
    x("scrot", ["-z", "-q", "70", "-p", SHOT]);   /* -p: the pointer is in the picture */
    const s = screenSize();
    fs.writeFileSync(LAST, JSON.stringify({ w: s.w, h: s.h }));
    const img = fs.readFileSync(SHOT).toString("base64");
    return {
      ok: true, image: "data:image/jpeg;base64," + img, summary: s.w + "×" + s.h,
      output: "Screenshot " + s.w + "x" + s.h + " of the VM's screen. Click coordinates are pixels of this picture: x 0-" + (s.w - 1) + ", y 0-" + (s.h - 1) + "."
    };
  }
  if (a.action === "cursor_position") {
    return { ok: true, output: x("xdotool", ["getmouselocation", "--shell"]), summary: "Done" };
  }
  if (POINT.indexOf(a.action) >= 0) {
    if (a.x == null || a.y == null) return { ok: false, output: a.action + " needs x and y (screenshot pixels)." };
    const s = lastShot();
    if (!s) return { ok: false, output: "Take a screenshot first: coordinates are pixels in the latest screenshot." };
    const px = Number(a.x), py = Number(a.y);
    if (!(px >= 0 && px < s.w && py >= 0 && py < s.h)) {
      return { ok: false, output: "(" + a.x + ", " + a.y + ") is outside the screenshot, which is " + s.w + "x" + s.h + ". Valid x is 0-" + (s.w - 1) + ", valid y is 0-" + (s.h - 1) + ". Pick a point inside the picture you were given." };
    }
    glide(Math.round(px), Math.round(py));
  }
  switch (a.action) {
    case "move": break;
    case "click": x("xdotool", ["click", "1"]); break;
    case "double_click": x("xdotool", ["click", "--repeat", "2", "--delay", "80", "1"]); break;
    case "right_click": x("xdotool", ["click", "3"]); break;
    case "scroll": x("xdotool", ["click", "--repeat", String(Math.min(Math.abs(Number(a.amount) || 3), 30)), a.direction === "up" ? "4" : "5"]); break;
    case "type": x("xdotool", ["type", "--delay", "12", "--", String(a.text || "")]); break;
    case "key": {
      const keys = keyCombo(a.keys || a.text);
      if (!keys.length) return { ok: false, output: "key needs keys, e.g. \"ctrl+l\" or \"enter\"." };
      x("xdotool", ["key", "--delay", "40", "--"].concat(keys));
      break;
    }
  }
  sleep(350);   /* let the page react before the next screenshot */
  return { ok: true, output: "Done: " + describe(a) + ". Take a screenshot to see the result.", summary: "Done" };
}

if (require.main === module) {
let input = "";
process.stdin.on("data", function (d) { input += d; if (input.length > 200000) process.exit(1); });
process.stdin.on("end", function () {
  let r;
  try {
    const a = JSON.parse(input || "{}");
    r = act(a && typeof a === "object" ? a : {});
  } catch (e) {
    r = { ok: false, output: "Computer action failed: " + String(e && (e.stderr || e.message) || e).trim().slice(0, 400) };
  }
  process.stdout.write(JSON.stringify(r));
});
}

module.exports = { keyCombo: keyCombo, describe: describe };
