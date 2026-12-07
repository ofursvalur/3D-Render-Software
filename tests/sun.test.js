import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sunPosition, dayOfYear, sunDirection } from '../src/lib/sun.js';

test('the sun: highest at noon in the south, rising in the east', () => {
  const N = dayOfYear(6, 21);
  // Reykjavik (64.1° N) at midsummer noon: 90 − 64.1 + 23.44 ≈ 49.3°.
  const noon = sunPosition(64.1, N, 12);
  assert.ok(Math.abs(noon.altitude - 49.3) < 0.5, `${noon.altitude}`);
  assert.ok(Math.abs(noon.azimuth - 180) < 1);
  const morning = sunPosition(51.5, dayOfYear(3, 21), 7);
  assert.ok(morning.azimuth > 80 && morning.azimuth < 120, `${morning.azimuth}`);
  assert.ok(sunPosition(51.5, dayOfYear(12, 21), 0).altitude < 0, 'night');
  // North up the plan: the noon sun is towards the bottom of the plan (+z).
  const d = sunDirection({ lat: 50, month: 6, day: 21, hour: 12, north: 0 });
  assert.ok(d.z > 0.4 && Math.abs(d.x) < 0.02);
  // North to the right of the plan (90°): the noon sun is to the left (−x).
  assert.ok(sunDirection({ lat: 50, month: 6, day: 21, hour: 12, north: 90 }).x < -0.4);
});
