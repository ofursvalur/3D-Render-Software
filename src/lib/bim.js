// The project as a building model in metres: storeys with walls (and the doors and windows in them),
// spaces (rooms with exact outlines), floor slabs, furniture, stairs and the roof. Used for IFC export.
//
// Coordinates: x east, y north, z up, in metres. Plan pixels map as x = (px − ox) / ppm, y = (oy − py) / ppm,
// with (ox, oy) the plan's lower-left corner of everything drawn, so the model sits near the origin.

import { bandOutline, pathSurface } from './paths.js';
import { doorSwing } from './geometry.js';
import { SLAB, levelWallHeight, levelElevations } from './levels.js';
import { userModel, modelName, modelHeight } from './usermodels.js';
import { stairLayout, stairOptions } from './stairs.js';
import { openingHeights, openingStyle, openingName } from './openings.js';
import { FURNITURE, balconyRails, stairRails, arrivesInside, parkingSpaces } from './furniture.js';
import { floorFinish, WALL_PAINTS, facadeFinish } from './finishes.js';
import { buildingOutline, ringArea, ringLength } from './outline.js';
import { buildingRoofs, roofFaces, roofTrim } from './roof.js';

/** What each furniture type is in a building model, and how tall it is (metres). */
export const ITEM_CLASS = {
  bed:      { ifc: 'IfcFurniture', type: 'BED', h: 0.55 },
  single:   { ifc: 'IfcFurniture', type: 'BED', h: 0.55 },
  sofa:     { ifc: 'IfcFurniture', type: 'SOFA', h: 0.85 },
  table:    { ifc: 'IfcFurniture', type: 'TABLE', h: 0.75 },
  desk:     { ifc: 'IfcFurniture', type: 'DESK', h: 0.75 },
  wardrobe: { ifc: 'IfcFurniture', type: 'USERDEFINED', h: 2.1 },
  counter:  { ifc: 'IfcFurniture', type: 'USERDEFINED', h: 0.9 },
  fridge:   { ifc: 'IfcElectricAppliance', type: 'FRIDGE_FREEZER', h: 1.8 },
  bathtub:  { ifc: 'IfcSanitaryTerminal', type: 'BATH', h: 0.55 },
  shower:   { ifc: 'IfcSanitaryTerminal', type: 'SHOWER', h: 0.1 },
  toilet:   { ifc: 'IfcSanitaryTerminal', type: 'TOILETPAN', h: 0.8 },
  sink:     { ifc: 'IfcSanitaryTerminal', type: 'WASHHANDBASIN', h: 0.85 },
  stairs:   { ifc: 'IfcStair', type: 'STRAIGHT_RUN_STAIR' },
  landing:  { ifc: 'IfcSlab', type: 'FLOOR' },   // balcony or gallery (upper floors), terrace (ground floor)
  column:   { ifc: 'IfcColumn', type: 'COLUMN' },
  lift:     { ifc: 'IfcTransportElement', type: 'ELEVATOR' },
  // Outside. Cars and people are only for pictures and are left out of the model.
  tree:     { ifc: 'IfcGeographicElement', type: 'USERDEFINED' },
  conifer:  { ifc: 'IfcGeographicElement', type: 'USERDEFINED' },
  shrub:    { ifc: 'IfcGeographicElement', type: 'USERDEFINED', h: 0.9 },
  hedge:    { ifc: 'IfcGeographicElement', type: 'USERDEFINED', h: 1.3 },
  paving:   { ifc: 'IfcSlab', type: 'USERDEFINED', h: 0.03 },
  path:     { ifc: 'IfcSlab', type: 'USERDEFINED', h: 0.05 },
  parking:  { ifc: 'IfcSlab', type: 'USERDEFINED', h: 0.03 },
  note: null,
  dim: null,
  spot: null, // spot heights shape the ground; they are not objects
  bench:    { ifc: 'IfcFurniture', type: 'USERDEFINED', h: 0.8 },
  lamp:     { ifc: 'IfcLightFixture', type: 'POINTSOURCE', h: 4.0 },
  car:      null,
  person:   null,
  model:    { ifc: 'IfcFurniture', type: 'USERDEFINED', h: 1 }, // your own GLB model: its outline, as tall as it is
};

/**
 * Collinear wall pieces joined by doors and windows become one wall with openings in it, as in a building model.
 * Pieces count as joined when they run the same way and meet end to end, allowing for the small offsets
 * that walls found on a scan have (up to 40% of the wall's thickness).
 * Returns [{ walls: [...], openings: [...] }] in plan px; walls without openings come out one per group.
 */
export function wallRuns(walls, openings) {
  const parent = new Map();
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const union = (a, b) => { parent.set(find(a), find(b)); };
  const all = [...walls, ...openings];
  for (const s of all) parent.set(s.id, s.id);
  const dirOf = (s) => { const L = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) || 1; return [(s.x2 - s.x1) / L, (s.y2 - s.y1) / L]; };
  for (const o of openings) {
    const [ux, uy] = dirOf(o);
    const tol = Math.max(2, 0.4 * o.thickness);
    for (const s of all) {
      if (s === o) continue;
      const [vx, vy] = dirOf(s);
      if (Math.abs(ux * vy - uy * vx) > 0.05) continue; // not parallel
      // Some end of s close to some end of o, and s lying beyond o (not overlapping it).
      let joined = false;
      for (const [px, py, out] of [[o.x1, o.y1, -1], [o.x2, o.y2, 1]]) {
        for (const [ax, ay, bx, by] of [[s.x1, s.y1, s.x2, s.y2], [s.x2, s.y2, s.x1, s.y1]]) {
          if (Math.hypot(ax - px, ay - py) > tol) continue;
          if (((bx - ax) * ux + (by - ay) * uy) * out > 0) joined = true;
        }
      }
      if (joined) union(o.id, s.id);
    }
  }
  const groups = new Map();
  for (const w of walls) { const g = groups.get(find(w.id)) || { walls: [], openings: [] }; g.walls.push(w); groups.set(find(w.id), g); }
  for (const o of openings) { const g = groups.get(find(o.id)) || { walls: [], openings: [] }; g.openings.push(o); groups.set(find(o.id), g); }
  return [...groups.values()];
}

/**
 * Build the model.
 * project: { name, levels: [{ id, name, walls, openings, items }], rooms: [{ rooms: [{ id, outline, holes, label }] }] per level,
 *   roomInfo: [{ [roomId]: { name, floor, wall } }] per level, settings, ppm, width, height }
 */
export function buildModel(project) {
  const { levels, settings, ppm, width, height } = project;
  const S = 1 / ppm;
  // Origin: the lower-left corner of everything drawn.
  let ox = Infinity, oy = -Infinity;
  for (const l of levels) for (const s of [...l.walls, ...l.openings]) {
    ox = Math.min(ox, s.x1, s.x2); oy = Math.max(oy, s.y1, s.y2);
  }
  if (!Number.isFinite(ox)) { ox = 0; oy = height || 0; }
  const P = (x, y) => [(x - ox) * S, (oy - y) * S];
  const elevations = levelElevations(levels, settings);

  const storeys = levels.map((lv, k) => {
    // This floor's wall height (floors can have their own) and floor-to-floor height.
    const H = levelWallHeight(lv, settings), SH = H + SLAB;
    const walls = [];
    for (const run of wallRuns(lv.walls, lv.openings)) walls.push(...runToWalls(run, P, S, { ...settings, wallHeight: H }));
    for (const w of walls) if (w.external) w.finish = facadeFinish(w.facade || settings.facade).name;

    // Rooms with their outlines.
    const info = project.roomInfo?.[k] || {};
    const spaces = [];
    for (const r of project.rooms?.[k]?.rooms || []) {
      if (!r.outline) continue;
      const outer = r.outline.map(([x, y]) => P(x, y));
      const holes = (r.holes || []).map((h) => h.map(([x, y]) => P(x, y)));
      const area = Math.abs(ringArea(outer)) - holes.reduce((s, h) => s + Math.abs(ringArea(h)), 0);
      const i = info[r.id] || {};
      const fl = floorFinish(i.floor);
      spaces.push({
        id: `L${k}:${r.id}`, number: `${k}.${String(r.id).padStart(2, '0')}`, name: i.name || `Room ${r.id}`,
        outer, holes, area, perimeter: ringLength(outer), height: H,
        floor: fl?.name || null, wall: i.wall ? (WALL_PAINTS.find((p) => p.color === i.wall)?.name || i.wall) : null,
      });
    }

    // The floor slab under this storey: the building's outline, with holes where stairs come up from below.
    const outline = width && height ? buildingOutline(lv.walls, lv.openings, width, height) : [];
    const slab = outline.length ? {
      polygons: outline.map((p) => ({ outer: p.outer.map(([x, y]) => P(x, y)), holes: p.holes.map((h) => h.map(([x, y]) => P(x, y))) })),
      voids: k > 0 ? (levels[k - 1].items || []).filter((it) => it.type === 'stairs').map((st) => itemCorners(st).map(([x, y]) => P(x, y))) : [],
      thickness: SLAB,
    } : null;

    const top = k === levels.length - 1;
    const items = (lv.items || []).filter((it) => ITEM_CLASS[it.type] !== null).map((it) => {
      const c = ITEM_CLASS[it.type] || { ifc: 'IfcFurniture', type: 'NOTDEFINED', h: 0.8 };
      const [x, y] = P(it.x, it.y);
      const a = ((it.rot || 0) * Math.PI) / 180;
      // Heights: stairs one storey; columns floor to floor (to the roof on the top floor); balconies a slab at floor level.
      let h = c.h, z0 = 0, name = FURNITURE[it.type]?.name || it.type;
      if (it.type === 'stairs') h = SH;
      if (it.type === 'column') h = top ? H : SH;
      if (it.type === 'lift') h = SH; // floor to floor: the stretch of shaft at this stop
      if (it.type === 'parking') name = `Parking, ${parkingSpaces(it, it.w * S)} spaces`;
      // Trees: about 1.4 times as tall as the crown is wide (conifers 2.5 times), as in 3D.
      if (it.type === 'tree') h = Math.max(3, Math.min(it.w, it.d) * S * 1.4);
      if (it.type === 'conifer') h = Math.min(it.w, it.d) * S * 2.5;
      let outline = null, stair = null, predefined = c.type;
      if (it.type === 'stairs') {
        // The flights and landings, in the item's IFC frame (y towards the back, so plan y is turned over).
        const o = stairOptions(it, 1), lay = stairLayout(it.w * S, it.d * S, SH, o, 0.18);
        stair = {
          style: o.style,
          flights: lay.flights.map((f) => ({ x: f.x, y: -f.y, ux: f.ux, uy: -f.uy, width: f.width, length: f.length, z0: f.z0, risers: f.risers, rise: f.rise, run: f.run })),
          landings: lay.landings.map((l) => ({ x0: l.x0, x1: l.x1, y0: -l.y1, y1: -l.y0, z: l.z })),
        };
        predefined = o.shape === 'L' ? 'QUARTER_TURN_STAIR' : o.shape === 'U' ? 'HALF_TURN_STAIR' : 'STRAIGHT_RUN_STAIR';
      }
      if (it.type === 'model') {
        name = modelName(it);
        h = modelHeight(it, ppm);
        // Outline from above in the item's frame (IFC: y towards the back).
        const m = userModel(it.model);
        if (m?.hull?.length >= 3) outline = m.hull.map(([u, v]) => [u * it.w * S, -v * it.d * S]);
      }
      if (it.type === 'path') {
        // The band along its points, in the item's IFC frame (y turned over).
        const sf = pathSurface(it.surface);
        name = `${sf.name} path`;
        outline = bandOutline((it.pts || []).map(([u, v]) => [u * S, -v * S]), (it.pw || 0) * S);
        if (outline.length < 3) outline = null;
      }
      if (it.type === 'landing') { if (k > 0) { h = SLAB; z0 = -SLAB; name = 'Balcony'; } else { h = 0.15; name = 'Terrace'; } }
      return {
        id: it.id, kind: it.type, name, surface: it.surface, ifc: c.ifc, predefined, site: !!FURNITURE[it.type]?.site && k === 0,
        x, y, w: it.w * S, d: it.d * S, h, z0,
        dir: [Math.cos(a), -Math.sin(a)], // the item's width axis; its back is 90° anticlockwise from it
        ...(it.type === 'column' ? { finish: facadeFinish(it.facade || 'boards-dark').name } : {}),
        ...(outline ? { outline } : {}),
        ...(stair ? { stair } : {}),
      };
    });

    // Railings: round balconies on upper floors, and round stair openings inside.
    const railings = [];
    if (k > 0) {
      const stairsBelow = (levels[k - 1].items || []).filter((x) => x.type === 'stairs');
      const balconies = (lv.items || []).filter((x) => x.type === 'landing');
      const labels = project.rooms?.[k]?.labels;
      const segs = [
        ...balconies.flatMap((b) => balconyRails(b, lv.walls, balconies, stairsBelow, ppm)),
        ...stairsBelow.filter((st) => arrivesInside(st, labels, width, height)).flatMap((st) => stairRails(st, lv.walls, ppm)),
      ];
      segs.forEach((e, i) => railings.push({ id: `R${i}`, a: P(e.x1, e.y1), b: P(e.x2, e.y2), h: 1.0 }));
    }

    // Storeys are known by their position (floor ids change between sessions), so exports keep the same ids.
    return { id: `L${k}`, name: lv.name, index: k, elevation: elevations[k], height: SH, wallHeight: H, walls, spaces, slab, items, railings };
  });

  // Roofs: one for each separate building, on its own top storey.
  const roofs = [];
  const base = { kind: settings.roof || 'none', pitch: settings.roofPitch, overhang: settings.roofOverhang, edge: settings.roofEdge };
  for (const { level, rp } of levels.length ? buildingRoofs(levels, ppm, base) : []) {
    const H = levelWallHeight(levels[level], settings);
    // Scene coordinates (x, y up from the wall tops, z) → model coordinates relative to the roof's storey.
    const M = ([x, y, z]) => [x - ox * S, oy * S - z, H + y];
    // Edge trim as vertical faces: a fascia hangs down from its edge, a parapet stands on it.
    const trim = roofTrim(rp, settings.roofEdge);
    const face = (p, down) => {
      const dy = down ? -p.h : p.h;
      return { pts: [M(p.a), M(p.b), M([p.b[0], p.b[1] + dy, p.b[2]]), M([p.a[0], p.a[1] + dy, p.a[2]])], t: p.t, n: [p.n[0], -p.n[1], 0] };
    };
    const fascia = trim.fascia.map((p) => face(p, true)), parapets = trim.parapet.map((p) => face(p, false));
    if (rp.kind === 'flat') {
      roofs.push({ kind: 'flat', storey: level, boxes: rp.rects.map(([x0, z0, x1, z1]) => ({ x0: x0 - ox * S, x1: x1 - ox * S, y0: oy * S - z1, y1: oy * S - z0, z: H, t: 0.22 })), fascia, parapets });
    } else {
      const f = roofFaces(rp);
      roofs.push({ kind: rp.kind, storey: level, tiles: f.tiles.map((fc) => fc.map(M)), gables: f.gables.map((fc) => fc.map(M)), t: 0.15, fascia, parapets });
    }
  }

  return { name: project.name || 'Plan3D project', storeys, roofs, origin: { ox, oy, ppm } };
}

/** The four corners of an item's footprint, in plan px. */
function itemCorners(it) {
  const a = ((it.rot || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
    const lx = (u * it.w) / 2, ly = (v * it.d) / 2;
    return [it.x + lx * c - ly * s, it.y + lx * s + ly * c];
  });
}

/** One run of wall pieces and openings → model walls (one, with its openings; or each piece on its own). */
function runToWalls(run, P, S, settings) {
  const H = settings.wallHeight;
  const seg = (s) => { const a = P(s.x1, s.y1), b = P(s.x2, s.y2); return { s, a, b, t: s.thickness * S }; };
  const external = run.walls.some((w) => w.kind === 'exterior');
  if (!run.openings.length) {
    return run.walls.map((w) => {
      const { a, b, t } = seg(w);
      const ext = w.extendEnds ? t / 2 : 0;
      return wallFrom(w.id, a, b, t, ext, ext, H, w.kind === 'exterior', [], w.facade);
    });
  }
  // A straight run: measure everything along the direction of its first opening.
  const parts = [...run.openings.map(seg), ...run.walls.map(seg)];
  const o0 = parts[0];
  const L0 = Math.hypot(o0.b[0] - o0.a[0], o0.b[1] - o0.a[1]) || 1;
  const u = [(o0.b[0] - o0.a[0]) / L0, (o0.b[1] - o0.a[1]) / L0], n = [-u[1], u[0]];
  const p0 = o0.a;
  const along = (p) => (p[0] - p0[0]) * u[0] + (p[1] - p0[1]) * u[1];
  const across = (p) => (p[0] - p0[0]) * n[0] + (p[1] - p0[1]) * n[1];
  // The run's two ends, and whether the wall piece ending there reaches on past it (to make a corner).
  const ends = [];
  let off = 0, T = 0;
  for (const p of parts) {
    const ext = p.s.extendEnds && run.walls.includes(p.s) ? p.t / 2 : 0;
    for (const q of [p.a, p.b]) { ends.push({ t: along(q), ext }); off += across(q) / (parts.length * 2); }
    T = Math.max(T, p.t);
  }
  const tmin = Math.min(...ends.map((e) => e.t)), tmax = Math.max(...ends.map((e) => e.t));
  const extMin = Math.max(...ends.filter((e) => e.t - tmin < 1e-3).map((e) => e.ext));
  const extMax = Math.max(...ends.filter((e) => tmax - e.t < 1e-3).map((e) => e.ext));
  const at = (t) => [p0[0] + u[0] * t + n[0] * off, p0[1] + u[1] * t + n[1] * off];
  const start = tmin - extMin;
  const a = at(start), b = at(tmax + extMax);
  const openings = run.openings.map((o) => {
    const { a: oa, b: ob } = seg(o);
    const t1 = along(oa), t2 = along(ob);
    const isDoor = o.type === 'door';
    const { z0, z1 } = openingHeights(o, settings, H);
    const res = { id: o.id, kind: isDoor ? 'door' : 'window', style: openingStyle(o), name: openingName(o), at: (t1 + t2) / 2 - start, width: Math.abs(t2 - t1), z0, z1 };
    if (isDoor) {
      // Hinge side and swing in the wall's own frame (x along it, y to its left).
      const sw = doorSwing(o);
      const hinge = P(sw.hinge[0], sw.hinge[1]);
      const toward = [sw.nx, -sw.ny];
      res.hingeAtEnd = along(hinge) > (t1 + t2) / 2;
      res.swingLeft = toward[0] * n[0] + toward[1] * n[1] > 0;
    }
    return res;
  });
  return [wallFrom(run.walls[0]?.id || run.openings[0].id, a, b, T, 0, 0, H, external, openings, run.walls.find((w) => w.kind === 'exterior')?.facade)];
}

function wallFrom(id, a, b, t, extA, extB, H, external, openings, facade) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
  const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  const A = [a[0] - u[0] * extA, a[1] - u[1] * extA], B = [b[0] + u[0] * extB, b[1] + u[1] * extB];
  return { id, a: A, b: B, length: L + extA + extB, thickness: t, height: H, external, facade, openings: openings.map((o) => ({ ...o, at: o.at + extA })) };
}
