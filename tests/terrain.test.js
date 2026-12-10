import { test } from 'node:test';
import assert from 'node:assert/strict';
import { surface, groundModel, contourLines, contourStep, planContours, levelText, makeSpot, PAD } from '../src/lib/terrain.js';

const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);

test('levelText writes heights as on drawings', () => {
  assert.equal(levelText(0), '±0.00');
  assert.equal(levelText(0.004), '±0.00');
  assert.equal(levelText(0.5), '+0.50');
  assert.equal(levelText(-1.234), '−1.23');
});

test('no points: no surface; one point: level ground', () => {
  assert.equal(surface([]), null);
  const f = surface([{ x: 3, y: 4, z: 1.5 }]);
  close(f(0, 0), 1.5); close(f(100, -40), 1.5);
});

test('two points: a slope along the line between them, level across it', () => {
  const f = surface([{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 2 }]);
  close(f(0, 0), 0); close(f(10, 0), 2); close(f(5, 0), 1);
  close(f(5, 7), 1); close(f(5, -30), 1);
  // Beyond the ends it levels off: never more than reach + fade (5 + 15 m) of slope past the last point.
  assert.ok(f(1000, 0) < 2 + 0.2 * 20 + 1e-9 && f(1000, 0) > f(20, 0));
  // Several points on one line behave the same.
  const g = surface([{ x: 0, y: 0, z: 0 }, { x: 0, y: 5, z: 1 }, { x: 0, y: 10, z: 2 }]);
  close(g(0, 2.5), 0.5); close(g(8, 2.5), 0.5);
});

test('the surface goes through every point, and a plane stays a plane', () => {
  const pts = [{ x: 0, y: 0, z: 0 }, { x: 12, y: 1, z: 1.4 }, { x: 3, y: 9, z: -0.6 }, { x: 10, y: 11, z: 2.1 }, { x: 6, y: 5, z: 0.2 }];
  const f = surface(pts);
  for (const p of pts) close(f(p.x, p.y), p.z, 1e-6);
  const plane = (x, y) => 0.3 + 0.1 * x - 0.05 * y;
  const g = surface([[0, 0], [10, 0], [0, 10], [10, 10], [4, 7]].map(([x, y]) => ({ x, y, z: plane(x, y) })));
  for (const [x, y] of [[2, 3], [8, 1], [5, 5], [1, 12]]) close(g(x, y), plane(x, y), 1e-6);
});

test('far from the points the ground levels off', () => {
  const g = surface([{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 1 }, { x: 0, y: 10, z: 0 }], 20);
  // Beyond spread + 20 m the height stops changing along a ray from the middle.
  const c = 10 / 3; // the middle of the points
  close(g(c + 500, c + 165), g(c + 1000, c + 330), 1e-6);
  assert.ok(Math.abs(g(c + 500, c + 165)) < 10);
});

test('points closer than 1 cm count once, at their average height', () => {
  const f = surface([{ x: 0, y: 0, z: 1 }, { x: 0.001, y: 0, z: 3 }]);
  close(f(5, 5), 2);
});

// A 10 × 8 m house (ppm 10) with ground sloping 0.2 m per metre to the right (x), level with the floor at x = 5 m.
const ppm = 10;
const house = [{ outer: [[0, 0], [100, 0], [100, 80], [0, 80]], holes: [] }];
const spots = [[-20, -20], [30, -20], [-20, 30], [30, 30]].map(([x, y], i) => ({ ...makeSpot(`s${i}`, x * ppm, y * ppm, ppm), level: 0.2 * (5 - x) + 24 }));

test('the house is set into the slope', () => {
  const g = groundModel(spots, house, ppm, 24);
  // The measured ground: 1 m above the floor at the left wall, 1 m below at the right wall.
  close(g.natural(0, 4), 1, 1e-6); close(g.natural(10, 4), -1, 1e-6);
  // Under the house the ground is never above the floor.
  for (let x = 0.1; x < 10; x += 0.7) for (let y = 0.1; y < 8; y += 0.7) assert.ok(g.height(x, y) <= PAD + 1e-9, `${x},${y}`);
  assert.equal(g.inside(5, 4), true); assert.equal(g.inside(11, 4), false);
  // Uphill (left): dug out next to the wall, a bank rising to the measured ground further away.
  close(g.height(-0.3, 4), PAD);
  assert.ok(g.height(-2, 4) < g.natural(-2, 4));
  close(g.height(-12, 4), g.natural(-12, 4));
  // Downhill (right): the ground stays as measured, right up to the wall.
  close(g.height(10.2, 4), g.natural(10.2, 4));
});

test('no spot heights: flat ground as before', () => {
  assert.equal(groundModel([], house, ppm), null);
  assert.equal(groundModel([{ ...makeSpot('a', 0, 0, ppm), level: NaN }], house, ppm), null);
});

test('contour lines of a slope are straight lines at the right places', () => {
  const lines = contourLines((x) => x, 0, 0, 10, 5, 1, 2);
  for (const v of [2, 4, 6, 8]) assert.ok(lines.some((l) => l.level === v), `line at ${v}`);
  const two = lines.find((l) => l.level === 2);
  assert.ok(two.segs.length >= 5);
  for (const [ax, , bx] of two.segs) { close(ax, 2, 1e-6); close(bx, 2, 1e-6); }
  assert.equal(contourStep(0, 1), 0.1);
  assert.equal(contourStep(0, 3), 0.2);
  assert.equal(contourStep(0, 30), 2);
});

test('plan contours are in plan px and in the spots\' own levels', () => {
  const c = planContours(spots, ppm, 24, { x0: -200, y0: -200, x1: 300, y1: 300 });
  assert.ok(c.length > 3);
  const l = c.find((x) => Math.abs(x.level - 24) < 1e-9);
  assert.ok(l, 'a line at the floor level');
  // Level 24 is where 0.2 (5 − x) = 0: x = 5 m = 50 px.
  for (const [ax, , bx] of l.segs) { close(ax, 50, 1e-3); close(bx, 50, 1e-3); }
  assert.deepEqual(planContours(spots.slice(0, 1), ppm, 24, { x0: 0, y0: 0, x1: 100, y1: 100 }), []);
});
