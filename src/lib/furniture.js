import { newId } from '../detection/core.js';
import { itemStairs } from './stairs.js';

/**
 * Furniture and stairs that can be placed on a plan.
 * w × d is the footprint in metres (w across, d front to back); h is the 3D height when it is a plain box.
 * The back of an item (headboard, sofa back, top of the stairs) is at its local "top" side before rotation.
 */
export const FURNITURE = {
  bed:      { name: 'Double bed',      icon: '🛏', w: 1.6, d: 2.0,  color: '#b08a63' },
  single:   { name: 'Single bed',      icon: '🛏', w: 0.9, d: 2.0,  color: '#b08a63' },
  sofa:     { name: 'Sofa',            icon: '🛋', w: 2.0, d: 0.9,  color: '#6d7f99' },
  table:    { name: 'Dining table',    icon: '🍽', w: 1.6, d: 0.9,  color: '#a47551' },
  desk:     { name: 'Desk',            icon: '🖥', w: 1.2, d: 0.6,  color: '#8c6a4f' },
  wardrobe: { name: 'Wardrobe',        icon: '▥',  w: 1.2, d: 0.6,  h: 2.1, color: '#d8cbb8' },
  counter:  { name: 'Kitchen counter', icon: '🍳', w: 2.4, d: 0.6,  h: 0.9, color: '#e9e4dc' },
  fridge:   { name: 'Fridge',          icon: '🧊', w: 0.6, d: 0.65, h: 1.8, color: '#dfe3e8' },
  bathtub:  { name: 'Bathtub',         icon: '🛁', w: 1.7, d: 0.75, h: 0.55, color: '#f4f6f8' },
  shower:   { name: 'Shower',          icon: '🚿', w: 0.9, d: 0.9,  color: '#e8eef3' },
  toilet:   { name: 'Toilet',          icon: '🚽', w: 0.4, d: 0.65, color: '#f4f6f8' },
  sink:     { name: 'Washbasin',       icon: '🚰', w: 0.6, d: 0.45, h: 0.85, color: '#f4f6f8' },
  stairs:   { name: 'Stairs',          icon: '🪜', w: 1.0, d: 3.0,  color: '#9c8468' },
  landing:  { name: 'Balcony / gallery', icon: '▤', w: 3.0, d: 1.5, color: '#55585e' },
  column:   { name: 'Column / pier',   icon: '▮', w: 0.3, d: 0.3,  color: '#3b3d42' },
  // A lift: the inside of its shaft, doors at the front. Put one on every floor it stops at.
  lift:     { name: 'Lift',            icon: '⇅', w: 1.6, d: 1.8,  color: '#9aa1a9' },
  // Outside: the site around the building. They show in 3D (and the GLB export); people and cars are left out of IFC.
  tree:     { name: 'Tree',            icon: '🌳', w: 5.0, d: 5.0,  color: '#4f7a3a', site: true },
  conifer:  { name: 'Conifer',         icon: '🌲', w: 3.0, d: 3.0,  color: '#2f5a3a', site: true },
  shrub:    { name: 'Shrub',           icon: '🌿', w: 1.2, d: 1.2,  h: 0.9, color: '#5b8a3e', site: true },
  hedge:    { name: 'Hedge',           icon: '▬',  w: 3.0, d: 0.7,  h: 1.3, color: '#456f32', site: true },
  paving:   { name: 'Paving',          icon: '▦',  w: 4.0, d: 2.0,  h: 0.03, color: '#b9b5ad', site: true },
  car:      { name: 'Car',             icon: '🚗', w: 1.85, d: 4.5, h: 1.5, color: '#8a9099', site: true },
  person:   { name: 'Person',          icon: '🧍', w: 0.5, d: 0.35, h: 1.75, color: '#5a6b80', site: true },
  bench:    { name: 'Bench',           icon: '🪑', w: 1.8, d: 0.6,  h: 0.8, color: '#8c6a4f', site: true },
  path:     { name: 'Path',            icon: '〰', w: 1.2, d: 1.2,  h: 0.05, color: '#b9b5ad', site: true, drawn: true },
  // A row of parking spaces, 2.5 × 5 m each, open at the front (the side you drive in from).
  parking:  { name: 'Parking spaces',  icon: '🅿', w: 12.5, d: 5.0, h: 0.03, color: '#4d5054', site: true },
  lamp:     { name: 'Street lamp',     icon: '💡', w: 0.3, d: 0.3,  h: 4.0, color: '#3b3d42', site: true },
  // A spot height: the level of the ground at a point (item.level, metres). Three or more shape sloped ground.
  spot:     { name: 'Ground height',   icon: '⊕',  w: 1.1, d: 0.75, h: 0,   color: '#6b4a1f', site: true, note: true },
  // One of your own GLB models (item.model is its id in the project; see usermodels.js). Not in the list itself.
  // Notes and dimensions: on the plan and the printed sheets only.
  note:     { name: 'Text',            icon: '𝐓', w: 1.0, d: 0.35, h: 0,   color: '#333', note: true },
  dim:      { name: 'Dimension',       icon: '↔', w: 1.0, d: 0.3,  h: 0,   color: '#333', note: true, drawn: true },
  model:    { name: '3D model',        icon: '📦', w: 1.0, d: 1.0,  h: 1.0, color: '#9aa0a8', user: true },
};
/** Outside items: not snapped to walls, drawn as plants, cars and people. */
export const isSite = (type) => !!FURNITURE[type]?.site;
/** Notes and dimensions: drawn on plans only, never in 3D or IFC. */
export const isNote = (type) => !!FURNITURE[type]?.note;

/** A number 0..1 from an item's id, so each tree, car or person gets its own look, the same every time. */
export function itemSeed(id) {
  let h = 2166136261;
  for (const c of String(id)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0) / 4294967296;
}
export const FURNITURE_TYPES = Object.keys(FURNITURE).filter((t) => !FURNITURE[t].user);

/**
 * A new item of the given type centred at (x, y) plan px. rot is in degrees, clockwise on the plan.
 * For your own 3D model (type 'model'), model is its entry in the project ({ id, w, d } in metres).
 */
export function newItem(type, x, y, ppm, rot = 0, model = null) {
  const own = type === 'model' && model;
  const f = own ? model : FURNITURE[type];
  return { id: newId('f'), type, x, y, w: f.w * ppm, d: f.d * ppm, rot: norm(rot), ...(own ? { model: model.id } : {}) };
}

/** How many spaces a row of parking has (item.spaces, or one per 2.5 m of its width). w in metres. */
export const parkingSpaces = (it, w) => Math.max(1, it.spaces || Math.round(w / 2.5));

const norm = (deg) => ((Math.round(deg) % 360) + 360) % 360;
export const rotateItem = (it, by = 90) => ({ ...it, rot: norm((it.rot || 0) + by) });

/** Half extents of the item's axis-aligned bounding box (rotations are multiples of 90°). */
export function itemHalf(it) {
  const q = norm(it.rot || 0) % 180 === 90;
  return q ? [it.d / 2, it.w / 2] : [it.w / 2, it.d / 2];
}

/** Point in the item's own frame: x across its width, y from back (−) to front (+). */
export function toLocal(it, px, py) {
  const a = ((it.rot || 0) * Math.PI) / 180;
  const dx = px - it.x, dy = py - it.y;
  return [dx * Math.cos(a) + dy * Math.sin(a), -dx * Math.sin(a) + dy * Math.cos(a)];
}

/** Topmost item containing the point, or null. */
/** Is (x, y) within r of the line through pts? */
function nearLine(x, y, pts, r) {
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
    if (Math.hypot(x - ax - t * dx, y - ay - t * dy) <= r) return true;
  }
  return false;
}

export function hitItem(px, py, items, tol = 0) {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    const [lx, ly] = toLocal(it, px, py);
    if (it.type === 'path' || it.type === 'dim') { if (nearLine(lx, ly, it.pts || [], (it.pw || 0) / 2 + tol)) return it; continue; }
    if (Math.abs(lx) <= it.w / 2 + tol && Math.abs(ly) <= it.d / 2 + tol) return it;
  }
  return null;
}

/**
 * Push an item flat against a nearby wall face: any side of its footprint within tol px of the face
 * of a horizontal or vertical wall (or opening) that it lies alongside. Returns the new centre.
 */
export function snapToWalls(it, x, y, segs, tol) {
  const [hx, hy] = itemHalf(it);
  let bx = null, by = null;
  const better = (cur, d) => Math.abs(d) <= tol && (cur === null || Math.abs(d) < Math.abs(cur));
  for (const w of segs) {
    const t = w.thickness / 2;
    if (Math.abs(w.y2 - w.y1) < 0.5) {
      const lo = Math.min(w.x1, w.x2), hi = Math.max(w.x1, w.x2);
      if (x + hx <= lo || x - hx >= hi) continue;
      for (const d of [w.y1 + t - (y - hy), w.y1 - t - (y + hy)]) if (better(by, d)) by = d;
    } else if (Math.abs(w.x2 - w.x1) < 0.5) {
      const lo = Math.min(w.y1, w.y2), hi = Math.max(w.y1, w.y2);
      if (y + hy <= lo || y - hy >= hi) continue;
      for (const d of [w.x1 + t - (x - hx), w.x1 - t - (x + hx)]) if (better(bx, d)) bx = d;
    }
  }
  return [x + (bx ?? 0), y + (by ?? 0)];
}

/** Centre for an item placed at (x, y) with its top-left corner on the grid (step px). */
export function snapItem(it, x, y, step) {
  if (!(step > 0)) return [x, y];
  const [hx, hy] = itemHalf(it);
  return [Math.round((x - hx) / step) * step + hx, Math.round((y - hy) / step) * step + hy];
}

/** Plan point of a point given in the item's own frame (x across, y from back − to front +). */
export function fromLocal(it, lx, ly) {
  const a = ((it.rot || 0) * Math.PI) / 180;
  return [it.x + lx * Math.cos(a) - ly * Math.sin(a), it.y + lx * Math.sin(a) + ly * Math.cos(a)];
}

/**
 * The railing around the opening that stairs from the floor below make in this floor: round it, except
 * along the edge where you step off (the back of straight stairs). Sides that run
 * along a wall of this floor need none. Returns [{ x1, y1, x2, y2 }] in plan px.
 */
export function stairRails(st, walls, ppm) {
  const hw = st.w / 2, hd = st.d / 2;
  // Round the footprint, leaving out the edge where you step off at the top (the back of straight stairs).
  const [e1, e2] = itemStairs(st, ppm).exit;
  const sides = [];
  for (const [a, b] of [[[-hw, -hd], [-hw, hd]], [[-hw, hd], [hw, hd]], [[hw, hd], [hw, -hd]], [[hw, -hd], [-hw, -hd]]]) {
    const ux = Math.sign(b[0] - a[0]), uy = Math.sign(b[1] - a[1]);
    const on = (p) => Math.abs((p[0] - a[0]) * uy - (p[1] - a[1]) * ux) < 1e-6;
    if (!on(e1) || !on(e2)) { sides.push([a, b]); continue; }
    const L = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
    const t = (p) => (p[0] - a[0]) * ux + (p[1] - a[1]) * uy;
    const t1 = Math.max(0, Math.min(t(e1), t(e2))), t2 = Math.min(L, Math.max(t(e1), t(e2)));
    const at = (v) => [a[0] + ux * v, a[1] + uy * v];
    if (t1 > 1e-6) sides.push([a, at(t1)]);
    if (L - t2 > 1e-6) sides.push([at(t2), b]);
  }
  const out = [];
  for (const [a, b] of sides) {
    const [x1, y1] = fromLocal(st, ...a), [x2, y2] = fromLocal(st, ...b);
    const L = Math.hypot(x2 - x1, y2 - y1) || 1;
    const ux = (x2 - x1) / L, uy = (y2 - y1) / L;
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    const againstWall = walls.some((w) => {
      const wl = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1;
      const wx = (w.x2 - w.x1) / wl, wy = (w.y2 - w.y1) / wl;
      if (Math.abs(wx * uy - wy * ux) > 0.1) return false; // not parallel
      const along = (mx - w.x1) * wx + (my - w.y1) * wy, across = Math.abs(-(mx - w.x1) * wy + (my - w.y1) * wx);
      return along >= 0 && along <= wl && across <= w.thickness / 2 + 0.15 * ppm;
    });
    if (!againstWall) out.push({ x1, y1, x2, y2 });
  }
  return out;
}

/** Is (x, y) inside the item's footprint (grown by m px)? */
const insideItem = (it, x, y, m = 0) => { const [lx, ly] = toLocal(it, x, y); return Math.abs(lx) <= it.w / 2 + m && Math.abs(ly) <= it.d / 2 + m; };

/**
 * Railings round a balcony or gallery (plan px segments): every edge, except where it runs along a wall,
 * joins another balcony on the same floor, or meets the top of stairs coming up from the floor below.
 * other: the other balconies on this floor; stairsBelow: stairs on the floor below.
 */
export function balconyRails(it, walls, other, stairsBelow, ppm) {
  const hw = it.w / 2, hd = it.d / 2;
  const sides = [[[-hw, -hd], [hw, -hd]], [[hw, -hd], [hw, hd]], [[hw, hd], [-hw, hd]], [[-hw, hd], [-hw, -hd]]];
  const out = [];
  const reach = 0.15 * ppm, step = 0.1 * ppm;
  for (const [a, b] of sides) {
    const [x1, y1] = fromLocal(it, ...a), [x2, y2] = fromLocal(it, ...b);
    const L = Math.hypot(x2 - x1, y2 - y1);
    if (L < 1) continue;
    const ux = (x2 - x1) / L, uy = (y2 - y1) / L;
    // Outward normal: away from the middle of the balcony.
    let nx = -uy, ny = ux;
    if ((x1 + x2) / 2 * nx + (y1 + y2) / 2 * ny - (it.x * nx + it.y * ny) < 0) { nx = -nx; ny = -ny; }
    const blocked = (t) => {
      const px = x1 + ux * t + nx * reach, py = y1 + uy * t + ny * reach;
      if (walls.some((w) => {
        const wl = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1;
        const wx = (w.x2 - w.x1) / wl, wy = (w.y2 - w.y1) / wl;
        const ext = w.extendEnds ? w.thickness / 2 : 0;
        const along = (px - w.x1) * wx + (py - w.y1) * wy, across = Math.abs(-(px - w.x1) * wy + (py - w.y1) * wx);
        return along >= -ext && along <= wl + ext && across <= w.thickness / 2 + 0.5; // the point just outside the edge is in the wall
      })) return true;
      if (other.some((o) => o !== it && insideItem(o, px, py))) return true;
      // The top of a flight from below: the back strip of the stairs.
      return stairsBelow.some((st) => {
        if (!insideItem(st, px, py)) return false;
        const [lx, ly] = toLocal(st, px, py);
        const [[ax, ay], [bx, by]] = itemStairs(st, ppm).exit;
        // Near the edge you step off at: within 0.6 m of it, alongside it.
        const L = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / L, uy = (by - ay) / L;
        const along = (lx - ax) * ux + (ly - ay) * uy, across = Math.abs(-(lx - ax) * uy + (ly - ay) * ux);
        return along >= -0.05 * ppm && along <= L + 0.05 * ppm && across < 0.6 * ppm;
      });
    };
    const n = Math.max(2, Math.ceil(L / step));
    let start = null;
    for (let i = 0; i <= n; i++) {
      const t = (i * L) / n;
      const free = i < n ? !blocked(Math.min(L, t + L / (2 * n))) : false;
      if (free && start === null) start = t;
      if (!free && start !== null) {
        if (t - start > 0.05 * ppm) out.push({ x1: x1 + ux * start, y1: y1 + uy * start, x2: x1 + ux * t, y2: y1 + uy * t });
        start = null;
      }
    }
  }
  return out;
}

/** Do stairs from the floor below arrive inside this floor (in one of its rooms), so their opening needs a railing? */
export function arrivesInside(st, labels, W, H) {
  if (!labels) return true;
  const [x, y] = fromLocal(st, 0, 0);
  const xi = Math.round(x), yi = Math.round(y);
  return xi >= 0 && yi >= 0 && xi < W && yi < H && labels[yi * W + xi] > 0;
}
