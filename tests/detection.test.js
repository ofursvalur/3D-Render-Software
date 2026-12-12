import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { rgbaToGray, detectPlan, computeRooms, innerWindows } from '../src/detection/core.js';

function load(file) {
  const buf = fs.readFileSync(new URL(`../${file}`, import.meta.url));
  const img = file.endsWith('.png') ? PNG.sync.read(buf) : jpeg.decode(buf, { useTArray: true });
  return { gray: rgbaToGray(img.data, img.width, img.height), w: img.width, h: img.height };
}

for (const [file, ppmTrue] of [['samples/sample-plan.png', 50], ['samples/sample-scan.jpg', 50], ['tests/fixtures/plan-x1.9.png', 94.7], ['tests/fixtures/scan-x1.9.jpg', 94.7], ['tests/fixtures/plan-x0.6-upscaled.png', 30 * 1400 / 570]]) {
  test(`detects walls, openings and rooms in ${file}`, () => {
    const { gray, w, h } = load(file);
    const t0 = performance.now();
    const r = detectPlan(gray, w, h);
    const rooms = computeRooms(r.walls, r.openings, w, h, { minArea: (r.pxPerMeter ** 2) * 1 });
    const ms = performance.now() - t0;
    const doors = r.openings.filter((o) => o.type === 'door').length;
    const windows = r.openings.filter((o) => o.type === 'window').length;
    console.log(file, { walls: r.walls.length, doors, windows, rooms: rooms.rooms.length, ppm: r.pxPerMeter.toFixed(1), est: r.estimate, ms: Math.round(ms) });
    console.log(rooms.rooms.map((x) => (x.areaPx / ppmTrue ** 2).toFixed(1) + 'm²').join(' '));
    assert.ok(r.walls.length >= 10 && r.walls.length <= 30, 'wall count');
    assert.equal(doors, 5, 'doors');
    assert.equal(windows, 5, 'windows');
    assert.equal(rooms.rooms.length, 4, 'rooms');
  });
}

test('a plan with the rooms filled in colour and grey furniture on top: the same walls, doors, windows and rooms', () => {
  const img = PNG.sync.read(fs.readFileSync(new URL('../samples/sample-plan.png', import.meta.url)));
  const { width: w, height: h, data } = img;
  const plain = detectPlan(rgbaToGray(data, w, h), w, h);
  // Fill the paper inside the building with mustard and orange (as on a sales plan), and draw grey furniture lines.
  const d = Uint8ClampedArray.from(data);
  const xs = plain.walls.flatMap((s) => [s.x1, s.x2]), ys = plain.walls.flatMap((s) => [s.y1, s.y2]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  for (let y = Math.ceil(y0); y < y1; y++) for (let x = Math.ceil(x0); x < x1; x++) {
    const j = (y * w + x) * 4;
    if (d[j] > 200 && d[j + 1] > 200 && d[j + 2] > 200) d.set(x < (x0 + x1) / 2 ? [205, 160, 55] : [240, 190, 120], j);
  }
  for (let k = 0; k < 6; k++) {
    const y = Math.round(y0 + ((k + 1) * (y1 - y0)) / 7);
    for (let x = Math.round(x0 + 30); x < x0 + 90; x++) d.set([120, 120, 120], (y * w + x) * 4);
  }
  const gray = rgbaToGray(d, w, h);
  assert.equal(gray.colourful, true);
  const r = detectPlan(gray, w, h);
  const rooms = computeRooms(r.walls, r.openings, w, h, { minArea: r.pxPerMeter ** 2 });
  assert.equal(r.openings.filter((o) => o.type === 'door').length, 5, 'doors');
  assert.equal(r.openings.filter((o) => o.type === 'window').length, 5, 'windows');
  assert.equal(rooms.rooms.length, 4, 'rooms');
  assert.ok(Math.abs(r.walls.length - plain.walls.length) <= 2, `walls ${r.walls.length} vs ${plain.walls.length}`);
});

test('a window between two inside spaces (the side of a lift shaft) is not a window; one in an outer wall is', () => {
  const W = (x1, y1, x2, y2, t = 6) => ({ x1, y1, x2, y2, thickness: t });
  // A 200 × 150 px building with a gap in its top wall, and a lift shaft inside with a gap in its left side.
  const walls = [W(20, 20, 80, 20), W(120, 20, 220, 20), W(220, 20, 220, 170), W(220, 170, 20, 170), W(20, 170, 20, 20),
    W(100, 80, 140, 80, 4), W(140, 80, 140, 130, 4), W(140, 130, 100, 130, 4), W(100, 80, 100, 95, 4), W(100, 115, 100, 130, 4)];
  const outer = { type: 'window', x1: 80, y1: 20, x2: 120, y2: 20, thickness: 6 };
  const shaft = { type: 'window', x1: 100, y1: 95, x2: 100, y2: 115, thickness: 4 };
  const door = { type: 'door', x1: 20, y1: 100, x2: 20, y2: 100, thickness: 6 };
  assert.deepEqual(innerWindows(walls, [outer, shaft, door], 260, 200), [shaft]);
});
