import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRooms } from '../src/detection/core.js';
import { balconyRails, arrivesInside } from '../src/lib/furniture.js';
import { outsideSide } from '../src/lib/roomtools.js';
import { roofPlan, roofFaces, roofTrim, outlineEdges, footprint } from '../src/lib/roof.js';
import { roomOutlines } from '../src/lib/outline.js';
import { buildModel } from '../src/lib/bim.js';
import { writeIfc } from '../src/lib/ifc.js';

// 400 x 300 page, 20 px per metre: a 15 x 10 m box (outer walls 0.5 m thick), front wall at y = 250.
const PPM = 20, W = 400, H = 300;
const box = (p = '') => [
  { id: `top${p}`, x1: 50, y1: 50, x2: 350, y2: 50, thickness: 10, extendEnds: true, kind: 'exterior' },
  { id: `bot${p}`, x1: 50, y1: 250, x2: 350, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
  { id: `lft${p}`, x1: 50, y1: 50, x2: 50, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
  { id: `rgt${p}`, x1: 350, y1: 50, x2: 350, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
];
// A gallery in front of the building: two 6 m pieces side by side, 1.5 m deep, against the front wall (outer face y = 255).
const gallery = [
  { id: 'g1', type: 'landing', x: 110, y: 270, w: 120, d: 30, rot: 0 },
  { id: 'g2', type: 'landing', x: 230, y: 270, w: 120, d: 30, rot: 0 },
];
const len = (e) => Math.hypot(e.x2 - e.x1, e.y2 - e.y1);

test('a gallery gets a railing on its open edges only', () => {
  const walls = box();
  const r1 = balconyRails(gallery[0], walls, gallery, [], PPM);
  // Not along the wall (y = 255), not where it meets the other piece (x = 170): the front and the free end.
  assert.ok(!r1.some((e) => e.y1 < 260 && e.y2 < 260), 'no railing against the wall');
  assert.ok(!r1.some((e) => e.x1 > 165 && e.x2 > 165), 'no railing between the two pieces');
  const total = r1.reduce((s, e) => s + len(e), 0);
  assert.ok(Math.abs(total - (120 + 30)) < 3, `front + end: ${total}`);
  // A balcony on its own away from walls: all four sides.
  const free = { id: 'f', type: 'landing', x: 200, y: 150, w: 40, d: 20, rot: 0 };
  assert.ok(Math.abs(balconyRails(free, [], [free], [], PPM).reduce((s, e) => s + len(e), 0) - 120) < 3);
});

test('stairs coming up from below leave a gap in the railing', () => {
  // Outside stairs, 1 m wide, their top (back) at the front edge of the gallery (y = 285).
  const st = { id: 's', type: 'stairs', x: 140, y: 285 + 30, w: 20, d: 60, rot: 0 };
  const r = balconyRails(gallery[0], box(), gallery, [st], PPM);
  const front = r.filter((e) => Math.abs(e.y1 - 285) < 1 && Math.abs(e.y2 - 285) < 1);
  assert.equal(front.length, 2, 'the front railing is split');
  const gap = front.map((e) => [Math.min(e.x1, e.x2), Math.max(e.x1, e.x2)]).sort((a, b) => a[0] - b[0]);
  assert.ok(gap[0][1] <= 131 && gap[1][0] >= 149, `gap ${gap[0][1]}..${gap[1][0]} spans the stairs (130..150)`);
  // Those stairs arrive outside, so the floor above gets no opening railing for them; stairs inside do.
  const rooms = computeRooms(box(), [], W, H, { minArea: 100 });
  assert.equal(arrivesInside(st, rooms.labels, W, H), false);
  assert.equal(arrivesInside({ ...st, y: 150 }, rooms.labels, W, H), true);
});

test('the outside face of an outer wall is found from the rooms beside it', () => {
  const walls = [...box(), { id: 'mid', x1: 200, y1: 50, x2: 200, y2: 250, thickness: 6, kind: 'interior' }];
  const r = computeRooms(walls, [], W, H, { minArea: 100 });
  // Direction +x along the top wall: side +1 is (−uy, ux) = (0, 1), i.e. down into the building.
  assert.equal(outsideSide(walls[0], r.labels, W, H, PPM), -1);
  assert.equal(outsideSide(walls[1], r.labels, W, H, PPM), 1);
  assert.equal(outsideSide(walls[4], r.labels, W, H, PPM), null, 'rooms on both sides');
  assert.equal(outsideSide(walls[0], null, W, H, PPM), 0, 'nothing known: both faces');
});

test('mono-pitch roof, fascia and parapet', () => {
  const walls = box();
  const shed = roofPlan(walls, [], PPM, { kind: 'shed', pitch: 10, overhang: 0.4 });
  const f = roofFaces(shed);
  assert.equal(f.tiles.length, 1);
  assert.equal(f.gables.length, 3, 'two sloping end walls and the high side');
  const ys = f.tiles[0].map((p) => p[1]);
  assert.ok(Math.max(...ys) - Math.min(...ys) > 1.5, 'it slopes across the building');
  assert.equal(roofTrim(shed, 'fascia').fascia.length, 4, 'fascia all round');
  const gable = roofPlan(walls, [], PPM, { kind: 'gable', pitch: 30 });
  assert.equal(roofTrim(gable, 'fascia').fascia.length, 6, 'eaves and verges, not the ridge');
  const flat = roofPlan(walls, [], PPM, { kind: 'flat', overhang: 0 });
  const par = roofTrim(flat, 'parapet').parapet;
  assert.equal(par.length, 4);
  // Every parapet piece points in towards the roof.
  for (const p of par) {
    const mid = [(p.a[0] + p.b[0]) / 2, (p.a[2] + p.b[2]) / 2];
    assert.ok((10 - mid[0]) * p.n[0] + (7.5 - mid[1]) * p.n[1] > 0);
  }
});

test('an L-shaped outline has six edges, and the roof covers a top-floor gallery', () => {
  const L = [
    { x1: 50, y1: 50, x2: 350, y2: 50, thickness: 10, extendEnds: true },
    { x1: 350, y1: 50, x2: 350, y2: 150, thickness: 10, extendEnds: true },
    { x1: 350, y1: 150, x2: 200, y2: 150, thickness: 10, extendEnds: true },
    { x1: 200, y1: 150, x2: 200, y2: 250, thickness: 10, extendEnds: true },
    { x1: 200, y1: 250, x2: 50, y2: 250, thickness: 10, extendEnds: true },
    { x1: 50, y1: 250, x2: 50, y2: 50, thickness: 10, extendEnds: true },
  ];
  assert.equal(outlineEdges(footprint(L, [], 2)).length, 6);
  const plain = roofPlan(box(), [], PPM, { kind: 'flat', overhang: 0 });
  const covered = roofPlan(box(), [], PPM, { kind: 'flat', overhang: 0, cover: gallery });
  const maxZ = (rp) => Math.max(...rp.rects.map((r) => r[3]));
  assert.ok(maxZ(covered) - maxZ(plain) > 1.4, 'the roof reaches over the 1.5 m gallery');
});

test('IFC: columns, a gallery with railings, a parapet and wall finishes', () => {
  const g = box();
  const up = box('1');
  const items0 = [{ id: 'c1', type: 'column', x: 60, y: 282, w: 6, d: 6, rot: 0 }, { id: 's', type: 'stairs', x: 300, y: 315, w: 20, d: 60, rot: 0 }];
  const items1 = [...gallery, { id: 'c2', type: 'column', x: 60, y: 282, w: 6, d: 6, rot: 0, facade: 'metal-dark' }];
  const levels = [{ id: 'a', name: 'Ground floor', walls: g.map((w, i) => (i === 0 ? { ...w, facade: 'brick' } : w)), openings: [], items: items0 }, { id: 'b', name: 'Floor 1', walls: up, openings: [], items: items1 }];
  const rooms = levels.map((l) => { const r = computeRooms(l.walls, [], W, H, { minArea: 100 }); roomOutlines(r.labels, r.rooms, W, H, l.walls); return r; });
  const settings = { wallHeight: 2.6, doorHeight: 2.1, sillHeight: 0.9, windowTop: 2.1, roof: 'flat', roofEdge: 'parapet', roofPitch: 10, roofOverhang: 0.4, facade: 'boards-light' };
  const m = buildModel({ name: 'Gallery house', levels, rooms, settings, ppm: PPM, width: W, height: H });
  const text = writeIfc(m);
  const count = (t) => (text.match(new RegExp(`=${t}\\(`, 'g')) || []).length;
  assert.equal(count('IFCCOLUMN'), 2);
  assert.equal(count('IFCRAILING'), m.storeys[1].railings.length);
  assert.ok(m.storeys[1].railings.length >= 2, 'front (split by the stairs) and ends');
  assert.equal(m.storeys[0].railings.length, 0);
  assert.ok(count('IFCWALL') >= 8 + 4, 'walls plus four parapets');
  assert.match(text, /\.PARAPET\.\)/);
  assert.match(text, /IFCMATERIAL\('Exterior wall, red brick'/);
  assert.match(text, /IFCMATERIAL\('Exterior wall, light horizontal boards'/);
  assert.match(text, /IFCMATERIAL\('Dark ribbed metal'/);
  // The gallery is a slab at floor level: its top at the storey's floor.
  const gal = m.storeys[1].items.find((it) => it.kind === 'landing');
  assert.equal(gal.z0 + gal.h, 0);
  assert.equal(gal.name, 'Balcony');
  const col = m.storeys[1].items.find((it) => it.kind === 'column');
  assert.equal(col.h, 2.6, 'top-floor columns reach the roof');
  assert.equal(m.storeys[0].items.find((it) => it.kind === 'column').h, 2.85, 'lower columns go floor to floor');
});

test('a house and a shed beside it: a roof each, the shed with its own kind; a fence gets none', async () => {
  const { buildingRoofs, wallBuildings } = await import('../src/lib/roof.js');
  // The house (15 × 10 m) and a 3 × 2.5 m shed 2 m to its right; a free-standing fence below.
  const shed = (roof) => [
    { id: 's1', x1: 390, y1: 50, x2: 450, y2: 50, thickness: 4, extendEnds: true, kind: 'exterior', ...(roof ? { roof } : {}) },
    { id: 's2', x1: 450, y1: 50, x2: 450, y2: 100, thickness: 4, extendEnds: true, kind: 'exterior' },
    { id: 's3', x1: 450, y1: 100, x2: 390, y2: 100, thickness: 4, extendEnds: true, kind: 'exterior' },
    { id: 's4', x1: 390, y1: 100, x2: 390, y2: 50, thickness: 4, extendEnds: true, kind: 'exterior' },
  ];
  const fence = { id: 'f', x1: 50, y1: 290, x2: 350, y2: 290, thickness: 2, extendEnds: false, kind: 'exterior' };
  const base = { kind: 'gable', pitch: 30, overhang: 0.4 };

  const b = wallBuildings([...box(), ...shed(), fence], [], PPM);
  assert.equal(b.get('top'), b.get('rgt'), 'the house walls are one building');
  assert.notEqual(b.get('top'), b.get('s1'), 'the shed is another');
  assert.equal(b.get('s1'), b.get('s3'));
  assert.equal(b.has('f'), false, 'a fence is not a building');

  const two = buildingRoofs([{ walls: [...box(), ...shed(), fence], openings: [] }], PPM, base);
  assert.equal(two.length, 2, 'one roof each, none on the fence');
  const widths = two.map((r) => r.rp.wall[2] - r.rp.wall[0]).sort((x, y) => x - y);
  assert.ok(widths[0] < 4 && widths[1] > 14, `each roof spans its own building (${widths})`);

  const own = buildingRoofs([{ walls: [...box(), ...shed({ kind: 'shed', pitch: 8, overhang: 0.2 })], openings: [] }], PPM, base);
  assert.deepEqual(own.map((r) => r.rp.kind).sort(), ['gable', 'shed'], 'the shed has its own mono-pitch roof');
  const none = buildingRoofs([{ walls: [...box(), ...shed({ kind: 'gable', pitch: 30, overhang: 0.3 })], openings: [] }], PPM, { ...base, kind: 'none' });
  assert.equal(none.length, 1, 'only the shed has a roof when the others have none');

  // A two-storey house and a one-storey shed: the house's roof on the upper floor, the shed's on the ground floor.
  const levels = [{ walls: [...box(), ...shed()], openings: [] }, { walls: box('u'), openings: [] }];
  assert.deepEqual(buildingRoofs(levels, PPM, base).map((r) => r.level).sort(), [0, 1]);
});

test('a shed built onto the house: one building until its walls are marked, then a lean-to roof of its own', async () => {
  const { buildingRoofs, wallBuildings } = await import('../src/lib/roof.js');
  // A 3.5 × 5 m shed against the house's right wall (x = 350).
  const shed = (mark) => [
    { id: 'a1', x1: 350, y1: 80, x2: 420, y2: 80, thickness: 6, extendEnds: true, kind: 'exterior' },
    { id: 'a2', x1: 420, y1: 80, x2: 420, y2: 180, thickness: 6, extendEnds: true, kind: 'exterior' },
    { id: 'a3', x1: 420, y1: 180, x2: 350, y2: 180, thickness: 6, extendEnds: true, kind: 'exterior' },
  ].map((w) => (mark ? { ...w, building: 'b1' } : w));
  const base = { kind: 'gable', pitch: 30, overhang: 0.4 };

  const one = wallBuildings([...box(), ...shed(false)], [], PPM);
  assert.equal(one.get('a2'), one.get('top'), 'unmarked: part of the house');
  assert.equal(buildingRoofs([{ walls: [...box(), ...shed(false)], openings: [] }], PPM, base).length, 1);

  const two = wallBuildings([...box(), ...shed(true)], [], PPM);
  assert.notEqual(two.get('a2'), two.get('top'), 'marked: a building of its own');
  assert.equal(two.get('rgt'), two.get('top'), 'the shared wall stays with the house');
  assert.equal(two.get('a1'), two.get('a3'));

  const walls = [...box(), ...shed(true).map((w) => (w.id === 'a2' ? { ...w, roof: { kind: 'shed', pitch: 10, overhang: 0.2 } } : w))];
  const roofs = buildingRoofs([{ walls, openings: [] }], PPM, base);
  assert.equal(roofs.length, 2);
  const house = roofs.find((r) => r.rp.kind === 'gable'), lean = roofs.find((r) => r.rp.kind === 'shed');
  assert.ok(house.rp.wall[2] < 18, `the house roof stops at its own wall (${house.rp.wall})`);
  assert.ok(lean.rp.wall[0] > 17.4 && lean.rp.wall[2] < 21.5, `the shed roof spans the shed only (${lean.rp.wall})`);
  // It rises towards the house: the high edge is on the house side (small x).
  const pts = roofFaces(lean.rp).tiles[0];
  const top = Math.max(...pts.map((p) => p[1]));
  assert.ok(pts.filter((p) => p[1] === top).every((p) => p[0] < 18.5), 'high side against the house');

  // On the other side of a house it leans the other way.
  const left = [
    { id: 'c1', x1: 50, y1: 80, x2: -20, y2: 80, thickness: 6, extendEnds: true, kind: 'exterior', building: 'b2', roof: { kind: 'shed', pitch: 10, overhang: 0.2 } },
    { id: 'c2', x1: -20, y1: 80, x2: -20, y2: 180, thickness: 6, extendEnds: true, kind: 'exterior', building: 'b2' },
    { id: 'c3', x1: -20, y1: 180, x2: 50, y2: 180, thickness: 6, extendEnds: true, kind: 'exterior', building: 'b2' },
  ].map((w) => ({ ...w, x1: w.x1 + 100, x2: w.x2 + 100 }));
  const moved = box().map((w) => ({ ...w, x1: w.x1 + 100, x2: w.x2 + 100 }));
  const r2 = buildingRoofs([{ walls: [...moved, ...left], openings: [] }], PPM, base).find((r) => r.rp.kind === 'shed');
  const p2 = roofFaces(r2.rp).tiles[0], t2 = Math.max(...p2.map((p) => p[1]));
  assert.ok(p2.filter((p) => p[1] === t2).every((p) => p[0] > 7), 'high side against the house on the left too');
});

test('IFC: a lift on two floors is an elevator, floor to floor, in steel', () => {
  const lift = (id) => ({ id, type: 'lift', x: 200, y: 150, w: 32, d: 36, rot: 0 });
  const levels = [{ id: 'a', name: 'Ground floor', walls: box(), openings: [], items: [lift('l0')] }, { id: 'b', name: 'Floor 1', walls: box('1'), openings: [], items: [lift('l1')] }];
  const rooms = levels.map((l) => { const r = computeRooms(l.walls, [], W, H, { minArea: 100 }); roomOutlines(r.labels, r.rooms, W, H, l.walls); return r; });
  const settings = { wallHeight: 2.6, doorHeight: 2.1, sillHeight: 0.9, windowTop: 2.1, roof: 'flat', roofPitch: 10, roofOverhang: 0.4 };
  const m = buildModel({ name: 'Lift house', levels, rooms, settings, ppm: PPM, width: W, height: H });
  const text = writeIfc(m);
  assert.equal((text.match(/=IFCTRANSPORTELEMENT\(/g) || []).length, 2);
  assert.match(text, /IFCTRANSPORTELEMENT\([^\n]*'Lift'[^\n]*\.ELEVATOR\.\)/);
  assert.match(text, /IFCMATERIAL\('Steel'/);
  assert.equal(m.storeys[0].items.find((it) => it.kind === 'lift').h, 2.85, 'floor to floor');
});

test('parking: one space per 2.5 m, or as many as set; in IFC an asphalt slab named with its spaces', async () => {
  const { parkingSpaces } = await import('../src/lib/furniture.js');
  assert.equal(parkingSpaces({}, 12.5), 5);
  assert.equal(parkingSpaces({}, 1), 1);
  assert.equal(parkingSpaces({ spaces: 4 }, 12.5), 4, 'wider spaces');
  const park = { id: 'p1', type: 'parking', x: 200, y: 280, w: 12.5 * PPM, d: 5 * PPM, rot: 0 };
  const levels = [{ id: 'a', name: 'Ground floor', walls: box(), openings: [], items: [park] }];
  const rooms = levels.map((l) => { const r = computeRooms(l.walls, [], W, H, { minArea: 100 }); roomOutlines(r.labels, r.rooms, W, H, l.walls); return r; });
  const m = buildModel({ name: 'Parking', levels, rooms, settings: { wallHeight: 2.6, doorHeight: 2.1, sillHeight: 0.9, windowTop: 2.1, roof: 'none' }, ppm: PPM, width: W, height: H });
  const text = writeIfc(m);
  assert.match(text, /IFCSLAB\([^\n]*'Parking, 5 spaces'/);
  assert.match(text, /IFCMATERIAL\('Asphalt'/);
});
