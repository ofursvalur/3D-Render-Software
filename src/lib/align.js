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

/**
 * How far to move walls (same scale as below) so that as many of them as possible lie on the walls of the
 * floor below: the stair core, the walls between flats and most outer walls stand over one another, even
 * when one floor is larger than the other (a basement) or set back (a top floor). cell: the search step in
 * px (about 0.2 m). Returns { dx, dy, score } (score: the share of wall length that lands on a wall below).
 */
export function alignByWalls(walls, below, cell) {
  const a = wallBox(walls), b = wallBox(below);
  if (!a || !b) return { dx: 0, dy: 0, score: 0 };
  // The walls below on a grid of size c, each widened by `wide` cells either side.
  const raster = (c, wide) => {
    const pad = 2 + wide, ox = b[0] - pad * c, oy = b[1] - pad * c;
    const nx = Math.ceil((b[2] - b[0]) / c) + 2 * pad + 1, ny = Math.ceil((b[3] - b[1]) / c) + 2 * pad + 1;
    const grid = new Uint8Array(nx * ny);
    for (const w of below) {
      const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1), n = Math.max(1, Math.ceil(L / (c / 2)));
      for (let k = 0; k <= n; k++) {
        const gx = Math.floor((w.x1 + ((w.x2 - w.x1) * k) / n - ox) / c), gy = Math.floor((w.y1 + ((w.y2 - w.y1) * k) / n - oy) / c);
        for (let ey = -wide; ey <= wide; ey++) for (let ex = -wide; ex <= wide; ex++) {
          const X = gx + ex, Y = gy + ey;
          if (X >= 0 && Y >= 0 && X < nx && Y < ny) grid[Y * nx + X] = 1;
        }
      }
    }
    return { c, ox, oy, nx, ny, grid };
  };
  // Points along the walls to place.
  const along = (c) => {
    const pts = [];
    for (const w of walls) {
      const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1), n = Math.max(1, Math.round(L / c));
      for (let k = 0; k <= n; k++) pts.push([w.x1 + ((w.x2 - w.x1) * k) / n, w.y1 + ((w.y2 - w.y1) * k) / n]);
    }
    return pts;
  };
  const score = (g, pts, dx, dy) => {
    let hit = 0;
    for (const [x, y] of pts) {
      const X = Math.floor((x + dx - g.ox) / g.c), Y = Math.floor((y + dy - g.oy) / g.c);
      if (X >= 0 && Y >= 0 && X < g.nx && Y < g.ny && g.grid[Y * g.nx + X]) hit++;
    }
    return hit;
  };
  // Every placement that keeps the two floors overlapping, a cell at a time (walls widened, so none is missed)…
  const coarse = raster(cell, 1), cp = along(cell);
  let best = { dx: 0, dy: 0, hit: -1 };
  for (let dx = b[0] - a[2]; dx <= b[2] - a[0]; dx += cell) {
    for (let dy = b[1] - a[3]; dy <= b[3] - a[1]; dy += cell) {
      const h = score(coarse, cp, dx, dy);
      if (h > best.hit) best = { dx, dy, hit: h };
    }
  }
  // …then a fifth of a cell at a time round the best, on a sharp grid.
  const f = cell / 5, fine = raster(f, 1), fp = along(f);
  const c0 = { ...best };
  best = { ...c0, hit: -1 };
  for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) {
    const h = score(fine, fp, c0.dx + i * f, c0.dy + j * f);
    if (h > best.hit) best = { dx: c0.dx + i * f, dy: c0.dy + j * f, hit: h };
  }
  return { dx: best.dx, dy: best.dy, score: fp.length ? best.hit / fp.length : 0 };
}

/** Combine two placements: first t, then u. */
export const thenTransform = (t, u) => ({ s: u.s * t.s, dx: u.s * t.dx + u.dx, dy: u.s * t.dy + u.dy });

const r1 = (v) => Math.round(v * 10) / 10;
