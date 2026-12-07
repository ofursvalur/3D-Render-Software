import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePath, pathPoints, bandOutline, setPathWidth, lineLength } from '../src/lib/paths.js';
import { hitItem } from '../src/lib/furniture.js';
import { computeRooms } from '../src/detection/core.js';
import { buildModel } from '../src/lib/bim.js';
import { writeIfc } from '../src/lib/ifc.js';
import { levelsToMetres, levelsFromMetres } from '../src/lib/projectfile.js';

const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;

test('a band along an L-shaped line keeps its width round the corner', () => {
  const o = bandOutline([[0, 0], [10, 0], [10, 10]], 2);
  assert.equal(o.length, 6);
  // Left side (y up is +y here): the mitred corner sits 1 out on both legs.
  assert.deepEqual(o[0].map((v) => +v.toFixed(9)), [0, 1]);
  assert.deepEqual(o[1].map((v) => +v.toFixed(9)), [9, 1]);
  assert.deepEqual(o[4].map((v) => +v.toFixed(9)), [11, -1]);
  assert.equal(lineLength([[0, 0], [10, 0], [10, 10]]), 20);
});

test('a path item: centred box, points back where they were drawn, hit along the band only', () => {
  const it = makePath('p', [[100, 100], [300, 100], [300, 200]], 20, 'gravel');
  assert.equal(it.x, 200); assert.equal(it.y, 150);
  assert.equal(it.w, 220); assert.equal(it.d, 120);
  assert.deepEqual(pathPoints(it), [[100, 100], [300, 100], [300, 200]]);
  assert.ok(hitItem(200, 105, [it]), 'on the band');
  assert.equal(hitItem(200, 170, [it]), null, 'inside the box but off the band');
  const turned = pathPoints({ ...it, rot: 90 }).map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)]);
  assert.deepEqual(turned[0], [250, 50]);
  const wide = setPathWidth(it, 40);
  assert.equal(wide.w, 240); assert.equal(wide.pw, 40);
});

test('paths go to IFC as site slabs and survive saving', () => {
  const PPM = 20;
  const walls = [
    { id: 'a', x1: 50, y1: 50, x2: 350, y2: 50, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: 'b', x1: 350, y1: 50, x2: 350, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: 'c', x1: 350, y1: 250, x2: 50, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: 'd', x1: 50, y1: 250, x2: 50, y2: 50, thickness: 10, extendEnds: true, kind: 'exterior' },
  ];
  const p = makePath('p', [[0, 300], [400, 300], [400, 400]], 1.2 * PPM, 'asphalt');
  const levels = [{ id: 'g', name: 'Ground floor', walls, openings: [], items: [p] }];
  const rooms = [computeRooms(walls, [], 450, 450, { minArea: 100 })];
  const m = buildModel({ name: 't', levels, rooms, settings: { wallHeight: 2.6, doorHeight: 2.1, sillHeight: 0.9, windowTop: 2.1 }, ppm: PPM, width: 450, height: 450 });
  const it = m.storeys[0].items[0];
  assert.equal(it.name, 'Asphalt path');
  assert.equal(it.site, true);
  assert.equal(it.outline.length, 6);
  const text = writeIfc(m);
  assert.match(text, /IFCSLAB\([^\n]*'Asphalt path'/);
  assert.match(text, /'Asphalt'/);
  const back = levelsFromMetres(levelsToMetres(levels, PPM), PPM)[0].items[0];
  assert.ok(near(back.pw, p.pw, 1e-6));
  assert.ok(back.pts.every(([x, y], i) => near(x, p.pts[i][0], 1e-3) && near(y, p.pts[i][1], 1e-3)));
});
