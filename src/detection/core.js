// Floor plan detection engine — pure JS, no DOM, so it runs in a Web Worker and in Node tests.
//
// Pipeline:
//   gray image ─► binarize (Otsu) ─► stroke thickness per pixel ─► keep thick strokes (walls)
//   ─► split into horizontal / vertical wall pixels ─► fit wall segments
//   ─► find gaps between walls (openings) and classify door / window
//   ─► rasterize walls + closed openings ─► flood fill free space ─► rooms
//
// Geometry is in image pixels. A wall is { id, x1, y1, x2, y2, thickness } where (x1,y1)-(x2,y2)
// is the centre line. An opening is { id, x1, y1, x2, y2, thickness, type: 'door' | 'window' }.

let _id = 0;
export const newId = (p = 'w') => `${p}${Date.now().toString(36)}${(_id++).toString(36)}`;

// ---------------------------------------------------------------- image basics

/**
 * Grey levels of an image (0 = black ink, 255 = paper). A plan with areas filled in colour (flats in yellow,
 * rooms in pastels) is read by its brightest channel instead, so the fills come out light and only the dark
 * lines on top of them stay dark; such a grey image is marked colourful (see detectPlan).
 */
export function rgbaToGray(rgba, w, h) {
  const g = new Uint8Array(w * h);
  let filled = 0;
  for (let i = 0, j = 0; i < g.length; i++, j += 4) {
    const r = rgba[j], gr = rgba[j + 1], b = rgba[j + 2];
    const hi = Math.max(r, gr, b);
    if (hi - Math.min(r, gr, b) > 50 && hi > 120 && rgba[j + 3] > 200) filled++;
  }
  const colourful = filled > g.length * 0.05;
  for (let i = 0, j = 0; i < g.length; i++, j += 4) {
    const a = rgba[j + 3] / 255;
    // Transparent pixels count as white paper.
    const v = colourful ? Math.max(rgba[j], rgba[j + 1], rgba[j + 2]) : 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
    g[i] = Math.round(v * a + 255 * (1 - a));
  }
  if (colourful) g.colourful = true;
  return g;
}

/** The grey level that best splits the image into dark and light (Otsu), looking only at levels up to top. */
export function otsu(gray, top = 255) {
  const hist = new Float64Array(256);
  for (let i = 0; i < gray.length; i++) if (gray[i] <= top) hist[gray[i]]++;
  let total = 0;
  for (let t = 0; t < 256; t++) total += hist[t];
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

export function binarize(gray, threshold) {
  const m = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) m[i] = gray[i] <= threshold ? 1 : 0;
  return m;
}

/** Horizontal and vertical run length of the mask run each pixel belongs to. */
export function runLengths(mask, w, h) {
  const hr = new Uint16Array(w * h), vr = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      if (!mask[y * w + x]) { x++; continue; }
      let e = x;
      while (e < w && mask[y * w + e]) e++;
      const len = Math.min(e - x, 65535);
      for (let k = x; k < e; k++) hr[y * w + k] = len;
      x = e;
    }
  }
  for (let x = 0; x < w; x++) {
    let y = 0;
    while (y < h) {
      if (!mask[y * w + x]) { y++; continue; }
      let e = y;
      while (e < h && mask[e * w + x]) e++;
      const len = Math.min(e - y, 65535);
      for (let k = y; k < e; k++) vr[k * w + x] = len;
      y = e;
    }
  }
  return { hr, vr };
}

/**
 * Estimate wall thickness from the histogram of stroke thickness (min of the horizontal and
 * vertical run through each dark pixel). Text and thin drawing lines pile up at 1–3 px; walls
 * form peaks further right. Returns the dominant wall thickness and the thinnest wall-like peak.
 */
export function estimateThickness(mask, hr, vr) {
  const hist = new Float64Array(256);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const t = Math.min(hr[i], vr[i], 255);
    hist[t]++;
  }
  // Mass in a window proportional to t, so peaks of thick strokes (which anti-aliasing and
  // upscaling spread over several bins) compare fairly with thin ones.
  const s = new Float64Array(256);
  for (let t = 1; t < 240; t++) {
    const k = Math.max(1, Math.round(t * 0.12));
    let m = 0;
    for (let j = Math.max(1, t - k); j <= Math.min(254, t + k); j++) m += hist[j];
    s[t] = m;
  }
  let domT = 0, domV = 0;
  for (let t = 4; t < 200; t++) if (s[t] > domV) { domV = s[t]; domT = t; }
  if (!domT) return { dominant: 6, thinnest: 6 };
  let thin = domT;
  for (let t = 4; t < domT * 0.85; t++) {
    const k = Math.max(1, Math.round(t * 0.12));
    let isPeak = true;
    for (let j = Math.max(1, t - k); j <= t + k; j++) if (s[j] > s[t]) { isPeak = false; break; }
    if (isPeak && s[t] >= domV * 0.15) { thin = t; break; }
  }
  return { dominant: domT, thinnest: thin };
}

// ---------------------------------------------------------------- connected components

function labelComponents(mask, w, h) {
  const labels = new Int32Array(w * h);
  const comps = [];
  const stack = new Int32Array(w * h);
  let next = 1;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || labels[i]) continue;
    let sp = 0, area = 0;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    stack[sp++] = i;
    labels[i] = next;
    const pixels = [];
    while (sp) {
      const p = stack[--sp];
      pixels.push(p);
      area++;
      const x = p % w, y = (p / w) | 0;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (x > 0 && mask[p - 1] && !labels[p - 1]) { labels[p - 1] = next; stack[sp++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && !labels[p + 1]) { labels[p + 1] = next; stack[sp++] = p + 1; }
      if (y > 0 && mask[p - w] && !labels[p - w]) { labels[p - w] = next; stack[sp++] = p - w; }
      if (y < h - 1 && mask[p + w] && !labels[p + w]) { labels[p + w] = next; stack[sp++] = p + w; }
    }
    comps.push({ label: next, area, minX, minY, maxX, maxY, pixels });
    next++;
  }
  return { labels, comps };
}

const median = (arr) => {
  if (!arr.length) return 0;
  const a = [...arr].sort((p, q) => p - q);
  return a[a.length >> 1];
};

// ---------------------------------------------------------------- walls

/**
 * Turn one connected component of horizontal (or vertical) wall pixels into one or more straight
 * segments. Walks along the wall axis and starts a new segment when the centre line jumps.
 */
function componentToSegments(comp, w, horizontal, unitT) {
  const lo = new Map(), hi = new Map();
  for (const p of comp.pixels) {
    const x = p % w, y = (p / w) | 0;
    const a = horizontal ? x : y; // position along the wall
    const b = horizontal ? y : x; // position across the wall
    if (!lo.has(a) || b < lo.get(a)) lo.set(a, b);
    if (!hi.has(a) || b > hi.get(a)) hi.set(a, b);
  }
  const keys = [...lo.keys()].sort((p, q) => p - q);
  const segs = [];
  let cur = null;
  const flush = () => {
    if (!cur) return;
    const t = Math.max(1, median(cur.ts));
    const c = median(cur.cs);
    segs.push(horizontal
      ? { x1: cur.a0, y1: c, x2: cur.a1 + 1, y2: c, thickness: t }
      : { x1: c, y1: cur.a0, x2: c, y2: cur.a1 + 1, thickness: t });
    cur = null;
  };
  for (const a of keys) {
    const t = hi.get(a) - lo.get(a) + 1;
    const c = (lo.get(a) + hi.get(a) + 1) / 2;
    if (cur && (a - cur.a1 > 1 || Math.abs(c - median(cur.cs.slice(-15))) > Math.max(2, unitT * 0.5))) flush();
    if (!cur) cur = { a0: a, a1: a, ts: [], cs: [] };
    cur.a1 = a;
    cur.ts.push(t);
    cur.cs.push(c);
  }
  flush();
  return segs;
}

export const isHorizontal = (s) => Math.abs(s.y2 - s.y1) <= Math.abs(s.x2 - s.x1);
export const segLength = (s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1);

/** Merge axis-aligned collinear segments that overlap or touch. */
export function mergeCollinear(segs, tol) {
  const out = [];
  for (const horizontal of [true, false]) {
    const group = segs.filter((s) => isHorizontal(s) === horizontal && (horizontal ? s.y1 === s.y2 : s.x1 === s.x2))
      .map((s) => horizontal
        ? { c: s.y1, a0: Math.min(s.x1, s.x2), a1: Math.max(s.x1, s.x2), t: s.thickness }
        : { c: s.x1, a0: Math.min(s.y1, s.y2), a1: Math.max(s.y1, s.y2), t: s.thickness })
      .sort((p, q) => p.c - q.c || p.a0 - q.a0);
    const used = new Array(group.length).fill(false);
    for (let i = 0; i < group.length; i++) {
      if (used[i]) continue;
      const g = { ...group[i] };
      used[i] = true;
      let changed = true;
      while (changed) {
        changed = false;
        for (let j = 0; j < group.length; j++) {
          if (used[j]) continue;
          const o = group[j];
          const sameLine = Math.abs(o.c - g.c) <= tol && Math.abs(o.t - g.t) <= Math.max(2, 0.35 * Math.max(o.t, g.t));
          const touching = o.a0 <= g.a1 + 1 && o.a1 >= g.a0 - 1;
          if (sameLine && touching) {
            const lenG = g.a1 - g.a0, lenO = o.a1 - o.a0;
            g.c = (g.c * lenG + o.c * lenO) / Math.max(1, lenG + lenO);
            g.t = lenO > lenG ? o.t : g.t;
            g.a0 = Math.min(g.a0, o.a0);
            g.a1 = Math.max(g.a1, o.a1);
            used[j] = true;
            changed = true;
          }
        }
      }
      out.push(horizontal
        ? { x1: g.a0, y1: g.c, x2: g.a1, y2: g.c, thickness: g.t }
        : { x1: g.c, y1: g.a0, x2: g.c, y2: g.a1, thickness: g.t });
    }
  }
  // Keep anything not axis-aligned untouched.
  for (const s of segs) if (s.x1 !== s.x2 && s.y1 !== s.y2) out.push(s);
  return out;
}

export function extractWalls(dark, w, h, params = {}) {
  const { hr, vr } = runLengths(dark, w, h);
  const est = estimateThickness(dark, hr, vr);
  const minThick = params.minThickness ?? Math.max(3, Math.round(est.thinnest * 0.6));

  // Keep only strokes at least minThick wide.
  const wall = new Uint8Array(w * h);
  for (let i = 0; i < wall.length; i++) if (dark[i] && Math.min(hr[i], vr[i]) >= minThick) wall[i] = 1;

  // Drop small blobs (arrows, furniture details) and lines of bold text.
  const minArea = Math.max(20, minThick * minThick * 4);
  {
    const { comps } = labelComponents(wall, w, h);
    const small = comps.filter((c) => Math.max(c.maxX - c.minX, c.maxY - c.minY) + 1 < est.dominant * 3.5);
    const isTextLike = (c) => {
      // A small blob with a similar-sized neighbour right next to it on the same line = a letter.
      const ch = c.maxY - c.minY + 1;
      return small.some((o) => {
        if (o === c) return false;
        const oh = o.maxY - o.minY + 1;
        if (Math.min(ch, oh) / Math.max(ch, oh) < 0.4) return false;
        const yOverlap = Math.min(c.maxY, o.maxY) - Math.max(c.minY, o.minY) + 1;
        if (yOverlap < 0.5 * Math.min(ch, oh)) return false;
        const gap = Math.max(o.minX - c.maxX, c.minX - o.maxX) - 1;
        return gap < 1.0 * Math.max(ch, oh);
      });
    };
    for (const c of comps) {
      const span = Math.max(c.maxX - c.minX, c.maxY - c.minY) + 1;
      if (c.area < minArea || span < minThick * 2.5 || (small.includes(c) && isTextLike(c))) {
        for (const p of c.pixels) wall[p] = 0;
      }
    }
  }

  // Split into horizontal-ish and vertical-ish wall pixels.
  const { hr: whr, vr: wvr } = runLengths(wall, w, h);
  const H = new Uint8Array(w * h), V = new Uint8Array(w * h);
  for (let i = 0; i < wall.length; i++) {
    if (!wall[i]) continue;
    if (whr[i] >= wvr[i]) H[i] = 1; else V[i] = 1;
  }

  let segs = [];
  for (const [mask, horizontal] of [[H, true], [V, false]]) {
    const { comps } = labelComponents(mask, w, h);
    for (const c of comps) {
      if (c.area < minThick * minThick) continue;
      segs.push(...componentToSegments(c, w, horizontal, est.dominant));
    }
  }
  segs = segs.filter((s) => s.thickness >= minThick * 0.8 && segLength(s) >= Math.max(3, s.thickness * 0.5));
  segs = mergeCollinear(segs, Math.max(2, est.dominant * 0.4));

  // Remove short isolated pieces that don't touch any other wall (usually leftover text).
  const near = (s, o) => {
    const pad = Math.max(s.thickness, o.thickness);
    const ax0 = Math.min(s.x1, s.x2) - s.thickness / 2 - pad, ax1 = Math.max(s.x1, s.x2) + s.thickness / 2 + pad;
    const ay0 = Math.min(s.y1, s.y2) - s.thickness / 2 - pad, ay1 = Math.max(s.y1, s.y2) + s.thickness / 2 + pad;
    const bx0 = Math.min(o.x1, o.x2) - o.thickness / 2, bx1 = Math.max(o.x1, o.x2) + o.thickness / 2;
    const by0 = Math.min(o.y1, o.y2) - o.thickness / 2, by1 = Math.max(o.y1, o.y2) + o.thickness / 2;
    return ax0 <= bx1 && ax1 >= bx0 && ay0 <= by1 && ay1 >= by0;
  };
  segs = segs.filter((s) => segLength(s) >= s.thickness * 4 || segs.some((o) => o !== s && near(s, o)));

  const walls = segs.map((s) => ({
    id: newId('w'),
    x1: round1(s.x1), y1: round1(s.y1), x2: round1(s.x2), y2: round1(s.y2),
    thickness: round1(s.thickness),
  }));
  return { walls, wallMask: wall, estimate: est, minThickness: minThick };
}

const round1 = (v) => Math.round(v * 10) / 10;

// ---------------------------------------------------------------- openings

/** Axis-aligned extent of a wall as a rectangle. */
function wallRect(s) {
  const t = s.thickness / 2;
  return {
    x0: Math.min(s.x1, s.x2) - (isHorizontal(s) ? 0 : t),
    x1: Math.max(s.x1, s.x2) + (isHorizontal(s) ? 0 : t),
    y0: Math.min(s.y1, s.y2) - (isHorizontal(s) ? t : 0),
    y1: Math.max(s.y1, s.y2) + (isHorizontal(s) ? t : 0),
  };
}

/**
 * Find openings: from each end of each axis-aligned wall, look straight ahead along the wall's
 * centre line for the next wall. A gap of a plausible size is a door or window.
 */
export function findOpenings(walls, dark, w, h, params = {}) {
  const axis = walls.filter((s) => s.x1 === s.x2 || s.y1 === s.y2);
  const unit = params.unitThickness ?? lengthWeightedMedian(axis) ?? 6;
  const minGap = params.minOpening ?? unit * 1.5;
  const maxGap = params.maxOpening ?? unit * 16;
  const found = [];

  for (const s of axis) {
    const horiz = isHorizontal(s);
    const c = horiz ? s.y1 : s.x1;
    const a0 = horiz ? Math.min(s.x1, s.x2) : Math.min(s.y1, s.y2);
    const a1 = horiz ? Math.max(s.x1, s.x2) : Math.max(s.y1, s.y2);
    for (const dir of [1, -1]) {
      const start = dir > 0 ? a1 : a0;
      let best = null;
      for (const o of walls) {
        if (o === s) continue;
        const r = wallRect(o);
        // Does o cross our centre line?
        const crosses = horiz ? (r.y0 <= c && r.y1 >= c) : (r.x0 <= c && r.x1 >= c);
        if (!crosses) continue;
        const near = horiz ? (dir > 0 ? r.x0 : r.x1) : (dir > 0 ? r.y0 : r.y1);
        const d = (near - start) * dir;
        if (d < -0.5) continue;
        if (!best || d < best.d) best = { d, near, o };
      }
      if (!best || best.d < minGap || best.d > maxGap) continue;
      // Wall on the far side must be a real wall, not a sliver.
      const from = dir > 0 ? start : best.near;
      const to = dir > 0 ? best.near : start;
      const t = s.thickness;
      found.push({ horiz, c, from, to, t });
    }
  }

  // Deduplicate (the same gap is found from both sides).
  const uniq = [];
  for (const f of found) {
    const dup = uniq.find((u) => u.horiz === f.horiz && Math.abs(u.c - f.c) <= Math.max(u.t, f.t) / 2
      && Math.abs(u.from - f.from) <= 2 && Math.abs(u.to - f.to) <= 2);
    if (!dup) uniq.push(f);
  }

  // Doors wider than maxDoor (when given) are open stretches between walls, not doors.
  return uniq.map((f) => ({ f, type: classifyOpening(f, dark, w, h) }))
    .filter(({ f, type }) => !(type === 'door' && params.maxDoor && f.to - f.from > params.maxDoor))
    .map(({ f, type }) => (f.horiz
      ? { id: newId('o'), type, x1: round1(f.from), y1: round1(f.c), x2: round1(f.to), y2: round1(f.c), thickness: round1(f.t) }
      : { id: newId('o'), type, x1: round1(f.c), y1: round1(f.from), x2: round1(f.c), y2: round1(f.to), thickness: round1(f.t) }));
}

function lengthWeightedMedian(walls) {
  if (!walls.length) return null;
  const items = walls.map((s) => [s.thickness, segLength(s)]).sort((a, b) => a[0] - b[0]);
  const total = items.reduce((t, [, l]) => t + l, 0);
  let acc = 0;
  for (const [t, l] of items) { acc += l; if (acc >= total / 2) return t; }
  return items[items.length - 1][0];
}

/** Windows are drawn as thin lines running the whole width of the gap; doors leave it mostly empty. */
function classifyOpening(f, dark, w, h) {
  if (!dark) return 'door';
  const half = Math.max(1, f.t / 2);
  const inset = Math.max(1, Math.round((f.to - f.from) * 0.08));
  let covered = 0, total = 0;
  for (let a = Math.round(f.from) + inset; a < Math.round(f.to) - inset; a++) {
    total++;
    for (let b = Math.round(f.c - half); b <= Math.round(f.c + half); b++) {
      const x = f.horiz ? a : b, y = f.horiz ? b : a;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      if (dark[y * w + x]) { covered++; break; }
    }
  }
  return total && covered / total >= 0.75 ? 'window' : 'door';
}

// ---------------------------------------------------------------- rooms

/** Rasterize a thick line segment into mask. */
export function rasterSegment(mask, w, h, s, extra = 0) {
  const t = s.thickness / 2 + extra;
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const x0 = Math.max(0, Math.floor(Math.min(s.x1, s.x2) - t - 1)), x1 = Math.min(w - 1, Math.ceil(Math.max(s.x1, s.x2) + t + 1));
  const y0 = Math.max(0, Math.floor(Math.min(s.y1, s.y2) - t - 1)), y1 = Math.min(h - 1, Math.ceil(Math.max(s.y1, s.y2) + t + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5 - s.x1, py = y + 0.5 - s.y1;
      const along = px * ux + py * uy;
      const across = Math.abs(-px * uy + py * ux);
      if (along >= -extra && along <= len + extra && across <= t) mask[y * w + x] = 1;
    }
  }
}

/**
 * Rooms = enclosed free space once walls and openings are treated as solid.
 * Returns a label map (0 = wall/outside, n = room n) and room stats.
 */
export function computeRooms(walls, openings, w, h, { minArea = 400 } = {}) {
  const solid = new Uint8Array(w * h);
  for (const s of walls) rasterSegment(solid, w, h, s, 0.6);
  for (const o of openings) rasterSegment(solid, w, h, o, 0.6);

  const free = new Uint8Array(w * h);
  for (let i = 0; i < free.length; i++) free[i] = solid[i] ? 0 : 1;
  const { comps } = labelComponents(free, w, h);
  const labels = new Int32Array(w * h);
  const rooms = [];
  for (const c of comps) {
    const touchesBorder = c.minX === 0 || c.minY === 0 || c.maxX === w - 1 || c.maxY === h - 1;
    if (touchesBorder || c.area < minArea) continue;
    const id = rooms.length + 1;
    for (const p of c.pixels) labels[p] = id;
    rooms.push({ id, areaPx: c.area, bbox: [c.minX, c.minY, c.maxX, c.maxY], label: [0, 0] });
  }

  // Label position: the most "inside" pixel of each room (chessboard distance transform).
  if (rooms.length) {
    const dt = new Uint16Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!labels[i]) continue;
      const up = y ? dt[i - w] : 0, left = x ? dt[i - 1] : 0, ul = x && y ? dt[i - w - 1] : 0, ur = y && x < w - 1 ? dt[i - w + 1] : 0;
      dt[i] = Math.min(up, left, ul, ur) + 1;
    }
    const best = new Array(rooms.length + 1).fill(0);
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!labels[i]) continue;
      const dn = y < h - 1 ? dt[i + w] : 0, rt = x < w - 1 ? dt[i + 1] : 0, dr = y < h - 1 && x < w - 1 ? dt[i + w + 1] : 0, dl = y < h - 1 && x ? dt[i + w - 1] : 0;
      dt[i] = Math.min(dt[i], Math.min(dn, rt, dr, dl) + 1);
      const r = labels[i];
      if (dt[i] > best[r]) { best[r] = dt[i]; rooms[r - 1].label = [x, y]; }
    }
  }
  return { labels, rooms };
}

/** The windows that have no outside on either side (walls and openings closed, outside = reachable from the edge). */
export function innerWindows(walls, openings, w, h) {
  const wins = openings.filter((o) => o.type === 'window');
  if (!wins.length) return [];
  const solid = new Uint8Array(w * h);
  for (const s of walls) rasterSegment(solid, w, h, s, 0.6);
  for (const o of openings) rasterSegment(solid, w, h, o, 0.6);
  const out = new Uint8Array(w * h), stack = [];
  const push = (i) => { if (!out[i] && !solid[i]) { out[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop(), x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < w * (h - 1)) push(i + w);
  }
  return wins.filter((o) => {
    const len = Math.hypot(o.x2 - o.x1, o.y2 - o.y1) || 1;
    const nx = -(o.y2 - o.y1) / len, ny = (o.x2 - o.x1) / len;
    for (const f of [0.25, 0.5, 0.75]) for (const side of [1, -1]) for (const d of [2, 4, 7]) {
      const x = Math.round(o.x1 + (o.x2 - o.x1) * f + nx * side * (o.thickness / 2 + d));
      const y = Math.round(o.y1 + (o.y2 - o.y1) * f + ny * side * (o.thickness / 2 + d));
      if (x < 0 || y < 0 || x >= w || y >= h || out[y * w + x]) return false;
    }
    return true;
  });
}

// ---------------------------------------------------------------- top level

export function detectPlan(gray, w, h, params = {}) {
  // A plan with colour fills also has grey furniture, hatching and text at mid levels: of what is darker than
  // the paper and the fills, only the darkest part (the walls) counts as ink.
  const first = Math.min(200, otsu(gray));
  const threshold = params.threshold ?? (gray.colourful ? otsu(gray, first) : first);
  const dark = binarize(gray, threshold);
  const { walls, estimate, minThickness } = extractWalls(dark, w, h, params);
  const found = findOpenings(walls, dark, w, h, { unitThickness: estimate.dominant, ...params });
  // A window looks out: one drawn between two inside spaces (the thin side of a lift shaft, a duct) is a wall.
  const inner = new Set(innerWindows(walls, found, w, h));
  const openings = found.filter((o) => !inner.has(o));
  for (const o of inner) walls.push({ id: newId('w'), x1: o.x1, y1: o.y1, x2: o.x2, y2: o.y2, thickness: o.thickness });
  // Default scale guess: the dominant (usually exterior) wall is ~0.3 m thick (or params.wallMetres).
  const pxPerMeter = estimate.dominant / (params.wallMetres || 0.3);
  return { walls, openings, threshold, minThickness, estimate, pxPerMeter };
}
