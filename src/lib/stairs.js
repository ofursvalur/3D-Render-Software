// Stair layouts: straight, L-shaped (quarter landing) and U-shaped (half landing) flights inside the
// stairs item's footprint. Shared by the plan, the printed plan, the 3D model, the railings and IFC.
//
// Everything here is in the item's own frame, in the units given (metres or plan px):
// x across its width (−w/2..w/2), y from the back (−d/2) to the front (+d/2). You start at the front and
// walk up towards the back. turn: 'right' or 'left', the way an L or U flight turns as you go up.

export const STAIR_SHAPES = [
  { id: 'straight', name: 'Straight' },
  { id: 'L', name: 'L-shaped' },
  { id: 'U', name: 'U-shaped' },
];
export const STAIR_STYLES = [
  { id: 'closed', name: 'Closed (solid)' },
  { id: 'open', name: 'Open treads' },
];

/** Shape, turn, style and flight width of a stairs item, with defaults (fw in the item's units, from metres). */
export function stairOptions(st, ppm = 1) {
  const shape = st.shape === 'L' || st.shape === 'U' ? st.shape : 'straight';
  return { shape, turn: st.turn === 'left' ? 'left' : 'right', style: st.style === 'open' ? 'open' : 'closed', flightW: (st.flightW || 1.0) * ppm };
}

/**
 * The layout of stairs w × d (the footprint), rising H in all (same units), with risers of about 18 cm
 * (riserMax, same units). Returns
 *   flights: [{ x, y (centre of the bottom edge), ux, uy (up the flight), width, length, z0, risers, rise, run }]
 *     (risers − 1 treads of depth run fill the length; the last riser is at its top edge)
 *   landings: [{ x0, y0, x1, y1, z }]   (z: the top of the landing)
 *   exit: [[x, y], [x, y]]               the edge you step off at the top
 *   walk: [[x, y], ...]                  the walking line, bottom to top (for the arrow on the plan)
 *   rails: [{ a: [x, y, z], b: [x, y, z] }]  handrail lines at the height of the treads under them
 */
export function stairLayout(w, d, H, { shape = 'straight', turn = 'right', flightW = 1 } = {}, riserMax = 0.18) {
  const hw = w / 2, hd = d / 2;
  // Each flight has one riser more than treads: its last riser goes up onto the landing or the floor above.
  const n = Math.max(shape === 'straight' ? 3 : 4, Math.round(H / Math.max(riserMax, 1e-9)));
  const rise = H / n;
  const s = turn === 'left' ? -1 : 1; // mirror for left turns
  const flights = [], landings = [], rails = [];
  let exit, walk;

  if (shape === 'straight') {
    flights.push({ x: 0, y: hd, ux: 0, uy: -1, width: w, length: d, z0: 0, risers: n, rise });
    exit = [[-hw, -hd], [hw, -hd]];
    walk = [[0, hd], [0, -hd]];
  } else if (shape === 'L') {
    // Up along one side, a square landing in the back corner, then across the back.
    const fw = Math.min(flightW, w * 0.9, d * 0.9);
    const L1 = d - fw, L2 = w - fw;
    const n1 = Math.max(2, Math.min(n - 2, Math.round((n * L1) / (L1 + L2))));
    const zl = n1 * rise;
    const cx = s * (-hw + fw / 2), cy = -hd + fw / 2;
    flights.push({ x: cx, y: hd, ux: 0, uy: -1, width: fw, length: L1, z0: 0, risers: n1, rise });
    flights.push({ x: s * (-hw + fw), y: cy, ux: s, uy: 0, width: fw, length: L2, z0: zl, risers: n - n1, rise });
    landings.push(box(s * -hw, -hd, s * (-hw + fw), -hd + fw, zl));
    exit = [[s * hw, -hd], [s * hw, -hd + fw]];
    walk = [[cx, hd], [cx, cy], [s * hw, cy]];
    // The landing's two outer edges.
    rails.push({ a: [s * -hw, -hd + fw, zl], b: [s * -hw, -hd, zl] }, { a: [s * -hw, -hd, zl], b: [s * (-hw + fw), -hd, zl] });
  } else {
    // Up along one side, a landing right across the back, then down the other side towards the front.
    const fw = Math.min(flightW, w / 2);
    const L = d - fw;
    const n1 = Math.ceil(n / 2), zl = n1 * rise;
    const c1 = s * (-hw + fw / 2), c2 = s * (hw - fw / 2), cy = -hd + fw / 2;
    flights.push({ x: c1, y: hd, ux: 0, uy: -1, width: fw, length: L, z0: 0, risers: n1, rise });
    flights.push({ x: c2, y: -hd + fw, ux: 0, uy: 1, width: fw, length: L, z0: zl, risers: n - n1, rise });
    landings.push(box(-hw, -hd, hw, -hd + fw, zl));
    exit = [[s * (hw - fw), hd], [s * hw, hd]];
    walk = [[c1, hd], [c1, cy], [c2, cy], [c2, hd]];
    rails.push({ a: [-hw, -hd + fw, zl], b: [-hw, -hd, zl] }, { a: [-hw, -hd, zl], b: [hw, -hd, zl] }, { a: [hw, -hd, zl], b: [hw, -hd + fw, zl] });
    // Across the well between the flights, if there is one.
    if (w - 2 * fw > riserMax / 3) rails.push({ a: [-hw + fw, -hd + fw, zl], b: [hw - fw, -hd + fw, zl] });
  }

  for (const f of flights) f.run = f.length / Math.max(1, f.risers - 1);
  // Handrails along both sides of every flight, from its first tread to its top.
  for (const f of flights) {
    const px = -f.uy, py = f.ux; // across the flight
    for (const side of [-1, 1]) {
      const ox = f.x + (px * side * f.width) / 2, oy = f.y + (py * side * f.width) / 2;
      rails.push({ a: [ox, oy, f.z0 + f.rise], b: [ox + f.ux * f.length, oy + f.uy * f.length, f.z0 + f.risers * f.rise], flight: true });
    }
  }
  return { flights, landings, exit, walk, rails, risers: n, rise };
}

const box = (xa, ya, xb, yb, z) => ({ x0: Math.min(xa, xb), y0: Math.min(ya, yb), x1: Math.max(xa, xb), y1: Math.max(ya, yb), z });

/** The edges of each step of a flight on the plan: lines across the flight. */
export function treadLines(f) {
  const px = -f.uy, py = f.ux, out = [];
  for (let i = 1; i < f.risers - 1; i++) {
    const t = f.run * i;
    const cx = f.x + f.ux * t, cy = f.y + f.uy * t;
    out.push([[cx - (px * f.width) / 2, cy - (py * f.width) / 2], [cx + (px * f.width) / 2, cy + (py * f.width) / 2]]);
  }
  return out;
}

/** The four corners of a flight on the plan. */
export function flightCorners(f) {
  const px = -f.uy, py = f.ux, hw = f.width / 2;
  const ex = f.x + f.ux * f.length, ey = f.y + f.uy * f.length;
  return [[f.x - px * hw, f.y - py * hw], [f.x + px * hw, f.y + py * hw], [ex + px * hw, ey + py * hw], [ex - px * hw, ey - py * hw]];
}

/** Stairs layout of a stairs item in plan px (storey height in metres). */
export const itemStairs = (st, ppm, storeyH = 2.85) => stairLayout(st.w, st.d, storeyH * ppm, stairOptions(st, ppm), 0.18 * ppm);
