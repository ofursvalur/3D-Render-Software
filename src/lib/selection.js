// Working with several things at once: walls, openings and furniture picked together.
import { newId } from '../detection/core.js';
import { rotateItem, itemHalf } from './furniture.js';

/** A selection is a list of { kind: 'wall' | 'opening' | 'item', id }. */
export const selKey = (s) => `${s.kind}:${s.id}`;
export const selSet = (sel) => new Set((sel || []).map(selKey));
const idsOf = (sel, kind) => new Set(sel.filter((s) => s.kind === kind).map((s) => s.id));

/** Everything lying wholly inside the rectangle between two corners (furniture: its centre). */
export function boxSelect([ax, ay], [bx, by], walls, openings, items) {
  const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), y0 = Math.min(ay, by), y1 = Math.max(ay, by);
  const inside = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const seg = (s) => inside(s.x1, s.y1) && inside(s.x2, s.y2);
  return [
    ...walls.filter(seg).map((w) => ({ kind: 'wall', id: w.id })),
    ...openings.filter(seg).map((o) => ({ kind: 'opening', id: o.id })),
    ...items.filter((it) => inside(it.x, it.y)).map((it) => ({ kind: 'item', id: it.id })),
  ];
}

/** Everything on the floor. */
export const selectAll = ({ walls, openings, items }) => [
  ...walls.map((w) => ({ kind: 'wall', id: w.id })),
  ...openings.map((o) => ({ kind: 'opening', id: o.id })),
  ...(items || []).map((it) => ({ kind: 'item', id: it.id })),
];

const collinear = (a, b, tol) => {
  const L = Math.hypot(a.x2 - a.x1, a.y2 - a.y1) || 1;
  const off = (x, y) => Math.abs((x - a.x1) * (a.y2 - a.y1) - (y - a.y1) * (a.x2 - a.x1)) / L;
  return off(b.x1, b.y1) <= tol && off(b.x2, b.y2) <= tol;
};
const touches = (a, b, tol) => [[a.x1, a.y1], [a.x2, a.y2]].some(([x, y]) => Math.hypot(x - b.x1, y - b.y1) <= tol || Math.hypot(x - b.x2, y - b.y2) <= tol);

/**
 * Move the selection by (dx, dy). A moved wall takes the doors and windows in it along (and the wall
 * on their far side), and walls joined to a moved wall stretch to stay joined.
 * Returns { walls, openings, items, sel } (sel includes the openings and walls taken along).
 */
export function moveParts({ walls, openings, items = [] }, sel, dx, dy) {
  const wIds = idsOf(sel, 'wall'), oIds = idsOf(sel, 'opening'), iIds = idsOf(sel, 'item');
  if (wIds.size) {
    // A wall with a door in it is really three pieces in a line: keep them together.
    const segs = [...walls.map((w) => ['wall', w]), ...openings.map((o) => ['opening', o])];
    let grew = true;
    while (grew) {
      grew = false;
      for (const [k, s] of segs) {
        const set = k === 'wall' ? wIds : oIds;
        if (set.has(s.id)) continue;
        for (const [k2, m] of segs) {
          if (!(k2 === 'wall' ? wIds : oIds).has(m.id)) continue;
          if (k === 'wall' && k2 === 'wall') continue; // two plain walls in a line stay separate
          const tol = Math.max(1, Math.min(s.thickness, m.thickness) / 2);
          if (touches(s, m, 1.5) && collinear(m, s, tol)) { set.add(s.id); grew = true; break; }
        }
      }
    }
  }
  const shift = (s) => ({ ...s, x1: s.x1 + dx, y1: s.y1 + dy, x2: s.x2 + dx, y2: s.y2 + dy });
  const moved = walls.filter((w) => wIds.has(w.id));
  const follow = (x, y, thick) => {
    for (const m of moved) {
      const tol = Math.max(m.thickness, thick) / 2 + 1;
      if (Math.hypot(x - m.x1, y - m.y1) <= tol || Math.hypot(x - m.x2, y - m.y2) <= tol) return [x + dx, y + dy];
    }
    for (const m of moved) {
      // Meets the moved wall part-way along (a T): slide with it sideways only.
      const L = Math.hypot(m.x2 - m.x1, m.y2 - m.y1) || 1;
      const ux = (m.x2 - m.x1) / L, uy = (m.y2 - m.y1) / L;
      const along = (x - m.x1) * ux + (y - m.y1) * uy, across = Math.abs(-(x - m.x1) * uy + (y - m.y1) * ux);
      if (along >= 0 && along <= L && across <= m.thickness / 2 + 1) {
        const k = -dx * uy + dy * ux;
        return [x - uy * k, y + ux * k];
      }
    }
    return null;
  };
  const outWalls = walls.map((w) => {
    if (wIds.has(w.id)) return shift(w);
    if (!moved.length) return w;
    const p1 = follow(w.x1, w.y1, w.thickness), p2 = follow(w.x2, w.y2, w.thickness);
    if (!p1 && !p2) return w;
    return { ...w, ...(p1 ? { x1: p1[0], y1: p1[1] } : {}), ...(p2 ? { x2: p2[0], y2: p2[1] } : {}) };
  });
  return {
    walls: outWalls,
    openings: openings.map((o) => (oIds.has(o.id) ? shift(o) : o)),
    items: items.map((it) => (iIds.has(it.id) ? { ...it, x: it.x + dx, y: it.y + dy } : it)),
    sel: [...[...wIds].map((id) => ({ kind: 'wall', id })), ...[...oIds].map((id) => ({ kind: 'opening', id })), ...[...iIds].map((id) => ({ kind: 'item', id }))],
  };
}

/** Bounding box [x0, y0, x1, y1] of the selected things, or null. */
export function selBounds({ walls, openings, items = [] }, sel) {
  const keys = selSet(sel);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
  for (const w of walls) if (keys.has(`wall:${w.id}`)) { add(w.x1, w.y1); add(w.x2, w.y2); }
  for (const o of openings) if (keys.has(`opening:${o.id}`)) { add(o.x1, o.y1); add(o.x2, o.y2); }
  for (const it of items) if (keys.has(`item:${it.id}`)) { const [hx, hy] = itemHalf(it); add(it.x - hx, it.y - hy); add(it.x + hx, it.y + hy); }
  return x1 < x0 ? null : [x0, y0, x1, y1];
}

/** Turn the selection a quarter turn clockwise about the middle of its bounding box (rounded to grid). */
export function rotateParts(doc, sel, grid = 1) {
  const b = selBounds(doc, sel);
  if (!b) return null;
  const g = Math.max(grid / 2, 0.1);
  const cx = Math.round((b[0] + b[2]) / 2 / g) * g, cy = Math.round((b[1] + b[3]) / 2 / g) * g;
  const rot = (x, y) => [r1(cx - (y - cy)), r1(cy + (x - cx))];
  const keys = selSet(sel);
  const seg = (s) => { const [x1, y1] = rot(s.x1, s.y1), [x2, y2] = rot(s.x2, s.y2); return { ...s, x1, y1, x2, y2 }; };
  return {
    walls: doc.walls.map((w) => (keys.has(`wall:${w.id}`) ? seg(w) : w)),
    openings: doc.openings.map((o) => (keys.has(`opening:${o.id}`) ? seg(o) : o)),
    items: (doc.items || []).map((it) => {
      if (!keys.has(`item:${it.id}`)) return it;
      const [x, y] = rot(it.x, it.y);
      return { ...rotateItem(it, 90), x, y };
    }),
    rotate: (x, y) => rot(x, y),
  };
}

/**
 * Copy the selection. Doors and windows only come along with walls (on their own they would hang in the air).
 * clipWalls replaces the selected walls (a room's walls cut back to the room). Returns null if there is nothing.
 */
export function copyParts(doc, sel, clipWalls = null) {
  const keys = selSet(sel);
  const walls = clipWalls || doc.walls.filter((w) => keys.has(`wall:${w.id}`));
  const openings = walls.length ? doc.openings.filter((o) => keys.has(`opening:${o.id}`)) : [];
  const items = (doc.items || []).filter((it) => keys.has(`item:${it.id}`));
  if (!walls.length && !items.length) return null;
  const b = selBounds({ walls, openings, items }, selectAll({ walls, openings, items }));
  return { walls, openings, items, cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2 };
}

/**
 * Add a copy, shifted by (dx, dy), to a floor. Walls, doors and windows that are already there
 * (for example the outer walls of an upper floor) are not doubled; a door or window that lands in an
 * existing wall is cut into it. Returns { walls, openings, items, sel } for the floor.
 */
export function pasteParts(doc, clip, dx, dy) {
  let walls = [...doc.walls];
  const openings = [...doc.openings];
  const items = [...(doc.items || [])];
  const sel = [];
  const shift = (s) => ({ ...s, x1: r1(s.x1 + dx), y1: r1(s.y1 + dy), x2: r1(s.x2 + dx), y2: r1(s.y2 + dy) });
  // Lies along an existing segment, within its ends?
  const within = (s, e) => {
    const L = Math.hypot(e.x2 - e.x1, e.y2 - e.y1) || 1;
    const ux = (e.x2 - e.x1) / L, uy = (e.y2 - e.y1) / L;
    const tol = Math.max(1.5, e.thickness / 4);
    return [[s.x1, s.y1], [s.x2, s.y2]].every(([x, y]) => {
      const along = (x - e.x1) * ux + (y - e.y1) * uy, across = Math.abs(-(x - e.x1) * uy + (y - e.y1) * ux);
      return along >= -tol && along <= L + tol && across <= tol;
    });
  };
  for (const w of clip.walls) {
    const s = shift(w);
    if (walls.some((e) => within(s, e)) || openings.some((e) => within(s, e))) continue;
    const nw = { ...s, id: newId('w') };
    walls.push(nw);
    sel.push({ kind: 'wall', id: nw.id });
  }
  for (const o of clip.openings) {
    const s = shift(o);
    if (openings.some((e) => within(s, e))) continue;
    const host = walls.find((e) => within(s, e));
    if (host) {
      // Cut it into the wall that is already there, keeping which way the door opens.
      const L = Math.hypot(host.x2 - host.x1, host.y2 - host.y1);
      const ux = (host.x2 - host.x1) / L, uy = (host.y2 - host.y1) / L;
      let a = (s.x1 - host.x1) * ux + (s.y1 - host.y1) * uy, b = (s.x2 - host.x1) * ux + (s.y2 - host.y1) * uy;
      const flip = a > b;
      if (flip) [a, b] = [b, a];
      a = Math.max(0, a); b = Math.min(L, b);
      const at = (t) => [r1(host.x1 + ux * t), r1(host.y1 + uy * t)];
      const pieces = [];
      if (a > 1) { const [x2, y2] = at(a); pieces.push({ ...host, id: newId('w'), x2, y2 }); }
      if (L - b > 1) { const [x1, y1] = at(b); pieces.push({ ...host, id: newId('w'), x1, y1 }); }
      const [ox1, oy1] = at(a), [ox2, oy2] = at(b);
      const no = { ...o, id: newId('o'), x1: ox1, y1: oy1, x2: ox2, y2: oy2, thickness: host.thickness };
      if (flip) { no.hinge = o.hinge === 2 ? 1 : 2; no.swing = o.swing === -1 ? 1 : -1; }
      walls = [...walls.filter((x) => x !== host), ...pieces];
      openings.push(no);
      sel.push({ kind: 'opening', id: no.id });
      continue;
    }
    const no = { ...s, id: newId('o') };
    openings.push(no);
    sel.push({ kind: 'opening', id: no.id });
  }
  for (const it of clip.items) {
    const x = r1(it.x + dx), y = r1(it.y + dy);
    if (items.some((e) => e.type === it.type && Math.hypot(e.x - x, e.y - y) < 1 && (e.rot || 0) === (it.rot || 0))) continue;
    const ni = { ...it, id: newId('i'), x, y };
    items.push(ni);
    sel.push({ kind: 'item', id: ni.id });
  }
  return { walls, openings, items, sel };
}

/** Remove the selection. Doors and windows removed on their own (not with their wall) are filled with wall. */
export function deleteParts({ walls, openings, items = [] }, sel) {
  const keys = selSet(sel);
  const keptWalls = walls.filter((w) => !keys.has(`wall:${w.id}`));
  const fill = [];
  for (const o of openings) {
    if (!keys.has(`opening:${o.id}`)) continue;
    const goneWall = walls.some((w) => keys.has(`wall:${w.id}`) && touches(w, o, 1.5));
    if (!goneWall) fill.push({ id: newId('w'), x1: o.x1, y1: o.y1, x2: o.x2, y2: o.y2, thickness: o.thickness });
  }
  return {
    walls: [...keptWalls, ...fill],
    openings: openings.filter((o) => !keys.has(`opening:${o.id}`)),
    items: items.filter((it) => !keys.has(`item:${it.id}`)),
  };
}

const r1 = (v) => Math.round(v * 10) / 10;
