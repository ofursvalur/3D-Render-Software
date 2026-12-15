import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shapesFromOps, wallStyle, wallImage } from '../src/lib/pdfplan.js';
import { detectPlan, computeRooms } from '../src/detection/core.js';

// A plan as a CAD program saves it to PDF, in page points (y down): a 100 × 60 pt house whose solid walls are
// 2 pt thick, filled in dark ink; a light wall across it as two ink lines 1.2 pt apart; a window in the top
// wall (a gap with two thin frame lines); lettering (curved outlines); grey furniture; a yellow room fill.
const INK = '#2c2e35';
const fillRect = (x0, y0, x1, y1, colour = INK) => ({ fill: true, stroke: false, colour, strokeColour: colour, pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], closed: true, curved: false });
const line = (x0, y0, x1, y1, colour = INK) => ({ fill: false, stroke: true, colour, strokeColour: colour, pts: [[x0, y0], [x1, y1]], closed: false, curved: false });
function house() {
  return [
    fillRect(20, 20, 120, 80, '#f9e47a'),                         // room colour under everything
    fillRect(20, 20, 60, 22), fillRect(76, 20, 120, 22),          // top wall, with a window gap 60–76
    fillRect(20, 78, 120, 80),                                    // bottom wall
    fillRect(20, 20, 22, 80), fillRect(118, 20, 120, 80),         // side walls
    fillRect(40, 78, 44, 80), fillRect(90, 78, 96, 80),           // more short ink shapes (wall ends)
    fillRect(20, 50, 22, 56), fillRect(118, 40, 120, 46), fillRect(20, 30, 22, 34),
    line(60, 20.6, 76, 20.6), line(60, 21.4, 76, 21.4),           // window frame in the gap
    line(70, 22, 70, 78), line(71.2, 22, 71.2, 78),               // light wall: two lines 1.2 apart
    line(30, 40, 50, 40, '#707276'), line(30, 44, 50, 44, '#707276'), // grey furniture
    { ...fillRect(40, 30, 43, 33), curved: true },                // a letter
  ];
}

test('PDF plan: the ink colour and the wall thickness come from the solid walls', () => {
  const s = wallStyle(house());
  assert.equal(s.ink, INK);
  assert.equal(s.t, 2);
  assert.equal(wallStyle([fillRect(0, 0, 10, 10, '#ffcc00')]), null, 'no dark walls: not a CAD plan');
});

test('PDF plan: walls drawn cleanly — solid walls, the light wall filled in, the window kept, no furniture or text', () => {
  const img = wallImage(house(), [10, 10, 130, 90], { pxPerWall: 10 });
  const { gray, width: W, scale: S } = img;
  const at = (x, y) => gray[Math.floor((y - 10) * S) * W + Math.floor((x - 10) * S)];
  assert.equal(at(21, 50), 0, 'side wall');
  assert.equal(at(70.6, 50), 0, 'between the two lines of the light wall');
  assert.equal(at(68, 21), 255, 'window gap stays open between its frame lines');
  assert.equal(at(40, 42), 255, 'grey furniture left out');
  assert.equal(at(41.5, 31.5), 255, 'lettering left out');
  assert.equal(at(100, 60), 255, 'room colour left out');

  const r = detectPlan(gray, img.width, img.height, { maxDoor: 10 * img.t * S, wallMetres: 0.2 });
  const rooms = computeRooms(r.walls, r.openings, img.width, img.height, { minArea: (r.pxPerMeter ** 2) * 1 });
  assert.equal(rooms.rooms.length, 2, 'the light wall splits the house in two');
  assert.equal(r.openings.filter((o) => o.type === 'window').length, 1, 'the window');
  assert.ok(Math.abs(r.pxPerMeter / ((2 * S) / 0.2) - 1) < 0.25, `scale from 0.2 m walls (${r.pxPerMeter} px/m, walls ${r.estimate.dominant} px)`);
});

test('PDF plan: shapes read from pdf.js operators, with their transform and colours', () => {
  const OPS = { save: 10, restore: 11, transform: 12, setFillRGBColor: 59, setStrokeRGBColor: 58, constructPath: 91, fill: 22, eoFill: 23, stroke: 20, closeStroke: 21, fillStroke: 24, eoFillStroke: 25, closeFillStroke: 26, closeEOFillStroke: 27, setFillGray: 57, setStrokeGray: 56 };
  const fn = [OPS.save, OPS.transform, OPS.setFillRGBColor, OPS.constructPath, OPS.restore, OPS.constructPath];
  const args = [null, [2, 0, 0, 2, 5, 0], ['#112233'], [OPS.fill, [[0, 0, 0, 1, 10, 0, 1, 10, 4, 4]]], null, [OPS.stroke, [[0, 0, 0, 2, 1, 1, 2, 2, 3, 3]]]];
  const vt = [1, 0, 0, -1, 0, 100]; // page y up → y down
  const s = shapesFromOps(fn, args, OPS, vt);
  assert.equal(s.length, 2);
  assert.deepEqual(s[0].pts, [[5, 100], [25, 100], [25, 92]]);
  assert.equal(s[0].colour, '#112233');
  assert.equal(s[0].fill, true);
  assert.equal(s[1].curved, true, 'a curve (lettering, door swings)');
  assert.equal(s[1].stroke, true);
});

test('floors from one sheet line up by their walls, even when one floor is larger or set back', async () => {
  const { alignByWalls } = await import('../src/lib/align.js');
  const W = (x1, y1, x2, y2) => ({ x1, y1, x2, y2, thickness: 10 });
  // Below: a 600 × 300 block with a stair core and walls between flats.
  const below = [W(0, 0, 600, 0), W(600, 0, 600, 300), W(600, 300, 0, 300), W(0, 300, 0, 0),
    W(200, 0, 200, 300), W(400, 0, 400, 300), W(270, 100, 330, 100), W(330, 100, 330, 200), W(270, 200, 330, 200)];
  // Above, drawn elsewhere on the sheet (moved by 1234, −567): set back 100 at the right end, a terrace edge
  // beyond it, and the same core and dividing walls.
  const shift = (w, dx, dy) => ({ ...w, x1: w.x1 + dx, x2: w.x2 + dx, y1: w.y1 + dy, y2: w.y2 + dy });
  const above = [W(0, 0, 500, 0), W(500, 0, 500, 300), W(500, 300, 0, 300), W(0, 300, 0, 0),
    W(200, 0, 200, 300), W(400, 0, 400, 300), W(270, 100, 330, 100), W(330, 100, 330, 200), W(270, 200, 330, 200), W(500, 340, 600, 340)]
    .map((w) => shift(w, 1234, -567));
  const a = alignByWalls(above, below, 10);
  assert.ok(Math.abs(a.dx + 1234) <= 3 && Math.abs(a.dy - 567) <= 3, `moved back by (${a.dx}, ${a.dy})`);
  assert.ok(a.score > 0.8);
});
