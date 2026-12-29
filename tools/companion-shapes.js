/* Works out the outlines of Lumina Bot's companion bodies.

     node tools/companion-shapes.js     prints  id  outline

   Each shape is built here from circles, capsules and rounded polygons, and
   its edge is then followed from the top middle, down the right side, to the
   bottom middle (the left side is a mirror). The 61 points on the way, "x y"
   in thousandths of the body's radius, are what both apps carry: SHAPES in
   js/bot-avatar.js and BodyShape.all in ios-bot/LumiWidgets/BodyShape.swift.
   test/bot-looks.test.js checks that all three agree, so change a shape here
   first. y points down. */
"use strict";

const circle = (x, y, r) => (px, py) => Math.hypot(px - x, py - y) - r;
/* a line with a round end of its own size at each side */
function taper(ax, ay, ar, bx, by, br) {
  return function (px, py) {
    let best = Infinity;
    for (let i = 0; i <= 64; i++) { const k = i / 64; best = Math.min(best, Math.hypot(px - ax - (bx - ax) * k, py - ay - (by - ay) * k) - ar - (br - ar) * k); }
    return best;
  };
}
function poly(pts, round) {
  return function (px, py) {
    let d = Infinity, inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j], ex = b[0] - a[0], ey = b[1] - a[1], wx = px - a[0], wy = py - a[1];
      const k = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey)));
      d = Math.min(d, Math.hypot(wx - ex * k, wy - ey * k));
      if ((a[1] > py) !== (b[1] > py) && px < (b[0] - a[0]) * (py - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return (inside ? -d : d) - round;
  };
}
const stretch = (f, sx, sy) => (px, py) => f(px / sx, py / sy);
/* together, with the inner corners filled in by about k */
function join(k, parts) {
  return (px, py) => parts.map((f) => f(px, py)).reduce(function (a, b) {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - h * h * k / 4;
  });
}
const both = (f) => [f(-1), f(1)];
const ring = (n, r, turn) => Array.from({ length: n }, (_, i) => { const a = turn + i / n * 2 * Math.PI, q = Array.isArray(r) ? r[i % r.length] : r; return [Math.cos(a) * q, Math.sin(a) * q]; });
const UP = -Math.PI / 2;

const SHAPES = {
  egg: taper(0, 0.2, 0.84, 0, -0.46, 0.58),
  circle: circle(0, 0, 0.98),
  circle: circle(0, 0, 0.98),
  pebble: stretch(circle(0, 0.03, 1), 1.08, 0.84),
  drop: join(0.1, [circle(0, 0.24, 0.82), taper(0, 0.2, 0.74, 0, -0.96, 0.08)]),
  heart: join(0.06, both((d) => taper(d * 0.44, -0.3, 0.55, 0, 0.78, 0.14))),
  square: poly([[-0.57, -0.57], [0.57, -0.57], [0.57, 0.57], [-0.57, 0.57]], 0.34),
  triangle: poly([[0, -0.72], [0.74, 0.5], [-0.74, 0.5]], 0.28),
  diamond: poly([[0, -0.8], [0.8, 0], [0, 0.8], [-0.8, 0]], 0.27),
  hexagon: poly(ring(6, 0.8, UP), 0.24),
  star: poly(ring(10, [0.88, 0.56], UP), 0.18),
  cloud: join(0.05, [circle(0, -0.3, 0.56), circle(0, 0.2, 0.6)].concat(both((d) => circle(d * 0.6, 0.02, 0.46)), both((d) => circle(d * 0.32, 0.36, 0.42)))),
  flower: join(0.06, [circle(0, 0, 0.7)].concat(ring(6, 0.66, UP).map((p) => circle(p[0], p[1], 0.4)))),
  cat: join(0.08, [stretch(circle(0, 0.13, 0.85), 1.05, 1)].concat(both((d) => poly([[d * 0.72, -0.86], [d * 0.8, 0], [d * 0.1, -0.5]], 0.07)))),
  bear: join(0.06, [stretch(circle(0, 0.13, 0.85), 1.05, 1)].concat(both((d) => circle(d * 0.68, -0.62, 0.29)))),
  bunny: join(0.08, [stretch(circle(0, 0.42, 0.64), 1.2, 1)].concat(both((d) => taper(d * 0.26, 0, 0.19, d * 0.34, -0.8, 0.23)))),
  axolotl: join(0.1, [stretch(circle(0, 0.1, 0.8), 1.04, 0.98)].concat(...[-44, -17, 10].map((a) => both((d) => { const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180); return taper(d * c * 0.5, s * 0.5, 0.1, d * c * 0.97, s * 0.97 + 0.04, 0.14); }))))
};

function outline(f) {
  const E = 1e-4, STEP = 0.004;
  const grad = function (x, y) { const gx = f(x + E, y) - f(x - E, y), gy = f(x, y + E) - f(x, y - E), l = Math.hypot(gx, gy) || 1; return [gx / l, gy / l]; };
  let y = -1.6;
  while (f(0, y) > 0.0005) y += Math.max(0.0004, f(0, y) / 2);
  const path = [[0, y]];
  let x = 0;
  for (let i = 0; i < 5000; i++) {
    const n = grad(x + 1e-6, y);
    x += -n[1] * STEP; y += n[0] * STEP;               /* along the edge, clockwise */
    for (let k = 0; k < 4; k++) { const m = grad(x, y), d = f(x, y); x -= m[0] * d * 0.9; y -= m[1] * d * 0.9; }   /* and back onto it */
    if (x <= 0 && i > 5) { path.push([0, y]); break; }
    path.push([x, y]);
  }
  const at = [0];
  for (let i = 1; i < path.length; i++) at.push(at[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  const out = [];
  for (let i = 0, j = 1; i <= 60; i++) {
    const want = at[at.length - 1] * i / 60;
    while (j < at.length - 1 && at[j] < want) j++;
    const k = (want - at[j - 1]) / (at[j] - at[j - 1] || 1), a = path[j - 1], b = path[j];
    out.push(Math.round((a[0] + (b[0] - a[0]) * k) * 1000) + " " + Math.round((a[1] + (b[1] - a[1]) * k) * 1000));
  }
  return out.join(" ");
}

const all = Object.fromEntries(Object.entries(SHAPES).map(([id, f]) => [id, outline(f)]));
if (require.main === module) Object.entries(all).forEach(([id, r]) => console.log(id + "  " + r));
module.exports = all;
