import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRooms } from '../src/detection/core.js';
import { convexHull, simplifyLoop, footprintOutline, guessUnits, toBase64, fromBase64, setUserModels, modelHeight, modelScale } from '../src/lib/usermodels.js';
import { newItem, FURNITURE_TYPES } from '../src/lib/furniture.js';
import { levelsToMetres, levelsFromMetres } from '../src/lib/projectfile.js';
import { buildModel } from '../src/lib/bim.js';
import { writeIfc } from '../src/lib/ifc.js';

test('outline from above: the convex hull, simplified, as fractions of the footprint', () => {
  const pts = [[0, 0], [2, 0], [2, 1], [0, 1], [1, 0.5], [0.5, 0.2]];
  const h = convexHull(pts);
  assert.equal(h.length, 4, 'inside points dropped');
  const circle = Array.from({ length: 200 }, (_, i) => [Math.cos((i / 200) * 2 * Math.PI), Math.sin((i / 200) * 2 * Math.PI)]);
  assert.equal(simplifyLoop(convexHull(circle), 32).length, 32);
  const o = footprintOutline(pts, 0, 0, 2, 1);
  for (const [x, y] of o) assert.ok(Math.abs(x) <= 0.5 && Math.abs(y) <= 0.5);
  assert.deepEqual(o.map(([x]) => x).sort((a, b) => a - b), [-0.5, -0.5, 0.5, 0.5]);
});

test('units: metres unless it is far too big', () => {
  assert.equal(guessUnits(4.5), 1);
  assert.equal(guessUnits(60), 1);
  assert.equal(guessUnits(450), 0.01);  // a car in centimetres
  assert.equal(guessUnits(1200), 0.01); // a 12 m tree in centimetres
  assert.equal(guessUnits(4500), 0.001); // a car in millimetres
});

test('the GLB survives the trip through base64', () => {
  const bytes = new Uint8Array(100000).map((_, i) => (i * 7919) & 255);
  assert.deepEqual(fromBase64(toBase64(bytes)), bytes);
});

test('placing, saving and exporting your own model', () => {
  const PPM = 20;
  const m = { id: 'm1', name: 'Pavilion', w: 3.4, d: 3.4, h: 2.7, units: 0.01, hull: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]], data: '' };
  setUserModels([m]);
  assert.ok(!FURNITURE_TYPES.includes('model'), 'not in the furniture list');
  const it = newItem('model', 200, 150, PPM, 90, m);
  assert.equal(it.model, 'm1');
  assert.equal(it.w, 3.4 * PPM);
  // Twice the size: twice as tall.
  const big = { ...it, w: it.w * 2, d: it.d * 2 };
  assert.ok(Math.abs(modelHeight(big, PPM) - 5.4) < 1e-9);
  assert.deepEqual(modelScale(m, 6.8, 6.8), [2, 2, 2]);
  // The project file keeps the model reference.
  const lv = [{ name: 'Ground floor', walls: [], openings: [], items: [it] }];
  const back = levelsFromMetres(levelsToMetres(lv, PPM), PPM);
  assert.equal(back[0].items[0].model, 'm1');

  // IFC: furniture named after the model, its outline extruded to its height.
  const walls = [
    { id: 'a', x1: 50, y1: 50, x2: 350, y2: 50, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: 'b', x1: 350, y1: 50, x2: 350, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: 'c', x1: 350, y1: 250, x2: 50, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: 'd', x1: 50, y1: 250, x2: 50, y2: 50, thickness: 10, extendEnds: true, kind: 'exterior' },
  ];
  const levels = [{ id: 'g', name: 'Ground floor', walls, openings: [], items: [it] }];
  const rooms = [computeRooms(walls, [], 400, 300, { minArea: 100 })];
  const model = buildModel({ name: 't', levels, rooms, settings: { wallHeight: 2.6, doorHeight: 2.1, sillHeight: 0.9, windowTop: 2.1 }, ppm: PPM, width: 400, height: 300 });
  const item = model.storeys[0].items[0];
  assert.equal(item.name, 'Pavilion');
  assert.equal(item.ifc, 'IfcFurniture');
  assert.ok(Math.abs(item.h - 2.7) < 1e-9);
  assert.equal(item.outline.length, 4);
  const text = writeIfc(model);
  assert.match(text, /IFCFURNITURE\('[^']+',#\d+,'Pavilion',\$,'Pavilion'/);
  assert.match(text, /IFCARBITRARYCLOSEDPROFILEDEF/);

  // A model missing from the project: still exported, as a box.
  setUserModels([]);
  const m2 = buildModel({ name: 't', levels, rooms, settings: { wallHeight: 2.6, doorHeight: 2.1, sillHeight: 0.9, windowTop: 2.1 }, ppm: PPM, width: 400, height: 300 });
  assert.equal(m2.storeys[0].items[0].name, 'Missing 3D model');
  assert.equal(m2.storeys[0].items[0].outline, undefined);
});
