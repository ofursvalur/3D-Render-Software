// Your own 3D models (GLB files) kept in the project. This part is plain data, shared by the plan, print,
// IFC and 3D code; reading the GLB into Three.js is in usermodels3d.js.
//
// A model in the project: { id, name, data (the GLB, base64), units, w, d, h (metres, as imported),
// hull: [[x, y], ...] the outline seen from above, as fractions of w and d, centred, y towards the front }.
// An item using it: { type: 'model', model: id, w, d, ... }.

const registry = new Map();

/** The models of the open project (call again whenever the list changes). */
export function setUserModels(list) {
  registry.clear();
  for (const m of list || []) registry.set(m.id, m);
}
export const userModel = (id) => (id && registry.get(id)) || null;

/** Display name of an item's model. */
export const modelName = (it) => userModel(it.model)?.name || 'Missing 3D model';

/** Scale of a model placed W × D metres: across and front to back to fit, the height by their mean. */
export function modelScale(m, W, D) {
  const sx = W / (m.w || 1), sz = D / (m.d || 1);
  return [sx, Math.sqrt(sx * sz), sz];
}

/** Height in metres of a model item (plan px w, d). */
export function modelHeight(it, ppm) {
  const m = userModel(it.model);
  if (!m) return 1;
  return m.h * modelScale(m, it.w / ppm, it.d / ppm)[1];
}

/**
 * Metres per model unit. glTF is in metres, but files exported from some programs are in centimetres or
 * millimetres: anything over 100 m across is taken as centimetres, or millimetres if that still gives over 30 m.
 */
export function guessUnits(maxSize) {
  if (!(maxSize > 100)) return 1;
  return maxSize / 100 <= 30 ? 0.01 : 0.001;
}

/** Convex hull of points [[x, y], ...], anticlockwise (monotone chain). */
export function convexHull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Fewer corners: drop the corner that cuts off the least area until at most n are left. */
export function simplifyLoop(loop, n = 32) {
  const out = [...loop];
  const area = (a, b, c) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  while (out.length > n) {
    let best = 0, bestA = Infinity;
    for (let i = 0; i < out.length; i++) {
      const A = area(out[(i - 1 + out.length) % out.length], out[i], out[(i + 1) % out.length]);
      if (A < bestA) { bestA = A; best = i; }
    }
    out.splice(best, 1);
  }
  return out;
}

/** The outline from above, as fractions of the footprint (−0.5..0.5), from points in metres. */
export function footprintOutline(points, minX, minY, w, d) {
  const hull = simplifyLoop(convexHull(points), 32);
  const r = (v) => Math.round(v * 1000) / 1000;
  return hull.map(([x, y]) => [r((x - minX) / (w || 1) - 0.5), r((y - minY) / (d || 1) - 0.5)]);
}

/** Bytes ↔ base64, for keeping the GLB in the project file. */
export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
