// Paths and driveways drawn on the site: a line of points with a width and a surface. A path is an item
// ({ type: 'path', x, y, w, d, pts, pw, surface }) so it moves, copies, undoes and saves like the others:
// pts are its points relative to (x, y), pw its width, all in plan px; w × d is the box round it.

export const PATH_SURFACES = [
  { id: 'paving', name: 'Paving', color: '#b9b5ad' },
  { id: 'gravel', name: 'Gravel', color: '#cbbfa6' },
  { id: 'asphalt', name: 'Asphalt', color: '#55585c' },
  // A street: asphalt with a dashed centre line and a kerb along each edge; 6 m wide unless set otherwise.
  { id: 'street', name: 'Street', color: '#4a4d51', width: 6 },
];
export const pathSurface = (id) => PATH_SURFACES.find((s) => s.id === id) || PATH_SURFACES[0];

/** A path item from points in plan px (at least two), width pw px. */
export function makePath(id, points, pw, surface = 'paving') {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return {
    id, type: 'path', x: cx, y: cy, w: Math.max(1, x1 - x0 + pw), d: Math.max(1, y1 - y0 + pw), rot: 0,
    pts: points.map(([x, y]) => [x - cx, y - cy]), pw, surface,
  };
}

/** The same path with another width (its box grows or shrinks with it). */
export function setPathWidth(it, pw) {
  const xs = (it.pts || []).map((p) => p[0]), ys = (it.pts || []).map((p) => p[1]);
  return { ...it, pw, w: Math.max(1, Math.max(...xs) - Math.min(...xs) + pw), d: Math.max(1, Math.max(...ys) - Math.min(...ys) + pw) };
}

/** The path's points in plan px (turned with the item when it has been rotated). */
export function pathPoints(it) {
  const a = ((it.rot || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return (it.pts || []).map(([x, y]) => [it.x + x * c - y * s, it.y + x * s + y * c]);
}

/**
 * The outline of a band of width pw along a line of points: [[x, y], ...] (left side out, right side back).
 * Corners are mitred, cut off where very sharp. Works in any units.
 */
export function bandOutline(pts, pw) {
  const n = pts.length;
  if (n < 2) return [];
  const h = pw / 2;
  const dir = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
  const left = [], right = [];
  for (let i = 0; i < n; i++) {
    const d0 = i > 0 ? dir(pts[i - 1], pts[i]) : dir(pts[0], pts[1]);
    const d1 = i < n - 1 ? dir(pts[i], pts[i + 1]) : d0;
    // Normal of the mitre: the average of the two segment normals, stretched so the band keeps its width.
    let mx = -(d0[1] + d1[1]), my = d0[0] + d1[0];
    const ml = Math.hypot(mx, my);
    if (ml < 1e-6) { mx = -d0[1]; my = d0[0]; } else { mx /= ml; my /= ml; }
    const cos = mx * -d0[1] + my * d0[0];
    const k = h / Math.max(cos, 0.35); // limit very sharp corners
    left.push([pts[i][0] + mx * k, pts[i][1] + my * k]);
    right.push([pts[i][0] - mx * k, pts[i][1] - my * k]);
  }
  return [...left, ...right.reverse()];
}

/** Length of a line of points. */
export const lineLength = (pts) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
