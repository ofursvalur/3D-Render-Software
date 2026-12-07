// Room and building outlines as polygons.
// Rooms are found on a pixel grid (see computeRooms); here their edges are traced, simplified and then
// moved onto the exact faces of the walls that bound them, so areas follow the drawn walls, not the pixels.

/**
 * Trace the boundary of the cells for which inside(x, y) is true, within [x0, x1] × [y0, y1].
 * Returns closed rings of grid corner points [[x, y], …] (not repeated at the end). Outer rings have a
 * positive signed area (see ringArea), holes a negative one. Cells touching only at a corner are kept apart.
 */
export function traceRings(inside, x0, y0, x1, y1) {
  const W = x1 - x0 + 2; // vertex grid width (local)
  const key = (x, y) => (y - y0) * W + (x - x0);
  const ex = [], ey = [], dx = [], dy = []; // edge start and direction
  const out = new Map(); // vertex key → edge indices
  const addEdge = (x, y, ddx, ddy) => {
    const i = ex.length;
    ex.push(x); ey.push(y); dx.push(ddx); dy.push(ddy);
    const k = key(x, y);
    const l = out.get(k);
    if (l) l.push(i); else out.set(k, [i]);
  };
  const In = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && inside(x, y);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (!inside(x, y)) continue;
    if (!In(x, y - 1)) addEdge(x, y, 1, 0);
    if (!In(x + 1, y)) addEdge(x + 1, y, 0, 1);
    if (!In(x, y + 1)) addEdge(x + 1, y + 1, -1, 0);
    if (!In(x - 1, y)) addEdge(x, y + 1, 0, -1);
  }
  const used = new Uint8Array(ex.length);
  const rings = [];
  for (let s = 0; s < ex.length; s++) {
    if (used[s]) continue;
    const ring = [];
    let e = s;
    while (!used[e]) {
      used[e] = 1;
      ring.push([ex[e], ey[e]]);
      const nx = ex[e] + dx[e], ny = ey[e] + dy[e];
      const cand = (out.get(key(nx, ny)) || []).filter((i) => !used[i] || i === s);
      if (!cand.length) break;
      // Where two cells meet only at a corner, turn towards the cell this edge belongs to (right turn first).
      const rank = (i) => {
        const [rx, ry] = [-dy[e], dx[e]];
        if (dx[i] === rx && dy[i] === ry) return 0;
        if (dx[i] === dx[e] && dy[i] === dy[e]) return 1;
        return 2;
      };
      cand.sort((a, b) => rank(a) - rank(b));
      e = cand[0];
    }
    rings.push(dropCollinear(ring));
  }
  return rings.filter((r) => r.length >= 3);
}

/** Signed area of a ring (positive for outer rings from traceRings, in y-down plan coordinates). */
export function ringArea(r) {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const [x1, y1] = r[i], [x2, y2] = r[(i + 1) % r.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

export const ringLength = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + Math.hypot(q[0] - p[0], q[1] - p[1]); }, 0);

/** Point in polygon (even-odd). */
export function inRing(x, y, r) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function dropCollinear(r, eps = 1e-9) {
  const out = [];
  for (let i = 0; i < r.length; i++) {
    const p = r[(i + r.length - 1) % r.length], q = r[i], s = r[(i + 1) % r.length];
    const cross = (q[0] - p[0]) * (s[1] - q[1]) - (q[1] - p[1]) * (s[0] - q[0]);
    if (Math.abs(cross) > eps) out.push(q);
  }
  return out;
}

/** Douglas–Peucker on a closed ring. */
export function simplifyRing(r, tol) {
  if (r.length <= 4) return r;
  // Split at the point farthest from the first one.
  let far = 0, best = -1;
  for (let i = 1; i < r.length; i++) {
    const d = (r[i][0] - r[0][0]) ** 2 + (r[i][1] - r[0][1]) ** 2;
    if (d > best) { best = d; far = i; }
  }
  const half = (a, b) => {
    const pts = [];
    for (let i = a; ; i = (i + 1) % r.length) { pts.push(r[i]); if (i === b) break; }
    return dp(pts, tol);
  };
  const A = half(0, far), B = half(far, 0);
  const out = [...A.slice(0, -1), ...B.slice(0, -1)];
  return out.length >= 3 ? out : r;
}

function dp(pts, tol) {
  if (pts.length <= 2) return pts;
  const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1];
  const L = Math.hypot(bx - ax, by - ay) || 1e-9;
  let idx = -1, dmax = tol;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L;
    if (d > dmax) { dmax = d; idx = i; }
  }
  if (idx < 0) return [pts[0], pts[pts.length - 1]];
  const l = dp(pts.slice(0, idx + 1), tol), r = dp(pts.slice(idx), tol);
  return [...l.slice(0, -1), ...r];
}

/** The faces of each wall or opening, its two long sides and its two ends: { px, py (a point on it), ux, uy, t0, t1 (extent along it) }. */
export function wallFaces(segs) {
  const faces = [];
  for (const s of segs) {
    const L = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    if (L < 1e-6) continue;
    const ux = (s.x2 - s.x1) / L, uy = (s.y2 - s.y1) / L, nx = -uy, ny = ux;
    const h = s.thickness / 2, ext = s.extendEnds ? h : 0;
    for (const side of [-1, 1]) faces.push({ px: s.x1 + nx * h * side, py: s.y1 + ny * h * side, ux, uy, t0: -ext, t1: L + ext });
    // Ends (they matter where a wall stops free, like a column or a wall end in a room).
    for (const t of [-ext, L + ext]) faces.push({ px: s.x1 + ux * t - nx * h, py: s.y1 + uy * t - ny * h, ux: nx, uy: ny, t0: 0, t1: 2 * h });
  }
  return faces;
}

/**
 * Move each edge of a traced ring onto the wall face it runs along (within tol px), then rebuild the corners
 * where the edges meet. Edges along no wall stay where they are.
 */
export function snapRing(ring, faces, tol = 2.5) {
  const n = ring.length;
  const lines = [];
  for (let i = 0; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1e-9;
    const ux = (q[0] - p[0]) / L, uy = (q[1] - p[1]) / L;
    let best = null, bestD = Infinity;
    const maxSin = L < 6 ? 0.18 : 0.08;
    for (const f of faces) {
      if (Math.abs(ux * f.uy - uy * f.ux) > maxSin) continue;
      const dist = (x, y) => Math.abs((x - f.px) * -f.uy + (y - f.py) * f.ux);
      const d1 = dist(p[0], p[1]), d2 = dist(q[0], q[1]);
      if (d1 > tol || d2 > tol) continue;
      const tm = ((p[0] + q[0]) / 2 - f.px) * f.ux + ((p[1] + q[1]) / 2 - f.py) * f.uy;
      if (tm < f.t0 - tol || tm > f.t1 + tol) continue;
      if (d1 + d2 < bestD) { bestD = d1 + d2; best = f; }
    }
    lines.push(best ? { px: best.px, py: best.py, ux: best.ux, uy: best.uy, snapped: true } : { px: p[0], py: p[1], ux, uy, snapped: false });
  }
  const proj = (l, x, y) => { const t = (x - l.px) * l.ux + (y - l.py) * l.uy; return [l.px + l.ux * t, l.py + l.uy * t]; };
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = lines[i], b = lines[(i + 1) % n], v = ring[(i + 1) % n];
    const cross = a.ux * b.uy - a.uy * b.ux;
    if (Math.abs(cross) < 0.05) {
      // Parallel: the same face (drop the corner) or a step between two faces (keep both ends).
      const gap = Math.abs((b.px - a.px) * -a.uy + (b.py - a.py) * a.ux);
      if (gap < 0.5) continue;
      out.push(proj(a, v[0], v[1]), proj(b, v[0], v[1]));
      continue;
    }
    const t = ((b.px - a.px) * b.uy - (b.py - a.py) * b.ux) / cross;
    const x = a.px + a.ux * t, y = a.py + a.uy * t;
    if (Math.hypot(x - v[0], y - v[1]) > tol * 4) out.push(v.slice()); // a far-off meeting point: keep the traced corner
    else out.push([x, y]);
  }
  // Tidy up: no repeated points, no straight-through corners.
  const tidy = [];
  for (const p of out) {
    const last = tidy[tidy.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.05) tidy.push(p);
  }
  if (tidy.length > 1 && Math.hypot(tidy[0][0] - tidy[tidy.length - 1][0], tidy[0][1] - tidy[tidy.length - 1][1]) <= 0.05) tidy.pop();
  const res = dropCollinear(tidy, 1e-6);
  return res.length >= 3 ? res : ring;
}

/** Split rings into polygons: each outer ring with the holes inside it. */
function polygons(rings) {
  const outer = rings.filter((r) => ringArea(r) > 0).map((r) => ({ outer: r, holes: [] }));
  for (const h of rings.filter((r) => ringArea(r) < 0)) {
    const o = outer.find((p) => inRing(h[0][0] + 0.01, h[0][1] + 0.01, p.outer)) || outer[0];
    if (o) o.holes.push(h);
  }
  return outer;
}

const polyArea = (p) => p.outer && ringArea(p.outer) + p.holes.reduce((s, h) => s + ringArea(h), 0);

/**
 * Exact outlines of the rooms found by computeRooms. Adds to each room: outline (ring, plan px), holes,
 * pixels (the old pixel count) and sets areaPx to the area inside the outline.
 */
export function roomOutlines(labels, rooms, W, H, segs) {
  const faces = wallFaces(segs);
  for (const r of rooms) {
    const [bx0, by0, bx1, by1] = r.bbox;
    const rings = traceRings((x, y) => labels[y * W + x] === r.id, bx0, by0, bx1, by1)
      .map((g) => snapRing(simplifyRing(g, 0.9), faces));
    const polys = polygons(rings).sort((a, b) => polyArea(b) - polyArea(a));
    if (!polys.length) continue;
    r.pixels = r.areaPx;
    r.outline = polys[0].outer;
    r.holes = polys[0].holes;
    r.areaPx = polys.reduce((s, p) => s + polyArea(p), 0);
  }
  return rooms;
}

/**
 * The outline of everything built on a floor (walls and the rooms they close), as polygons
 * [{ outer, holes }] in plan px, on the outer faces of the outer walls.
 */
export function buildingOutline(walls, openings, W, H) {
  const segs = [...walls, ...openings];
  if (!walls.length) return [];
  const solid = new Uint8Array(W * H);
  for (const s of segs) {
    const L = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) || 1;
    const ux = (s.x2 - s.x1) / L, uy = (s.y2 - s.y1) / L;
    const half = s.thickness / 2 + 0.6, ext = (s.extendEnds ? s.thickness / 2 : 0) + 0.6;
    const r = half + ext + 1;
    const x0 = Math.max(0, Math.floor(Math.min(s.x1, s.x2) - r)), x1 = Math.min(W - 1, Math.ceil(Math.max(s.x1, s.x2) + r));
    const y0 = Math.max(0, Math.floor(Math.min(s.y1, s.y2) - r)), y1 = Math.min(H - 1, Math.ceil(Math.max(s.y1, s.y2) + r));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5 - s.x1, py = y + 0.5 - s.y1;
      const along = px * ux + py * uy, across = Math.abs(-px * uy + py * ux);
      if (along >= -ext && along <= L + ext && across <= half) solid[y * W + x] = 1;
    }
  }
  // Outside: free cells reachable from the page edge.
  const outside = new Uint8Array(W * H);
  const stack = [];
  const push = (i) => { if (!solid[i] && !outside[i]) { outside[i] = 1; stack.push(i); } };
  for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
  while (stack.length) {
    const i = stack.pop(), x = i % W;
    if (x > 0) push(i - 1);
    if (x < W - 1) push(i + 1);
    if (i >= W) push(i - W);
    if (i < W * (H - 1)) push(i + W);
  }
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!outside[y * W + x]) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) return [];
  const faces = wallFaces(segs);
  const rings = traceRings((x, y) => !outside[y * W + x], x0, y0, x1, y1)
    .map((g) => snapRing(simplifyRing(g, 0.9), faces));
  // Small specks (a stray wall end) are not part of the building.
  return polygons(rings).filter((p) => polyArea(p) > 4 * 4);
}
