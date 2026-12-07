import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRooms } from '../src/detection/core.js';
import { cutOpening } from '../src/lib/geometry.js';
import { roomOutlines, buildingOutline, ringArea } from '../src/lib/outline.js';
import { buildModel, wallRuns } from '../src/lib/bim.js';
import { writeIfc, stepString, stepReal, ifcGuid } from '../src/lib/ifc.js';
import { levelsToMetres, levelsFromMetres, roomsToMetres, roomsFromMetres } from '../src/lib/projectfile.js';

// 400x300 page, ppm 20: two rooms split by a wall with a door, a window in the front wall.
const PPM = 20, W = 400, H = 300;
const box = () => [
  { id: 'top', x1: 50, y1: 50, x2: 350, y2: 50, thickness: 10, extendEnds: true, kind: 'exterior' },
  { id: 'bot', x1: 50, y1: 250, x2: 350, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
  { id: 'lft', x1: 50, y1: 50, x2: 50, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
  { id: 'rgt', x1: 350, y1: 50, x2: 350, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
];
function house() {
  let c = cutOpening([...box(), { id: 'mid', x1: 200, y1: 50, x2: 200, y2: 250, thickness: 6, kind: 'interior' }], 'mid', 200, 150, 40, 'door');
  const openings = [c.opening];
  c = cutOpening(c.walls, 'top', 120, 50, 30, 'window');
  openings.push(c.opening);
  return { walls: c.walls, openings };
}
const rooms = (walls, openings) => {
  const r = computeRooms(walls, openings, W, H, { minArea: 100 });
  roomOutlines(r.labels, r.rooms, W, H, [...walls, ...openings]);
  return r;
};
const SETTINGS = { wallHeight: 2.6, doorHeight: 2.1, sillHeight: 0.9, windowTop: 2.1, roof: 'none', roofPitch: 30, roofOverhang: 0.4 };

test('room outlines lie on the wall faces, so areas are exact', () => {
  const { walls, openings } = house();
  const r = rooms(walls, openings);
  assert.equal(r.rooms.length, 2);
  for (const room of r.rooms) {
    // Inside faces: x 55..197 (left) or 203..345 (right), y 55..245.
    assert.equal(room.outline.length, 4, 'a rectangle');
    assert.ok(Math.abs(room.areaPx - 142 * 190) < 1e-6, `area ${room.areaPx}`);
    assert.ok(room.pixels < room.areaPx, 'the pixel count came out smaller');
  }
});

test('a diagonal wall and a free-standing column give exact outlines too', () => {
  const walls = [...box(), { id: 'dg', x1: 200, y1: 55, x2: 345, y2: 200, thickness: 6 }, { id: 'col', x1: 100, y1: 150, x2: 110, y2: 150, thickness: 10 }];
  const r = rooms(walls, []);
  const big = [...r.rooms].sort((a, b) => b.areaPx - a.areaPx)[0];
  assert.equal(big.holes.length, 1, 'the column is a hole in the room');
  assert.ok(Math.abs(Math.abs(ringArea(big.holes[0])) - 10 * 10) < 0.5, 'the hole is the column, 10 x 10 px');
  // The triangle cut off by the diagonal wall: its outline runs along the wall face, 3 px off the centre line.
  const tri = r.rooms.find((x) => x.outline.length === 3);
  assert.ok(tri, 'a three-cornered room');
  const exact = ((345 - 200 - 3 * Math.SQRT2) ** 2) / 2;
  assert.ok(Math.abs(tri.areaPx - exact) / exact < 0.01, `triangle ${tri.areaPx} vs ${exact}`);
});

test('the building outline runs round the outer faces of the outer walls', () => {
  const { walls, openings } = house();
  const o = buildingOutline(walls, openings, W, H);
  assert.equal(o.length, 1);
  assert.deepEqual(o[0].outer.map(([x, y]) => [Math.round(x), Math.round(y)]).sort(), [[45, 45], [45, 255], [355, 45], [355, 255]].sort());
});

test('wall pieces either side of a door or window are one wall', () => {
  const { walls, openings } = house();
  const runs = wallRuns(walls, openings);
  const withOpenings = runs.filter((r) => r.openings.length);
  assert.equal(withOpenings.length, 2);
  for (const r of withOpenings) assert.equal(r.walls.length, 2);
  const m = buildModel({ levels: [{ id: 'a', name: 'G', walls, openings, items: [] }], rooms: [], settings: SETTINGS, ppm: PPM, width: W, height: H });
  const ws = m.storeys[0].walls;
  assert.equal(ws.length, 5, 'four outer walls and the middle wall');
  const mid = ws.find((w) => w.openings[0]?.kind === 'door');
  assert.ok(Math.abs(mid.length - 10) < 1e-9, 'middle wall 200 px = 10 m long');
  assert.ok(Math.abs(mid.openings[0].at - 5) < 1e-9 && Math.abs(mid.openings[0].width - 2) < 1e-9);
  const front = ws.find((w) => w.openings[0]?.kind === 'window');
  assert.ok(Math.abs(front.length - 15.5) < 1e-9, 'the front wall reaches over both corners');
  assert.ok(Math.abs(front.openings[0].at - (120 - 45) / PPM) < 1e-9, 'window centre measured from the outer corner');
  assert.equal(front.openings[0].z0, 0.9);
});

// ---------------------------------------------------------------- IFC

/** Entities in the DATA section: id → { type, args (top-level strings) }. */
function parseStep(text) {
  const data = text.slice(text.indexOf('DATA;') + 5, text.lastIndexOf('ENDSEC;'));
  const ents = new Map();
  for (const line of data.split('\n')) {
    const m = /^#(\d+)=([A-Z0-9]+)\((.*)\);$/.exec(line.trim());
    if (!line.trim()) continue;
    assert.ok(m, `bad line ${line}`);
    ents.set(+m[1], { type: m[2], args: splitArgs(m[3]), raw: m[3] });
  }
  return ents;
}
function splitArgs(s) {
  const out = [];
  let depth = 0, cur = '', str = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (str) { cur += c; if (c === "'") { if (s[i + 1] === "'") { cur += s[++i]; } else str = false; } continue; }
    if (c === "'") { str = true; cur += c; continue; }
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}
// Number of attributes of each IFC4 entity used.
const ARITY = {
  IFCPERSON: 8, IFCORGANIZATION: 5, IFCPERSONANDORGANIZATION: 3, IFCAPPLICATION: 4, IFCOWNERHISTORY: 8, IFCCARTESIANPOINT: 1, IFCDIRECTION: 1,
  IFCAXIS2PLACEMENT3D: 3, IFCAXIS2PLACEMENT2D: 2, IFCGEOMETRICREPRESENTATIONCONTEXT: 6, IFCGEOMETRICREPRESENTATIONSUBCONTEXT: 10, IFCSIUNIT: 4,
  IFCUNITASSIGNMENT: 1, IFCLOCALPLACEMENT: 2, IFCPOLYLINE: 1, IFCRECTANGLEPROFILEDEF: 5, IFCARBITRARYCLOSEDPROFILEDEF: 3, IFCARBITRARYPROFILEDEFWITHVOIDS: 4,
  IFCEXTRUDEDAREASOLID: 4, IFCCOLOURRGB: 4, IFCSURFACESTYLERENDERING: 9, IFCSURFACESTYLE: 3, IFCSTYLEDITEM: 3, IFCSHAPEREPRESENTATION: 4,
  IFCPRODUCTDEFINITIONSHAPE: 3, IFCPROPERTYSINGLEVALUE: 4, IFCPROPERTYSET: 5, IFCRELDEFINESBYPROPERTIES: 6, IFCQUANTITYAREA: 5, IFCQUANTITYLENGTH: 5,
  IFCQUANTITYVOLUME: 5, IFCELEMENTQUANTITY: 6, IFCMATERIAL: 3, IFCRELASSOCIATESMATERIAL: 6, IFCPROJECT: 9, IFCSITE: 14, IFCBUILDING: 12,
  IFCBUILDINGSTOREY: 10, IFCRELAGGREGATES: 6, IFCWALL: 9, IFCOPENINGELEMENT: 9, IFCRELVOIDSELEMENT: 6, IFCDOOR: 13, IFCWINDOW: 13,
  IFCRELFILLSELEMENT: 6, IFCSLAB: 9, IFCSPACE: 11, IFCFURNITURE: 9, IFCSANITARYTERMINAL: 9, IFCELECTRICAPPLIANCE: 9, IFCSTAIR: 9, IFCROOF: 9,
  IFCRELCONTAINEDINSPATIALSTRUCTURE: 6, IFCCOLUMN: 9, IFCRAILING: 9, IFCGEOGRAPHICELEMENT: 9, IFCLIGHTFIXTURE: 9,
};
const ROOTED = /^IFC(PROJECT|SITE|BUILDING|BUILDINGSTOREY|WALL|OPENINGELEMENT|DOOR|WINDOW|SLAB|SPACE|FURNITURE|SANITARYTERMINAL|ELECTRICAPPLIANCE|STAIR|ROOF|COLUMN|RAILING|GEOGRAPHICELEMENT|LIGHTFIXTURE|OWNERHISTORY_|REL\w+|PROPERTYSET|ELEMENTQUANTITY)$/;

function checkIfc(text) {
  assert.ok(text.startsWith('ISO-10303-21;') && text.trimEnd().endsWith('END-ISO-10303-21;'));
  assert.match(text, /FILE_SCHEMA\(\('IFC4'\)\);/);
  const ents = parseStep(text);
  const guids = new Set();
  for (const [id, e] of ents) {
    assert.ok(e.type in ARITY, `#${id} ${e.type} is not a known entity`);
    assert.equal(e.args.length, ARITY[e.type], `#${id} ${e.type} has ${e.args.length} attributes`);
    for (const ref of e.raw.replace(/'(?:[^']|'')*'/g, '').matchAll(/#(\d+)/g)) assert.ok(ents.has(+ref[1]) && +ref[1] < id, `#${id} refers to #${ref[1]}`);
    if (ROOTED.test(e.type)) {
      const g = e.args[0].slice(1, -1);
      assert.match(g, /^[0-3][0-9A-Za-z_$]{21}$/, `#${id} GlobalId ${g}`);
      assert.ok(!guids.has(g), `GlobalId ${g} used twice`);
      guids.add(g);
    }
  }
  // Profiles: closed polylines.
  for (const e of ents.values()) {
    if (e.type !== 'IFCARBITRARYCLOSEDPROFILEDEF' && e.type !== 'IFCARBITRARYPROFILEDEFWITHVOIDS') continue;
    const curves = [e.args[2], ...(e.args[3] ? e.args[3].slice(1, -1).split(',') : [])];
    for (const c of curves) {
      const pts = splitArgs(ents.get(+c.slice(1)).args[0].slice(1, -1));
      assert.equal(pts[0], pts[pts.length - 1], 'a closed profile');
      assert.ok(pts.length >= 4);
    }
  }
  return ents;
}
const count = (ents, type) => [...ents.values()].filter((e) => e.type === type).length;

function twoStoreys(settings = SETTINGS) {
  const g = house();
  const items = [
    { id: 'st', type: 'stairs', x: 100, y: 150, w: 20, d: 60, rot: 0 },
    { id: 'bed', type: 'bed', x: 280, y: 120, w: 32, d: 40, rot: 90 },
    { id: 'wc', type: 'toilet', x: 330, y: 230, w: 8, d: 13, rot: 180 },
  ];
  const up = box().map((w) => ({ ...w, id: `${w.id}1` }));
  const levels = [{ id: 'x', name: 'Ground floor', ...g, items }, { id: 'y', name: 'Floor 1', walls: up, openings: [], items: [] }];
  const rs = [rooms(g.walls, g.openings), rooms(up, [])];
  const left = rs[0].rooms.find((r) => r.label[0] < 200).id;
  return buildModel({ name: 'Húsið', levels, rooms: rs, roomInfo: [{ [left]: { name: 'Stofa', floor: 'oak', wall: '#b9c4ab' } }, {}], settings, ppm: PPM, width: W, height: H });
}

test('IFC export: a well-formed IFC4 file with the whole building', () => {
  const m = twoStoreys();
  const ents = checkIfc(writeIfc(m, { now: new Date('2026-12-04T10:00:00Z') }));
  assert.equal(count(ents, 'IFCBUILDINGSTOREY'), 2);
  assert.equal(count(ents, 'IFCWALL'), 5 + 4);
  assert.equal(count(ents, 'IFCDOOR'), 1);
  assert.equal(count(ents, 'IFCWINDOW'), 1);
  assert.equal(count(ents, 'IFCOPENINGELEMENT'), 2 + 1, 'door, window and the stairwell');
  assert.equal(count(ents, 'IFCSPACE'), 3);
  assert.equal(count(ents, 'IFCSLAB'), 2);
  assert.equal(count(ents, 'IFCSTAIR'), 1);
  assert.equal(count(ents, 'IFCFURNITURE'), 1);
  assert.equal(count(ents, 'IFCSANITARYTERMINAL'), 1);
  // Storey heights: 2.6 m walls + 0.25 m slab.
  const elev = [...ents.values()].filter((e) => e.type === 'IFCBUILDINGSTOREY').map((e) => e.args[9]);
  assert.deepEqual(elev, ['0.', '2.85']);
  // Room name, finishes and area.
  const text = writeIfc(m);
  assert.match(text, /'Stofa'/);
  assert.match(text, /IFCPROPERTYSINGLEVALUE\('FloorCovering',\$,IFCLABEL\('Light oak'\),\$\)/);
  assert.match(text, /IFCPROPERTYSINGLEVALUE\('WallCovering',\$,IFCLABEL\('Sage green'\),\$\)/);
  assert.match(text, /IFCQUANTITYAREA\('NetFloorArea',\$,\$,67\.45,\$\)/);
  assert.match(text, /'H\\X2\\00FA\\X0\\si\\X2\\00F0\\X0\\'/, 'the project name in IFC text encoding');
});

test('IFC export: roofs, and the same ids on every export', () => {
  for (const roof of ['gable', 'hip', 'flat']) {
    const ents = checkIfc(writeIfc(twoStoreys({ ...SETTINGS, roof })));
    assert.equal(count(ents, 'IFCROOF'), 1, roof);
    assert.equal(count(ents, 'IFCWALL'), 9 + (roof === 'gable' ? 2 : 0), `${roof}: gable walls`);
  }
  // Elements keep their ids: exporting the same project again gives the same file.
  const m = twoStoreys();
  assert.equal(writeIfc(m, { now: new Date(0) }), writeIfc(structuredClone(m), { now: new Date(0) }));
});

test('an IFC file named in IFC_FILE (e.g. one exported from the app) passes the same checks', { skip: !process.env.IFC_FILE }, async () => {
  const fs = await import('node:fs');
  const text = fs.readFileSync(process.env.IFC_FILE, 'utf8');
  assert.ok(!/NaN|Infinity|undefined/.test(text));
  checkIfc(text);
});

test('STEP text and ids', () => {
  assert.equal(stepString("It's"), "'It''s'");
  assert.equal(stepString('a\\b'), "'a\\\\b'");
  assert.equal(stepString('Eldhús'), "'Eldh\\X2\\00FA\\X0\\s'");
  assert.equal(stepReal(2), '2.');
  assert.equal(stepReal(-0.0000001), '0.');
  assert.equal(stepReal(1.25), '1.25');
  assert.equal(ifcGuid('x').length, 22);
  assert.notEqual(ifcGuid('x'), ifcGuid('y'));
});

test('project files store the building in metres and read back the same', () => {
  const { walls, openings } = house();
  const levels = [{ name: 'G', walls, openings, items: [{ id: 'b', type: 'bed', x: 100.5, y: 80, w: 32, d: 40, rot: 90 }], underlay: { src: 'data:', name: 'p.png', s: 2, dx: 10, dy: -4 } }];
  const m = levelsToMetres(levels, PPM);
  assert.equal(m[0].walls.find((w) => w.id === 'lft').y2, 12.5);
  assert.equal(m[0].walls[0].thickness, 0.5);
  assert.equal(m[0].items[0].x, 5.025);
  assert.deepEqual(m[0].underlay, { src: 'data:', name: 'p.png', scale: 0.1, x: 0.5, y: -0.2 });
  const back = levelsFromMetres(JSON.parse(JSON.stringify(m)), PPM);
  assert.deepEqual(back, levels);
  const pts = [{ x: 101.3, y: 77, level: 0, name: 'Stofa' }];
  assert.deepEqual(roomsFromMetres(roomsToMetres(pts, PPM), PPM), pts);
});

test('IFC export: trees, paving and lamps belong to the site; cars and people are left out', () => {
  const g = house();
  const items = [
    { id: 't1', type: 'tree', x: 20, y: 280, w: 100, d: 100, rot: 0 },
    { id: 't2', type: 'conifer', x: 380, y: 20, w: 60, d: 60, rot: 0 },
    { id: 'h', type: 'hedge', x: 200, y: 290, w: 60, d: 14, rot: 0 },
    { id: 'p', type: 'paving', x: 200, y: 270, w: 80, d: 30, rot: 0 },
    { id: 'l', type: 'lamp', x: 370, y: 270, w: 6, d: 6, rot: 0 },
    { id: 'c', type: 'car', x: 30, y: 150, w: 37, d: 90, rot: 0 },
    { id: 'pp', type: 'person', x: 100, y: 270, w: 10, d: 7, rot: 0 },
  ];
  const m = buildModel({ name: 'Site', levels: [{ id: 'x', name: 'Ground floor', ...g, items }], rooms: [rooms(g.walls, g.openings)], settings: SETTINGS, ppm: PPM, width: W, height: H });
  const text = writeIfc(m);
  const ents = checkIfc(text);
  assert.equal(count(ents, 'IFCGEOGRAPHICELEMENT'), 3, 'two trees and a hedge');
  assert.equal(count(ents, 'IFCLIGHTFIXTURE'), 1);
  assert.equal(count(ents, 'IFCSLAB'), 2, 'the floor slab and the paving');
  assert.doesNotMatch(text, /'Car'|'Person'/);
  assert.match(text, /IFCGEOGRAPHICELEMENT\([^)]*'Tree',\$,'Tree'/);
  // Contained in the site, not the storey.
  const site = [...ents].find(([, e]) => e.type === 'IFCSITE')[0];
  const rel = [...ents.values()].find((e) => e.type === 'IFCRELCONTAINEDINSPATIALSTRUCTURE' && e.args[5] === `#${site}`);
  assert.ok(rel, 'the site contains elements');
  assert.equal(rel.args[4].slice(1, -1).split(',').length, 5);
  // A 5 m tree is about 7 m tall.
  const tree = m.storeys[0].items.find((it) => it.kind === 'tree');
  assert.equal(tree.h, 7);
});
