import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { rgbaToGray, detectPlan, computeRooms } from '../src/detection/core.js';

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
