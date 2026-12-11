// Project files store the building in metres, so a project does not depend on the size of its plan image.
// In the app everything is in plan pixels (ppm pixels per metre); these convert at save and open.

const M = (v) => Math.round(v * 1e5) / 1e5; // 0.01 mm
const PX = (v) => Math.round(v * 1e4) / 1e4;

const seg = (f, r) => (s) => ({ ...s, x1: r(s.x1 * f), y1: r(s.y1 * f), x2: r(s.x2 * f), y2: r(s.y2 * f), thickness: r(s.thickness * f) });
const item = (f, r) => (it) => ({ ...it, x: r(it.x * f), y: r(it.y * f), w: r(it.w * f), d: r(it.d * f),
  // Drawn paths: their points and width.
  ...(it.pts ? { pts: it.pts.map(([x, y]) => [r(x * f), r(y * f)]) } : {}), ...(it.pw ? { pw: r(it.pw * f) } : {}) });

function convert(levels, f, r, toM) {
  return levels.map((l) => {
    const out = { ...l, walls: (l.walls || []).map(seg(f, r)), openings: (l.openings || []).map(seg(f, r)), items: (l.items || []).map(item(f, r)) };
    if (l.underlay) {
      // In the app: plan px = s · image px + (dx, dy). In the file: metres = scale · image px + (x, y).
      const u = l.underlay;
      out.underlay = toM
        ? { src: u.src, name: u.name, scale: u.s * f, x: M(u.dx * f), y: M(u.dy * f) }
        : { src: u.src, name: u.name, s: u.scale * f, dx: PX(u.x * f), dy: PX(u.y * f) };
    }
    return out;
  });
}

/** Floors (walls, openings, furniture, plan images) from plan px to metres. */
export const levelsToMetres = (levels, ppm) => convert(levels, 1 / ppm, M, true);
/** …and back to plan px. */
export const levelsFromMetres = (levels, ppm) => convert(levels, ppm, PX, false);

/** Room name and finish points. */
export const roomsToMetres = (rooms, ppm) => rooms.map((n) => ({ ...n, x: M(n.x / ppm), y: M(n.y / ppm) }));
export const roomsFromMetres = (rooms, ppm) => rooms.map((n) => ({ ...n, x: PX(n.x * ppm), y: PX(n.y * ppm) }));

/** Floors in metres moved by (dx, dy) m: walls, openings, furniture and plan images. */
export const shiftLevels = (levels, dx, dy) => levels.map((l) => ({
  ...l,
  walls: (l.walls || []).map((s) => ({ ...s, x1: M(s.x1 + dx), y1: M(s.y1 + dy), x2: M(s.x2 + dx), y2: M(s.y2 + dy) })),
  openings: (l.openings || []).map((s) => ({ ...s, x1: M(s.x1 + dx), y1: M(s.y1 + dy), x2: M(s.x2 + dx), y2: M(s.y2 + dy) })),
  items: (l.items || []).map((it) => ({ ...it, x: M(it.x + dx), y: M(it.y + dy) })), // drawn paths' points are relative to x, y
  ...(l.underlay ? { underlay: { ...l.underlay, x: M(l.underlay.x + dx), y: M(l.underlay.y + dy) } } : {}),
}));

/** The box round everything drawn on these floors (metres): [x0, y0, x1, y1], or null when they are empty. */
export function levelsExtent(levels) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const l of levels) {
    for (const s of [...(l.walls || []), ...(l.openings || [])]) { add(s.x1, s.y1); add(s.x2, s.y2); }
    for (const it of l.items || []) {
      // Turned items: the circle round them is a safe box.
      const r = it.rot ? Math.hypot(it.w, it.d) / 2 : 0;
      add(it.x - (r || it.w / 2), it.y - (r || it.d / 2)); add(it.x + (r || it.w / 2), it.y + (r || it.d / 2));
    }
  }
  return x0 <= x1 ? [x0, y0, x1, y1] : null;
}
