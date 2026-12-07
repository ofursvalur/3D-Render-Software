// Fitting a floor plan scanned on its own (an upper floor) onto the floor below it.

/** Bounding box [x0, y0, x1, y1] of segment centre lines, or null. */
export function wallBox(walls) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const w of walls) {
    x0 = Math.min(x0, w.x1, w.x2); x1 = Math.max(x1, w.x1, w.x2);
    y0 = Math.min(y0, w.y1, w.y2); y1 = Math.max(y1, w.y1, w.y2);
  }
  return x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : null;
}

/** The outer walls when walls have types, else all of them (they decide the outline). */
const outline = (walls) => {
  const ext = walls.filter((w) => w.kind === 'exterior');
  return ext.length >= 3 ? ext : walls;
};

/**
 * How to place walls found on another image (scale ppmNew px per metre) onto this plan (ppmRef):
 * x' = s·x + dx, y' = s·y + dy. With walls of the floor below, the outlines are fitted on each other;
 * when their proportions differ too much (the floors have different shapes) only the scale from both
 * images is used, and the two outlines share their centre. Returns { s, dx, dy, fitted }.
 */
export function fitFloor(walls, below, ppmNew, ppmRef, page = null) {
  const a = wallBox(outline(walls));
  const scaleOnly = ppmRef / (ppmNew || ppmRef);
  if (!a) return { s: scaleOnly, dx: 0, dy: 0, fitted: false };
  const b = below?.length ? wallBox(outline(below)) : null;
  const ca = [(a[0] + a[2]) / 2, (a[1] + a[3]) / 2];
  if (!b) {
    // Nothing to fit to: the plan's own scale, centred on the page.
    const c = page ? [page[0] / 2, page[1] / 2] : [ca[0] * scaleOnly, ca[1] * scaleOnly];
    return { s: scaleOnly, dx: c[0] - scaleOnly * ca[0], dy: c[1] - scaleOnly * ca[1], fitted: false };
  }
  const sx = (b[2] - b[0]) / (a[2] - a[0]), sy = (b[3] - b[1]) / (a[3] - a[1]);
  const same = Math.abs(sx - sy) / Math.max(sx, sy) < 0.06;
  const s = same ? (sx + sy) / 2 : scaleOnly;
  const cb = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  return { s, dx: cb[0] - s * ca[0], dy: cb[1] - s * ca[1], fitted: same };
}

/** Apply x' = s·x + dx, y' = s·y + dy to a floor's walls, openings and furniture (thickness and sizes scale too). */
export function transformFloor({ walls, openings, items = [] }, { s, dx, dy }) {
  const seg = (w) => ({ ...w, x1: r1(s * w.x1 + dx), y1: r1(s * w.y1 + dy), x2: r1(s * w.x2 + dx), y2: r1(s * w.y2 + dy), thickness: Math.max(1, w.thickness * s) });
  return {
    walls: walls.map(seg),
    openings: openings.map(seg),
    items: items.map((it) => ({ ...it, x: r1(s * it.x + dx), y: r1(s * it.y + dy), w: it.w * s, d: it.d * s })),
  };
}

/** Combine two placements: first t, then u. */
export const thenTransform = (t, u) => ({ s: u.s * t.s, dx: u.s * t.dx + u.dx, dy: u.s * t.dy + u.dy });

const r1 = (v) => Math.round(v * 10) / 10;
