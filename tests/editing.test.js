import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRooms } from '../src/detection/core.js';
import { cutOpening, hitTest, snapPoint, axisLock } from '../src/lib/geometry.js';

// A 400x300 box split into two rooms by a wall at x=200.
const box = () => [
  { id: 'top', x1: 50, y1: 50, x2: 350, y2: 50, thickness: 10, extendEnds: true },
  { id: 'bot', x1: 50, y1: 250, x2: 350, y2: 250, thickness: 10, extendEnds: true },
  { id: 'lft', x1: 50, y1: 50, x2: 50, y2: 250, thickness: 10, extendEnds: true },
  { id: 'rgt', x1: 350, y1: 50, x2: 350, y2: 250, thickness: 10, extendEnds: true },
  { id: 'mid', x1: 200, y1: 50, x2: 200, y2: 250, thickness: 6 },
];

test('two closed rooms', () => {
  const r = computeRooms(box(), [], 400, 300, { minArea: 100 });
  assert.equal(r.rooms.length, 2);
});

test('door keeps rooms separate, removing it merges them', () => {
  const cut = cutOpening(box(), 'mid', 200, 150, 40, 'door');
  assert.ok(cut);
  assert.equal(cut.walls.filter((w) => w.x1 === 200).length, 2, 'wall split in two');
  assert.equal(Math.round(Math.hypot(cut.opening.x2 - cut.opening.x1, cut.opening.y2 - cut.opening.y1)), 40);
  assert.equal(computeRooms(cut.walls, [cut.opening], 400, 300, { minArea: 100 }).rooms.length, 2);
  assert.equal(computeRooms(cut.walls, [], 400, 300, { minArea: 100 }).rooms.length, 1);
});

test('deleting the middle wall merges rooms', () => {
  const r = computeRooms(box().filter((w) => w.id !== 'mid'), [], 400, 300, { minArea: 100 });
  assert.equal(r.rooms.length, 1);
  assert.ok(r.rooms[0].areaPx > 280 * 190);
});

test('hit testing, snapping and axis lock', () => {
  const ws = box();
  assert.equal(hitTest(201, 120, ws, [], 2)?.id, 'mid');
  assert.equal(hitTest(120, 120, ws, [], 2), null);
  assert.deepEqual(snapPoint(347, 53, ws, 8), [350, 50]);
  assert.deepEqual(axisLock(0, 0, 100, 12), [100, 0]);
  assert.deepEqual(axisLock(0, 0, 10, 90), [0, 90]);
});

test('opening too wide for the wall is refused', () => {
  assert.equal(cutOpening(box(), 'mid', 200, 150, 500, 'door'), null);
});

test('drawing mode: grid snapping and page scale', async () => {
  const { snapToGrid, snapDraw, drawingScale } = await import('../src/lib/geometry.js');
  assert.deepEqual(snapToGrid(12, 23, 5), [10, 25]);
  assert.deepEqual(snapToGrid(12, 23, 0), [12, 23], 'step 0 means no grid');
  // A wall end close by wins over the grid.
  const walls = [{ id: 'a', x1: 103, y1: 47, x2: 200, y2: 47, thickness: 8 }];
  assert.deepEqual(snapDraw(101, 49, walls, 6, 5), [103, 47, true]);
  assert.deepEqual(snapDraw(152, 81, walls, 6, 5), [150, 80, false]);
  // Pages stay small enough for room finding, at a round scale.
  assert.equal(drawingScale(20, 15), 50);
  assert.equal(drawingScale(60, 30), 40);
  assert.equal(drawingScale(200, 100), 10);
  for (const m of [3, 20, 49, 50, 51, 100, 125, 200]) assert.ok(m * drawingScale(m, 1) <= 2500);
});

test('resizing a wall keeps a rectangle rectangular', async () => {
  const { resizeWall } = await import('../src/lib/geometry.js');
  // box(): 300 x 200 rectangle with a T-junction wall "mid" at x=200 from top to bottom.
  const r = resizeWall(box(), [], 'top', 400, 2); // top runs 50→350, grow right by 100
  assert.ok(r);
  const w = Object.fromEntries(r.walls.map((x) => [x.id, x]));
  assert.deepEqual([w.top.x1, w.top.x2], [50, 450]);
  assert.deepEqual([w.rgt.x1, w.rgt.x2], [450, 450], 'right wall shifted whole');
  assert.deepEqual([w.bot.x1, w.bot.x2], [50, 450], 'bottom wall stretched with it');
  assert.deepEqual([w.lft.x1, w.lft.x2, w.mid.x1], [50, 50, 200], 'left and middle walls untouched');
  // Growing from the other end moves the left side instead.
  const l = Object.fromEntries(resizeWall(box(), [], 'top', 350, 1).walls.map((x) => [x.id, x]));
  assert.deepEqual([l.top.x1, l.lft.x1, l.lft.x2, l.bot.x1, l.rgt.x1], [0, 0, 0, 0, 350]);
  assert.equal(resizeWall(box(), [], 'top', 0.5, 2), null, 'too short is refused');
});

test('resizing a wall shifts openings along the way and T-junction walls', async () => {
  const { resizeWall, cutOpening } = await import('../src/lib/geometry.js');
  // Window in the right wall, and a wall meeting the right wall part-way (T-junction).
  let walls = [...box(), { id: 'shelf', x1: 200, y1: 150, x2: 350, y2: 150, thickness: 6 }];
  const cut = cutOpening(walls, 'rgt', 350, 100, 40, 'window');
  const r = resizeWall(cut.walls, [cut.opening], 'top', 350, 2);
  assert.ok(r);
  assert.ok(r.openings[0].x1 === 400 && r.openings[0].x2 === 400, 'window moved with the right wall');
  const shelf = r.walls.find((w) => w.id === 'shelf');
  assert.deepEqual([shelf.x1, shelf.x2], [200, 400], 'T-junction wall stretched to stay attached');
});

test('placing an opening exactly along its wall', async () => {
  const { cutOpening, openingSpan, placeOpening } = await import('../src/lib/geometry.js');
  const cut = cutOpening(box(), 'top', 100, 50, 40, 'window'); // top 50→350, window 80→120
  const id = cut.opening.id;
  const sp = openingSpan(cut.walls, [cut.opening], id);
  assert.deepEqual([sp.total, sp.offset, sp.width, sp.rest], [300, 30, 40, 230]);
  const moved = placeOpening(cut.walls, [cut.opening], id, 100, 60);
  const o = moved.openings[0];
  assert.deepEqual([o.x1, o.x2], [150, 210]);
  const pieces = moved.walls.filter((w) => w.y1 === 50 && w.y2 === 50).map((w) => [Math.min(w.x1, w.x2), Math.max(w.x1, w.x2)]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(pieces, [[50, 150], [210, 350]]);
  // Flush against a corner: no zero-length piece is left behind.
  const flush = placeOpening(cut.walls, [cut.opening], id, 0, 40);
  assert.equal(flush.walls.filter((w) => w.y1 === 50 && w.y2 === 50).length, 1);
  assert.equal(placeOpening(cut.walls, [cut.opening], id, 280, 40), null, 'does not fit');
});

test('room tool and typed input', async () => {
  const { roomWalls, parseTyped } = await import('../src/lib/geometry.js');
  const four = roomWalls([0, 0], [100, 60], 5);
  assert.equal(four.length, 4);
  // A second room sharing the side x=100 does not draw that wall twice.
  const next = roomWalls([160, 0], [100, 60], 5, four);
  assert.equal(next.length, 3);
  assert.deepEqual(parseTyped('4.2'), [4.2]);
  assert.deepEqual(parseTyped('4,5x3'), [4.5, 3]);
  assert.deepEqual(parseTyped('4 * 3'), [4, 3]);
  assert.deepEqual(parseTyped('4x'), [4]);
  assert.deepEqual(parseTyped(''), []);
});

test('furniture: hit testing, rotation and grid snapping', async () => {
  const { newItem, hitItem, rotateItem, itemHalf, snapItem } = await import('../src/lib/furniture.js');
  const bed = newItem('bed', 100, 100, 50); // 1.6 × 2.0 m → 80 × 100 px
  assert.deepEqual(itemHalf(bed), [40, 50]);
  assert.ok(hitItem(135, 145, [bed]));
  assert.equal(hitItem(145, 100, [bed]), null);
  const turned = rotateItem(bed, 90);
  assert.equal(turned.rot, 90);
  assert.deepEqual(itemHalf(turned), [50, 40]);
  assert.ok(hitItem(145, 100, [turned]), 'rotated bed is wider than deep');
  assert.equal(rotateItem(turned, 270).rot, 0);
  // Top-left corner lands on the 5 px grid.
  const [x, y] = snapItem(turned, 102, 98, 5);
  assert.deepEqual([x - 50, y - 40], [50, 60]);
});

test('templates build closed, named rooms', async () => {
  const { TEMPLATES, buildTemplate, templatePage } = await import('../src/lib/templates.js');
  const expected = { studio: 2, house2: 4 };
  for (const t of TEMPLATES.filter((x) => x.size)) {
    const ppm = 40;
    const pg = templatePage(t);
    const W = Math.round(pg.w * ppm), H = Math.round(pg.h * ppm);
    const doc = buildTemplate(t, ppm);
    assert.ok(doc.walls.some((w) => w.kind === 'exterior') && doc.walls.some((w) => w.kind === 'interior'));
    const r = computeRooms(doc.walls, doc.openings, W, H, { minArea: ppm * ppm });
    assert.equal(r.rooms.length, expected[t.id], `${t.id}: room count`);
    const named = new Set(doc.roomNames.map((n) => r.labels[Math.round(n.y) * W + Math.round(n.x)]));
    assert.equal(named.size, expected[t.id], `${t.id}: each name is in its own room`);
    assert.ok(!named.has(0), `${t.id}: no name outside a room`);
    assert.equal(doc.items.length, t.items.length);
  }
});

test('wall types from which side the outside is on', async () => {
  const { classifyWalls } = await import('../src/lib/geometry.js');
  const ws = box();
  const r = computeRooms(ws, [], 400, 300, { minArea: 100 });
  const k = Object.fromEntries(classifyWalls(ws, r.labels, 400, 300).map((w) => [w.id, w.kind]));
  assert.deepEqual(k, { top: 'exterior', bot: 'exterior', lft: 'exterior', rgt: 'exterior', mid: 'interior' });
  // Existing types are kept unless forced.
  const pre = ws.map((w) => (w.id === 'top' ? { ...w, kind: 'interior' } : w));
  assert.equal(classifyWalls(pre, r.labels, 400, 300).find((w) => w.id === 'top').kind, 'interior');
  assert.equal(classifyWalls(pre, r.labels, 400, 300, true).find((w) => w.id === 'top').kind, 'exterior');
});

test('furniture snaps flat against walls', async () => {
  const { newItem, snapToWalls } = await import('../src/lib/furniture.js');
  const sofa = newItem('sofa', 0, 0, 50); // 100 × 45 px
  // Inside the box, its back 6 px below the inner face of the top wall (y = 50 + 5).
  const [x, y] = snapToWalls(sofa, 120, 55 + 22.5 + 6, box(), 10);
  assert.equal(x, 120);
  assert.equal(y, 55 + 22.5);
  // Too far away: unchanged.
  assert.deepEqual(snapToWalls(sofa, 120, 150, box(), 10), [120, 150]);
  // Near the left wall too: snaps on both axes.
  assert.deepEqual(snapToWalls(sofa, 55 + 50 + 4, 55 + 22.5 + 3, box(), 10), [105, 77.5]);
});

test('door swing and a new floor from the outer walls', async () => {
  const { doorSwing } = await import('../src/lib/geometry.js');
  const { floorAbove, newLevel } = await import('../src/lib/levels.js');
  const s = doorSwing({ x1: 0, y1: 0, x2: 10, y2: 0 });
  assert.deepEqual([s.hinge, s.nx + 0, s.ny, s.W], [[0, 0], 0, 1, 10]);
  const f = doorSwing({ x1: 0, y1: 0, x2: 10, y2: 0, hinge: 2, swing: -1 });
  assert.deepEqual([f.hinge, f.nx + 0, f.ny], [[10, 0], 0, 1]);

  const ws = box().map((w) => ({ ...w, kind: w.id === 'mid' ? 'interior' : 'exterior' }));
  const front = cutOpening(ws, 'bot', 120, 250, 40, 'door');
  const inner = cutOpening(front.walls, 'mid', 200, 150, 40, 'door');
  const ground = newLevel('Ground floor', inner.walls, [front.opening, inner.opening], []);
  const up = floorAbove(ground, 'Floor 1');
  assert.equal(up.walls.length, 5, 'outer walls only (bottom wall in two pieces)');
  assert.ok(up.walls.every((w) => w.kind === 'exterior'));
  assert.equal(up.openings.length, 1);
  assert.equal(up.openings[0].type, 'window', 'front door becomes a window upstairs');
  assert.ok(up.walls.every((w) => !ground.walls.some((g) => g.id === w.id)), 'new ids');
});

test('gaps between walls are found and closed so rooms close', async () => {
  const { findGaps, closeGaps } = await import('../src/lib/geometry.js');
  const rooms = (ws) => computeRooms(ws, [], 400, 300, { minArea: 100 }).rooms.length;
  // Middle wall stops 20px short of the top wall (T-junction), right wall has a gap in line,
  // and the bottom-left corner is open with both walls short.
  const ws = box().map((w) => ({ ...w, extendEnds: false }));
  const get = (id) => ws.find((w) => w.id === id);
  get('mid').y1 = 75;
  ws.push({ ...get('rgt'), id: 'rgt2', y1: 160 }); get('rgt').y2 = 140;
  get('bot').x1 = 70; get('lft').y2 = 230;
  assert.equal(findGaps(box(), [], 30).length, 0, 'a closed plan has no gaps');
  const gaps = findGaps(ws, [], 30);
  assert.equal(gaps.length, 3, JSON.stringify(gaps));
  assert.ok(gaps.every((g) => g.fix === 'move'));
  assert.ok(rooms(ws) < 2);
  const fixed = closeGaps(ws, gaps);
  assert.equal(findGaps(fixed, [], 30).length, 0);
  assert.equal(rooms(fixed), 2);
  const mid = fixed.find((w) => w.id === 'mid');
  assert.deepEqual([mid.x1, mid.y1], [200, 50]);
  // Gaps wider than the limit are left alone.
  assert.equal(findGaps(ws, [], 5).length, 0);
});

test('roof outline, overhang and shapes', async () => {
  const { footprint, dilate, rectangles, roofPlan } = await import('../src/lib/roof.js');
  const area = (rs) => rs.reduce((a, [x0, y0, x1, y1]) => a + (x1 - x0) * (y1 - y0), 0);
  // box() is 300 x 200 px between wall centres, walls 10 px thick: 310 x 210 outside. 10 px = 1 m here.
  const fp = footprint(box(), [], 1);
  assert.ok(Math.abs(area(rectangles(fp)) - 310 * 210) / (310 * 210) < 0.03, 'covers the building to its outer faces');
  assert.ok(Math.abs(area(rectangles(dilate(fp, 5))) - 320 * 220) / (320 * 220) < 0.03, 'overhang all round');
  // An L-shaped building: the flat roof does not cover the missing corner.
  const L = [
    { id: 'a', x1: 0, y1: 0, x2: 200, y2: 0, thickness: 10 }, { id: 'b', x1: 200, y1: 0, x2: 200, y2: 100, thickness: 10 },
    { id: 'c', x1: 200, y1: 100, x2: 100, y2: 100, thickness: 10 }, { id: 'd', x1: 100, y1: 100, x2: 100, y2: 200, thickness: 10 },
    { id: 'e', x1: 100, y1: 200, x2: 0, y2: 200, thickness: 10 }, { id: 'f', x1: 0, y1: 200, x2: 0, y2: 0, thickness: 10 },
  ].map((w) => ({ ...w, extendEnds: true }));
  const flat = roofPlan(L, [], 10, { kind: 'flat', overhang: 0 });
  const a = area(flat.rects);
  assert.ok(a > 330 && a < 350, `L-shape: three 10 x 10 m squares (300 m²) plus half a wall all round (~41 m²), got ${a}`);
  // Gable over the 31 x 21 m box (ppm 10): ridge along x, rise = half the depth × tan(pitch).
  const g = roofPlan(box(), [], 10, { kind: 'gable', pitch: 45, overhang: 1 });
  assert.equal(g.alongX, true);
  assert.ok(Math.abs(g.rise - 10.5) < 0.2, String(g.rise));
  assert.ok(Math.abs(g.eaveDrop - 1) < 1e-9);
  assert.ok(Math.abs(g.x0 - 3.5) < 0.2 && Math.abs(g.x1 - 36.5) < 0.2, `${g.x0} ${g.x1}`);
  assert.equal(roofPlan(box(), [], 10, { kind: 'none' }), null);
});

test('plan sheets: exact scale, pages and labels', async () => {
  const { buildSheets, chooseLayout } = await import('../src/lib/printplan.js');
  assert.deepEqual(chooseLayout([12, 9]), { paper: 'A3', scale: 50, fit: true });
  assert.deepEqual(chooseLayout([7, 6]), { paper: 'A4', scale: 50, fit: true });
  assert.deepEqual(chooseLayout([12, 9], 'A4'), { paper: 'A4', scale: 100, fit: true });
  assert.equal(chooseLayout([40, 30], 'A4', 50).fit, false);
  // box() at 50 px/m: 6 x 4 m between wall centres.
  const floor = { name: 'Ground floor', walls: box(), openings: [], items: [], rooms: [{ id: 1, areaPx: 50 * 50 * 11, label: [120, 150] }], roomNames: { 1: 'Kitchen & <dining>' } };
  const s = buildSheets({ floors: [floor, { ...floor, name: 'Floor 1' }], ppm: 50, title: 'Test house', scale: 100, paper: 'A4' });
  assert.equal(s.pages, 2);
  assert.match(s.html, /size: A4 landscape/);
  assert.match(s.html, /Kitchen &amp; &lt;dining&gt;/);
  assert.match(s.html, /11\.0 m²/);
  assert.match(s.html, /Scale 1:100 on A4/);
  assert.match(s.html, />6\.00</, 'wall length');
  // 6 m wall at 1:100 is 60 mm on paper: the top wall polygon spans 60 mm (+ the 10 px thickness = 2 mm of end caps).
  const pts = s.html.match(/class="wall [^"]*" points="([^"]+)"/)[1].split(' ').map((p) => p.split(',').map(Number));
  const xs = pts.map((p) => p[0]);
  assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - 62) < 0.05, String(Math.max(...xs) - Math.min(...xs)));
  assert.equal(buildSheets({ floors: [{ ...floor, walls: [] }], ppm: 50, title: 't' }), null);
});

test('a wall bent into an arc keeps its ends and passes through the bulge', async () => {
  const { arcWall } = await import('../src/lib/geometry.js');
  let n = 0;
  const w = { id: 'w', x1: 0, y1: 0, x2: 100, y2: 0, thickness: 6, kind: 'exterior', facade: 'brick' };
  for (const bulge of [20, -20, 70]) {
    const parts = arcWall(w, bulge, 10, () => `n${n++}`);
    assert.ok(parts.length >= 6);
    assert.deepEqual([parts[0].x1, parts[0].y1], [0, 0]);
    assert.deepEqual([parts.at(-1).x2, parts.at(-1).y2], [100, 0]);
    for (let i = 1; i < parts.length; i++) assert.deepEqual([parts[i].x1, parts[i].y1], [parts[i - 1].x2, parts[i - 1].y2], 'a chain');
    // Left of +x is −y (−dy, dx) = (0, 1)? (−0, 1): +y. The middle of the chain is at the bulge.
    const ys = parts.flatMap((p) => [p.y1, p.y2]);
    const far = bulge > 0 ? Math.max(...ys) : Math.min(...ys);
    assert.ok(Math.abs(far - bulge) < 1.5, `${far} vs ${bulge}`);
    assert.ok(parts.every((p) => p.kind === 'exterior' && p.facade === 'brick' && p.thickness === 6));
  }
});
