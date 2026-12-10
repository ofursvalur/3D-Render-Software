import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRooms } from '../src/detection/core.js';
import { roomOutlines } from '../src/lib/outline.js';
import { cutOpening } from '../src/lib/geometry.js';
import { buildModel } from '../src/lib/bim.js';
import { writeIfc } from '../src/lib/ifc.js';
import { importIfc, parseStep, decodeStepString, minRect, healJoints } from '../src/lib/ifcimport.js';

const PPM = 20;
const near = (a, b, e) => Math.abs(a - b) <= e;

function house() {
  const box = (p) => [
    { id: `a${p}`, x1: 50, y1: 50, x2: 350, y2: 50, thickness: 6, extendEnds: true, kind: 'exterior' },
    { id: `b${p}`, x1: 350, y1: 50, x2: 350, y2: 250, thickness: 6, extendEnds: true, kind: 'exterior' },
    { id: `c${p}`, x1: 350, y1: 250, x2: 50, y2: 250, thickness: 6, extendEnds: true, kind: 'exterior' },
    { id: `d${p}`, x1: 50, y1: 250, x2: 50, y2: 50, thickness: 6, extendEnds: true, kind: 'exterior' },
    { id: `m${p}`, x1: 200, y1: 50, x2: 200, y2: 250, thickness: 2, extendEnds: false, kind: 'interior' },
  ];
  let walls = box('g');
  const openings = [];
  const cut = (id, x, y, type, w, extra = {}) => { const r = cutOpening(walls, id, x, y, w, type); walls = r.walls; openings.push({ ...r.opening, ...extra }); };
  cut('ag', 100, 50, 'window', 24);
  cut('cg', 290, 250, 'door', 18);
  cut('mg', 200, 150, 'door', 18, { style: 'double' });
  cut('bg', 350, 150, 'window', 30, { sill: 0.4 });
  const st = { id: 's', type: 'stairs', x: 120, y: 170, w: 1 * PPM, d: 4 * PPM, rot: 0 };
  const levels = [
    { id: 'g', name: 'Ground floor', walls, openings, items: [st] },
    { id: 'f', name: 'Upper floor', walls: box('f'), openings: [], items: [] },
  ];
  const rooms = levels.map((l) => { const r = computeRooms(l.walls, l.openings, 400, 300, { minArea: 100 }); roomOutlines(r.labels, r.rooms, 400, 300, [...l.walls, ...l.openings]); return r; });
  const info = [Object.fromEntries(rooms[0].rooms.map((r) => [r.id, { name: r.label[0] < 200 ? 'Stofa' : 'Eldhús' }])), {}];
  const settings = { wallHeight: 2.6, doorHeight: 2.1, sillHeight: 0.9, windowTop: 2.1 };
  return writeIfc(buildModel({ name: 'Hús', levels, rooms, roomInfo: info, settings, ppm: PPM, width: 400, height: 300 }), { fileName: 'h.ifc', projectKey: 'h' });
}

test('STEP: strings with escapes, typed values, lists and references', () => {
  const e = parseStep(String.raw`ISO-10303-21;
DATA;
#1=IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.T.),$);
#2=IFCWALL('x',#5,'Veggur \X2\00ED\X0\ st''ofu',$,$,(1.5,-2.E-1),*);
ENDSEC;`);
  assert.deepEqual(e.get(1).args[2], { t: 'IFCBOOLEAN', v: { e: 'T' } });
  assert.equal(e.get(2).args[2], "Veggur í st'ofu");
  assert.deepEqual(e.get(2).args[5], [1.5, -0.2]);
  assert.deepEqual(e.get(2).args[1], { ref: 5 });
  assert.equal(decodeStepString(String.raw`\X\E9`), 'é');
});

test('footprints: the smallest rectangle round a turned wall, and corners joined up', () => {
  const a = Math.PI / 6, c = Math.cos(a), s = Math.sin(a);
  const pts = [[0, 0], [4, 0], [4, 0.2], [0, 0.2]].map(([x, y]) => [x * c - y * s, x * s + y * c]);
  const r = minRect(pts);
  assert.ok(near(r.len, 4, 1e-9) && near(r.wid, 0.2, 1e-9));
  assert.ok(near(Math.abs(r.u[0]), c, 1e-9));
  const h = healJoints([{ x1: 0, y1: 0, x2: 96, y2: 0, thickness: 10 }, { x1: 100, y1: 5, x2: 100, y2: 100, thickness: 10 }]);
  assert.deepEqual([h[0].x2, h[1].y1], [100, 0], 'both ends meet where the centre lines cross');
});

test('a Plan3D IFC file comes back as the same building', () => {
  const r = importIfc(house(), { ppmFor: () => 20 });
  assert.equal(r.levels.length, 2);
  assert.deepEqual(r.levels.map((l) => l.name), ['Ground floor', 'Upper floor']);
  assert.equal(r.settings.wallHeight, 2.6);
  const g = r.levels[0];
  // The outer walls: 15 × 10 m between centre lines (300 × 200 px at 20 px/m), whatever the page offset.
  const ext = g.walls.filter((w) => w.kind === 'exterior');
  const xs = ext.flatMap((w) => [w.x1, w.x2]), ys = ext.flatMap((w) => [w.y1, w.y2]);
  assert.ok(near(Math.max(...xs) - Math.min(...xs), 300, 1), `width ${Math.max(...xs) - Math.min(...xs)}`);
  assert.ok(near(Math.max(...ys) - Math.min(...ys), 200, 1), `depth ${Math.max(...ys) - Math.min(...ys)}`);
  for (const w of ext) assert.ok(near(w.thickness, 6, 0.5), `thickness ${w.thickness}`);
  assert.ok(g.walls.some((w) => w.kind === 'interior' && near(w.thickness, 2, 0.3)), 'the inside wall');
  assert.equal(g.openings.filter((o) => o.type === 'door').length, 2);
  assert.equal(g.openings.filter((o) => o.type === 'window').length, 2);
  const wide = g.openings.find((o) => o.type === 'window' && near(Math.hypot(o.x2 - o.x1, o.y2 - o.y1), 30, 1));
  assert.ok(wide, 'the 1.5 m window');
  assert.equal(wide.sill, 0.4);
  assert.ok(g.openings.some((o) => o.style === 'double'), 'the double door');
  for (const o of g.openings) assert.ok(near(Math.hypot(o.x2 - o.x1, o.y2 - o.y1), { 24: 24, 18: 18, 30: 30 }[Math.round(Math.hypot(o.x2 - o.x1, o.y2 - o.y1))] ?? -1, 1));
  assert.deepEqual(r.roomNames.filter((n) => n.level === 0).map((n) => n.name).sort(), ['Eldhús', 'Stofa']);
  const st = g.items.find((i) => i.type === 'stairs');
  assert.ok(st && near(st.w, 20, 1) && near(st.d, 80, 1), 'the stairs, 1 × 4 m');
  assert.equal(r.counts.doors, 2);
  assert.equal(r.levels[1].walls.length, 5, 'the upper floor has its five walls (the gables are left out)');
});

test('a millimetre file from elsewhere: walls from their extruded footprints, axis on a face', () => {
  // Two walls meeting in an L, as Revit or ArchiCAD would write them: in millimetres, a rectangle profile
  // extruded 2700 up, placed by a local placement; the first has its axis on its outer face.
  const text = `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#2=IFCUNITASSIGNMENT((#1));
#3=IFCPROJECT('p',$,'Test project',$,$,$,$,$,#2);
#10=IFCCARTESIANPOINT((0.,0.,0.));
#11=IFCAXIS2PLACEMENT3D(#10,$,$);
#12=IFCLOCALPLACEMENT($,#11);
#13=IFCBUILDINGSTOREY('s',$,'Level 1',$,$,#12,$,$,.ELEMENT.,0.);
#20=IFCCARTESIANPOINT((1000.,2000.,0.));
#21=IFCAXIS2PLACEMENT3D(#20,$,$);
#22=IFCLOCALPLACEMENT(#12,#21);
#23=IFCCARTESIANPOINT((2500.,-100.));
#24=IFCAXIS2PLACEMENT2D(#23,$);
#25=IFCRECTANGLEPROFILEDEF(.AREA.,$,#24,5000.,200.);
#26=IFCDIRECTION((0.,0.,1.));
#27=IFCEXTRUDEDAREASOLID(#25,#11,#26,2700.);
#28=IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#27));
#29=IFCPOLYLINE((#10,#30));
#30=IFCCARTESIANPOINT((5000.,0.));
#31=IFCSHAPEREPRESENTATION($,'Axis','Curve2D',(#29));
#32=IFCPRODUCTDEFINITIONSHAPE($,$,(#31,#28));
#33=IFCWALL('w1',$,'Basic Wall',$,$,#22,#32,$,$);
#40=IFCCARTESIANPOINT((6000.,2000.,0.));
#41=IFCDIRECTION((0.,1.,0.));
#42=IFCAXIS2PLACEMENT3D(#40,#26,#41);
#43=IFCLOCALPLACEMENT(#12,#42);
#44=IFCCARTESIANPOINT((1500.,100.));
#45=IFCAXIS2PLACEMENT2D(#44,$);
#46=IFCRECTANGLEPROFILEDEF(.AREA.,$,#45,3000.,200.);
#47=IFCEXTRUDEDAREASOLID(#46,#11,#26,2700.);
#48=IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#47));
#49=IFCPRODUCTDEFINITIONSHAPE($,$,(#48));
#50=IFCWALL('w2',$,'Basic Wall',$,$,#43,#49,$,$);
#60=IFCRELCONTAINEDINSPATIALSTRUCTURE('r',$,$,$,(#33,#50),#13);
ENDSEC;
END-ISO-10303-21;`;
  const r = importIfc(text, { ppmFor: () => 100 });
  assert.equal(r.levels.length, 1);
  assert.equal(r.levels[0].name, 'Level 1');
  assert.equal(r.settings.wallHeight, 2.7);
  const [a, b] = r.levels[0].walls;
  assert.ok(near(a.thickness, 20, 0.01) && near(b.thickness, 20, 0.01), 'both 200 mm thick');
  // Wall 1 runs east along y = 1.9 m (its centre, 100 mm in from the axis), x 1 to 6 m outside to outside; wall 2 runs north at x = 5.9 m.
  // They meet where their centre lines cross.
  const ends = [[a.x1, a.y1], [a.x2, a.y2]], ends2 = [[b.x1, b.y1], [b.x2, b.y2]];
  const shared = ends.find((p) => ends2.some((q) => near(p[0], q[0], 0.5) && near(p[1], q[1], 0.5)));
  assert.ok(shared, 'the corner is joined');
  assert.ok(near(Math.hypot(a.x2 - a.x1, a.y2 - a.y1), 480, 1), 'wall 1: 4.8 m of centre line, drawn 5 m long with its squared-off ends');
});

test('a door whose operation is stated on its type: sliding', () => {
  // One wall with a 2 m door; the door says nothing itself, its IfcDoorType says DOUBLE_DOOR_SLIDING.
  const text = `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#2=IFCUNITASSIGNMENT((#1));
#3=IFCPROJECT('p',$,'Test project',$,$,$,$,$,#2);
#10=IFCCARTESIANPOINT((0.,0.,0.));
#11=IFCAXIS2PLACEMENT3D(#10,$,$);
#12=IFCLOCALPLACEMENT($,#11);
#13=IFCBUILDINGSTOREY('s',$,'Level 1',$,$,#12,$,$,.ELEMENT.,0.);
#26=IFCDIRECTION((0.,0.,1.));
#23=IFCCARTESIANPOINT((3000.,0.));
#24=IFCAXIS2PLACEMENT2D(#23,$);
#25=IFCRECTANGLEPROFILEDEF(.AREA.,$,#24,6000.,200.);
#27=IFCEXTRUDEDAREASOLID(#25,#11,#26,2700.);
#28=IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#27));
#32=IFCPRODUCTDEFINITIONSHAPE($,$,(#28));
#33=IFCWALL('w1',$,'Basic Wall',$,$,#12,#32,$,$);
#70=IFCCARTESIANPOINT((3000.,0.));
#71=IFCAXIS2PLACEMENT2D(#70,$);
#72=IFCRECTANGLEPROFILEDEF(.AREA.,$,#71,2000.,200.);
#73=IFCEXTRUDEDAREASOLID(#72,#11,#26,2100.);
#74=IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#73));
#75=IFCPRODUCTDEFINITIONSHAPE($,$,(#74));
#76=IFCDOOR('d1',$,'Terrace',$,$,#12,#75,$,2100.,2000.,$,$,$);
#77=IFCDOORTYPE('t1',$,'Type A',$,$,$,$,$,$,.NOTDEFINED.,.DOUBLE_DOOR_SLIDING.,.F.,$);
#78=IFCRELDEFINESBYTYPE('rt',$,$,$,(#76),#77);
#60=IFCRELCONTAINEDINSPATIALSTRUCTURE('r',$,$,$,(#33,#76),#13);
ENDSEC;
END-ISO-10303-21;`;
  const r = importIfc(text, { ppmFor: () => 100 });
  const doors = r.levels[0].openings.filter((o) => o.type === 'door');
  assert.equal(doors.length, 1);
  assert.equal(doors[0].style, 'sliding');
});

test('Revit-style: a site high up and turned, a level 25 cm up, and a wall two storeys high', () => {
  // The site is 90 m up and turned 30°; storeys say Elevation 0 / 250 / 2800 relative to it. One 6 m wall on the
  // ground floor reaches the upper floor, where a door is cut into it.
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
  const text = `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC2X3'));
ENDSEC;
DATA;
#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#2=IFCUNITASSIGNMENT((#1));
#3=IFCPROJECT('p',$,'Test project',$,$,$,$,$,#2);
#9=IFCDIRECTION((0.,0.,1.));
#10=IFCCARTESIANPOINT((0.,0.,0.));
#11=IFCAXIS2PLACEMENT3D(#10,$,$);
#5=IFCCARTESIANPOINT((0.,0.,90000.));
#6=IFCDIRECTION((${c},${s},0.));
#7=IFCAXIS2PLACEMENT3D(#5,#9,#6);
#12=IFCLOCALPLACEMENT($,#7);
#13=IFCBUILDINGSTOREY('s1',$,'Ground',$,$,#12,$,$,.ELEMENT.,0.);
#14=IFCCARTESIANPOINT((0.,0.,250.));
#15=IFCAXIS2PLACEMENT3D(#14,$,$);
#16=IFCLOCALPLACEMENT(#12,#15);
#17=IFCBUILDINGSTOREY('s2',$,'Ground step',$,$,#16,$,$,.ELEMENT.,250.);
#18=IFCCARTESIANPOINT((0.,0.,2800.));
#19=IFCAXIS2PLACEMENT3D(#18,$,$);
#20=IFCLOCALPLACEMENT(#12,#19);
#21=IFCBUILDINGSTOREY('s3',$,'Upper',$,$,#20,$,$,.ELEMENT.,2800.);
#23=IFCCARTESIANPOINT((3000.,0.));
#24=IFCAXIS2PLACEMENT2D(#23,$);
#25=IFCRECTANGLEPROFILEDEF(.AREA.,$,#24,6000.,200.);
#27=IFCEXTRUDEDAREASOLID(#25,#11,#9,6000.);
#28=IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#27));
#32=IFCPRODUCTDEFINITIONSHAPE($,$,(#28));
#30=IFCLOCALPLACEMENT(#12,#11);
#33=IFCWALLSTANDARDCASE('w1',$,'Basic Wall',$,$,#30,#32,$);
#70=IFCCARTESIANPOINT((3000.,0.));
#71=IFCAXIS2PLACEMENT2D(#70,$);
#72=IFCRECTANGLEPROFILEDEF(.AREA.,$,#71,1000.,200.);
#73=IFCEXTRUDEDAREASOLID(#72,#11,#9,2100.);
#74=IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#73));
#75=IFCPRODUCTDEFINITIONSHAPE($,$,(#74));
#76=IFCDOOR('d1',$,'Balcony door',$,$,#20,#75,$,2100.,1000.);
#60=IFCRELCONTAINEDINSPATIALSTRUCTURE('r1',$,$,$,(#33),#13);
#61=IFCRELCONTAINEDINSPATIALSTRUCTURE('r2',$,$,$,(#76),#21);
ENDSEC;
END-ISO-10303-21;`;
  const r = importIfc(text, { ppmFor: () => 100 });
  assert.deepEqual(r.levels.map((l) => l.name), ['Ground', 'Upper'], 'the step level is part of the ground floor');
  for (const l of r.levels) {
    assert.equal(l.walls.length >= 1, true, `${l.name} has the wall`);
    const w = l.walls[0];
    assert.ok(Math.min(Math.abs(w.x2 - w.x1), Math.abs(w.y2 - w.y1)) < 0.5, 'squared to the page');
  }
  assert.equal(r.levels[0].openings.length, 0);
  assert.equal(r.levels[1].openings.filter((o) => o.type === 'door').length, 1, 'the door is on the upper floor');
  assert.ok(near(r.settings.sun.north, 30, 0.2), `north is 30° clockwise from up (got ${r.settings.sun.north})`);
});
