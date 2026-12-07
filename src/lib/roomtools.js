// Which rooms lie along each wall: used to select a room with its walls, and to paint walls per room.

/**
 * The room label found just off each face of a wall or opening, at evenly spaced points along it.
 * Returns { L, ts, ux, uy, nx, ny, sides: { 1: [...labels], -1: [...labels] } }.
 */
export function sampleFaces(seg, labels, W, H, ppm) {
  const dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1;
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
  const step = Math.max(1, 0.05 * ppm);
  const n = Math.max(2, Math.ceil(L / step));
  const off = seg.thickness / 2 + Math.max(2, 0.03 * ppm);
  const ts = [], sides = { 1: [], '-1': [] };
  for (let i = 0; i <= n; i++) {
    const t = (i * L) / n;
    ts.push(t);
    for (const s of [1, -1]) {
      const x = Math.round(seg.x1 + ux * t + nx * s * off), y = Math.round(seg.y1 + uy * t + ny * s * off);
      sides[s].push(x >= 0 && y >= 0 && x < W && y < H ? labels[y * W + x] : 0);
    }
  }
  return { L, ts, ux, uy, nx, ny, sides };
}

/** Does room `id` lie along the segment (at two or more sample points on either side)? */
const borders = (f, id) => f.sides[1].filter((l) => l === id).length + f.sides[-1].filter((l) => l === id).length >= 2;

/**
 * Everything that belongs to room `id`: the walls and openings around it and the furniture standing in it.
 * Returns { sel: [{kind, id}], clip: walls cut back to the stretch along this room (for copying a room) }.
 */
export function roomParts(id, labels, W, H, ppm, walls, openings, items = []) {
  const sel = [];
  const border = [];
  for (const w of walls) {
    const f = sampleFaces(w, labels, W, H, ppm);
    if (!borders(f, id)) continue;
    sel.push({ kind: 'wall', id: w.id });
    let a = Infinity, b = -Infinity;
    f.ts.forEach((t, i) => { if (f.sides[1][i] === id || f.sides[-1][i] === id) { a = Math.min(a, t); b = Math.max(b, t); } });
    border.push({ w, f, a, b });
  }
  for (const o of openings) if (borders(sampleFaces(o, labels, W, H, ppm), id)) sel.push({ kind: 'opening', id: o.id });
  for (const it of items) {
    const x = Math.round(it.x), y = Math.round(it.y);
    if (x >= 0 && y >= 0 && x < W && y < H && labels[y * W + x] === id) sel.push({ kind: 'item', id: it.id });
  }
  // Walls running on past the room (a long outer wall shared with other rooms) are cut back to where
  // the next wall meets them, so a copied room does not drag the whole wall along.
  const tmax = Math.max(1, ...walls.map((w) => w.thickness));
  const clip = border.map(({ w, f, a, b }) => {
    const stops = [0, f.L];
    for (const { w: o } of border) {
      if (o === w) continue;
      const ox = o.x2 - o.x1, oy = o.y2 - o.y1;
      const den = f.ux * oy - f.uy * ox;
      if (Math.abs(den) < 1e-6 * Math.hypot(ox, oy)) continue; // parallel
      // Where the other wall's line crosses this one, as a distance along this wall.
      const t = ((o.x1 - w.x1) * oy - (o.y1 - w.y1) * ox) / den;
      const px = w.x1 + f.ux * t, py = w.y1 + f.uy * t;
      const ol = Math.hypot(ox, oy);
      const s = ((px - o.x1) * ox + (py - o.y1) * oy) / ol;
      if (s < -o.thickness || s > ol + o.thickness) continue; // the other wall does not reach this one
      if (t > 0 && t < f.L) stops.push(t);
    }
    const step = f.L / (f.ts.length - 1);
    const reach = tmax + step;
    const lo = stops.filter((t) => t <= a + step && t >= a - reach);
    const hi = stops.filter((t) => t >= b - step && t <= b + reach);
    const a2 = lo.length ? Math.max(...lo) : Math.max(0, a - w.thickness / 2);
    const b2 = hi.length ? Math.min(...hi) : Math.min(f.L, b + w.thickness / 2);
    if (a2 <= 0.5 && b2 >= f.L - 0.5) return w;
    const at = (t) => [r1(w.x1 + f.ux * t), r1(w.y1 + f.uy * t)];
    const [x1, y1] = at(a2), [x2, y2] = at(b2);
    return { ...w, x1, y1, x2, y2 };
  }).filter((w) => Math.hypot(w.x2 - w.x1, w.y2 - w.y1) > 1);
  return { sel, clip };
}

/**
 * Paint for the walls: for every wall and opening face that a painted room lies along, the stretch
 * to cover and its colour. paint maps room id → colour. Returns [{ seg, s (side, ±1), a, b (px along seg), color }].
 * Stretches run on into the wall at the room's corners, so the paint meets the next wall without a gap.
 */
export function wallPaint(segs, labels, W, H, ppm, paint) {
  const out = [];
  if (!labels || !paint || !Object.keys(paint).length) return out;
  for (const seg of segs) {
    const f = sampleFaces(seg, labels, W, H, ppm);
    for (const s of [1, -1]) {
      const lab = f.sides[s];
      if (!lab.some((l) => paint[l])) continue;
      // Colour of each stretch between two sample points ('' = unpainted).
      let cur = null;
      const push = (a, b, color) => {
        if (b - a <= 1e-6) return;
        if (cur && cur.color === color && Math.abs(cur.b - a) < 1e-6) { cur.b = b; return; }
        if (color) { cur = { seg, s, a, b, color }; out.push(cur); } else cur = null;
      };
      for (let i = 0; i < lab.length - 1; i++) {
        const c0 = paint[lab[i]] || '', c1 = paint[lab[i + 1]] || '';
        const t0 = f.ts[i], t1 = f.ts[i + 1];
        const wild0 = !lab[i], wild1 = !lab[i + 1]; // inside a wall or outside: takes the neighbour's colour
        if (c0 === c1 || wild1) push(t0, t1, c0 || (wild0 ? c1 : ''));
        else if (wild0) push(t0, t1, c1);
        else { const m = (t0 + t1) / 2; push(t0, m, c0); push(m, t1, c1); }
      }
    }
  }
  return out;
}

const r1 = (v) => Math.round(v * 10) / 10;

/**
 * Which face of a wall (or opening) is outside, from the rooms beside it: 1 for the side at (−uy, ux) from
 * the wall's direction, −1 for the other, 0 when both sides are outside (or nothing is known), null when
 * both sides are rooms (an inside wall, whatever its type).
 */
export function outsideSide(seg, labels, W, H, ppm) {
  if (!labels) return 0;
  const f = sampleFaces(seg, labels, W, H, ppm);
  const n = f.ts.length;
  const out1 = f.sides[1].filter((l) => !l).length / n, out2 = f.sides[-1].filter((l) => !l).length / n;
  if (out1 >= 0.5 && out2 >= 0.5) return 0;
  if (out1 < 0.5 && out2 < 0.5) return out1 === out2 ? null : out1 > out2 ? 1 : -1;
  return out1 >= 0.5 ? 1 : -1;
}
