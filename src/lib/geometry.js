import { newId } from '../detection/core.js';

export const len = (s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1);

/** Distance from point to segment, and the projection parameter t in [0,1]. */
export function distToSeg(px, py, s) {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  const l2 = dx * dx + dy * dy || 1;
  let t = ((px - s.x1) * dx + (py - s.y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  const qx = s.x1 + t * dx, qy = s.y1 + t * dy;
  return { d: Math.hypot(px - qx, py - qy), t, qx, qy };
}

/** Topmost item under the cursor: openings first (they sit inside walls), then walls. */
export function hitTest(px, py, walls, openings, tolPx) {
  let best = null;
  for (const o of openings) {
    const { d } = distToSeg(px, py, o);
    if (d <= o.thickness / 2 + tolPx && (!best || d < best.d)) best = { kind: 'opening', id: o.id, d };
  }
  if (best) return best;
  for (const w of walls) {
    const { d } = distToSeg(px, py, w);
    if (d <= w.thickness / 2 + tolPx && (!best || d < best.d)) best = { kind: 'wall', id: w.id, d };
  }
  return best;
}

/** Snap a point to the nearest wall endpoint within tolPx. */
export function snapPoint(px, py, walls, tolPx, excludeId) {
  let best = null;
  for (const w of walls) {
    if (w.id === excludeId) continue;
    for (const [x, y] of [[w.x1, w.y1], [w.x2, w.y2]]) {
      const d = Math.hypot(px - x, py - y);
      if (d <= tolPx && (!best || d < best.d)) best = { x, y, d };
    }
  }
  return best ? [best.x, best.y] : [px, py];
}

/** Round a point to the nearest grid intersection (step in plan pixels). */
export function snapToGrid(x, y, step) {
  if (!(step > 0)) return [x, y];
  return [Math.round(x / step) * step, Math.round(y / step) * step];
}

/**
 * Snap a drawing point: a nearby wall end wins, otherwise the grid.
 * Returns [x, y, snappedToEnd].
 */
export function snapDraw(px, py, walls, tolPx, gridPx, excludeId) {
  const e = snapPoint(px, py, walls, tolPx, excludeId);
  if (e[0] !== px || e[1] !== py) return [e[0], e[1], true];
  const g = snapToGrid(px, py, gridPx);
  return [g[0], g[1], false];
}

/**
 * Pixels per metre for a blank drawing page of w × h metres.
 * Picks a round scale that keeps the page under ~2500 px so room finding stays fast.
 */
export function drawingScale(wM, hM) {
  const maxM = Math.max(wM, hM);
  return [50, 40, 25, 20, 10].find((s) => maxM * s <= 2500) ?? 10;
}

/** Lock a drag to horizontal or vertical, whichever is closer. */
export function axisLock(x0, y0, x1, y1) {
  return Math.abs(x1 - x0) >= Math.abs(y1 - y0) ? [x1, y0] : [x0, y1];
}

/**
 * Cut an opening of widthPx into a wall at the clicked point.
 * Returns { walls, opening } or null when the wall is too short.
 */
export function cutOpening(walls, wallId, px, py, widthPx, type) {
  const w = walls.find((x) => x.id === wallId);
  if (!w) return null;
  const L = len(w);
  if (L < widthPx + 2) return null;
  const { t } = distToSeg(px, py, w);
  const half = widthPx / 2;
  const c = Math.max(half, Math.min(L - half, t * L));
  const ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L;
  const a = c - half, b = c + half;
  const at = (d) => [w.x1 + ux * d, w.y1 + uy * d];
  const [ax, ay] = at(a), [bx, by] = at(b);
  const pieces = [];
  if (a > 1) pieces.push({ ...w, id: newId('w'), x2: r(ax), y2: r(ay) });
  if (L - b > 1) pieces.push({ ...w, id: newId('w'), x1: r(bx), y1: r(by) });
  const opening = { id: newId('o'), type, x1: r(ax), y1: r(ay), x2: r(bx), y2: r(by), thickness: w.thickness };
  return { walls: [...walls.filter((x) => x.id !== wallId), ...pieces], opening };
}

const r = (v) => Math.round(v * 10) / 10;

// ---------------------------------------------------------------- precise editing

const EPS = 0.75; // plan px: endpoints closer than this are treated as joined
const near = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by) <= EPS;
const ends = (s) => [[s.x1, s.y1], [s.x2, s.y2]];
/** |sin| of the angle between a segment and a direction vector. */
const sinTo = (s, dx, dy) => {
  const L = len(s) || 1, dl = Math.hypot(dx, dy) || 1;
  return Math.abs((s.x2 - s.x1) * dy - (s.y2 - s.y1) * dx) / (L * dl);
};

/** Which side of the plan a point is on relative to another: 'left' | 'right' | 'top' | 'bottom'. */
export function sideName(from, to) {
  const dx = from[0] - to[0], dy = from[1] - to[1];
  return Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'top' : 'bottom');
}

/**
 * Change a wall's length by moving one end (end = 1 or 2) along the wall.
 * Everything joined at that end follows, so a rectangle stays a rectangle:
 *  - walls running the same way as the move are stretched (only the joined end moves),
 *  - other walls and all openings are shifted whole, and whatever is joined to their far end follows too.
 * Walls that meet a shifted wall part-way along it (T-junctions) are stretched with it.
 * Returns { walls, openings }, or null if a wall would shrink to nothing or flip.
 */
export function resizeWall(walls, openings, id, newLenPx, end = 2) {
  const w = walls.find((x) => x.id === id);
  if (!w || !(newLenPx > 1)) return null;
  const L = len(w);
  const ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L;
  const k = (newLenPx - L) * (end === 2 ? 1 : -1);
  const start = end === 2 ? [w.x2, w.y2] : [w.x1, w.y1];
  return moveJunction(walls, openings, start, [ux * k, uy * k]);
}

export function moveJunction(walls, openings, P, D) {
  if (Math.hypot(D[0], D[1]) < 1e-9) return { walls, openings };
  const items = [
    ...walls.map((s) => ({ kind: 'w', o: s, s: { ...s }, done: [false, false, false] })),
    ...openings.map((s) => ({ kind: 'o', o: s, s: { ...s }, done: [false, false, false] })),
  ];
  const along = (it) => sinTo(it.o, D[0], D[1]) < 0.05;
  const moveEnd = (it, e) => {
    if (it.done[e]) return false;
    it.done[e] = true;
    if (e === 1) { it.s.x1 += D[0]; it.s.y1 += D[1]; } else { it.s.x2 += D[0]; it.s.y2 += D[1]; }
    return true;
  };
  const queue = [];
  const shiftWhole = (it) => {
    for (const e of [1, 2]) if (moveEnd(it, e)) queue.push(ends(it.o)[e - 1]);
    // T-junctions: things that touch this segment part-way along it.
    for (const other of items) {
      if (other === it) continue;
      ends(other.o).forEach(([x, y], i) => {
        const e = i + 1;
        if (other.done[e] || ends(it.o).some(([a, b]) => near(a, b, x, y))) return;
        if (distToSeg(x, y, it.o).d > EPS) return;
        if (other.kind === 'w' && along(other)) moveEnd(other, e);
      });
    }
  };
  queue.push(P);
  while (queue.length) {
    const [qx, qy] = queue.shift();
    for (const it of items) {
      ends(it.o).forEach(([x, y], i) => {
        const e = i + 1;
        if (it.done[e] || !near(x, y, qx, qy)) return;
        if (it.kind === 'w' && along(it)) moveEnd(it, e); // stretch
        else shiftWhole(it);
      });
    }
  }
  for (const it of items) {
    const a = it.o, b = it.s;
    const dot = (a.x2 - a.x1) * (b.x2 - b.x1) + (a.y2 - a.y1) * (b.y2 - b.y1);
    if (len(b) < 1 || dot <= 0) return null;
  }
  const out = (it) => ({ ...it.s, x1: r(it.s.x1), y1: r(it.s.y1), x2: r(it.s.x2), y2: r(it.s.y2) });
  return { walls: items.filter((i) => i.kind === 'w').map(out), openings: items.filter((i) => i.kind === 'o').map(out) };
}

/**
 * The stretch of wall an opening sits in: the wall pieces joined straight on to each side of it.
 * start/end are the far ends of those pieces (or the opening's own ends when there is no piece).
 * offset = distance from start to the opening, rest = distance from the opening to end. All in plan px.
 */
export function openingSpan(walls, openings, id) {
  const o = openings.find((x) => x.id === id);
  if (!o) return null;
  const W = len(o);
  const ux = (o.x2 - o.x1) / W, uy = (o.y2 - o.y1) / W;
  const piece = (px, py, outward) => walls.find((w) => {
    if (sinTo(w, ux, uy) > 0.05) return false;
    for (const [[ax, ay], [bx, by]] of [[[w.x1, w.y1], [w.x2, w.y2]], [[w.x2, w.y2], [w.x1, w.y1]]]) {
      if (near(ax, ay, px, py) && ((bx - ax) * ux + (by - ay) * uy) * outward > 0) return true;
    }
    return false;
  });
  const A = piece(o.x1, o.y1, -1), B = piece(o.x2, o.y2, 1);
  const far = (w, px, py) => (near(w.x1, w.y1, px, py) ? [w.x2, w.y2] : [w.x1, w.y1]);
  const start = A ? far(A, o.x1, o.y1) : [o.x1, o.y1];
  const end = B ? far(B, o.x2, o.y2) : [o.x2, o.y2];
  const total = Math.hypot(end[0] - start[0], end[1] - start[1]);
  const offset = A ? len(A) : 0;
  return { opening: o, A, B, start, end, total, offset, width: W, rest: total - offset - W, ux, uy };
}

/**
 * Move and/or resize an opening within its stretch of wall: offset from the span start and width, in px.
 * The wall pieces on each side are rebuilt to fill the rest. Returns { walls, openings } or null if it does not fit.
 */
export function placeOpening(walls, openings, id, offsetPx, widthPx) {
  const sp = openingSpan(walls, openings, id);
  if (!sp || !(widthPx >= 1) || offsetPx < -1e-6 || offsetPx + widthPx > sp.total + 1e-6) return null;
  const { opening: o, A, B, start, ux, uy, total } = sp;
  const at = (d) => [r(start[0] + ux * d), r(start[1] + uy * d)];
  const a = Math.max(0, offsetPx), b = Math.min(total, offsetPx + widthPx);
  const tmpl = A || B || { thickness: o.thickness };
  const pieces = [];
  const seg = (base, p, q) => ({ ...base, x1: p[0], y1: p[1], x2: q[0], y2: q[1] });
  if (a >= 1) pieces.push(seg(A || { ...tmpl, id: newId('w') }, at(0), at(a)));
  if (total - b >= 1) pieces.push(seg(B || { ...tmpl, id: newId('w') }, at(b), at(total)));
  const op = seg(o, at(a), at(b));
  return {
    walls: [...walls.filter((w) => w !== A && w !== B), ...pieces],
    openings: openings.map((x) => (x.id === id ? op : x)),
  };
}

/** True when a segment lies along an existing wall (so drawing it again would double the wall). */
export function isCovered(seg, walls, tol = EPS * 2) {
  return walls.some((w) => {
    if (sinTo(w, seg.x2 - seg.x1, seg.y2 - seg.y1) > 0.02) return false;
    return distToSeg(seg.x1, seg.y1, w).d <= tol && distToSeg(seg.x2, seg.y2, w).d <= tol;
  });
}

/** Four walls around the rectangle between two corners, skipping sides that already have a wall. */
export function roomWalls(a, b, thickness, existing = []) {
  const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
  const [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  const sides = [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]];
  return sides
    .map(([p, q, s, t]) => ({ id: newId('w'), x1: r(p), y1: r(q), x2: r(s), y2: r(t), thickness, extendEnds: true }))
    .filter((w) => !isCovered(w, existing));
}

/**
 * Parse what was typed while drawing: "4.2" → [4.2], "4x3" / "4*3" / "4 3" → [4, 3]. Comma works as a decimal point.
 * Returns an array of 0–2 positive numbers (in metres); incomplete input gives what parses so far.
 */
export function parseTyped(text) {
  return String(text).replace(/,/g, '.').split(/\s*[x×*]\s*|\s+/i)
    .filter(Boolean).slice(0, 2).map(parseFloat).filter((n) => Number.isFinite(n) && n > 0);
}

/**
 * Give walls without a type one: 'exterior' when the outside (room label 0) is on either side of it,
 * 'interior' when there are rooms on both sides. labels is the room label image (W × H) from computeRooms.
 * Walls that already have a type keep it unless force is set.
 */
export function classifyWalls(walls, labels, W, H, force = false) {
  const lab = (x, y) => {
    const xi = Math.round(x), yi = Math.round(y);
    return xi < 0 || yi < 0 || xi >= W || yi >= H ? 0 : labels[yi * W + xi];
  };
  return walls.map((w) => {
    if (w.kind && !force) return w;
    const L = len(w);
    if (L < 1) return w;
    const nx = -(w.y2 - w.y1) / L, ny = (w.x2 - w.x1) / L;
    const off = w.thickness / 2 + 3;
    let outside = 0;
    const ts = [0.2, 0.35, 0.5, 0.65, 0.8];
    for (const t of ts) {
      const px = w.x1 + (w.x2 - w.x1) * t, py = w.y1 + (w.y2 - w.y1) * t;
      if (!lab(px + nx * off, py + ny * off) || !lab(px - nx * off, py - ny * off)) outside++;
    }
    return { ...w, kind: outside * 2 > ts.length ? 'exterior' : 'interior' };
  });
}

/** Door hinge and swing: the hinge end point, the other end, and the unit direction the door opens towards. */
export function doorSwing(o) {
  const hinge = o.hinge === 2 ? [o.x2, o.y2] : [o.x1, o.y1];
  const other = o.hinge === 2 ? [o.x1, o.y1] : [o.x2, o.y2];
  const W = Math.hypot(other[0] - hinge[0], other[1] - hinge[1]) || 1;
  const ux = (other[0] - hinge[0]) / W, uy = (other[1] - hinge[1]) / W;
  const s = o.swing === -1 ? -1 : 1;
  return { hinge, other, W, ux, uy, nx: -uy * s, ny: ux * s, s };
}

export const ROOM_COLORS = [
  '#e9c46a', '#8ecae6', '#b5e48c', '#f4a261', '#cdb4db', '#90e0ef', '#ffafcc', '#a3b18a',
  '#ffd6a5', '#bde0fe', '#caffbf', '#fdffb6', '#d4a373', '#9bf6ff', '#ffc6ff', '#c9ada7',
];
export const roomColor = (id) => ROOM_COLORS[(id - 1) % ROOM_COLORS.length];

export const fmtArea = (px, ppm) => `${(px / (ppm * ppm)).toFixed(1)} m²`;
export const fmtLen = (px, ppm) => `${(px / ppm).toFixed(2)} m`;

// ---------------------------------------------------------------- gaps between walls

/** Intersection of the infinite lines through two segments, or null when they are (nearly) parallel. */
function lineX(a, b) {
  const d1x = a.x2 - a.x1, d1y = a.y2 - a.y1, d2x = b.x2 - b.x1, d2y = b.y2 - b.y1;
  const den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) < 1e-6 * (len(a) * len(b) || 1)) return null;
  const t = ((b.x1 - a.x1) * d2y - (b.y1 - a.y1) * d2x) / den;
  return [a.x1 + d1x * t, a.y1 + d1y * t];
}

/**
 * Wall ends that stop just short of another wall: loose ends (not touching any other wall or opening)
 * with another wall within maxGapPx of its face. Each gap says how to close it:
 *  - { fix: 'move', moves: [[wallId, end, x, y], ...] } extends the wall(s) along their own direction
 *    to meet (a T-junction, a corner, or two walls in line);
 *  - { fix: 'add', wall } adds a short wall bridging the gap when extending would not meet.
 * x, y is where to show the gap.
 */
export function findGaps(walls, openings = [], maxGapPx) {
  const segs = [...walls, ...openings];
  // Inside (or just against) another wall's footprint: walls are drawn with square ends, half their thickness long.
  const touching = (x, y, self) => segs.some((s) => {
    if (s === self) return false;
    const L = len(s) || 1, ux = (s.x2 - s.x1) / L, uy = (s.y2 - s.y1) / L;
    const along = (x - s.x1) * ux + (y - s.y1) * uy, across = Math.abs((x - s.x1) * uy - (y - s.y1) * ux);
    const capEnd = s.type ? 0 : s.thickness / 2;
    return along >= -capEnd - 1.5 && along <= L + capEnd + 1.5 && across <= Math.max(s.thickness, self.thickness) / 2 + 1.5;
  });
  const loose = [];
  for (const w of walls) {
    if (len(w) < 1) continue;
    for (const end of [1, 2]) {
      const x = end === 1 ? w.x1 : w.x2, y = end === 1 ? w.y1 : w.y2;
      if (!touching(x, y, w)) loose.push({ w, end, x, y });
    }
  }
  const gaps = [];
  const used = new Set();
  const key = (w, end) => `${w.id}:${end}`;
  for (const e of loose) {
    if (used.has(key(e.w, e.end))) continue;
    const { w, end, x, y } = e;
    // Unit direction pointing out of this end.
    const L = len(w);
    const ox = end === 1 ? (w.x1 - w.x2) / L : (w.x2 - w.x1) / L, oy = end === 1 ? (w.y1 - w.y2) / L : (w.y2 - w.y1) / L;
    let best = null;
    for (const b of segs) {
      if (b === w || len(b) < 1) continue;
      const q = distToSeg(x, y, b);
      const gap = q.d - b.thickness / 2;
      if (gap > maxGapPx || (best && gap >= best.gap)) continue;
      best = { b, gap, q };
    }
    if (!best) continue;
    const { b, q } = best;
    const reach = maxGapPx + Math.max(w.thickness, b.thickness);
    const ahead = (px, py) => (px - x) * ox + (py - y) * oy; // distance in front of this end
    const bEnd = q.t <= 0 ? 1 : q.t >= 1 ? 2 : 0; // nearest point of b is one of its ends
    const bLooseEnd = bEnd && loose.some((l) => l.w === b && l.end === bEnd && !used.has(key(b, bEnd)));
    let gapOut = null;
    const P = lineX(w, b);
    if (P && ahead(...P) >= -1 && Math.hypot(P[0] - x, P[1] - y) <= reach) {
      const tb = distToSeg(P[0], P[1], b);
      if (tb.d < 1) {
        // The line of this wall hits b: a T-junction (or corner when it hits b at its end).
        gapOut = { moves: [[w.id, end, r(P[0]), r(P[1])]] };
      } else if (bLooseEnd) {
        // Corner: both walls stop short of where they would meet.
        const bx = bEnd === 1 ? b.x1 : b.x2, by = bEnd === 1 ? b.y1 : b.y2;
        const bo = bEnd === 1 ? [b.x1 - b.x2, b.y1 - b.y2] : [b.x2 - b.x1, b.y2 - b.y1];
        if ((P[0] - bx) * bo[0] + (P[1] - by) * bo[1] >= -1 && Math.hypot(P[0] - bx, P[1] - by) <= reach) {
          gapOut = { moves: [[w.id, end, r(P[0]), r(P[1])], [b.id, bEnd, r(P[0]), r(P[1])]] };
          used.add(key(b, bEnd));
        }
      }
    } else if (!P && bEnd && sinTo(b, ox, oy) < 0.05) {
      // In line with a gap between the ends (another wall, or a door or window): join them,
      // halfway when the other end is loose too.
      const bx = bEnd === 1 ? b.x1 : b.x2, by = bEnd === 1 ? b.y1 : b.y2;
      if (ahead(bx, by) > 0 && distToSeg(bx, by, { x1: x - ox * L, y1: y - oy * L, x2: x + ox * reach, y2: y + oy * reach }).d < 2) {
        if (bLooseEnd) {
          const mx = r((x + bx) / 2), my = r((y + by) / 2);
          gapOut = { moves: [[w.id, end, mx, my], [b.id, bEnd, mx, my]] };
          used.add(key(b, bEnd));
        } else gapOut = { moves: [[w.id, end, bx, by]] };
      }
    }
    if (gapOut) gaps.push({ id: key(w, end), x, y, fix: 'move', ...gapOut });
    else gaps.push({ id: key(w, end), x, y, fix: 'add', wall: { id: newId('w'), x1: r(x), y1: r(y), x2: r(q.qx), y2: r(q.qy), thickness: w.thickness, ...(w.kind ? { kind: w.kind } : {}) } });
    used.add(key(w, end));
  }
  return gaps;
}

/** Close the given gaps (from findGaps). Returns the new walls array. */
export function closeGaps(walls, gaps) {
  const moved = new Map(walls.map((w) => [w.id, { ...w }]));
  const added = [];
  for (const g of gaps) {
    if (g.fix === 'add') { added.push(g.wall); continue; }
    for (const [id, end, x, y] of g.moves) {
      const w = moved.get(id);
      if (!w) continue;
      if (end === 1) { w.x1 = x; w.y1 = y; } else { w.x2 = x; w.y2 = y; }
    }
  }
  return [...walls.map((w) => moved.get(w.id)), ...added];
}

// ---------------------------------------------------------------- curved walls

/**
 * A straight wall bent into an arc through its two ends, as a chain of short straight walls (so rooms,
 * 3D and IFC treat it like any other wall). bulge: how far the middle of the arc moves out from the
 * straight line, in px, to the wall's left (from end 1 to end 2: positive is (−dy, dx)) or right (negative).
 * piece: about how long each straight piece is, in px. Returns the new walls (ids from newId).
 */
export function arcWall(w, bulge, piece, newId) {
  const c = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
  if (!c || Math.abs(bulge) < 1e-6) return [w];
  const ux = (w.x2 - w.x1) / c, uy = (w.y2 - w.y1) / c, nx = -uy, ny = ux;
  const R = (c * c / 4 + bulge * bulge) / (2 * Math.abs(bulge));
  const mx = (w.x1 + w.x2) / 2, my = (w.y1 + w.y2) / 2;
  const off = bulge - Math.sign(bulge) * R;
  const cx = mx + nx * off, cy = my + ny * off;
  const a1 = Math.atan2(w.y1 - cy, w.x1 - cx);
  // Central angle from the sagitta: tan(θ/4) = 2·bulge/c. Its sign follows the bulge side.
  let D = 4 * Math.atan((2 * Math.abs(bulge)) / c);
  const at = (t, d) => [cx + R * Math.cos(a1 + d * t), cy + R * Math.sin(a1 + d * t)];
  const [hx, hy] = at(0.5, D);
  if (Math.hypot(hx - (mx + nx * bulge), hy - (my + ny * bulge)) > Math.hypot(at(0.5, -D)[0] - (mx + nx * bulge), at(0.5, -D)[1] - (my + ny * bulge))) D = -D;
  const n = Math.max(6, Math.min(64, Math.round((R * Math.abs(D)) / Math.max(1, piece))));
  const pts = Array.from({ length: n + 1 }, (_, i) => (i === 0 ? [w.x1, w.y1] : i === n ? [w.x2, w.y2] : at(i / n, D)));
  const { id: _id, ...rest } = w;
  // Pieces meet at an angle: let each one run on by half its thickness so the joints close.
  return pts.slice(0, -1).map((p, i) => ({ ...rest, id: newId('w'), x1: p[0], y1: p[1], x2: pts[i + 1][0], y2: pts[i + 1][1], extendEnds: true }));
}
