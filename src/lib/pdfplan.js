// Plans drawn in a CAD program and saved as PDF (Revit, ArchiCAD, AutoCAD): the page is made of lines and
// shapes, not pixels. From those, draw only the walls, cleanly, for detection to read:
//  - solid walls: shapes filled in the darkest colour of the drawing (the "ink"), larger than lettering;
//  - light walls: two parallel ink lines a little apart, filled between;
//  - thin ink lines (window frames, door leaves) as hairlines, so windows are still told from doors.
// Room colours, furniture in grey, hatching and text (drawn as curved outlines) are left out.
// Pure functions: no DOM and no pdf.js here, so they run in tests.

const mul = (a, b) => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];
const hex = (a) => (typeof a === 'string' ? a : '#' + [...a].map((v) => Math.round(v).toString(16).padStart(2, '0')).join(''));

/**
 * The shapes on a page from pdf.js's operator list: [{ fill, stroke (booleans), colour, pts [[x, y]…] in page
 * points with y down, closed, curved }]. vt: the page viewport's transform at scale 1. OPS: pdf.js's OPS table.
 */
export function shapesFromOps(fnArray, argsArray, OPS, vt) {
  const FILLS = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const STROKES = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  let st = { m: vt.slice(), stroke: '#000000', fill: '#000000' };
  const stack = [], out = [];
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i], a = argsArray[i];
    if (fn === OPS.save) stack.push(st);
    else if (fn === OPS.restore) st = stack.pop() || st;
    else if (fn === OPS.transform) st = { ...st, m: mul(st.m, a) };
    else if (fn === OPS.setStrokeRGBColor) st = { ...st, stroke: hex(a[0]) };
    else if (fn === OPS.setFillRGBColor) st = { ...st, fill: hex(a[0]) };
    else if (fn === OPS.setStrokeGray) st = { ...st, stroke: hex([a[0] * 255, a[0] * 255, a[0] * 255]) };
    else if (fn === OPS.setFillGray) st = { ...st, fill: hex([a[0] * 255, a[0] * 255, a[0] * 255]) };
    else if (fn === OPS.constructPath) {
      const [paint, [d] = []] = a;
      const fill = FILLS.has(paint), stroke = STROKES.has(paint);
      if ((!fill && !stroke) || !d) continue;
      const m = st.m;
      const T = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
      let cur = null, curved = false;
      const flush = (closed) => {
        if (cur && cur.length > 1) out.push({ fill, stroke, colour: fill ? st.fill : st.stroke, strokeColour: st.stroke, pts: cur, closed: closed || fill, curved });
        cur = null; curved = false;
      };
      for (let k = 0; k < d.length;) {
        const op = d[k++];
        if (op === 0) { flush(false); cur = [T(d[k], d[k + 1])]; k += 2; }
        else if (op === 1) { (cur ||= []).push(T(d[k], d[k + 1])); k += 2; }
        else if (op === 2) { curved = true; (cur ||= []).push(T(d[k + 4], d[k + 5])); k += 6; }
        else if (op === 3) { curved = true; (cur ||= []).push(T(d[k + 2], d[k + 3])); k += 4; }
        else if (op === 4) flush(true);
        else break;
      }
      flush(false);
    }
  }
  return out;
}

const lum = (h) => 0.299 * parseInt(h.slice(1, 3), 16) + 0.587 * parseInt(h.slice(3, 5), 16) + 0.114 * parseInt(h.slice(5, 7), 16);
function bbox(pts) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, y] of pts) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
  return [a, b, c, d];
}

/**
 * Whether the shapes look like a CAD plan with walls drawn as dark filled shapes: returns the ink colour and the
 * usual wall thickness t (page points), or null (a scan saved as PDF, or a drawing without solid walls).
 * region: [x0, y0, x1, y1] page points, or null for the whole page.
 */
export function wallStyle(shapes, region = null) {
  const inR = region ? (s) => s.pts.some(([x, y]) => x >= region[0] && x <= region[2] && y >= region[1] && y <= region[3]) : () => true;
  const area = new Map();
  for (const s of shapes) {
    if (!s.fill || s.curved || lum(s.colour) > 100 || !inR(s)) continue;
    const b = bbox(s.pts);
    area.set(s.colour, (area.get(s.colour) || 0) + (b[2] - b[0]) * (b[3] - b[1]));
  }
  const ink = [...area].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!ink) return null;
  // The short side of long straight ink shapes, weighted by their length: the most common is the wall.
  const tk = new Map();
  let walls = 0;
  for (const s of shapes) {
    if (!s.fill || s.curved || s.colour !== ink || !inR(s)) continue;
    const b = bbox(s.pts);
    const lo = Math.min(b[2] - b[0], b[3] - b[1]), hi = Math.max(b[2] - b[0], b[3] - b[1]);
    if (hi > 3 * lo && lo > 0.2) { const k = Math.round(lo * 10); tk.set(k, (tk.get(k) || 0) + hi); walls++; }
  }
  if (walls < 4) return null;
  const t = [...tk].sort((a, b) => b[1] - a[1])[0][0] / 10;
  return { ink, t };
}

/**
 * Draw the walls of region (page points; null = the whole page) as black on white.
 * Returns { gray (Uint8Array, 0 = wall), width, height, scale (px per page point), t, ink } or null when the
 * page has no walls drawn as shapes.
 */
export function wallImage(shapes, region = null, { pxPerWall = 6, maxSide = 4000, page = null, scale = null } = {}) {
  const style = wallStyle(shapes, region);
  if (!style) return null;
  const { ink, t } = style;
  const R = region || page || bbox(shapes.flatMap((s) => s.pts));
  // scale (px per point) given: the same for every plan taken from one sheet, so floors match.
  const S = scale || Math.min(pxPerWall / t, maxSide / Math.max(R[2] - R[0], R[3] - R[1]));
  const W = Math.ceil((R[2] - R[0]) * S), H = Math.ceil((R[3] - R[1]) * S);
  const mask = new Uint8Array(W * H);
  const P = ([x, y]) => [(x - R[0]) * S, (y - R[1]) * S];
  const near = (s) => s.pts.some(([x, y]) => x >= R[0] - t && x <= R[2] + t && y >= R[1] - t && y <= R[3] + t);
  const fillPoly = (pts) => {
    let y0 = Infinity, y1 = -Infinity;
    for (const p of pts) { if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(H - 1, Math.ceil(y1)); y++) {
      const yc = y + 0.5, xs = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        if ((a[1] <= yc) !== (b[1] <= yc)) xs.push(a[0] + ((yc - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x <= Math.min(W - 1, Math.floor(xs[k + 1] - 0.5)); x++) mask[y * W + x] = 1;
      }
    }
  };
  const line = (a, b) => {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])) + 1;
    for (let k = 0; k <= n; k++) {
      const x = Math.round(a[0] + ((b[0] - a[0]) * k) / n), y = Math.round(a[1] + ((b[1] - a[1]) * k) / n);
      if (x >= 0 && y >= 0 && x < W && y < H) mask[y * W + x] = 1;
    }
  };

  // Solid walls: straight ink shapes bigger than lettering.
  for (const s of shapes) {
    if (!s.fill || s.curved || s.colour !== ink || !near(s)) continue;
    const b = bbox(s.pts);
    if (Math.max(b[2] - b[0], b[3] - b[1]) >= 2.5 * t) fillPoly(s.pts.map(P));
  }
  const solid = mask.slice();
  const inSolid = (x, y) => {
    const px = Math.floor((x - R[0]) * S), py = Math.floor((y - R[1]) * S);
    return px >= 0 && py >= 0 && px < W && py < H && !!solid[py * W + px];
  };

  // Ink lines: hairlines; the straight pieces long enough to be the faces of a light wall are kept aside.
  const segs = [];
  for (const s of shapes) {
    if (!s.stroke || s.strokeColour !== ink || !near(s)) continue;
    const pts = s.closed ? [...s.pts, s.pts[0]] : s.pts;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      line(P(a), P(b));
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L >= 1.5 * t && !s.curved) {
        let ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
        if (ux < -1e-9 || (Math.abs(ux) < 1e-9 && uy < 0)) { ux = -ux; uy = -uy; } // one direction per line
        const nx = -uy, ny = ux;
        const ang = Math.round((Math.atan2(uy, ux) * 180) / Math.PI);
        const off = a[0] * nx + a[1] * ny, s0 = a[0] * ux + a[1] * uy, s1 = b[0] * ux + b[1] * uy;
        segs.push({ ang, ux, uy, nx, ny, off, u0: Math.min(s0, s1), u1: Math.max(s0, s1) });
      }
    }
  }

  // Light walls: parallel ink lines 0.4–0.75 of a wall's thickness apart, overlapping by 1.5 walls or more.
  const groups = new Map();
  for (const s of segs) {
    const k = ((s.ang % 180) + 180) % 180;
    (groups.get(k) || groups.set(k, []).get(k)).push(s);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => a.off - b.off);
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      for (let j = i + 1; j < list.length && list[j].off - p.off <= 0.75 * t; j++) {
        const q = list[j], d = q.off - p.off;
        if (d < 0.4 * t) continue;
        const o0 = Math.max(p.u0, q.u0), o1 = Math.min(p.u1, q.u1);
        if (o1 - o0 < 1.5 * t) continue;
        const at = (u, across) => [p.ux * u + p.nx * (p.off + across), p.uy * u + p.ny * (p.off + across)];
        // Window frames are parallel lines too, but in a gap of a solid wall: the wall carries on past both
        // ends, and is no wider there than a wall.
        const width = (u) => { let w = 0; for (let k = -6; k <= 6; k++) if (inSolid(...at(u, d / 2 + k * t * 0.5))) w++; return w; };
        const ea = o0 - 0.4 * t, eb = o1 + 0.4 * t;
        if (inSolid(...at(ea, d / 2)) && inSolid(...at(eb, d / 2)) && width(ea) <= 4 && width(eb) <= 4) continue;
        fillPoly([at(o0, 0), at(o1, 0), at(o1, d), at(o0, d)].map(P));
      }
    }
  }

  const gray = new Uint8Array(W * H);
  for (let i = 0; i < gray.length; i++) gray[i] = mask[i] ? 0 : 255;
  return { gray, width: W, height: H, scale: S, t, ink, region: R };
}
