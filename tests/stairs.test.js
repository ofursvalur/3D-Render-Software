import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stairLayout, stairOptions, treadLines, flightCorners } from '../src/lib/stairs.js';
import { stairRails, balconyRails } from '../src/lib/furniture.js';
import { computeRooms } from '../src/detection/core.js';
import { buildModel } from '../src/lib/bim.js';
import { writeIfc } from '../src/lib/ifc.js';

const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;
const top = (f) => f.z0 + f.risers * f.rise;

test('straight stairs: one flight from the front to the back, rising the whole storey', () => {
  const L = stairLayout(1, 3, 2.85, stairOptions({}), 0.18);
  assert.equal(L.flights.length, 1);
  assert.equal(L.landings.length, 0);
  const f = L.flights[0];
  assert.ok(near(top(f), 2.85));
  assert.equal(L.risers, 16);
  assert.ok(near(f.run * (f.risers - 1), 3), 'the treads fill the length');
  assert.equal(treadLines(f).length, f.risers - 2);
  assert.deepEqual(L.exit, [[-0.5, -1.5], [0.5, -1.5]], 'you step off at the back');
});

test('L and U stairs: flights and landings fill the footprint and rise one storey', () => {
  for (const shape of ['L', 'U']) for (const turn of ['right', 'left']) {
    const w = shape === 'U' ? 2.2 : 2.6, d = 3;
    const L = stairLayout(w, d, 2.85, { shape, turn, flightW: 1 }, 0.18);
    assert.equal(L.flights.length, 2);
    assert.equal(L.landings.length, 1);
    const [a, b] = L.flights;
    assert.ok(near(top(a), L.landings[0].z), `${shape} ${turn}: first flight reaches the landing`);
    assert.ok(near(b.z0, L.landings[0].z));
    assert.ok(near(top(b), 2.85), 'second flight reaches the floor above');
    for (const f of L.flights) for (const [x, y] of flightCorners(f)) assert.ok(Math.abs(x) <= w / 2 + 1e-9 && Math.abs(y) <= d / 2 + 1e-9, 'inside the footprint');
    // Turning right from the front means the top is on the right (+x); left mirrors it.
    const ex = (L.exit[0][0] + L.exit[1][0]) / 2;
    assert.ok(turn === 'right' ? ex > 0 : ex < 0);
  }
  const U = stairLayout(2.2, 3, 2.85, { shape: 'U', flightW: 1 }, 0.18);
  assert.equal(U.flights[1].uy, 1, 'the second flight of a U comes back towards the front');
  assert.ok(U.rails.some((r) => !r.flight && near(r.a[1], -0.5) && near(r.b[1], -0.5)), 'a railing across the well');
});

test('the opening of U stairs is railed except where you arrive', () => {
  const PPM = 20;
  const st = { id: 's', type: 'stairs', x: 200, y: 150, w: 2.2 * PPM, d: 3 * PPM, rot: 0, shape: 'U' };
  const rails = stairRails(st, [], PPM);
  const total = rails.reduce((s, e) => s + Math.hypot(e.x2 - e.x1, e.y2 - e.y1), 0);
  // Perimeter 2·(2.2 + 3) = 10.4 m less the 1 m arriving edge at the front right.
  assert.ok(Math.abs(total / PPM - 9.4) < 0.01, `${total / PPM}`);
  assert.ok(!rails.some((e) => e.y1 > 175 && e.y2 > 175 && Math.min(e.x1, e.x2) >= 200 + 1.1 * PPM - 1e-6 - PPM), 'nothing along the arriving edge');
  // A balcony against the arriving edge of L stairs gets no railing there.
  const L = { id: 'l', type: 'stairs', x: 200, y: 150, w: 2.6 * PPM, d: 3 * PPM, rot: 0, shape: 'L' };
  const bal = { id: 'b', type: 'landing', x: 200 + 1.3 * PPM + 0.75 * PPM, y: 150 - 1.5 * PPM + 0.5 * PPM, w: 1.5 * PPM, d: 1 * PPM, rot: 0 };
  const br = balconyRails(bal, [], [bal], [L], PPM);
  const westEdge = br.filter((e) => near(e.x1, bal.x - bal.w / 2, 1e-6) && near(e.x2, bal.x - bal.w / 2, 1e-6));
  assert.equal(westEdge.length, 0, 'the side where the stairs arrive is open');
});

test('IFC: L stairs are a quarter-turn stair made of two flights and a landing', () => {
  const PPM = 20;
  const walls = [
    { id: 'a', x1: 50, y1: 50, x2: 350, y2: 50, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: 'b', x1: 350, y1: 50, x2: 350, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: 'c', x1: 350, y1: 250, x2: 50, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: 'd', x1: 50, y1: 250, x2: 50, y2: 50, thickness: 10, extendEnds: true, kind: 'exterior' },
  ];
  const st = { id: 's', type: 'stairs', x: 200, y: 150, w: 2.6 * PPM, d: 3 * PPM, rot: 0, shape: 'L', turn: 'left' };
  const levels = [{ id: 'g', name: 'Ground floor', walls, openings: [], items: [st] }];
  const rooms = [computeRooms(walls, [], 400, 300, { minArea: 100 })];
  const m = buildModel({ name: 't', levels, rooms, settings: { wallHeight: 2.6, doorHeight: 2.1, sillHeight: 0.9, windowTop: 2.1 }, ppm: PPM, width: 400, height: 300 });
  const it = m.storeys[0].items[0];
  assert.equal(it.predefined, 'QUARTER_TURN_STAIR');
  assert.equal(it.stair.flights.length, 2);
  const text = writeIfc(m);
  assert.match(text, /IFCSTAIR\([^)]*\.QUARTER_TURN_STAIR\.\)/);
  const stairLine = text.split('\n').find((l) => /=IFCSTAIR\(/.test(l));
  const rep = stairLine.match(/,(#\d+),\$,\.QUARTER/)[1];
  const shapeRep = text.split('\n').find((l) => l.startsWith(`${rep}=`));
  assert.ok(shapeRep, 'stair has a shape');
});

test('floors with their own wall height: the floors above move up, stairs rise to them', async () => {
  const { levelElevations, levelWallHeight } = await import('../src/lib/levels.js');
  const settings = { wallHeight: 2.6, doorHeight: 2.1, sillHeight: 0.9, windowTop: 2.1 };
  const levels = [{ wallHeight: 3.5 }, {}, {}];
  assert.deepEqual(levelElevations(levels, settings).map((z) => +z.toFixed(3)), [0, 3.75, 6.6]);
  assert.equal(levelWallHeight(levels[1], settings), 2.6);
  const PPM = 20;
  const walls = (p) => [
    { id: `a${p}`, x1: 50, y1: 50, x2: 350, y2: 50, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: `b${p}`, x1: 350, y1: 50, x2: 350, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: `c${p}`, x1: 350, y1: 250, x2: 50, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: `d${p}`, x1: 50, y1: 250, x2: 50, y2: 50, thickness: 10, extendEnds: true, kind: 'exterior' },
  ];
  const st = { id: 's', type: 'stairs', x: 200, y: 150, w: 1 * PPM, d: 4 * PPM, rot: 0 };
  const lv = [{ id: 'g', name: 'Ground floor', walls: walls('g'), openings: [], items: [st], wallHeight: 3.5 }, { id: 'f', name: 'Floor 1', walls: walls('f'), openings: [], items: [] }];
  const rooms = lv.map((l) => computeRooms(l.walls, [], 400, 300, { minArea: 100 }));
  const m = buildModel({ name: 't', levels: lv, rooms, settings, ppm: PPM, width: 400, height: 300 });
  assert.equal(m.storeys[0].wallHeight, 3.5);
  assert.equal(m.storeys[1].elevation, 3.75);
  assert.ok(m.storeys[0].walls.every((w) => w.height === 3.5));
  const f = m.storeys[0].items[0].stair.flights[0];
  assert.ok(Math.abs(f.risers * f.rise - 3.75) < 1e-9, 'the stairs rise to the floor above');
});
