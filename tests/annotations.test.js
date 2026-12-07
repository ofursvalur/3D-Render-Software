import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dimensionChains } from '../src/lib/dimchain.js';
import { cutOpening } from '../src/lib/geometry.js';
import { makeNote, makeDim, noteBox } from '../src/lib/notes.js';
import { hitItem } from '../src/lib/furniture.js';
import { buildSheets } from '../src/lib/printplan.js';
import { buildModel } from '../src/lib/bim.js';
import { computeRooms } from '../src/detection/core.js';

const PPM = 20;
function box() {
  let walls = [
    { id: 'a', x1: 50, y1: 50, x2: 350, y2: 50, thickness: 6, extendEnds: true, kind: 'exterior' },
    { id: 'b', x1: 350, y1: 50, x2: 350, y2: 250, thickness: 6, extendEnds: true, kind: 'exterior' },
    { id: 'c', x1: 350, y1: 250, x2: 50, y2: 250, thickness: 6, extendEnds: true, kind: 'exterior' },
    { id: 'd', x1: 50, y1: 250, x2: 50, y2: 50, thickness: 6, extendEnds: true, kind: 'exterior' },
    { id: 'm', x1: 200, y1: 50, x2: 200, y2: 250, thickness: 2, extendEnds: false, kind: 'interior' },
  ];
  const openings = [];
  const cut = (id, x, y, type, w) => { const r = cutOpening(walls, id, x, y, w, type); walls = r.walls; openings.push(r.opening); };
  cut('a', 100, 50, 'window', 24);   // top: 88..112
  cut('c', 290, 250, 'door', 18);    // bottom: 281..299
  cut('m', 200, 150, 'door', 18);    // inside: not on any chain
  return { walls, openings };
}

test('dimension chains: outer corners and the edges of doors and windows, per side', () => {
  const { walls, openings } = box();
  const ch = dimensionChains(walls, openings);
  assert.deepEqual(ch.top, [47, 88, 112, 353]);
  assert.deepEqual(ch.bottom, [47, 281, 299, 353]);
  assert.deepEqual(ch.left, [], 'nothing between the corners: no chain');
  assert.deepEqual(ch.right, []);
});

test('notes and dimensions: picked, printed, never in IFC', () => {
  const { walls, openings } = box();
  const note = makeNote('n', 120, 150, PPM, 'Kitchen to be refitted');
  assert.deepEqual({ w: note.w, d: note.d }, noteBox('Kitchen to be refitted', 0.3, PPM));
  const dim = makeDim('m', [50, 280], [350, 280], PPM);
  assert.equal(hitItem(200, 281, [dim])?.id, 'm');
  assert.equal(hitItem(200, 295, [dim]), null);
  const lv = { id: 'g', name: 'Ground floor', walls, openings, items: [note, dim], rooms: [], roomNames: {} };
  const sheet = buildSheets({ floors: [lv], ppm: PPM, title: 'Box', furniture: false });
  assert.match(sheet.html, /Kitchen to be refitted/, 'notes print even without furniture');
  assert.match(sheet.html, />15\.00</, 'the dimension line is labelled with its length');
  assert.match(sheet.html, /class="dim chain"/);
  assert.match(sheet.html, />2\.05</, 'a chain segment: corner to window edge, 41 px');
  const plain = buildSheets({ floors: [lv], ppm: PPM, title: 'Box', chains: false });
  assert.doesNotMatch(plain.html, /dim chain/);
  const m = buildModel({ name: 'Box', levels: [lv], rooms: [computeRooms(walls, openings, 400, 300, { minArea: 100 })], settings: { wallHeight: 2.5, doorHeight: 2.1, sillHeight: 0.9, windowTop: 2.1 }, ppm: PPM, width: 400, height: 300 });
  assert.equal(m.storeys[0].items.length, 0);
});
