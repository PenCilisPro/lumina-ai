/* Lumina AI — Lumina Bot's characters, drawn in code.
   A canvas port of the iPhone app's painter (ios-bot/LumiWidgets/Mascot.swift):
   a soft gradient blob, or Lumi's crescent moon, with a face that blinks,
   looks around, listens, thinks and talks. Same proportions, so a companion
   looks the same on both. New faces go at the end of FACES there and here.

     LM.botAvatar.html(companion, size, { mood, live })  -> markup for a list
     LM.botAvatar.paint(root)     draw every avatar in root (call after insert)
     LM.botAvatar.mood(el, mood)  change what a live one is doing            */
(function () {
  "use strict";
  window.LM = window.LM || {};

  /* [name, eyes, mouth, extras] */
  const FACES = [
    ["Classic", "pill", "smile"], ["Dots", "dot", "smile"], ["Big eyes", "round", "smile"], ["Cat", "pill", "cat"],
    ["Joyful", "arc", "grin"], ["Calm", "line", "small"], ["Wink", "wink", "grin"], ["Sparkle", "star", "smile"],
    ["In love", "heart", "smile", "blush"], ["Boxy", "square", "flat"], ["Wide", "oval", "grin"], ["Fang", "dot", "fang"],
    ["One eye", "cyclops", "smile"], ["Lashes", "lash", "smile", "blush"], ["Surprised", "round", "oh"], ["Cheeky", "pill", "tongue"],
    ["Freckles", "dot", "smile", "freckles"], ["Serious", "pill", "flat", "brows"], ["Shades", "shades", "grin"],
    ["Shy", "tiny", "small", "blush"], ["Moon", "pill", "smile", "moon"]
  ].map(function (f) { return { name: f[0], eyes: f[1], mouth: f[2], blush: f[3] === "blush", freckles: f[3] === "freckles", brows: f[3] === "brows", moon: f[3] === "moon" }; });
  const SMILES = ["pill", "dot", "tiny", "round", "oval", "square", "line", "lash"];       /* eyes that turn into ^ ^ */
  const BLINKS = ["pill", "dot", "tiny", "round", "oval", "square", "lash", "cyclops"];

  const TAU = Math.PI * 2;
  const reduce = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };

  function rgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return "rgba(" + (n >> 16 & 255) + "," + (n >> 8 & 255) + "," + (n & 255) + "," + a + ")";
  }

  /* o: { t, mood, a, b, animate, face, onLight } on a side × side square */
  function draw(g, side, o) {
    const t = o.t, mood = o.mood, face = o.face, sin = Math.sin;
    /* Lumi has no backdrop: a white face on dark, a black one on light */
    const ink = o.onLight && face.moon ? "0,0,0" : "255,255,255";
    const solid = "rgba(" + ink + ",.96)";
    const bob = o.animate ? sin(t * 1.6) * side * 0.018 : 0;
    const breathe = o.animate ? 1 + sin(t * 1.1) * 0.012 : 1;
    const pulse = mood === "thinking" ? 1 + sin(t * 5) * 0.02 : 1;
    const body = side * 0.72 * breathe * pulse;
    const cx = side / 2, cy = side / 2 + bob, r = body / 2;
    const x0 = cx - r, y0 = cy - r;

    const fillGrad = g.createLinearGradient(x0, y0, x0 + body, y0 + body);
    fillGrad.addColorStop(0, o.a);
    fillGrad.addColorStop(1, o.b);
    function layer(fn) { g.save(); fn(); g.restore(); }
    function glow(path, blur, alpha) {
      layer(function () {
        g.globalAlpha = alpha;
        if ("filter" in g) g.filter = "blur(" + blur + "px)";
        g.fillStyle = fillGrad;
        g.fill(path);
      });
    }
    function ring() {
      if (mood !== "thinking") return;
      layer(function () {
        const rr = r + side * 0.05;
        g.lineWidth = side * 0.018;
        g.lineCap = "round";
        if (g.createConicGradient) {
          const c = g.createConicGradient(t * 2.4, cx, cy);
          c.addColorStop(0, rgba(o.a, 0)); c.addColorStop(0.33, o.b); c.addColorStop(0.66, o.a); c.addColorStop(1, rgba(o.a, 0));
          g.strokeStyle = c;
        } else g.strokeStyle = o.b;
        g.beginPath(); g.arc(cx, cy, rr, 0, TAU); g.stroke();
      });
    }

    if (face.moon) {
      const sway = o.animate ? sin(t * 0.8) * 0.05 : 0;
      g.save();
      g.translate(cx, cy); g.rotate(sway); g.translate(-cx, -cy);
      const moon = crescent(cx, cy, r);
      glow(moon, side * 0.08, mood === "thinking" ? 0.65 + 0.2 * sin(t * 4) : 0.55);
      g.fillStyle = fillGrad; g.fill(moon);
      layer(function () {
        g.clip(moon);
        g.globalAlpha = 0.35;
        const gx = x0 + body * 0.25, gy = y0 + body * 0.3;
        const l = g.createRadialGradient(gx, gy, 0, gx, gy, body * 0.7);
        l.addColorStop(0, "#fff"); l.addColorStop(1, "rgba(255,255,255,0)");
        g.fillStyle = l; g.fill(moon);
      });
      layer(function () {
        g.clip(moon);
        if ("filter" in g) g.filter = "blur(" + side * 0.012 + "px)";
        g.strokeStyle = "rgba(255,255,255,.55)"; g.lineWidth = r * 0.09; g.lineCap = "round";
        g.beginPath(); g.arc(cx, cy, r * 0.8, 200 * Math.PI / 180, 250 * Math.PI / 180); g.stroke();
      });
      g.restore();
      ring();
      [[0.5, -0.42, 0.05, 0], [0.62, -0.2, 0.035, 1.9]].forEach(function (s) {
        const tw = o.animate ? 0.55 + 0.45 * sin(t * 2.2 + s[3]) : 0.9;
        const x = cx + s[0] * body, y = cy + s[1] * body, sr = body * s[2] * (0.8 + 0.2 * tw), q = sr * 0.28;
        g.beginPath();
        g.moveTo(x, y - sr);
        g.quadraticCurveTo(x + q, y - q, x + sr, y);
        g.quadraticCurveTo(x + q, y + q, x, y + sr);
        g.quadraticCurveTo(x - q, y + q, x - sr, y);
        g.quadraticCurveTo(x - q, y - q, x, y - sr);
        g.fillStyle = o.onLight ? rgba(o.b, 0.85 * tw) : "rgba(255,255,255," + 0.85 * tw + ")";
        g.fill();
      });
      /* the face sits in the hollow, as in the app icon */
      const dx = r * 0.24, dy = r * 0.08;
      drawFace(cx + dx * Math.cos(sway) - dy * Math.sin(sway), cy + dx * Math.sin(sway) + dy * Math.cos(sway), body * 0.8);
      return;
    }

    const wobble = mood === "talking" ? 1.6 : mood === "thinking" ? 1.2 : 1;
    const shape = blob(cx, cy, r, o.animate ? t : 0, wobble);
    glow(shape, side * 0.09, mood === "thinking" ? 0.5 + 0.2 * sin(t * 4) : 0.38);
    g.fillStyle = fillGrad; g.fill(shape);
    layer(function () {
      g.clip(shape);
      if ("filter" in g) g.filter = "blur(" + side * 0.05 + "px)";
      g.fillStyle = "rgba(255,255,255,.28)";
      g.beginPath(); g.ellipse(x0 + body * 0.37, y0 + body * 0.23, body * 0.25, body * 0.17, 0, 0, TAU); g.fill();
    });
    ring();
    drawFace(cx, cy, body);

    function drawFace(fx, fy, s) {
      let lx = 0, ly = 0;
      if (o.animate) {
        if (mood === "idle" || mood === "happy") lx = sin(t * 0.45) * s * 0.035;
        else if (mood === "listening") ly = s * 0.04;
        else if (mood === "thinking") { lx = s * 0.05; ly = -s * 0.05; }
      }
      const ey = fy - s * 0.06 + ly, gap = s * 0.17, ew = s * 0.1, eh = s * 0.16;
      const blinking = o.animate && t % 4.3 < 0.13 && mood !== "happy" && mood !== "sleepy";
      if (face.eyes === "shades") shades(fx + lx, ey);
      else if (face.eyes === "cyclops") eye("cyclops", fx + lx, ey, 1);
      else [-1, 1].forEach(function (d) { eye(face.eyes === "wink" ? (d > 0 ? "arc" : "pill") : face.eyes, fx + d * gap + lx, ey, d); });

      if (face.brows) {
        const lift = mood === "thinking" || mood === "listening" ? s * 0.025 : mood === "happy" ? s * 0.015 : 0;
        const by = ey - eh * 0.85 - lift;
        [-1, 1].forEach(function (d) {
          const x = fx + d * gap + lx;
          line([[x - ew * 0.7, by + d * s * 0.008], [x + ew * 0.7, by - d * s * 0.008]], s * 0.022, "rgba(" + ink + ",.9)");
        });
      }
      if (face.blush || mood === "happy" || mood === "talking") {
        [-1, 1].forEach(function (d) { oval(fx + d * gap * 1.45, ey + eh * 0.55 + s * 0.03, s * 0.055, s * 0.03, "rgba(255,122,182,.38)"); });
      }
      if (face.freckles) {
        [-1, 1].forEach(function (d) {
          [[-0.03, 0], [0, 0.022], [0.03, 0]].forEach(function (f) {
            oval(fx + d * gap * 1.35 + f[0] * s, ey + eh * 0.75 + f[1] * s, s * 0.009, s * 0.009, "rgba(0,0,0,.22)");
          });
        });
      }
      mouth(fx + lx * 0.6, fy + s * 0.13 + ly * 0.5);

      function eye(kind, x, y, d) {
        let k = kind;
        if (mood === "sleepy") k = "closed";
        if (mood === "happy" && SMILES.indexOf(kind) >= 0) k = "arc";
        const sq = blinking && BLINKS.indexOf(k) >= 0 ? 0.12 : 1;
        if (k === "arc") curve(x - ew * 0.7, y + eh * 0.12, x, y - eh * 0.55, x + ew * 0.7, y + eh * 0.12, ew * 0.42);
        else if (k === "closed") curve(x - ew * 0.65, y, x, y + eh * 0.35, x + ew * 0.65, y, ew * 0.36);
        else if (k === "line") line([[x - ew * 0.65, y], [x + ew * 0.65, y]], ew * 0.4);
        else if (k === "dot" || k === "tiny") { const q = ew * (k === "tiny" ? 0.36 : 0.55); oval(x, y, q, q * sq); }
        else if (k === "round" || k === "cyclops") {
          const q = ew * (k === "cyclops" ? 1.3 : 0.875);
          oval(x, y, q, q * sq);
          if (sq === 1) {
            const pr = q * 0.45, px = x + lx * 0.6, py = y + ly * 0.6;
            oval(px, py, pr, pr, "rgba(0,0,0,.75)");
            oval(px + pr * 0.25, py - pr * 0.41, pr * 0.35, pr * 0.35, "rgba(255,255,255,.9)");
          }
        } else if (k === "oval") oval(x, y, ew * 0.875, eh * 0.36 * sq);
        else if (k === "square") { const q = ew * 1.3; box(x, y, q, q * sq, Math.min(q, q * sq) * 0.3); }
        else if (k === "star") {
          const q = ew * 0.95, n = q * 0.32;
          poly([[x, y - q], [x + n, y - n], [x + q, y], [x + n, y + n], [x, y + q], [x - n, y + n], [x - q, y], [x - n, y - n]]);
        } else if (k === "heart") {
          const w = ew * 1.6, q = w * 0.27;
          oval(x - w * 0.5 + q, y - w * 0.38 + q, q, q);
          oval(x + w * 0.5 - q, y - w * 0.38 + q, q, q);
          poly([[x - w * 0.49, y - w * 0.16], [x + w * 0.49, y - w * 0.16], [x, y + w * 0.42]]);
        } else {
          box(x, y, ew, eh * sq, Math.min(ew, eh * sq) / 2);
          if (k === "lash" && sq === 1) line([[x + d * ew * 0.35, y - eh * 0.38], [x + d * ew, y - eh * 0.62]], ew * 0.26);
        }
      }
      function shades(x, y) {
        const w = gap * 2 + ew * 2.6, h = eh * (mood === "sleepy" ? 0.7 : 0.95), sy = y - (mood === "happy" ? eh * 0.12 : 0);
        box(x, sy, w, h, h * 0.45, "rgba(0,0,0,.78)");
        line([[x - w / 2 + w * 0.16, sy - h / 2 + h * 0.68], [x - w / 2 + w * 0.3, sy - h / 2 + h * 0.3]], h * 0.13, "rgba(255,255,255,.55)");
      }
      function smile(x, y, w, depth) { curve(x - w, y - s * 0.01, x, y + depth, x + w, y - s * 0.01, s * 0.026); }
      function mouth(x, y) {
        if (mood === "talking") { oval(x, y, s * 0.06, s * (0.0125 + 0.0225 * Math.abs(sin(t * 13)))); return; }
        if (mood === "thinking") { oval(x + s * 0.045, y, s * 0.025, s * 0.02); return; }
        if (mood === "sleepy" || mood === "listening") { line([[x - s * 0.04, y], [x + s * 0.04, y]], s * 0.024); return; }
        const happy = mood === "happy";
        let k = face.mouth;
        if (happy && (k === "flat" || k === "oh")) k = "smile";
        if (k === "grin") {
          const w = happy ? s * 0.13 : s * 0.11;
          g.beginPath(); g.moveTo(x - w, y - s * 0.015); g.lineTo(x + w, y - s * 0.015);
          g.quadraticCurveTo(x, y + (happy ? s * 0.15 : s * 0.12), x - w, y - s * 0.015);
          g.fillStyle = solid; g.fill();
        } else if (k === "cat") {
          const w = s * 0.055;
          g.beginPath(); g.moveTo(x - w * 2, y - s * 0.01);
          g.quadraticCurveTo(x - w, y + s * 0.055, x, y - s * 0.01);
          g.quadraticCurveTo(x + w, y + s * 0.055, x + w * 2, y - s * 0.01);
          g.strokeStyle = solid; g.lineWidth = s * 0.024; g.lineCap = g.lineJoin = "round"; g.stroke();
        } else if (k === "flat") line([[x - s * 0.055, y + s * 0.01], [x + s * 0.055, y + s * 0.01]], s * 0.026);
        else if (k === "oh") oval(x, y + s * 0.02, s * 0.035, s * 0.04);
        else if (k === "small") smile(x, y, s * 0.045, happy ? s * 0.05 : s * 0.035);
        else {
          if (k === "tongue") oval(x, y + s * 0.035, s * 0.03, s * 0.03, "#ff6b9d");
          smile(x, y, k === "smile" && happy ? s * 0.11 : happy ? s * 0.1 : s * 0.075, happy ? s * (k === "tongue" ? 0.08 : 0.09) : s * 0.05);
          if (k === "fang") {
            const px = x + s * 0.035, py = y + (happy ? s * 0.025 : s * 0.012);
            poly([[px - s * 0.017, py], [px + s * 0.017, py], [px, py + s * 0.04]]);
          }
        }
      }
    }

    function oval(x, y, rx, ry, c) { g.fillStyle = c || solid; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); g.fill(); }
    function poly(pts) { g.beginPath(); pts.forEach(function (p, i) { if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); }); g.closePath(); g.fillStyle = solid; g.fill(); }
    function line(pts, w, c) {
      g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); g.lineTo(pts[1][0], pts[1][1]);
      g.strokeStyle = c || solid; g.lineWidth = w; g.lineCap = "round"; g.stroke();
    }
    function curve(ax, ay, qx, qy, bx, by, w) {
      g.beginPath(); g.moveTo(ax, ay); g.quadraticCurveTo(qx, qy, bx, by);
      g.strokeStyle = solid; g.lineWidth = w; g.lineCap = "round"; g.stroke();
    }
    function box(x, y, w, h, rad, c) {
      const l = x - w / 2, tp = y - h / 2;
      g.beginPath();
      g.moveTo(l + rad, tp);
      g.arcTo(l + w, tp, l + w, tp + h, rad); g.arcTo(l + w, tp + h, l, tp + h, rad);
      g.arcTo(l, tp + h, l, tp, rad); g.arcTo(l, tp, l + w, tp, rad);
      g.closePath(); g.fillStyle = c || solid; g.fill();
    }
  }

  /* a round blob whose edge ripples slowly */
  function blob(cx, cy, base, phase, wobble) {
    const n = 48, pts = [], p = new Path2D();
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU;
      const rr = base * (1 + (Math.sin(3 * a + phase * 1.1) * 0.035 + Math.sin(5 * a - phase * 0.7) * 0.02) * wobble);
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
    const mid = function (u, v) { return [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2]; };
    const m0 = mid(pts[n - 1], pts[0]);
    p.moveTo(m0[0], m0[1]);
    for (let i = 0; i < n; i++) { const m = mid(pts[i], pts[(i + 1) % n]); p.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]); }
    p.closePath();
    return p;
  }

  /* a circle with a smaller one taken out of its upper right: the outer arc
     the long way round, then back along the inner one */
  function crescent(cx, cy, r) {
    const ir = r * 0.7, ox = r * 0.33, oy = -r * 0.14, d = Math.hypot(ox, oy);
    const dir = Math.atan2(oy, ox);
    const p = new Path2D();
    const outer = Math.acos((d * d + r * r - ir * ir) / (2 * d * r));
    const inner = Math.acos((r * r - d * d - ir * ir) / (2 * d * ir));
    p.arc(cx, cy, r, dir + outer, dir - outer + TAU, false);
    p.arc(cx + ox, cy + oy, ir, dir - inner, dir + inner - TAU, true);
    p.closePath();
    return p;
  }

  /* ================= in the page ================= */

  function escAttr(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); }

  /* companion: { name, look, face, pfp } */
  function html(c, size, o) {
    o = o || {};
    const st = "width:" + size + "px;height:" + size + "px";
    if (c.pfp) return '<span class="bav bav-photo' + (o.live ? " bav-live" : "") + '" style="' + st + '"><img src="' + escAttr(c.pfp) + '" alt=""></span>';
    return '<canvas class="bav" style="' + st + '" data-bav="' + (c.look || 0) + "," + (c.face || 0) + "," + size + '" data-mood="' + (o.mood || "idle") + '"' +
      (o.live ? " data-live" : "") + ' role="img" aria-label="' + escAttr(c.name) + '"></canvas>';
  }

  function onLight() { return getComputedStyle(document.documentElement).colorScheme.indexOf("light") >= 0; }

  function render(el, t, light) {
    const p = el.dataset.bav.split(",").map(Number);
    if (el.closest(".term")) light = false;   /* Lumina Code's terminal is dark in every theme */
    const px = Math.max(1, Math.round(p[2] * Math.min(3, window.devicePixelRatio || 1)));
    if (el.width !== px) { el.width = px; el.height = px; }
    const g = el.getContext("2d");
    const col = LM.botCore.COLORS[Math.abs(p[0]) % LM.botCore.COLORS.length];
    const live = "live" in el.dataset && !reduce.matches;
    g.clearRect(0, 0, px, px);
    draw(g, px, { t: live ? t : 1, mood: el.dataset.mood, a: col[0], b: col[1], animate: live, face: FACES[Math.abs(p[1]) % FACES.length], onLight: light });
  }

  function paint(root) {
    const light = onLight();
    (root || document).querySelectorAll("canvas[data-bav]").forEach(function (el) { render(el, 1, light); });
    if (!raf) raf = requestAnimationFrame(tick);
  }

  /* about 30 frames a second, only while a live one is on screen */
  let raf = 0, last = 0;
  function tick(ms) {
    raf = 0;
    const live = reduce.matches ? [] : Array.prototype.filter.call(document.querySelectorAll("canvas[data-live]"), function (el) { return el.offsetParent !== null; });
    if (!live.length) return;
    if (ms - last >= 32) {
      last = ms;
      const light = onLight();
      live.forEach(function (el) { render(el, Date.now() / 1000 % 100000, light); });
    }
    raf = requestAnimationFrame(tick);
  }

  function mood(el, m) {
    if (!el || !el.dataset || el.dataset.mood === m) return;
    el.dataset.mood = m;
    if (el.dataset.bav && (reduce.matches || !("live" in el.dataset))) render(el, 1, onLight());
  }

  /* a theme change flips the face's colour */
  if (window.MutationObserver && document.documentElement) {
    new MutationObserver(function () { paint(); }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }

  LM.botAvatar = { FACES: FACES, html: html, paint: paint, mood: mood };
})();
