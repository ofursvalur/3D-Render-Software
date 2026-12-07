import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRooms } from '../src/detection/core.js';
import { cutOpening } from '../src/lib/geometry.js';
import { roomParts, wallPaint } from '../src/lib/roomtools.js';
import { boxSelect, moveParts, rotateParts, copyParts, pasteParts, deleteParts, selectAll } from '../src/lib/selection.js';

// 400x300 page, ppm 20: a box with two rooms, left (x 50..200) and right (x 200..350), and a door in the middle wall.
const PPM = 20;
const house = () => {
  const walls = [
    { id: 'top', x1: 50, y1: 50, x2: 350, y2: 50, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: 'bot', x1: 50, y1: 250, x2: 350, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: 'lft', x1: 50, y1: 50, x2: 50, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: 'rgt', x1: 350, y1: 50, x2: 350, y2: 250, thickness: 10, extendEnds: true, kind: 'exterior' },
    { id: 'mid', x1: 200, y1: 50, x2: 200, y2: 250, thickness: 6, kind: 'interior' },
  ];
  const cut = cutOpening(walls, 'mid', 200, 150, 40, 'door');
  return { walls: cut.walls, openings: [cut.opening], items: [{ id: 'bed', type: 'bed', x: 100, y: 100, w: 40, d: 50, rot: 0 }] };
};
const rooms = (d) => computeRooms(d.walls, d.openings, 400, 300, { minArea: 100 });
const roomAt = (r, x, y) => r.labels[y * 400 + x];

test('a room is picked with its walls, door and furniture', () => {
  const d = house();
  const r = rooms(d);
  const left = roomAt(r, 100, 150);
  const p = roomParts(left, r.labels, 400, 300, PPM, d.walls, d.openings, d.items);
  const ids = p.sel.map((s) => s.id);
  for (const id of ['top', 'bot', 'lft', 'bed']) assert.ok(ids.includes(id), `${id} in the room`);
  assert.ok(!ids.includes('rgt'), 'the far wall is not');
  assert.ok(p.sel.some((s) => s.kind === 'opening'), 'the door is');
  // The outer walls are cut back to the room: the top wall then runs from x 50 to the middle wall at 200.
  const top = p.clip.find((w) => w.id === 'top');
  assert.ok(Math.abs(top.x1 - 50) < 1 && Math.abs(top.x2 - 200) < 1, `top wall clipped to ${top.x1}..${top.x2}`);
});

test('wall paint covers the faces along a painted room and nothing else', () => {
  const d = house();
  const r = rooms(d);
  const left = roomAt(r, 100, 150);
  const panels = wallPaint([...d.walls, ...d.openings], r.labels, 400, 300, PPM, { [left]: '#b9c4ab' });
  assert.ok(panels.length >= 4);
  const top = panels.filter((p) => p.seg.id === 'top');
  assert.equal(top.length, 1, 'one stretch on the top wall');
  assert.ok(top[0].a <= 5 && Math.abs(top[0].b - 150) < 8, `top wall painted ${top[0].a}..${top[0].b}`);
  assert.equal(top[0].s, 1, 'on the inside face (below the wall in the plan)');
  assert.ok(!panels.some((p) => p.seg.id === 'rgt'), 'the other room\'s far wall is not painted');
  // The middle wall is painted on the left side only, and over the door too.
  const mids = panels.filter((p) => p.seg.x1 === 200 && p.seg.x2 === 200);
  assert.ok(mids.length >= 2 && new Set(mids.map((p) => p.s)).size === 1);
});

test('box selection takes what lies wholly inside', () => {
  const d = house();
  const sel = boxSelect([40, 40], [210, 260], d.walls, d.openings, d.items);
  const ids = sel.map((s) => s.id);
  assert.ok(ids.includes('lft') && ids.includes('bed'));
  assert.ok(!ids.includes('top'), 'the top wall sticks out of the box');
  assert.equal(sel.filter((s) => s.kind === 'opening').length, 1);
});

test('moving a wall takes its door along and stretches the walls joined to it', () => {
  const d = house();
  const midTop = d.walls.find((w) => w.x1 === 200 && w.y1 === 50);
  const r = moveParts(d, [{ kind: 'wall', id: midTop.id }], 30, 0);
  // Both halves of the middle wall and the door moved 30 px to the right.
  for (const w of r.walls.filter((x) => x.kind === 'interior')) assert.equal(w.x1, 230);
  assert.equal(r.openings[0].x1, 230);
  // The top and bottom walls meet the middle wall part-way along, so they stay as they are.
  assert.deepEqual(r.walls.find((w) => w.id === 'top'), d.walls.find((w) => w.id === 'top'));
  assert.equal(computeRooms(r.walls, r.openings, 400, 300, { minArea: 100 }).rooms.length, 2, 'still two rooms');

  // Moving the right-hand wall: the top and bottom walls stretch with it.
  const m2 = moveParts(d, [{ kind: 'wall', id: 'rgt' }], 20, 0);
  assert.equal(m2.walls.find((w) => w.id === 'top').x2, 370);
  assert.equal(m2.walls.find((w) => w.id === 'bot').x2, 370);
  assert.equal(computeRooms(m2.walls, m2.openings, 400, 300, { minArea: 100 }).rooms.length, 2);
});

test('copy and paste: a copy of a room is added, nothing already there is doubled', () => {
  const d = house();
  const all = selectAll(d);
  const clip = copyParts(d, all);
  assert.equal(clip.walls.length, d.walls.length);
  // Pasting in place adds nothing.
  assert.equal(pasteParts(d, clip, 0, 0).sel.length, 0);
  // On an upper floor that already has the outer walls (door turned window), only the inside is added.
  const upper = { walls: d.walls.filter((w) => w.kind === 'exterior'), openings: [], items: [] };
  const r = pasteParts(upper, clip, 0, 0);
  assert.equal(r.walls.filter((w) => w.kind === 'exterior').length, 4, 'outer walls not doubled');
  assert.equal(r.walls.filter((w) => w.kind === 'interior').length, 2);
  assert.equal(r.openings.length, 1);
  assert.equal(r.items.length, 1);
  // Shifted: everything new, new ids.
  const s = pasteParts(d, clip, 0, 400);
  assert.equal(s.walls.length, d.walls.length * 2);
  assert.ok(s.walls.every((w, i, a) => a.findIndex((x) => x.id === w.id) === i), 'ids are unique');
});

test('a door pasted onto an existing wall is cut into it', () => {
  const d = house();
  const clip = copyParts(d, selectAll(d));
  const plainBox = { walls: [{ id: 'm', x1: 200, y1: 50, x2: 200, y2: 250, thickness: 6 }], openings: [], items: [] };
  const r = pasteParts(plainBox, { ...clip, walls: [], items: [] }, 0, 0);
  assert.equal(r.openings.length, 1);
  assert.equal(r.walls.length, 2, 'the wall is split around the door');
  assert.equal(computeRooms([...house().walls.filter((w) => w.kind === 'exterior'), ...r.walls], r.openings, 400, 300, { minArea: 100 }).rooms.length, 2);
});

test('rotating a selection a quarter turn and deleting several things', () => {
  const d = house();
  const r = rotateParts(d, [{ kind: 'item', id: 'bed' }]);
  const bed = r.items[0];
  assert.equal(bed.rot, 90);
  assert.ok(Math.abs(bed.x - 100) < 0.2 && Math.abs(bed.y - 100) < 0.2, 'turned in place');
  const door = d.openings[0];
  const del = deleteParts(d, [{ kind: 'opening', id: door.id }, { kind: 'item', id: 'bed' }]);
  assert.equal(del.openings.length, 0);
  assert.equal(del.items.length, 0);
  assert.equal(del.walls.length, d.walls.length + 1, 'the doorway is filled with wall');
});

test('a new floor gets only the walls with the outside on one side, even when every wall is typed exterior', async () => {
  const { floorAbove } = await import('../src/lib/levels.js');
  const d = house();
  const drawn = { ...d, walls: d.walls.map((w) => ({ ...w, kind: 'exterior' })) }; // drawn by hand with the default type
  const r = rooms(drawn);
  const up = floorAbove(drawn, 'Floor 1', r.labels, 400, 300);
  assert.deepEqual(up.walls.map((w) => w.x1 === 200 && w.x2 === 200).filter(Boolean), [], 'the middle wall is not copied');
  assert.equal(up.walls.length, 4);
  assert.equal(up.openings.length, 0, 'the inside door is not copied');
  // Without room information it falls back to the wall types.
  assert.equal(floorAbove(drawn, 'Floor 1').walls.length, drawn.walls.length);
});

test('a stair opening gets a railing on three sides, none along a wall', async () => {
  const { stairRails } = await import('../src/lib/furniture.js');
  const st = { type: 'stairs', x: 100, y: 100, w: 20, d: 60, rot: 0 }; // back (top of the flight) at y = 70
  const free = stairRails(st, [], 20);
  assert.equal(free.length, 3);
  assert.ok(!free.some((e) => e.y1 === 70 && e.y2 === 70), 'no railing where you step off');
  // Against a wall on its left side (x = 90): only the front and the right side.
  const wall = { x1: 88, y1: 0, x2: 88, y2: 300, thickness: 4 };
  const r = stairRails(st, [wall], 20);
  assert.equal(r.length, 2);
  assert.ok(!r.some((e) => e.x1 === 90 && e.x2 === 90));
  // Turned a quarter: still three sides, now rotated.
  assert.equal(stairRails({ ...st, rot: 90 }, [], 20).length, 3);
});

test('the printed plan of an upper floor shows the stair opening and its railing', async () => {
  const { buildSheets } = await import('../src/lib/printplan.js');
  const ground = { name: 'Ground floor', walls: house().walls, openings: [], items: [{ id: 's', type: 'stairs', x: 120, y: 150, w: 20, d: 60, rot: 0 }], rooms: [], roomNames: {} };
  const upper = { name: 'Floor 1', walls: house().walls.filter((w) => w.kind === 'exterior'), openings: [], items: [], rooms: [], roomNames: {}, below: ground };
  const sheet = buildSheets({ floors: [ground, upper], ppm: PPM, title: 'T' });
  assert.equal((sheet.html.match(/class="rail"/g) || []).length, 3);
  assert.equal((sheet.html.match(/class="void"/g) || []).length, 1);
});

test('a separately scanned floor is fitted onto the outer walls of the floor below', async () => {
  const { fitFloor, transformFloor } = await import('../src/lib/align.js');
  const below = house().walls; // outline 50..350 x 50..250
  // The same outline on another scan: half the size and shifted.
  const scan = below.filter((w) => w.kind === 'exterior').map((w) => ({ ...w, x1: w.x1 / 2 + 300, y1: w.y1 / 2 + 40, x2: w.x2 / 2 + 300, y2: w.y2 / 2 + 40, thickness: 5 }));
  const t = fitFloor(scan, below, 10, 20);
  assert.ok(t.fitted);
  assert.ok(Math.abs(t.s - 2) < 1e-9);
  const placed = transformFloor({ walls: scan, openings: [] }, t);
  const top = placed.walls.find((w) => w.id === 'top');
  assert.deepEqual([top.x1, top.y1, top.x2, top.y2], [50, 50, 350, 50]);
  assert.equal(top.thickness, 10);
  // A different shape is not stretched: only the two images' scales are used.
  const odd = scan.map((w) => ({ ...w, y1: w.y1 * 3, y2: w.y2 * 3 }));
  const t2 = fitFloor(odd, below, 10, 20);
  assert.ok(!t2.fitted);
  assert.equal(t2.s, 2);
});
