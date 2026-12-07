// Dimension chains for printed plans: along each side of the building, the positions of the outer corners
// and of the doors and windows in the outside walls, as architects dimension a facade.

const near = (a, b, tol) => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol;

/**
 * walls, openings in plan px. Returns { top: [x…], bottom: [x…], left: [y…], right: [y…] }: sorted positions
 * along each side (outer faces of corners, edges of openings). A side with nothing between its corners is empty.
 * Only outside walls that run straight across or down the plan count; slanted ones are left out.
 */
export function dimensionChains(walls, openings, tol = 1) {
  const ext = walls.filter((w) => w.kind === 'exterior');
  if (!ext.length) return { top: [], bottom: [], left: [], right: [] };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const w of ext) { x0 = Math.min(x0, w.x1, w.x2); x1 = Math.max(x1, w.x1, w.x2); y0 = Math.min(y0, w.y1, w.y2); y1 = Math.max(y1, w.y1, w.y2); }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const ends = (s) => [[s.x1, s.y1], [s.x2, s.y2]];
  // Doors and windows in outside walls: an end shared with an outside wall in line with it.
  const inLine = (a, b) => {
    const ax = a.x2 - a.x1, ay = a.y2 - a.y1, bx = b.x2 - b.x1, by = b.y2 - b.y1;
    return Math.abs(ax * by - ay * bx) <= 0.02 * Math.hypot(ax, ay) * Math.hypot(bx, by);
  };
  const extOpen = openings.filter((o) => ext.some((w) => inLine(o, w) && ends(o).some((p) => ends(w).some((q) => near(p, q, tol)))));
  const segs = [...ext.map((w) => ({ s: w, wall: true })), ...extOpen.map((o) => ({ s: o, wall: false }))];
  const sides = { top: [], bottom: [], left: [], right: [] };
  for (const { s, wall } of segs) {
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1, L = Math.hypot(dx, dy);
    if (L < 1e-6) continue;
    const horiz = Math.abs(dy) <= 0.02 * L, vert = Math.abs(dx) <= 0.02 * L;
    if (!horiz && !vert) continue;
    const side = horiz ? ((s.y1 + s.y2) / 2 < cy ? 'top' : 'bottom') : ((s.x1 + s.x2) / 2 < cx ? 'left' : 'right');
    for (const [k, p] of ends(s).entries()) {
      const v = horiz ? p[0] : p[1];
      if (!wall) { sides[side].push(v); continue; }
      // A wall end that runs on into another piece of the same wall (or a door or window) is not a corner.
      const goesOn = segs.some((o) => o.s !== s && inLine(o.s, s) && ends(o.s).some((q) => near(p, q, tol)));
      if (goesOn) continue;
      // Corners are measured to the outer face: walls with squared-off ends reach half their thickness further.
      const dir = horiz ? Math.sign(dx) : Math.sign(dy);
      const out = s.extendEnds ? (s.thickness / 2) * (k === 0 ? -dir : dir) : 0;
      sides[side].push(v + out);
    }
  }
  for (const k of Object.keys(sides)) {
    const v = sides[k].sort((a, b) => a - b);
    const u = [];
    for (const x of v) if (!u.length || x - u[u.length - 1] > tol) u.push(x);
    sides[k] = u.length > 2 ? u : [];
  }
  return sides;
}
