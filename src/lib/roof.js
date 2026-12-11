// Roofs: the building's outline from its walls, and the shapes that cover it.

/** Mark the cells whose centres lie inside a wall's footprint (half thickness across, endExt beyond each end). */
function rasterWall(mask, w, h, s, half, endExt) {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const r = half + endExt + 1;
  const x0 = Math.max(0, Math.floor(Math.min(s.x1, s.x2) - r)), x1 = Math.min(w - 1, Math.ceil(Math.max(s.x1, s.x2) + r));
  const y0 = Math.max(0, Math.floor(Math.min(s.y1, s.y2) - r)), y1 = Math.min(h - 1, Math.ceil(Math.max(s.y1, s.y2) + r));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5 - s.x1, py = y + 0.5 - s.y1;
      const along = px * ux + py * uy, across = Math.abs(-px * uy + py * ux);
      if (along >= -endExt && along <= len + endExt && across <= half) mask[y * w + x] = 1;
    }
  }
}

/**
 * The area covered by the building, on a grid of cells cellPx plan pixels wide:
 * everything that is not reachable from the edge of the page without crossing a wall.
 * Uses exterior walls when walls have types (interior walls never change the outline).
 * Returns { grid (Uint8Array, 1 = covered), nx, ny, cell } or null when there are no walls.
 */
export function footprint(walls, openings, cellPx, cover = []) {
  if (!walls.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of walls) {
    const t = s.thickness;
    minX = Math.min(minX, s.x1 - t, s.x2 - t); maxX = Math.max(maxX, s.x1 + t, s.x2 + t);
    minY = Math.min(minY, s.y1 - t, s.y2 - t); maxY = Math.max(maxY, s.y1 + t, s.y2 + t);
  }
  for (const it of cover) {
    const r = Math.hypot(it.w, it.d) / 2;
    minX = Math.min(minX, it.x - r); maxX = Math.max(maxX, it.x + r); minY = Math.min(minY, it.y - r); maxY = Math.max(maxY, it.y + r);
  }
  // One empty cell of margin all round, so the flood fill can go around the building.
  const ox = minX - cellPx * 2, oy = minY - cellPx * 2;
  const nx = Math.ceil((maxX - ox) / cellPx) + 2, ny = Math.ceil((maxY - oy) / cellPx) + 2;
  const solid = new Uint8Array(nx * ny);
  const k = 1 / cellPx;
  const scaled = (s) => ({ x1: (s.x1 - ox) * k, y1: (s.y1 - oy) * k, x2: (s.x2 - ox) * k, y2: (s.y2 - oy) * k });
  // At least half a cell either way, so thin walls still make an unbroken line of cells.
  const half = (s) => Math.max(0.55, (s.thickness * k) / 2);
  for (const s of walls) rasterWall(solid, nx, ny, scaled(s), half(s), s.extendEnds ? (s.thickness * k) / 2 : 0.55);
  for (const o of openings) rasterWall(solid, nx, ny, scaled(o), half(o), 0.55);
  // Balconies and columns under the roof: covered too.
  for (const it of cover) {
    const a = ((it.rot || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const px = ox + (x + 0.5) * cellPx - it.x, py = oy + (y + 0.5) * cellPx - it.y;
      if (Math.abs(px * c + py * s) <= it.w / 2 + cellPx * 0.5 && Math.abs(-px * s + py * c) <= it.d / 2 + cellPx * 0.5) solid[y * nx + x] = 1;
    }
  }
  // Flood the outside from the border.
  const out = new Uint8Array(nx * ny);
  const stack = [];
  const push = (i) => { if (!out[i] && !solid[i]) { out[i] = 1; stack.push(i); } };
  for (let x = 0; x < nx; x++) { push(x); push((ny - 1) * nx + x); }
  for (let y = 0; y < ny; y++) { push(y * nx); push(y * nx + nx - 1); }
  while (stack.length) {
    const i = stack.pop(), x = i % nx;
    if (x > 0) push(i - 1);
    if (x < nx - 1) push(i + 1);
    if (i >= nx) push(i - nx);
    if (i < nx * (ny - 1)) push(i + nx);
  }
  const grid = new Uint8Array(nx * ny);
  let any = false;
  for (let i = 0; i < grid.length; i++) if (!out[i]) { grid[i] = 1; any = true; }
  // Walls marked as their own building (a shed built onto the house): which cells each set of them covers.
  const ids = [...new Set(walls.filter((s) => s.building).map((s) => s.building))];
  let mark = null;
  if (ids.length) {
    mark = new Uint16Array(nx * ny);
    ids.forEach((id, n) => {
      const m = new Uint8Array(nx * ny);
      for (const s of walls) if (s.building === id) rasterWall(m, nx, ny, scaled(s), half(s), s.extendEnds ? (s.thickness * k) / 2 : 0.55);
      for (let i = 0; i < m.length; i++) if (m[i]) mark[i] = n + 1;
    });
  }
  return any ? { grid, nx, ny, cell: cellPx, ox, oy, solid, mark } : null;
}

/** Grow the covered area by r cells in every direction (square corners). */
export function dilate(fp, r) {
  if (r <= 0) return fp;
  const { grid, nx, ny } = fp;
  // Pad so the overhang has room.
  const NX = nx + 2 * r, NY = ny + 2 * r;
  const rows = new Uint8Array(NX * NY);
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    if (!grid[y * nx + x]) continue;
    const Y = y + r;
    for (let X = x; X <= x + 2 * r; X++) rows[Y * NX + X] = 1;
  }
  const out = new Uint8Array(NX * NY);
  for (let Y = 0; Y < NY; Y++) for (let X = 0; X < NX; X++) {
    if (!rows[Y * NX + X]) continue;
    for (let y2 = Math.max(0, Y - r); y2 <= Math.min(NY - 1, Y + r); y2++) out[y2 * NX + X] = 1;
  }
  return { grid: out, nx: NX, ny: NY, cell: fp.cell, ox: fp.ox - r * fp.cell, oy: fp.oy - r * fp.cell };
}

/** Cover the cells with as few rectangles as a greedy row merge gives. Returns [x0, y0, x1, y1] in plan pixels. */
export function rectangles(fp) {
  const { grid, nx, ny, cell, ox, oy } = fp;
  const done = [];
  let open = new Map(); // "x0,x1" → rect still growing downwards
  for (let y = 0; y <= ny; y++) {
    const runs = [];
    if (y < ny) {
      for (let x = 0; x < nx;) {
        if (!grid[y * nx + x]) { x++; continue; }
        const x0 = x;
        while (x < nx && grid[y * nx + x]) x++;
        runs.push([x0, x]);
      }
    }
    const next = new Map();
    for (const [x0, x1] of runs) {
      const key = `${x0},${x1}`;
      const r = open.get(key);
      if (r) { r[3] = y + 1; next.set(key, r); open.delete(key); } else next.set(key, [x0, y, x1, y + 1]);
    }
    for (const r of open.values()) done.push(r);
    open = next;
  }
  return done.map(([x0, y0, x1, y1]) => [ox + x0 * cell, oy + y0 * cell, ox + x1 * cell, oy + y1 * cell]);
}

/** Bounding box [x0, y0, x1, y1] (plan pixels) of the covered cells. */
export function bbox(fp) {
  const { grid, nx, ny, cell, ox, oy } = fp;
  let x0 = nx, y0 = ny, x1 = -1, y1 = -1;
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    if (!grid[y * nx + x]) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : [ox + x0 * cell, oy + y0 * cell, ox + (x1 + 1) * cell, oy + (y1 + 1) * cell];
}

/**
 * The edges of the covered cells, as segments [x1, y1, x2, y2] in plan pixels, joined into straight runs.
 * Each runs with the covered area on its (−dy, dx) side: going +x along a top edge, the building is at +y.
 */
export function outlineEdges(fp) {
  const { grid, nx, ny, cell, ox, oy } = fp;
  const at = (x, y) => (x >= 0 && y >= 0 && x < nx && y < ny ? grid[y * nx + x] : 0);
  const segs = [];
  // Horizontal edges between rows y-1 and y.
  for (let y = 0; y <= ny; y++) {
    let run = null;
    for (let x = 0; x <= nx; x++) {
      const a = at(x, y - 1), b = at(x, y);
      const dir = x < nx && a !== b ? (b ? 1 : -1) : 0; // 1: covered below (top edge), −1: covered above (bottom edge)
      if (run && run.dir !== dir) { segs.push(run.dir > 0 ? [run.x, y, x, y] : [x, y, run.x, y]); run = null; }
      if (dir && !run) run = { x, dir };
    }
  }
  for (let x = 0; x <= nx; x++) {
    let run = null;
    for (let y = 0; y <= ny; y++) {
      const a = at(x - 1, y), b = at(x, y);
      const dir = y < ny && a !== b ? (b ? 1 : -1) : 0; // 1: covered to the right (left edge)
      if (run && run.dir !== dir) { segs.push(run.dir > 0 ? [x, y, x, run.y] : [x, run.y, x, y]); run = null; }
      if (dir && !run) run = { y, dir };
    }
  }
  return segs.map(([a, b, c, d]) => [ox + a * cell, oy + b * cell, ox + c * cell, oy + d * cell]);
}

/**
 * The roof for one floor's walls. All lengths in metres, x/z in the 3D scene's units (metres, plan axes).
 * Returns for a flat roof { kind, rects (incl. overhang), edges (round the roof), wallEdges (round the outer walls) },
 * or for a pitched roof { kind, x0, z0, x1, z1 (outline incl. overhang), wall: [x0, z0, x1, z1] (outer wall line), alongX, rise, eaveDrop }.
 * A mono-pitch roof ('shed') rises across the building from the low side (larger v) to the high side.
 */
export function roofPlan(walls, openings, ppm, { kind = 'gable', pitch = 30, overhang = 0.4, cover = [] } = {}) {
  if (kind === 'none') return null;
  return planFromFootprint(outerFootprint(walls, openings, ppm, cover), ppm, { kind, pitch, overhang });
}

/** The covered area of one floor, from its outside walls when walls have types (interior walls never change it). */
function outerFootprint(walls, openings, ppm, cover = []) {
  const typed = walls.some((w) => w.kind);
  const outer = typed ? walls.filter((w) => w.kind === 'exterior') : walls;
  return footprint(outer.length >= 3 ? outer : walls, openings, Math.max(1, 0.1 * ppm), cover);
}

/**
 * The separate buildings in a covered area: its 4-connected parts, each as a footprint of its own on the same
 * grid. Parts with less than minIn plan px² of space inside their walls (a fence, a lone wall) are left out.
 * A part with walls marked as their own building (wall.building) is split: see splitMarked.
 */
export function buildingParts(fp, minIn) {
  if (!fp) return [];
  const { grid, nx, ny, cell, solid, mark } = fp;
  const seen = new Uint8Array(nx * ny), parts = [];
  for (let i0 = 0; i0 < grid.length; i0++) {
    if (!grid[i0] || seen[i0]) continue;
    const g = new Uint8Array(nx * ny), stack = [i0];
    seen[i0] = 1;
    let marked = false;
    while (stack.length) {
      const i = stack.pop(), x = i % nx;
      g[i] = 1;
      if (mark && mark[i]) marked = true;
      for (const j of [x > 0 ? i - 1 : -1, x < nx - 1 ? i + 1 : -1, i - nx, i + nx]) {
        if (j >= 0 && j < grid.length && grid[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    for (const q of marked && solid ? splitMarked(fp, g) : [{ grid: g }]) {
      let inside = 0;
      for (let i = 0; i < q.grid.length; i++) if (q.grid[i] && (!solid || !solid[i])) inside++;
      if (inside * cell * cell >= minIn) parts.push({ ...fp, ...q });
    }
  }
  return parts;
}

/**
 * Split one covered area g into the buildings it is made of when some of its walls are marked as their own
 * building. Each space inside the walls goes to the building most of its walls belong to (unmarked: the main
 * one); each wall cell to the nearest space, with the main building first, so a shared wall stays with it.
 * Returns [{ grid, lean }]: lean is the side ('x0', 'x1', 'z0', 'z1') where a marked building leans on another.
 */
function splitMarked(fp, g) {
  const { nx, ny, solid, mark } = fp;
  const N = nx * ny, lab = new Int32Array(N).fill(-1);
  const nb = (i) => { const x = i % nx; return [x > 0 ? i - 1 : -1, x < nx - 1 ? i + 1 : -1, i >= nx ? i - nx : -1, i < N - nx ? i + nx : -1]; };
  // The spaces inside the walls, and whose walls are round each.
  const seeds = [];
  for (let i0 = 0; i0 < N; i0++) {
    if (!g[i0] || solid[i0] || lab[i0] !== -1) continue;
    const cells = [i0], votes = new Map();
    lab[i0] = -2;
    for (let n = 0; n < cells.length; n++) {
      for (const j of nb(cells[n])) {
        if (j < 0 || !g[j]) continue;
        if (solid[j]) { const m = mark[j]; votes.set(m, (votes.get(m) || 0) + 1); } else if (lab[j] === -1) { lab[j] = -2; cells.push(j); }
      }
    }
    let best = 0, bv = votes.get(0) || 0;
    for (const [m, v] of votes) if (m && v > bv) { best = m; bv = v; }
    for (const i of cells) lab[i] = best;
    seeds.push(...cells);
  }
  // Wall cells: nearest space, the marked buildings starting a wall's thickness behind.
  const head = Math.ceil(0.4 / 0.1);
  const buckets = [[]], dist = new Int32Array(N).fill(1 << 30);
  for (const i of seeds) {
    const d = lab[i] ? head : 0;
    dist[i] = d;
    (buckets[d] ||= []).push(i);
  }
  for (let d = 0; d < buckets.length; d++) {
    for (const i of buckets[d] || []) {
      if (dist[i] !== d) continue;
      for (const j of nb(i)) {
        if (j < 0 || !g[j] || !solid[j] || dist[j] <= d + 1) continue;
        dist[j] = d + 1; lab[j] = lab[i];
        (buckets[d + 1] ||= []).push(j);
      }
    }
  }
  for (let i = 0; i < N; i++) if (g[i] && lab[i] < 0) lab[i] = 0;
  // Each building's cells, in connected pieces.
  const out = [], seen = new Uint8Array(N);
  for (let i0 = 0; i0 < N; i0++) {
    if (!g[i0] || seen[i0]) continue;
    const L = lab[i0], grid = new Uint8Array(N), stack = [i0];
    seen[i0] = 1;
    const side = { x0: 0, x1: 0, z0: 0, z1: 0 };
    while (stack.length) {
      const i = stack.pop();
      grid[i] = 1;
      const [l, r, u, d] = nb(i);
      for (const [j, k] of [[l, 'x0'], [r, 'x1'], [u, 'z0'], [d, 'z1']]) {
        if (j < 0 || !g[j]) continue;
        if (lab[j] !== L) side[k]++;
        else if (!seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    const lean = L ? Object.keys(side).reduce((a, b) => (side[b] > side[a] ? b : a)) : null;
    out.push({ grid, lean: lean && side[lean] ? lean : null });
  }
  return out;
}

/** Whether plan point (x, y) px lies on a covered cell of footprint fp. */
export function coversPoint(fp, x, y) {
  const cx = Math.floor((x - fp.ox) / fp.cell), cy = Math.floor((y - fp.oy) / fp.cell);
  return cx >= 0 && cy >= 0 && cx < fp.nx && cy < fp.ny && !!fp.grid[cy * fp.nx + cx];
}

/** A covered cell's centre near the middle of a footprint (plan px): a point that is surely in that building. */
function partPoint(fp) {
  const b = bbox(fp);
  const mx = (b[0] + b[2]) / 2, my = (b[1] + b[3]) / 2;
  let best = null, bd = Infinity;
  for (let y = 0; y < fp.ny; y++) for (let x = 0; x < fp.nx; x++) {
    if (!fp.grid[y * fp.nx + x]) continue;
    const px = fp.ox + (x + 0.5) * fp.cell, py = fp.oy + (y + 0.5) * fp.cell, d = (px - mx) ** 2 + (py - my) ** 2;
    if (d < bd) { bd = d; best = [px, py]; }
  }
  return best;
}

const wallMid = (w) => [(w.x1 + w.x2) / 2, (w.y1 + w.y2) / 2];

/**
 * Which separate building each wall of a floor belongs to: a Map wall id → building number (0, 1, …).
 * Walls outside every building (fences, lone walls) are not in it.
 */
export function wallBuildings(walls, openings, ppm) {
  const parts = buildingParts(outerFootprint(walls, openings, ppm), ppm * ppm);
  const out = new Map();
  for (const w of walls) {
    const [x, y] = wallMid(w);
    const k = parts.findIndex((p) => coversPoint(p, x, y));
    if (k >= 0) out.set(w.id, k);
  }
  return out;
}

/**
 * The roofs of all buildings: each separate building gets its own, on the highest floor it has (a one-storey
 * shed beside a two-storey house is roofed at its own height). levels: bottom up, [{ walls, openings, items }] in
 * plan px. base: { kind, pitch, overhang, color, edge } for every building; a building whose walls carry
 * roof: { kind, pitch, overhang } has its own instead (from any of its walls, on that floor or below).
 * Returns [{ level, rp (as roofPlan), opts }].
 */
export function buildingRoofs(levels, ppm, base) {
  const out = [], higher = [];
  for (let k = levels.length - 1; k >= 0; k--) {
    const lv = levels[k];
    const cover = (lv.items || []).filter((it) => it.type === 'landing' || it.type === 'column');
    const fp = lv.walls?.length ? outerFootprint(lv.walls, lv.openings || [], ppm, cover) : null;
    for (const part of buildingParts(fp, ppm * ppm)) {
      const pt = partPoint(part);
      if (pt && higher.some((h) => coversPoint(h, pt[0], pt[1]))) continue; // a floor above has the roof
      let own = null;
      for (let j = k; j >= 0 && !own; j--) {
        const w = (levels[j].walls || []).find((x) => x.roof && coversPoint(part, ...wallMid(x)));
        if (w) own = w.roof;
      }
      const opts = { ...base, ...(own || {}) };
      if (!opts.kind || opts.kind === 'none') continue;
      if (opts.kind === 'flat' && opts.edge === 'parapet') opts.overhang = 0; // the parapet stands on the wall
      const rp = planFromFootprint(part, ppm, { ...opts, lean: part.lean });
      if (rp) out.push({ level: k, rp, opts });
    }
    if (fp) higher.push(fp);
  }
  return out;
}

/** The roof over one covered area (see roofPlan). */
export function planFromFootprint(fp, ppm, { kind = 'gable', pitch = 30, overhang = 0.4, lean = null } = {}) {
  if (!fp || kind === 'none') return null;
  const S = 1 / ppm;
  if (kind === 'flat') {
    const big = dilate(fp, Math.round(overhang / 0.1));
    const rects = rectangles(big).map((r) => r.map((v) => v * S));
    return { kind, rects, edges: outlineEdges(big).map((e) => e.map((v) => v * S)), wallEdges: outlineEdges(fp).map((e) => e.map((v) => v * S)) };
  }
  const b = bbox(fp).map((v) => v * S);
  const [wx0, wz0, wx1, wz1] = b;
  const x0 = wx0 - overhang, z0 = wz0 - overhang, x1 = wx1 + overhang, z1 = wz1 + overhang;
  // The ridge runs along the longer side; a mono-pitch roof leaning on another building rises towards it.
  const leans = kind === 'shed' && lean;
  const alongX = leans ? lean[0] === 'z' : wx1 - wx0 >= wz1 - wz0;
  const half = (alongX ? wz1 - wz0 : wx1 - wx0) / 2;
  const tan = Math.tan((Math.max(kind === 'shed' ? 2 : 5, Math.min(60, pitch)) * Math.PI) / 180);
  // A mono-pitch roof spans the whole width, so it rises twice as much at the same pitch.
  return { kind, x0, z0, x1, z1, wall: b, alongX, rise: (kind === 'shed' ? 2 : 1) * half * tan, eaveDrop: overhang * tan, ...(leans && lean[1] === '1' ? { highEnd: true } : {}) };
}

/**
 * The faces of a pitched roof from roofPlan, as polygons of [x, y, z] points (metres; x/z plan axes,
 * y up from the top of the walls): { tiles, gables }. Flat roofs have none (see rp.rects).
 */
export function roofFaces(rp) {
  if (!rp || rp.kind === 'flat') return { tiles: [], gables: [] };
  // u runs along the ridge, v across it.
  const { alongX, rise, eaveDrop } = rp;
  const [u0, u1, v0, v1] = alongX ? [rp.x0, rp.x1, rp.z0, rp.z1] : [rp.z0, rp.z1, rp.x0, rp.x1];
  const [wu0, wu1, wv0, wv1] = alongX ? [rp.wall[0], rp.wall[2], rp.wall[1], rp.wall[3]] : [rp.wall[1], rp.wall[3], rp.wall[0], rp.wall[2]];
  const vc = (v0 + v1) / 2;
  const P = (u, y, v) => (alongX ? [u, y, v] : [v, y, u]);
  const lo = -eaveDrop;
  if (rp.kind === 'shed') {
    // High along v0 (the wall line there is at y = rise), low along v1; highEnd: the other way round.
    const hi = rise + eaveDrop;
    if (rp.highEnd) {
      const m = (v0 + v1);
      const f = roofFaces({ ...rp, highEnd: false });
      const flip = (face) => face.map((p) => (alongX ? [p[0], p[1], m - p[2]] : [m - p[0], p[1], p[2]])).reverse();
      return { tiles: f.tiles.map(flip), gables: f.gables.map(flip) };
    }
    return {
      tiles: [[P(u0, hi, v0), P(u0, lo, v1), P(u1, lo, v1), P(u1, hi, v0)]],
      // The end walls rise to a sloping top; the high side wall goes up the full rise.
      gables: [
        [P(wu0, 0, wv0), P(wu0, 0, wv1), P(wu0, rise, wv0)],
        [P(wu1, 0, wv1), P(wu1, 0, wv0), P(wu1, rise, wv0)],
        [P(wu0, 0, wv0), P(wu0, rise, wv0), P(wu1, rise, wv0), P(wu1, 0, wv0)],
      ],
    };
  }
  if (rp.kind === 'hip') {
    const inset = Math.min((u1 - u0) / 2, vc - v0); // same pitch on all four sides
    const r0 = u0 + inset, r1 = u1 - inset;
    return {
      tiles: [
        [P(u0, lo, v0), P(u1, lo, v0), P(r1, rise, vc), P(r0, rise, vc)],
        [P(u1, lo, v1), P(u0, lo, v1), P(r0, rise, vc), P(r1, rise, vc)],
        [P(u0, lo, v1), P(u0, lo, v0), P(r0, rise, vc)],
        [P(u1, lo, v0), P(u1, lo, v1), P(r1, rise, vc)],
      ].map((f) => f.filter((p, i) => i === 0 || p.some((c, k) => Math.abs(c - f[i - 1][k]) > 1e-9))), // a square plan has a point for a ridge
      gables: [],
    };
  }
  return {
    tiles: [
      [P(u0, lo, v0), P(u1, lo, v0), P(u1, rise, vc), P(u0, rise, vc)],
      [P(u1, lo, v1), P(u0, lo, v1), P(u0, rise, vc), P(u1, rise, vc)],
    ],
    // Gable ends: triangles of wall above the end walls.
    gables: [[P(wu0, 0, wv0), P(wu0, 0, wv1), P(wu0, rise, vc)], [P(wu1, 0, wv1), P(wu1, 0, wv0), P(wu1, rise, vc)]],
  };
}

/**
 * Roof edge trim, as pieces { a, b, h, t } (3D points in scene coordinates, y up from the wall tops):
 * a band of height h hanging down from the edge a→b (fascia), or a wall of height h standing on it (parapet),
 * t thick, on the inner side of a→b; n = [nx, nz] points to that side. edge: 'fascia' | 'parapet' | 'none'.
 */
export function roofTrim(rp, edge) {
  if (!rp || edge === 'none' || !edge) return { fascia: [], parapet: [] };
  if (rp.kind === 'flat') {
    const top = 0.22;
    const inner = (x1, z1, x2, z2) => { const L = Math.hypot(x2 - x1, z2 - z1) || 1; return [-(z2 - z1) / L, (x2 - x1) / L]; };
    if (edge === 'parapet') return { fascia: [], parapet: rp.wallEdges.map(([x1, z1, x2, z2]) => ({ a: [x1, 0, z1], b: [x2, 0, z2], h: top + 0.6, t: 0.2, n: inner(x1, z1, x2, z2) })) };
    return { fascia: rp.edges.map(([x1, z1, x2, z2]) => ({ a: [x1, top + 0.03, z1], b: [x2, top + 0.03, z2], h: 0.45, t: 0.05, n: inner(x1, z1, x2, z2) })), parapet: [] };
  }
  // Pitched roofs: a fascia board along every outer edge of the roof faces (eaves and verges, not ridges or hips).
  const { tiles } = roofFaces(rp);
  const key = (p) => p.map((v) => v.toFixed(4)).join(',');
  const count = new Map();
  const edges = [];
  for (const f of tiles) for (let i = 0; i < f.length; i++) {
    const a = f[i], b = f[(i + 1) % f.length];
    const k = [key(a), key(b)].sort().join('|');
    count.set(k, (count.get(k) || 0) + 1);
    edges.push({ a, b, k });
  }
  // Inwards: towards the middle of the roof.
  const cx = (rp.x0 + rp.x1) / 2, cz = (rp.z0 + rp.z1) / 2;
  const inward = (a, b) => {
    const L = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (L < 1e-6) return [Math.sign(cx - a[0]), 0];
    let n = [-(b[2] - a[2]) / L, (b[0] - a[0]) / L];
    if (n[0] * (cx - (a[0] + b[0]) / 2) + n[1] * (cz - (a[2] + b[2]) / 2) < 0) n = [-n[0], -n[1]];
    return n;
  };
  return { fascia: edges.filter((e) => count.get(e.k) === 1).map(({ a, b }) => ({ a, b, h: 0.3, t: 0.04, n: inward(a, b) })), parapet: [] };
}
