// Reading an IFC model (IFC2x3 or IFC4, as exported by Revit, ArchiCAD, BricsCAD, Plan3D and others) into a
// Plan3D drawing: one floor per storey, with its walls, doors and windows, room names, stairs and columns.
//
// It reads the STEP text itself, works out where things are from their placements and geometry, and takes
// each wall as a straight piece: the centre line and thickness of its footprint seen from above. Slabs, roofs
// and furniture are left out; Plan3D makes floors and roofs from the walls. Curved walls come in straight.

import { cutOpening, classifyWalls } from './geometry.js';
import { computeRooms, newId } from '../detection/core.js';

// ---------------------------------------------------------------- STEP text → entities

/** Decode the escapes IFC strings use for characters beyond ASCII (\X2\00ED\X0\, \X\E9, \S\i). */
export function decodeStepString(s) {
  return s
    .replace(/\\X2\\((?:[0-9A-F]{4})+)\\X0\\/gi, (_, h) => h.match(/.{4}/g).map((c) => String.fromCharCode(parseInt(c, 16))).join(''))
    .replace(/\\X4\\((?:[0-9A-F]{8})+)\\X0\\/gi, (_, h) => h.match(/.{8}/g).map((c) => String.fromCodePoint(parseInt(c, 16))).join(''))
    .replace(/\\X\\([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\S\\(.)/g, (_, c) => String.fromCharCode(c.charCodeAt(0) + 128))
    .replace(/\\\\/g, '\\');
}

/**
 * The entities of a STEP file: Map id → { type, args }. Arguments: numbers, strings, null ($ and *),
 * { ref } for #n, { e } for .ENUM., { t, v } for typed values such as IFCLENGTHMEASURE(2.5), and arrays.
 */
export function parseStep(text) {
  const ents = new Map();
  const start = text.indexOf('DATA;');
  let i = start < 0 ? 0 : start + 5;
  const n = text.length;
  const ws = () => { while (i < n && /\s/.test(text[i])) i++; };
  const value = () => {
    ws();
    const c = text[i];
    if (c === '$' || c === '*') { i++; return null; }
    if (c === '#') { let j = i + 1; while (j < n && text[j] >= '0' && text[j] <= '9') j++; const r = +text.slice(i + 1, j); i = j; return { ref: r }; }
    if (c === "'") {
      let s = ''; i++;
      while (i < n) {
        if (text[i] === "'") { if (text[i + 1] === "'") { s += "'"; i += 2; continue; } i++; break; }
        s += text[i++];
      }
      return decodeStepString(s);
    }
    if (c === '"') { let j = text.indexOf('"', i + 1); if (j < 0) j = n; const s = text.slice(i + 1, j); i = j + 1; return s; } // binary: kept as text
    if (c === '.') { const j = text.indexOf('.', i + 1); const e = text.slice(i + 1, j); i = j + 1; return { e }; }
    if (c === '(') { i++; return list(); }
    if (c === '-' || c === '+' || (c >= '0' && c <= '9')) {
      let j = i + 1; while (j < n && /[0-9.eE+-]/.test(text[j])) j++;
      const v = parseFloat(text.slice(i, j)); i = j; return v;
    }
    // A typed value: NAME(args)
    let j = i; while (j < n && /[A-Za-z0-9_]/.test(text[j])) j++;
    const t = text.slice(i, j).toUpperCase(); i = j; ws();
    if (text[i] === '(') { i++; const a = list(); return { t, v: a.length === 1 ? a[0] : a }; }
    return { t };
  };
  const list = () => {
    const out = [];
    ws();
    if (text[i] === ')') { i++; return out; }
    for (;;) {
      out.push(value());
      ws();
      if (text[i] === ',') { i++; continue; }
      if (text[i] === ')') { i++; return out; }
      throw new Error(`Unexpected "${text[i]}" at ${i}`);
    }
  };
  // The data ends at the first ENDSEC after DATA (found once: looking for it at every entity is very slow).
  const endsec = text.indexOf('ENDSEC;', i);
  while (i < n) {
    const h = text.indexOf('#', i);
    if (h < 0) break;
    if (endsec >= 0 && endsec < h) break;
    i = h + 1;
    let j = i; while (text[j] >= '0' && text[j] <= '9') j++;
    const id = +text.slice(i, j);
    i = j; ws();
    if (text[i] !== '=') continue;
    i++; ws();
    let k = i; while (k < n && /[A-Za-z0-9_]/.test(text[k])) k++;
    const type = text.slice(i, k).toUpperCase();
    i = k; ws();
    if (text[i] !== '(') continue;
    i++;
    try { ents.set(id, { type, args: list() }); } catch { /* a line it cannot read: skip to the next */ }
    const semi = text.indexOf(';', i);
    i = semi < 0 ? n : semi + 1;
  }
  return ents;
}

// ---------------------------------------------------------------- placements and geometry

const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vnorm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** A frame: origin o and axes x, y, z (unit vectors, unless scaled). */
const IDENT = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const apply = (f, p) => [
  f.o[0] + f.x[0] * p[0] + f.y[0] * p[1] + f.z[0] * (p[2] || 0),
  f.o[1] + f.x[1] * p[0] + f.y[1] * p[1] + f.z[1] * (p[2] || 0),
  f.o[2] + f.x[2] * p[0] + f.y[2] * p[1] + f.z[2] * (p[2] || 0),
];
const rot = (f, v) => [f.x[0] * v[0] + f.y[0] * v[1] + f.z[0] * v[2], f.x[1] * v[0] + f.y[1] * v[1] + f.z[1] * v[2], f.x[2] * v[0] + f.y[2] * v[1] + f.z[2] * v[2]];
const compose = (a, b) => ({ o: apply(a, b.o), x: rot(a, b.x), y: rot(a, b.y), z: rot(a, b.z) });

/** Reads geometry from the entities, in metres. */
class Model {
  constructor(ents) {
    this.e = ents;
    this.byType = new Map();
    for (const [id, en] of ents) { let l = this.byType.get(en.type); if (!l) this.byType.set(en.type, (l = [])); l.push(id); }
    this.L = this.lengthUnit();
    this.placeCache = new Map();
  }
  get(r) { return r && r.ref != null ? this.e.get(r.ref) : null; }
  all(...types) { return types.flatMap((t) => this.byType.get(t) || []); }

  lengthUnit() {
    const PREFIX = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 10, DECI: 0.1, CENTI: 0.01, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9 };
    const unitFactor = (en) => {
      if (!en) return null;
      if (en.type === 'IFCSIUNIT' && en.args[1]?.e === 'LENGTHUNIT') return PREFIX[en.args[2]?.e] || 1;
      if (en.type === 'IFCCONVERSIONBASEDUNIT' && en.args[1]?.e === 'LENGTHUNIT') {
        const m = this.get(en.args[3]);
        const v = m?.args[0]?.v ?? m?.args[0];
        const base = unitFactor(this.get(m?.args[1])) || 1;
        if (typeof v === 'number') return v * base;
        const nm = String(en.args[2] || '').toUpperCase();
        return nm.includes('INCH') ? 0.0254 : nm.includes('FOOT') ? 0.3048 : 1;
      }
      return null;
    };
    for (const id of this.all('IFCUNITASSIGNMENT')) {
      for (const r of this.e.get(id).args[0] || []) { const f = unitFactor(this.get(r)); if (f) return f; }
    }
    return 1;
  }

  point(r) { const en = this.get(r); const c = en?.args[0] || [0, 0, 0]; return [(c[0] || 0) * this.L, (c[1] || 0) * this.L, (c[2] || 0) * this.L]; }
  dir(r, def) { const en = this.get(r); if (!en) return def; const c = en.args[0]; return vnorm([c[0] || 0, c[1] || 0, c[2] || 0]); }

  /** An IfcAxis2Placement2D / 3D as a frame. */
  axis(r) {
    const en = this.get(r);
    if (!en) return IDENT;
    if (en.type === 'IFCAXIS2PLACEMENT2D') {
      const o = this.point(en.args[0]);
      const x = this.dir(en.args[1], [1, 0, 0]);
      return { o: [o[0], o[1], 0], x: [x[0], x[1], 0], y: [-x[1], x[0], 0], z: [0, 0, 1] };
    }
    const o = this.point(en.args[0]);
    const z = this.dir(en.args[1], [0, 0, 1]);
    let x = this.dir(en.args[2], Math.abs(z[2]) > 0.9 ? [1, 0, 0] : vnorm(vcross([0, 0, 1], z)));
    x = vnorm(vsub(x, z.map((v) => v * vdot(x, z))));
    return { o, x, y: vcross(z, x), z };
  }

  /** World frame of an IfcLocalPlacement (following PlacementRelTo). */
  placement(r) {
    if (!r) return IDENT;
    if (this.placeCache.has(r.ref)) return this.placeCache.get(r.ref);
    const en = this.get(r);
    let f = IDENT;
    if (en?.type === 'IFCLOCALPLACEMENT') {
      this.placeCache.set(r.ref, IDENT); // guards against loops
      f = compose(this.placement(en.args[0]), this.axis(en.args[1]));
    }
    this.placeCache.set(r.ref, f);
    return f;
  }

  /** Points (2D, in the curve's own frame) along a curve. */
  curvePoints(r, depth = 0) {
    const en = this.get(r);
    if (!en || depth > 8) return [];
    const L = this.L;
    switch (en.type) {
      case 'IFCPOLYLINE': return (en.args[0] || []).map((p) => this.point(p));
      case 'IFCINDEXEDPOLYCURVE': {
        const list = this.get(en.args[0]);
        return (list?.args[0] || []).map((c) => [c[0] * L, c[1] * L, (c[2] || 0) * L]);
      }
      case 'IFCCOMPOSITECURVE': return (en.args[0] || []).flatMap((s) => this.curvePoints(this.get(s)?.args[2], depth + 1));
      case 'IFCTRIMMEDCURVE': {
        const basis = this.get(en.args[0]);
        const ends = [en.args[1], en.args[2]].flatMap((t) => (t || []).filter((x) => x?.ref != null).map((x) => this.point(x)));
        if (basis?.type === 'IFCCIRCLE') {
          // An arc: its ends and the circle's points between them (enough for a footprint).
          const f = this.axis(basis.args[0]), R = basis.args[1] * L;
          const pts = Array.from({ length: 16 }, (_, k) => apply(f, [R * Math.cos((k * Math.PI) / 8), R * Math.sin((k * Math.PI) / 8), 0]));
          return ends.length ? ends : pts;
        }
        return ends.length ? ends : this.curvePoints(en.args[0], depth + 1);
      }
      case 'IFCCIRCLE': case 'IFCELLIPSE': {
        const f = this.axis(en.args[0]), R = en.args[1] * L, R2 = (en.type === 'IFCELLIPSE' ? en.args[2] : en.args[1]) * L;
        return Array.from({ length: 16 }, (_, k) => apply(f, [R * Math.cos((k * Math.PI) / 8), R2 * Math.sin((k * Math.PI) / 8), 0]));
      }
      case 'IFCLINE': return [this.point(en.args[0])];
      default: return [];
    }
  }

  /** Outline points of a profile, in the profile's frame (z = 0). */
  profilePoints(r) {
    const en = this.get(r);
    if (!en) return [];
    const L = this.L, a = en.args;
    const rect = (f, w, h) => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => apply(f, [x, y, 0]));
    switch (en.type) {
      case 'IFCRECTANGLEPROFILEDEF': case 'IFCROUNDEDRECTANGLEPROFILEDEF': case 'IFCRECTANGLEHOLLOWPROFILEDEF':
        return rect(this.axis(a[2]), a[3] * L, a[4] * L);
      case 'IFCCIRCLEPROFILEDEF': case 'IFCCIRCLEHOLLOWPROFILEDEF': {
        const f = this.axis(a[2]), R = a[3] * L;
        return Array.from({ length: 12 }, (_, k) => apply(f, [R * Math.cos((k * Math.PI) / 6), R * Math.sin((k * Math.PI) / 6), 0]));
      }
      case 'IFCARBITRARYCLOSEDPROFILEDEF': case 'IFCARBITRARYPROFILEDEFWITHVOIDS':
        return this.curvePoints(a[2]);
      case 'IFCISHAPEPROFILEDEF': case 'IFCTSHAPEPROFILEDEF': case 'IFCUSHAPEPROFILEDEF': case 'IFCLSHAPEPROFILEDEF': case 'IFCCSHAPEPROFILEDEF': case 'IFCZSHAPEPROFILEDEF':
        return typeof a[3] === 'number' && typeof a[4] === 'number' ? rect(this.axis(a[2]), a[3] * L, a[4] * L) : [];
      case 'IFCDERIVEDPROFILEDEF': {
        const op = this.get(a[3]);
        const f = op ? { o: this.point(op.args[2]), x: this.dir(op.args[0], [1, 0, 0]), y: this.dir(op.args[1], [0, 1, 0]), z: [0, 0, 1] } : IDENT;
        return this.profilePoints(a[2]).map((p) => apply(f, p));
      }
      case 'IFCCOMPOSITEPROFILEDEF': return (a[2] || []).flatMap((p) => this.profilePoints(p));
      default: return [];
    }
  }

  /** Points of a geometric item, in the frame of its representation. */
  itemPoints(r, depth = 0) {
    const en = this.get(r);
    if (!en || depth > 10) return [];
    const a = en.args, L = this.L;
    switch (en.type) {
      case 'IFCEXTRUDEDAREASOLID': case 'IFCEXTRUDEDAREASOLIDTAPERED': {
        const f = this.axis(a[1]);
        const d = rot(f, this.dir(a[2], [0, 0, 1])), depthM = (a[3] || 0) * L;
        const base = this.profilePoints(a[0]).map((p) => apply(f, p));
        return [...base, ...base.map((p) => [p[0] + d[0] * depthM, p[1] + d[1] * depthM, p[2] + d[2] * depthM])];
      }
      case 'IFCBOOLEANCLIPPINGRESULT': case 'IFCBOOLEANRESULT':
        return a[0]?.e === 'UNION' ? [...this.itemPoints(a[1], depth + 1), ...this.itemPoints(a[2], depth + 1)] : this.itemPoints(a[1], depth + 1);
      case 'IFCFACETEDBREP': case 'IFCFACETEDBREPWITHVOIDS': case 'IFCADVANCEDBREP':
        return this.shellPoints(a[0]);
      case 'IFCSHELLBASEDSURFACEMODEL': case 'IFCFACEBASEDSURFACEMODEL':
        return (a[0] || []).flatMap((s) => this.shellPoints(s));
      case 'IFCCLOSEDSHELL': case 'IFCOPENSHELL': return this.shellPoints(r);
      case 'IFCTRIANGULATEDFACESET': case 'IFCPOLYGONALFACESET': case 'IFCTRIANGULATEDIRREGULARNETWORK': {
        const list = this.get(a[0]);
        return (list?.args[0] || []).map((c) => [c[0] * L, c[1] * L, c[2] * L]);
      }
      case 'IFCBOUNDINGBOX': {
        const o = this.point(a[0]), [x, y, z] = [a[1] * L, a[2] * L, a[3] * L];
        return [[0, 0, 0], [x, 0, 0], [0, y, 0], [x, y, 0], [0, 0, z], [x, 0, z], [0, y, z], [x, y, z]].map((p) => [o[0] + p[0], o[1] + p[1], o[2] + p[2]]);
      }
      case 'IFCMAPPEDITEM': {
        const map = this.get(a[0]), tr = this.get(a[1]);
        if (!map) return [];
        const origin = this.axis(map.args[0]);
        let target = IDENT;
        if (tr) {
          const s = typeof tr.args[3] === 'number' ? tr.args[3] : 1;
          const x = this.dir(tr.args[0], [1, 0, 0]), y = this.dir(tr.args[1], [0, 1, 0]);
          const z = tr.args[4] ? this.dir(tr.args[4], [0, 0, 1]) : vcross(x, y);
          const s2 = typeof tr.args[5] === 'number' ? tr.args[5] : s, s3 = typeof tr.args[6] === 'number' ? tr.args[6] : s;
          target = { o: this.point(tr.args[2]), x: x.map((v) => v * s), y: y.map((v) => v * s2), z: z.map((v) => v * s3) };
        }
        const f = compose(target, origin);
        return this.repPoints(map.args[1], depth + 1).map((p) => apply(f, p));
      }
      case 'IFCSWEPTDISKSOLID': return this.curvePoints(a[0]);
      case 'IFCPOLYLINE': case 'IFCINDEXEDPOLYCURVE': case 'IFCCOMPOSITECURVE': case 'IFCTRIMMEDCURVE': return this.curvePoints(r);
      case 'IFCCSGSOLID': return this.itemPoints(a[0], depth + 1);
      case 'IFCBLOCK': {
        const f = this.axis(a[0]), [x, y, z] = [a[1] * L, a[2] * L, a[3] * L];
        return [[0, 0, 0], [x, 0, 0], [0, y, 0], [x, y, 0], [0, 0, z], [x, 0, z], [0, y, z], [x, y, z]].map((p) => apply(f, p));
      }
      default: return [];
    }
  }
  shellPoints(r) {
    const sh = this.get(r);
    const out = [];
    for (const fr of sh?.args[0] || []) {
      const face = this.get(fr);
      for (const br of face?.args[0] || []) {
        const loop = this.get(this.get(br)?.args[0]);
        if (loop?.type === 'IFCPOLYLOOP') for (const p of loop.args[0] || []) out.push(this.point(p));
      }
    }
    return out;
  }
  /** Points of all items of a shape representation. */
  repPoints(r, depth = 0) {
    const rep = this.get(r);
    return (rep?.args[3] || []).flatMap((it) => this.itemPoints(it, depth));
  }
  /** World points of a product's body (or of any representation it has), and its axis line when it has one. */
  productGeometry(id) {
    const en = this.e.get(id);
    if (!en) return { pts: [], axis: null };
    const f = this.placement(en.args[5]);
    const shape = this.get(en.args[6]);
    let pts = [], axis = null;
    const reps = (shape?.args[2] || []).map((r) => ({ r, rep: this.get(r) })).filter((x) => x.rep);
    const ident = (x) => String(x.rep.args[1] || '').toUpperCase();
    const body = reps.filter((x) => ident(x) === 'BODY' || ident(x) === 'FACETATION' || ident(x) === '');
    for (const x of body.length ? body : reps.filter((y) => ident(y) !== 'AXIS' && ident(y) !== 'FOOTPRINT' && ident(y) !== 'BOX')) pts.push(...this.repPoints(x.r));
    if (!pts.length) { const box = reps.find((x) => ident(x) === 'BOX'); if (box) pts = this.repPoints(box.r); }
    const ax = reps.find((x) => ident(x) === 'AXIS');
    if (ax) { const ap = this.repPoints(ax.r); if (ap.length >= 2) axis = [ap[0], ap[ap.length - 1]].map((p) => apply(f, p)); }
    return { pts: pts.map((p) => apply(f, p)), axis };
  }
}

// ---------------------------------------------------------------- footprints

/** Convex hull of 2D points (monotone chain). */
function hull(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 1e-12) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 1e-12) up.pop(); up.push(q); }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}

/** The smallest rectangle round 2D points: { c: centre, u: long direction, len, wid }. */
export function minRect(pts) {
  const h = hull(pts);
  if (h.length === 0) return null;
  if (h.length < 3) {
    const a = h[0], b = h[h.length - 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], u: L ? [(b[0] - a[0]) / L, (b[1] - a[1]) / L] : [1, 0], len: L, wid: 0 };
  }
  let best = null;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-9) continue;
    const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], v = [-u[1], u[0]];
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of h) { const s = p[0] * u[0] + p[1] * u[1], t = p[0] * v[0] + p[1] * v[1]; u0 = Math.min(u0, s); u1 = Math.max(u1, s); v0 = Math.min(v0, t); v1 = Math.max(v1, t); }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area - 1e-12) {
      const cs = (u0 + u1) / 2, ct = (v0 + v1) / 2;
      const r = { area, c: [u[0] * cs + v[0] * ct, u[1] * cs + v[1] * ct], u, len: u1 - u0, wid: v1 - v0 };
      best = r.len >= r.wid ? r : { ...r, u: v, len: r.wid, wid: r.len };
    }
  }
  return best;
}

const zRange = (pts) => pts.reduce(([a, b], p) => [Math.min(a, p[2]), Math.max(b, p[2])], [Infinity, -Infinity]);

/** Move wall ends that stop short of, or run past, a crossing wall onto the crossing of the centre lines. */
export function healJoints(walls) {
  const out = walls.map((w) => ({ ...w }));
  for (const w of out) {
    for (const end of [1, 2]) {
      const P = end === 1 ? [w.x1, w.y1] : [w.x2, w.y2];
      const ux = w.x2 - w.x1, uy = w.y2 - w.y1, Lw = Math.hypot(ux, uy);
      if (Lw < 1e-9) continue;
      let best = null;
      for (const v of out) {
        if (v === w) continue;
        const vx = v.x2 - v.x1, vy = v.y2 - v.y1, Lv = Math.hypot(vx, vy);
        if (Lv < 1e-9) continue;
        const den = ux * vy - uy * vx;
        if (Math.abs(den) < 0.2 * Lw * Lv) continue; // (nearly) parallel
        const t = ((v.x1 - w.x1) * vy - (v.y1 - w.y1) * vx) / den;
        const X = [w.x1 + ux * t, w.y1 + uy * t];
        const d = Math.hypot(X[0] - P[0], X[1] - P[1]);
        const s = ((X[0] - v.x1) * vx + (X[1] - v.y1) * vy) / (Lv * Lv);
        // A wall that butts against another stops at its face, and is drawn half its own thickness shorter still.
        const reach = (v.thickness / Lv) * 0.75;
        if (d <= ((w.thickness + v.thickness) / 2) * 1.25 + 1 && s >= -reach && s <= 1 + reach && (!best || d < best.d)) best = { X, d };
      }
      if (best) { if (end === 1) [w.x1, w.y1] = best.X; else [w.x2, w.y2] = best.X; }
    }
  }
  return out;
}

// ---------------------------------------------------------------- the model as a drawing

const WALL_TYPES = ['IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCWALLELEMENTEDCASE', 'IFCCURTAINWALL'];
const str = (v) => (typeof v === 'string' ? v : '');

/**
 * Read an IFC file. ppmFor(widthM, heightM) chooses the drawing's pixels per metre for its page size.
 * Returns { name, page: { w, h } (m), ppm, levels: [{ name, walls, openings, items, wallHeight }] (plan px),
 *   roomNames: [{ level, x, y, name }] (plan px), settings: { wallHeight, doorHeight, sillHeight, windowTop }, counts }.
 */
export function importIfc(text, { ppmFor = () => 50 } = {}) {
  if (!/ISO-10303-21/.test(text.slice(0, 200))) throw new Error('This is not an IFC file (it should be the text kind, .ifc)');
  const m = new Model(parseStep(text));
  const E = (id) => m.e.get(id);

  // Storeys, bottom up, and which storey each element is on.
  const storeyIds = m.all('IFCBUILDINGSTOREY');
  // The height of the storey's own placement, in the same coordinates as the elements on it. The Elevation
  // attribute is often relative to the building, which Revit sets at the site's height above sea level.
  const elevOf = (id) => {
    const en = E(id);
    if (en.args[5]?.ref != null) return m.placement(en.args[5]).o[2];
    return typeof en.args[9] === 'number' ? en.args[9] * m.L : 0;
  };
  const storeys = storeyIds.map((id) => ({ id, name: str(E(id).args[2]) || str(E(id).args[7]) || 'Floor', elevation: elevOf(id) }))
    .sort((a, b) => a.elevation - b.elevation);
  const parent = new Map(); // element → spatial container or whole it is part of
  for (const id of m.all('IFCRELCONTAINEDINSPATIALSTRUCTURE')) {
    const a = E(id).args;
    for (const r of a[4] || []) if (r?.ref != null) parent.set(r.ref, a[5]?.ref);
  }
  for (const id of m.all('IFCRELAGGREGATES', 'IFCRELNESTS')) {
    const a = E(id).args;
    for (const r of a[5] || []) if (r?.ref != null && !parent.has(r.ref)) parent.set(r.ref, a[4]?.ref);
  }
  // Levels less than a metre apart are one floor: Revit models often have a second level a step up or
  // down (a split level, a landing, a section of the building on a different floor height).
  const storeyIndex = new Map();
  const floors = [];
  for (const s of storeys) {
    const f = floors[floors.length - 1];
    if (f && s.elevation - f.elevation < 1.0) storeyIndex.set(s.id, floors.length - 1);
    else { storeyIndex.set(s.id, floors.length); floors.push({ ...s }); }
  }
  storeys.splice(0, storeys.length, ...floors);
  const storeyOf = (id, z) => {
    for (let p = parent.get(id), k = 0; p != null && k < 20; p = parent.get(p), k++) if (storeyIndex.has(p)) return storeyIndex.get(p);
    // Not in a storey: the one whose floor is just below it.
    let best = 0;
    storeys.forEach((s, i) => { if (z >= s.elevation - 0.3) best = i; });
    return best;
  };
  if (!storeys.length) storeys.push({ id: -1, name: 'Ground floor', elevation: 0 });

  // Properties: IsExternal of walls, doors and windows.
  const external = new Map();
  for (const id of m.all('IFCRELDEFINESBYPROPERTIES')) {
    const a = E(id).args, ps = m.get(a[5]);
    if (ps?.type !== 'IFCPROPERTYSET') continue;
    for (const pr of ps.args[4] || []) {
      const p = m.get(pr);
      if (p?.type === 'IFCPROPERTYSINGLEVALUE' && String(p.args[0]).toLowerCase() === 'isexternal') {
        const v = p.args[2]?.v?.e ?? p.args[2]?.e;
        if (v) for (const r of a[4] || []) external.set(r.ref, v === 'T');
      }
    }
  }
  // Types: a door's operation (single swing, double, sliding) is often stated only on its
  // IfcDoorType (IFC4) or IfcDoorStyle (IFC2x3), linked by IfcRelDefinesByType.
  const typeText = new Map();
  for (const id of m.all('IFCRELDEFINESBYTYPE')) {
    const a = E(id).args, t = m.get(a[5]);
    if (!t) continue;
    const txt = t.args.map((v) => v?.e || '').join(' ') + ' ' + str(t.args[2]);
    for (const r of a[4] || []) typeText.set(r.ref, txt);
  }
  // Openings: which IfcOpeningElement each door or window fills.
  const fills = new Map();
  for (const id of m.all('IFCRELFILLSELEMENT')) { const a = E(id).args; if (a[5]?.ref != null) fills.set(a[5].ref, a[4]?.ref); }
  const parts = new Map(); // whole → its parts (curtain walls are made of plates and members)
  for (const id of m.all('IFCRELAGGREGATES')) { const a = E(id).args; parts.set(a[4]?.ref, (a[5] || []).map((r) => r.ref)); }
  const geom = (id) => {
    const g = m.productGeometry(id);
    if (!g.pts.length) for (const p of parts.get(id) || []) g.pts.push(...m.productGeometry(p).pts);
    return g;
  };

  // Walls in metres (x east, y north), per storey.
  const perStorey = storeys.map(() => ({ walls: [], openings: [], items: [], rooms: [], heights: [] }));
  let skipped = 0;
  for (const id of m.all(...WALL_TYPES)) {
    const g = geom(id);
    if (g.pts.length < 2) { skipped++; continue; }
    const [z0, z1] = zRange(g.pts);
    const si = storeyOf(id, z0);
    const st = storeys[si];
    if (z0 > st.elevation + 1.0) { skipped++; continue; } // gables and parapets: walls that do not start at a floor
    const r = minRect(g.pts.map((p) => [p[0], p[1]]));
    if (!r || r.len < 0.05) { skipped++; continue; }
    let a, b, t = Math.max(0.05, Math.min(r.wid, 1.5));
    if (g.axis && Math.hypot(g.axis[1][0] - g.axis[0][0], g.axis[1][1] - g.axis[0][1]) > 0.05) {
      // The axis gives the direction; the footprint gives the centre line (axes are often on a face).
      const ax = g.axis, al = Math.hypot(ax[1][0] - ax[0][0], ax[1][1] - ax[0][1]);
      const u = [(ax[1][0] - ax[0][0]) / al, (ax[1][1] - ax[0][1]) / al], v = [-u[1], u[0]];
      let s0 = Infinity, s1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const p of g.pts) { const s = p[0] * u[0] + p[1] * u[1], w = p[0] * v[0] + p[1] * v[1]; s0 = Math.min(s0, s); s1 = Math.max(s1, s); v0 = Math.min(v0, w); v1 = Math.max(v1, w); }
      const vc = (v0 + v1) / 2;
      t = Math.max(0.05, Math.min(v1 - v0, 1.5));
      a = [u[0] * s0 + v[0] * vc, u[1] * s0 + v[1] * vc];
      b = [u[0] * s1 + v[0] * vc, u[1] * s1 + v[1] * vc];
    } else {
      a = [r.c[0] - (r.u[0] * r.len) / 2, r.c[1] - (r.u[1] * r.len) / 2];
      b = [r.c[0] + (r.u[0] * r.len) / 2, r.c[1] + (r.u[1] * r.len) / 2];
    }
    // The footprint runs to the outer corners; the centre line stops half a thickness short (walls are drawn with squared-off ends).
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L > t * 1.5) {
      const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
      a = [a[0] + (ux * t) / 2, a[1] + (uy * t) / 2]; b = [b[0] - (ux * t) / 2, b[1] - (uy * t) / 2];
    }
    // A wall modelled through several storeys (common in Revit: one outside wall the height of the house)
    // is a wall on each floor it reaches at least 1.8 m into, as each floor has its own walls here.
    for (let k = si; k < storeys.length; k++) {
      const lo = k === si ? Math.max(z0, st.elevation) : storeys[k].elevation;
      if (k > si && z1 < lo + 1.8) break;
      const hi = Math.min(z1, storeys[k + 1]?.elevation ?? Infinity);
      perStorey[k].walls.push({ id, a: [...a], b: [...b], t, ext: external.get(id) });
      perStorey[k].heights.push(hi - lo);
    }
  }

  // Doors and windows: the hole they fill (or their own shape), placed on the wall they sit in.
  for (const id of m.all('IFCDOOR', 'IFCWINDOW', 'IFCDOORSTANDARDCASE', 'IFCWINDOWSTANDARDCASE')) {
    const en = E(id);
    const isDoor = en.type.startsWith('IFCDOOR');
    let g = fills.has(id) ? m.productGeometry(fills.get(id)) : null;
    if (!g?.pts.length) g = m.productGeometry(id);
    if (!g.pts.length) { skipped++; continue; }
    const [z0, z1] = zRange(g.pts);
    const si = storeyOf(id, z0);
    const cx = g.pts.reduce((s, p) => s + p[0], 0) / g.pts.length, cy = g.pts.reduce((s, p) => s + p[1], 0) / g.pts.length;
    let best = null;
    for (const w of perStorey[si].walls) {
      const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], L = Math.hypot(dx, dy);
      const s = ((cx - w.a[0]) * dx + (cy - w.a[1]) * dy) / L;
      const off = Math.abs((cx - w.a[0]) * dy - (cy - w.a[1]) * dx) / L;
      if (s < -w.t || s > L + w.t || off > w.t / 2 + 0.4) continue;
      if (!best || off < best.off) best = { w, off, s, L, ux: dx / L, uy: dy / L };
    }
    if (!best) { skipped++; continue; }
    // Width: the stated width, else the extent of the shape along the wall.
    const proj = g.pts.map((p) => (p[0] - best.w.a[0]) * best.ux + (p[1] - best.w.a[1]) * best.uy);
    const s0 = Math.min(...proj), s1 = Math.max(...proj);
    const stated = typeof en.args[9] === 'number' ? en.args[9] * m.L : 0;
    const width = stated > 0.2 && stated < (s1 - s0) * 1.6 + 0.1 ? stated : s1 - s0;
    const mid = (s0 + s1) / 2;
    const statedH = typeof en.args[8] === 'number' ? en.args[8] * m.L : 0;
    const elev = storeys[si].elevation;
    const bottom = Math.max(0, z0 - elev), height = statedH > 0.3 ? statedH : z1 - z0;
    const op = String(en.args[11]?.e || en.args[10]?.e || '') + ' ' + str(en.args[2]) + ' ' + str(en.args[4]) + ' ' + (typeText.get(id) || '');
    const style = !isDoor ? null : /SLIDING/i.test(op) || /slid/i.test(op) ? 'sliding' : /DOUBLE/i.test(op) ? 'double' : null;
    perStorey[si].openings.push({ wall: best.w, type: isDoor ? 'door' : 'window', s: mid, width, bottom, height, style });
  }

  // Rooms (names), stairs and columns.
  for (const id of m.all('IFCSPACE')) {
    const en = E(id);
    const name = str(en.args[7]) || str(en.args[2]);
    const g = m.productGeometry(id);
    if (!name || !g.pts.length) continue;
    const [z0] = zRange(g.pts);
    const si = storeyOf(id, z0);
    const flat = g.pts.filter((p) => p[2] <= z0 + 0.01).map((p) => [p[0], p[1]]);
    const c = flat.reduce((s, p) => [s[0] + p[0] / flat.length, s[1] + p[1] / flat.length], [0, 0]);
    perStorey[si].rooms.push({ name, at: c, pts: flat });
  }
  for (const id of m.all('IFCSTAIR', 'IFCSTAIRFLIGHT', 'IFCCOLUMN')) {
    const en = E(id);
    if (en.type === 'IFCSTAIRFLIGHT' && storeyIndex.has(parent.get(id)) === false && m.e.get(parent.get(id))?.type === 'IFCSTAIR') continue; // part of a stair
    const g = geom(id);
    if (g.pts.length < 3) continue;
    const [z0] = zRange(g.pts);
    const si = storeyOf(id, z0);
    const r = minRect(g.pts.map((p) => [p[0], p[1]]));
    if (!r || r.len < 0.1) continue;
    let u = r.u;
    if (en.type !== 'IFCCOLUMN') {
      // Stairs go up towards the back: point u at the higher end.
      let sz = 0;
      for (const p of g.pts) sz += ((p[0] - r.c[0]) * u[0] + (p[1] - r.c[1]) * u[1]) * (p[2] - z0);
      if (sz < 0) u = [-u[0], -u[1]];
    }
    perStorey[si].items.push({ type: en.type === 'IFCCOLUMN' ? 'column' : 'stairs', c: r.c, u, len: r.len, wid: Math.max(r.wid, 0.1) });
  }

  // Square to the page: buildings placed at their real angle on the site are turned so that most walls run
  // across and up the page (drawing, snapping and dimensions all work best that way). North goes with them.
  const tn = E(m.all('IFCGEOMETRICREPRESENTATIONCONTEXT').find((id) => E(id).args[5]?.ref != null))?.args[5];
  const tnd = tn ? E(tn.ref)?.args[0] : null;
  const north0 = Array.isArray(tnd) && tnd.length >= 2 ? Math.atan2(-tnd[0], tnd[1]) : 0; // north, anticlockwise from +y
  let C = 0, S = 0;
  for (const s of perStorey) for (const w of s.walls) {
    const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], L = Math.hypot(dx, dy), a = 4 * Math.atan2(dy, dx);
    C += L * Math.cos(a); S += L * Math.sin(a);
  }
  const turn = Math.abs(C) + Math.abs(S) > 1e-9 ? -Math.atan2(S, C) / 4 : 0; // anticlockwise
  if (Math.abs(turn) > 0.002) {
    const c = Math.cos(turn), s = Math.sin(turn);
    const R = (p) => { const x = p[0] * c - p[1] * s, y = p[0] * s + p[1] * c; p[0] = x; p[1] = y; };
    for (const st of perStorey) {
      for (const w of st.walls) { R(w.a); R(w.b); }
      for (const it of st.items) { it.c = [...it.c]; it.u = [...it.u]; R(it.c); R(it.u); }
      for (const rm of st.rooms) { rm.at = [...rm.at]; R(rm.at); rm.pts = rm.pts.map((p) => { const q = [...p]; R(q); return q; }); }
    }
  }
  const north = Math.round(((((-(north0 + turn) * 180) / Math.PI) % 360) + 360) % 360 * 10) / 10; // clockwise from up

  // Everything on one page: x east → right, y north → up, a few metres round it.
  const allPts = perStorey.flatMap((s) => [...s.walls.flatMap((w) => [w.a, w.b]), ...s.items.map((i) => i.c)]);
  if (!allPts.length) throw new Error('No walls found in this IFC file');
  const xs = allPts.map((p) => p[0]), ys = allPts.map((p) => p[1]);
  const M = 4;
  const x0 = Math.min(...xs) - M, x1 = Math.max(...xs) + M, y0 = Math.min(...ys) - M, y1 = Math.max(...ys) + M;
  const page = { w: Math.ceil(x1 - x0), h: Math.ceil(y1 - y0) };
  const ppm = ppmFor(page.w, page.h);
  const P = ([x, y]) => [(x - x0) * ppm, (y1 - y) * ppm];
  const W = Math.round(page.w * ppm), H = Math.round(page.h * ppm);

  const defaults = { wallHeight: 2.7, doorHeight: 2.1, sillHeight: 0.9, windowTop: 2.1 };
  const median = (v) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
  const sts = perStorey.map((s) => median(s.heights));
  const settings = { ...defaults, wallHeight: +(sts[0] > 1.8 && sts[0] < 8 ? sts[0] : defaults.wallHeight).toFixed(2) };
  const doorHs = perStorey.flatMap((s) => s.openings.filter((o) => o.type === 'door').map((o) => o.height));
  const winBs = perStorey.flatMap((s) => s.openings.filter((o) => o.type === 'window').map((o) => o.bottom));
  const winTs = perStorey.flatMap((s) => s.openings.filter((o) => o.type === 'window').map((o) => o.bottom + o.height));
  if (north) settings.sun = { north };
  if (doorHs.length) settings.doorHeight = +median(doorHs).toFixed(2);
  if (winBs.length) { settings.sillHeight = +median(winBs).toFixed(2); settings.windowTop = +median(winTs).toFixed(2); }
  const r2 = (v) => Math.round(v * 100) / 100;

  const counts = { storeys: storeys.length, walls: 0, doors: 0, windows: 0, rooms: 0, stairs: 0, skipped };
  const roomNames = [];
  const levels = perStorey.map((s, k) => {
    const idOf = new Map();
    let walls = healJoints(s.walls.map((w) => {
      const [ax, ay] = P(w.a), [bx, by] = P(w.b);
      const nw = { id: newId('w'), x1: ax, y1: ay, x2: bx, y2: by, thickness: w.t * ppm, extendEnds: true, ...(w.ext != null ? { kind: w.ext ? 'exterior' : 'interior' } : {}) };
      idOf.set(w, nw.id);
      return nw;
    })).map((w) => ({ ...w, x1: r2(w.x1), y1: r2(w.y1), x2: r2(w.x2), y2: r2(w.y2) }));
    const openings = [];
    // Cut the doors and windows in, the widest first (they need the most room).
    for (const o of [...s.openings].sort((a, b) => b.width - a.width)) {
      const wid = idOf.get(o.wall);
      // The wall may have been cut already: find the piece the opening's centre is on.
      const [px, py] = P([o.wall.a[0] + (o.wall.b[0] - o.wall.a[0]) * (o.s / Math.hypot(o.wall.b[0] - o.wall.a[0], o.wall.b[1] - o.wall.a[1])), o.wall.a[1] + (o.wall.b[1] - o.wall.a[1]) * (o.s / Math.hypot(o.wall.b[0] - o.wall.a[0], o.wall.b[1] - o.wall.a[1]))]);
      const piece = walls.find((w) => w.id === wid) || walls.find((w) => w.fromId === wid && onSeg(w, px, py));
      if (!piece) continue;
      const r = cutOpening(walls, piece.id, px, py, o.width * ppm, o.type);
      if (!r) continue;
      walls = r.walls.map((w) => (w.id !== piece.id && !walls.some((x) => x.id === w.id) ? { ...w, fromId: piece.fromId || wid } : w));
      const op = { ...r.opening };
      if (o.type === 'door') {
        if (Math.abs(o.height - settings.doorHeight) > 0.02) op.height = r2(o.height);
        if (o.style) op.style = o.style;
        counts.doors++;
      } else {
        const top = o.bottom + o.height;
        if (o.bottom < 0.05) op.style = 'french';
        else if (Math.abs(o.bottom - settings.sillHeight) > 0.02) op.sill = r2(o.bottom);
        if (Math.abs(top - settings.windowTop) > 0.02) op.top = r2(top);
        counts.windows++;
      }
      openings.push(op);
    }
    walls = walls.map(({ fromId, ...w }) => { void fromId; return w; });
    // Walls the file did not say are inside or outside: from which side the outside is on.
    if (walls.some((w) => !w.kind)) {
      try {
        const rooms = computeRooms(walls, openings, W, H, { minArea: Math.round(ppm * ppm * 0.8) });
        walls = classifyWalls(walls, rooms.labels, W, H);
      } catch { walls = walls.map((w) => ({ kind: 'exterior', ...w })); }
    }
    const items = s.items.map((it) => {
      const [cx, cy] = P(it.c);
      // Plan y points down; an item's back is its local −y, so a direction u (towards the back) gives the rotation.
      const ang = Math.round((Math.atan2(it.u[0], it.u[1]) * 180) / Math.PI); // u = (sin a, −cos a) in plan; north-up flips y
      return { id: newId('f'), type: it.type, x: r2(cx), y: r2(cy), w: r2(it.wid * ppm), d: r2(it.len * ppm), rot: ((ang % 360) + 360) % 360 };
    });
    counts.walls += walls.length;
    counts.stairs += items.filter((i) => i.type === 'stairs').length;
    for (const rm of s.rooms) {
      // A point inside the room: its centre, or the middle of the room's widest part through it.
      let at = rm.at;
      if (rm.pts.length >= 3 && !inside(rm.pts, at)) at = interiorPoint(rm.pts) || at;
      const [x, y] = P(at);
      roomNames.push({ level: k, x: r2(x), y: r2(y), name: rm.name });
      counts.rooms++;
    }
    const lvH = sts[k];
    return { name: storeys[k].name, walls, openings, items, ...(lvH > 1.8 && lvH < 8 && Math.abs(lvH - settings.wallHeight) > 0.02 ? { wallHeight: r2(lvH) } : {}) };
  });
  // Leave out floors with nothing on them (foundation and roof levels with only slabs), keeping room names with their floor.
  const keep = levels.map((l, k) => l.walls.length > 0 || l.items.length > 0 || roomNames.some((r) => r.level === k));
  if (keep.some(Boolean) && !keep.every(Boolean)) {
    const to = []; let n = 0;
    keep.forEach((kp, k) => { to[k] = kp ? n++ : -1; });
    levels.splice(0, levels.length, ...levels.filter((_, k) => keep[k]));
    roomNames.splice(0, roomNames.length, ...roomNames.filter((r) => keep[r.level]).map((r) => ({ ...r, level: to[r.level] })));
  }
  counts.storeys = levels.length;
  const project = E(m.all('IFCPROJECT')[0]);
  const building = E(m.all('IFCBUILDING')[0]);
  const name = str(building?.args[2]) || str(project?.args[2]) || str(project?.args[7]) || 'IFC model';
  return { name, page, ppm, levels, roomNames, settings, counts };
}

function onSeg(w, x, y) {
  const dx = w.x2 - w.x1, dy = w.y2 - w.y1, L2 = dx * dx + dy * dy || 1;
  const t = ((x - w.x1) * dx + (y - w.y1) * dy) / L2;
  const d = Math.abs((x - w.x1) * dy - (y - w.y1) * dx) / Math.sqrt(L2);
  return t >= 0 && t <= 1 && d <= w.thickness;
}

function inside(poly, [x, y]) {
  // The points of an extruded footprint come in order; a hull would do for most rooms, the ring for L shapes.
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function interiorPoint(poly) {
  const ys = poly.map((p) => p[1]);
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  let best = null;
  for (let k = 1; k < 10; k++) {
    const y = y0 + ((y1 - y0) * k) / 10;
    const xs = [];
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y)) xs.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) if (!best || xs[i + 1] - xs[i] > best.w) best = { w: xs[i + 1] - xs[i], p: [(xs[i] + xs[i + 1]) / 2, y] };
  }
  return best?.p || null;
}
