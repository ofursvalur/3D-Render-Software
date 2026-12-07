import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRooms } from '../src/detection/core.js';
import { roomOutlines } from '../src/lib/outline.js';
import { cutOpening } from '../src/lib/geometry.js';
import { buildModel } from '../src/lib/bim.js';
import { buildSchedules, scheduleHtml, scheduleXlsx } from '../src/lib/schedule.js';
import { crc32 } from '../src/lib/xlsx.js';

const PPM = 20;
// A 15 × 10 m box (centre lines), split in two by an inside wall, with a door and two windows.
function project() {
  let walls = [
    { id: 'a', x1: 50, y1: 50, x2: 350, y2: 50, thickness: 6, extendEnds: true, kind: 'exterior' },
    { id: 'b', x1: 350, y1: 50, x2: 350, y2: 250, thickness: 6, extendEnds: true, kind: 'exterior' },
    { id: 'c', x1: 350, y1: 250, x2: 50, y2: 250, thickness: 6, extendEnds: true, kind: 'exterior' },
    { id: 'd', x1: 50, y1: 250, x2: 50, y2: 50, thickness: 6, extendEnds: true, kind: 'exterior' },
    { id: 'm', x1: 200, y1: 50, x2: 200, y2: 250, thickness: 2, extendEnds: false, kind: 'interior' },
  ];
  const openings = [];
  const pointOn = (id, t) => { const w = walls.find((x) => x.id === id); return [w.x1 + (w.x2 - w.x1) * t, w.y1 + (w.y2 - w.y1) * t]; };
  const cut = (id, t, type, wPx) => { const r = cutOpening(walls, id, ...pointOn(id, t), wPx, type); walls = r.walls; openings.push(r.opening); return r; };
  cut('a', 0.25, 'window', 1.2 * PPM);
  cut('c', 0.3, 'window', 1.2 * PPM);
  cut('m', 0.5, 'door', 0.9 * PPM);
  return { walls, openings };
}

test('room schedule: rooms, areas per floor, doors and windows, walls', () => {
  const { walls, openings } = project();
  const levels = [{ id: 'g', name: 'Ground floor', walls, openings, items: [] }];
  const r0 = computeRooms(walls, openings, 400, 300, { minArea: 100 });
  roomOutlines(r0.labels, r0.rooms, 400, 300, [...walls, ...openings]);
  const rooms = [r0];
  const info = [Object.fromEntries(rooms[0].rooms.map((r, i) => [r.id, { name: i ? 'Bedroom' : 'Living room' }]))];
  const m = buildModel({ name: 'Box', levels, rooms, roomInfo: info, settings: { wallHeight: 2.5, doorHeight: 2.1, sillHeight: 0.9, windowTop: 2.1 }, ppm: PPM, width: 400, height: 300 });
  const sc = buildSchedules(m);
  assert.equal(sc.rooms.length, 2);
  assert.deepEqual(sc.rooms.map((r) => r.name).sort(), ['Bedroom', 'Living room']);
  // Inside the walls: (7.5 − 0.15 − 0.05) × (10 − 0.3) each.
  for (const r of sc.rooms) assert.ok(Math.abs(r.area - 7.3 * 9.7) < 0.05, `${r.area}`);
  assert.ok(Math.abs(sc.totals.net - 2 * 7.3 * 9.7) < 0.1);
  assert.ok(Math.abs(sc.totals.gross - 15.3 * 10.3) < 0.1, `gross ${sc.totals.gross}`);
  assert.equal(sc.totals.doors, 1);
  assert.equal(sc.totals.windows, 2);
  const w = sc.openings.find((o) => o.kind === 'window');
  assert.equal(w.mark, 'W1'); assert.equal(w.count, 2); assert.equal(w.sill, 0.9);
  assert.ok(Math.abs(sc.walls[0].openArea - 2 * 1.2 * 1.2) < 0.01);
  const html = scheduleHtml(sc, { title: 'Box', date: new Date('2026-01-01') });
  assert.match(html, /Living room/);
  assert.match(html, /W1/);
});

test('the Excel file is a valid zip with four sheets', () => {
  const { walls, openings } = project();
  const levels = [{ id: 'g', name: 'Ground floor', walls, openings, items: [] }];
  const r0 = computeRooms(walls, openings, 400, 300, { minArea: 100 });
  roomOutlines(r0.labels, r0.rooms, 400, 300, [...walls, ...openings]);
  const rooms = [r0];
  const m = buildModel({ name: 'Box', levels, rooms, settings: { wallHeight: 2.5, doorHeight: 2.1, sillHeight: 0.9, windowTop: 2.1 }, ppm: PPM, width: 400, height: 300 });
  const bytes = scheduleXlsx(buildSchedules(m));
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(dv.getUint32(0, true), 0x04034b50, 'starts with a zip entry');
  const end = bytes.length - 22;
  assert.equal(dv.getUint32(end, true), 0x06054b50, 'ends with the zip directory');
  assert.equal(dv.getUint16(end + 10, true), 9, '5 package files and 4 sheets');
  const text = new TextDecoder().decode(bytes);
  assert.match(text, /<sheet name="Doors and windows"/);
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});
