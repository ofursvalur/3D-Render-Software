// Notes and dimensions on the plan: text you place anywhere, and dimension lines between two points.
// Both are items, so they move, copy, undo and save like the others; they only show on plans, never in 3D.

import { makePath } from './paths.js';

export const NOTE_SIZE = 0.3; // text height in metres, as drawn on the plan (3 mm at 1:100)

/** The box round a note: about as wide as its text. Sizes in plan px. */
export function noteBox(text, size, ppm) {
  const chars = Math.max(1, String(text || '').length);
  return { w: Math.max(0.3, chars * size * 0.58) * ppm, d: size * 1.3 * ppm };
}

/** A note item at (x, y) in plan px. */
export function makeNote(id, x, y, ppm, text = 'Text', size = NOTE_SIZE, rot = 0) {
  return { id, type: 'note', x, y, rot, text, size, ...noteBox(text, size, ppm) };
}

/** A dimension line from a to b (plan px). Its band is only for picking it. */
export function makeDim(id, a, b, ppm) {
  const { surface, ...it } = makePath(id, [a, b], 0.3 * ppm);
  void surface;
  return { ...it, type: 'dim' };
}

/** "3.45" for a length in plan px. */
export const dimText = (px, ppm) => (px / ppm).toFixed(2);
