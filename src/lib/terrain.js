// Sloped ground. Spot heights placed on the ground floor plan (like the levels on a survey) shape a smooth
// surface through all of them (a thin-plate spline: the smoothest surface that passes through every point;
// beyond the points it carries on as a sloping plane). The house is set into it: next to and under the
// house the ground is never above the floor (uphill it is dug out, with a bank rising away from the house);
// downhill the ground stays where it is and the foundation shows.
// Heights are levels in metres. The ground floor is at settings.groundLevel (0 when you measure from the floor).

export const SPOT_LABEL = 0.25; // label height on the plan, metres

/** A spot height item at (x, y) plan px, at the given level (metres). */
export function makeSpot(id, x, y, ppm, level = 0) {
  return { id, type: 'spot', x, y, w: 1.1 * ppm, d: 0.75 * ppm, rot: 0, level: round2(level) };
}

const round2 = (v) => Math.round(v * 100) / 100;

/** "+0.50", "−1.20", "±0.00" for a height, as on drawings. */
export function levelText(v) {
  const r = round2(v);
  if (Math.abs(r) < 0.005) return '±0.00';
  return `${r > 0 ? '+' : '−'}${Math.abs(r).toFixed(2)}`;
}

// ------------------------------------------------------------------ the surface through the points

const U = (r2) => (r2 > 1e-12 ? 0.5 * r2 * Math.log(r2) : 0); // r² log r, written with r²

/** Solve A x = b (A n×n, rows of numbers) by Gaussian elimination with partial pivoting; null if singular. */
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-10) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

/**
 * The smooth surface through points [{ x, y, z }] (metres). Returns z(x, y), or null with no points.
 * One point: level ground. Points on a line: a slope along that line, level across it.
 * Nobody measured the ground far from the points, so there it gently levels off: the slope carries on for
 * `reach` metres past the outermost points, then flattens out over the next `fade` metres or so, instead of
 * climbing or dropping without end towards the horizon.
 */
export function surface(points, reach = 5, fade = 15) {
  // Points closer than 1 cm are one point (their average height).
  const pts = [];
  for (const p of points) {
    if (![p.x, p.y, p.z].every(Number.isFinite)) continue;
    const q = pts.find((o) => Math.hypot(o.x - p.x, o.y - p.y) < 0.01);
    if (q) { q.z = (q.z * q.n + p.z) / (q.n + 1); q.n++; } else pts.push({ x: p.x, y: p.y, z: p.z, n: 1 });
  }
  const n = pts.length;
  if (!n) return null;
  const cx = pts.reduce((s, p) => s + p.x, 0) / n, cy = pts.reduce((s, p) => s + p.y, 0) / n;
  const spread = Math.max(...pts.map((p) => Math.hypot(p.x - cx, p.y - cy)));
  const R = spread + reach;
  // Distance d beyond R counts for less and less: at most `fade` more metres however far you go.
  const soft = (d, r) => (d <= r ? d : r + fade * (1 - Math.exp(-(d - r) / fade)));
  const near = (fn) => (x, y) => {
    const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
    if (d <= R) return fn(x, y);
    const k = soft(d, R) / d;
    return fn(cx + dx * k, cy + dy * k);
  };
  if (n === 1) { const z = pts[0].z; return () => z; }

  // Do the points lie on a line? (The smaller spread across their main direction is tiny.)
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pts) { const dx = p.x - cx, dy = p.y - cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const tr = sxx + syy, det = sxx * syy - sxy * sxy;
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const big = tr / 2 + disc, small = tr / 2 - disc;
  if (n === 2 || small / n < 0.05 * 0.05) {
    // Slope along the main direction: least squares z = a + b t.
    const ang = Math.abs(sxy) > 1e-12 ? Math.atan2(big - sxx, sxy) : sxx >= syy ? 0 : Math.PI / 2;
    const ux = Math.cos(ang), uy = Math.sin(ang);
    const ts = pts.map((p) => (p.x - cx) * ux + (p.y - cy) * uy);
    const tm = ts.reduce((s, t) => s + t, 0) / n, zm = pts.reduce((s, p) => s + p.z, 0) / n;
    let num = 0, den = 0;
    ts.forEach((t, i) => { num += (t - tm) * (pts[i].z - zm); den += (t - tm) * (t - tm); });
    const b = den > 1e-12 ? num / den : 0;
    // Levelling off beyond the outermost points along the line, as above.
    const tMin = Math.min(...ts) - reach, tMax = Math.max(...ts) + reach;
    const along = (t) => (t > tMax ? soft(t - tMax, 0) + tMax : t < tMin ? tMin - soft(tMin - t, 0) : t);
    return (x, y) => zm + b * (along((x - cx) * ux + (y - cy) * uy) - tm);
  }

  // Thin-plate spline: z = a0 + a1 x + a2 y + Σ w_i U(|p − p_i|), with Σ w = Σ w x = Σ w y = 0.
  const X = pts.map((p) => p.x - cx), Y = pts.map((p) => p.y - cy);
  const A = [];
  for (let i = 0; i < n; i++) {
    const row = [];
    for (let j = 0; j < n; j++) row.push(U((X[i] - X[j]) ** 2 + (Y[i] - Y[j]) ** 2));
    row.push(1, X[i], Y[i]);
    A.push(row);
  }
  A.push([...new Array(n).fill(1), 0, 0, 0], [...X, 0, 0, 0], [...Y, 0, 0, 0]);
  const sol = solve(A, [...pts.map((p) => p.z), 0, 0, 0]);
  if (!sol) { const zm = pts.reduce((s, p) => s + p.z, 0) / n; return () => zm; }
  const w = sol.slice(0, n), [a0, a1, a2] = sol.slice(n);
  return near((x, y) => {
    const px = x - cx, py = y - cy;
    let z = a0 + a1 * px + a2 * py;
    for (let i = 0; i < n; i++) z += w[i] * U((px - X[i]) ** 2 + (py - Y[i]) ** 2);
    return z;
  });
}

// ------------------------------------------------------------------ the ground round the house

/** Next to the house the ground is at most this far below… */
export const PAD = -0.02;
/** …within this distance of its outer walls (metres)… */
const PAD_EDGE = 0.5;
/** …and rises away from it no steeper than this (a bank of 1 : 2). */
const BANK = 0.5;

function inRing(x, y, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function segDist(x, y, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

/**
 * The ground: spots (items with level, plan px), the building's outline polygons ([{ outer, holes }] in
 * plan px, see buildingOutline) and the ground floor level. Returns null when there are no spot heights
 * (flat ground, as before), else, in metres on the plan (x right, y down) and heights relative to the floor:
 *   natural(x, y)  the ground as measured
 *   height(x, y)   the ground with the house set into it
 *   inside(x, y)   in the building
 */
export function groundModel(spots, outline, ppm, floorLevel = 0) {
  const pts = (spots || []).filter((s) => Number.isFinite(s.level)).map((s) => ({ x: s.x / ppm, y: s.y / ppm, z: s.level - floorLevel }));
  const natural = surface(pts);
  if (!natural) return null;
  const polys = (outline || []).map((p) => ({ outer: p.outer.map(([x, y]) => [x / ppm, y / ppm]), holes: (p.holes || []).map((h) => h.map(([x, y]) => [x / ppm, y / ppm])) }));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (const [x, y] of p.outer) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const has = polys.length > 0;
  const inside = (x, y) => has && polys.some((p) => inRing(x, y, p.outer) && !p.holes.some((h) => inRing(x, y, h)));
  const dist = (x, y) => {
    if (inside(x, y)) return 0;
    let d = Infinity;
    for (const p of polys) for (const r of [p.outer, ...p.holes]) for (let i = 0; i < r.length; i++) {
      const [ax, ay] = r[i], [bx, by] = r[(i + 1) % r.length];
      d = Math.min(d, segDist(x, y, ax, ay, bx, by));
    }
    return d;
  };
  const cap = (d) => PAD + BANK * Math.max(0, d - PAD_EDGE);
  const height = (x, y) => {
    const z = natural(x, y);
    if (!has) return z;
    // Far enough away that even the nearest corner of the building's box could not hold the ground down.
    const lower = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
    if (cap(lower) >= z) return z;
    return Math.min(z, cap(dist(x, y)));
  };
  return { natural, height, inside, box: has ? { x0, y0, x1, y1 } : null, points: pts };
}

// ------------------------------------------------------------------ contour lines

/** A contour interval that gives a handful of lines over heights min..max. */
export function contourStep(min, max) {
  const range = max - min;
  for (const s of [0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20]) if (range / s <= 16) return s;
  return 50;
}

/**
 * Contour lines of fn(x, y) over the box x0..x1, y0..y1, sampled every `cell`: [{ level, segs: [[ax, ay, bx, by], …] }]
 * at every multiple of step (marching squares; each segment is a piece of the line inside one cell).
 */
export function contourLines(fn, x0, y0, x1, y1, cell, step) {
  const nx = Math.max(1, Math.ceil((x1 - x0) / cell)), ny = Math.max(1, Math.ceil((y1 - y0) / cell));
  const dx = (x1 - x0) / nx, dy = (y1 - y0) / ny;
  const z = new Float64Array((nx + 1) * (ny + 1));
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const v = fn(x0 + i * dx, y0 + j * dy);
    z[j * (nx + 1) + i] = v; lo = Math.min(lo, v); hi = Math.max(hi, v);
  }
  const out = [];
  if (!(step > 0) || !Number.isFinite(lo) || (hi - lo) / step > 400) return out;
  for (let k = Math.ceil(lo / step); k * step <= hi; k++) {
    const L = k * step, segs = [];
    // Nudge a level that hits a sample exactly, so no line runs along cell edges twice.
    const at = (i, j) => { const v = z[j * (nx + 1) + i]; return v === L ? v + 1e-9 : v; };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const c = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
      const v = c.map(([a, b]) => at(a, b));
      const cross = [];
      for (let e = 0; e < 4; e++) {
        const a = v[e], b = v[(e + 1) % 4];
        if ((a < L) !== (b < L)) {
          const t = (L - a) / (b - a), [pa, qa] = c[e], [pb, qb] = c[(e + 1) % 4];
          cross.push([x0 + (pa + t * (pb - pa)) * dx, y0 + (qa + t * (qb - qa)) * dy]);
        }
      }
      if (cross.length === 2) segs.push([...cross[0], ...cross[1]]);
      else if (cross.length === 4) {
        // A saddle: join by the height in the middle of the cell.
        const mid = (v[0] + v[1] + v[2] + v[3]) / 4;
        if ((mid < L) === (v[0] < L)) segs.push([...cross[0], ...cross[3]], [...cross[1], ...cross[2]]);
        else segs.push([...cross[0], ...cross[1]], [...cross[2], ...cross[3]]);
      }
    }
    if (segs.length) out.push({ level: L, segs });
  }
  return out;
}

/**
 * Contours of the measured ground for drawing on a plan: in plan px over the box (plan px), levels as the
 * spots are written (floorLevel added back). [] with fewer than two spot heights.
 */
export function planContours(spots, ppm, floorLevel, box) {
  const pts = (spots || []).filter((s) => Number.isFinite(s.level));
  if (pts.length < 2) return [];
  const g = groundModel(pts, [], ppm, floorLevel);
  if (!g) return [];
  const x0 = box.x0 / ppm, y0 = box.y0 / ppm, x1 = box.x1 / ppm, y1 = box.y1 / ppm;
  const cell = Math.max(0.25, Math.max(x1 - x0, y1 - y0) / 160);
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j <= 20; j++) for (let i = 0; i <= 20; i++) {
    const v = g.natural(x0 + ((x1 - x0) * i) / 20, y0 + ((y1 - y0) * j) / 20);
    lo = Math.min(lo, v); hi = Math.max(hi, v);
  }
  if (hi - lo < 0.05) return [];
  const step = contourStep(lo, hi);
  return contourLines((x, y) => g.natural(x, y) + floorLevel, x0, y0, x1, y1, cell, step).map((c) => ({
    level: c.level, major: Math.abs(c.level / (step * 5) - Math.round(c.level / (step * 5))) < 1e-6,
    segs: c.segs.map((s) => s.map((v) => v * ppm)),
  }));
}
