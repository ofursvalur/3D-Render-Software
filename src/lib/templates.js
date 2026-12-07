import { newId } from '../detection/core.js';
import { roomWalls, cutOpening, hitTest } from './geometry.js';
import { newItem } from './furniture.js';

/**
 * Starting layouts for a new drawing. Coordinates are in metres from the building's top-left
 * outer wall line; the page adds MARGIN metres on every side.
 */
const MARGIN = 2;
export const WALL_DEFAULTS = { exterior: 0.3, interior: 0.12 };

export const TEMPLATES = [
  { id: 'blank', name: 'Blank page', desc: 'Start from nothing.' },
  {
    id: 'studio', name: 'Studio apartment', desc: '7 × 6 m, about 40 m². One room with a bathroom.',
    size: [7, 6],
    interior: [[4.5, 0, 4.5, 2.5], [4.5, 2.5, 7, 2.5]],
    openings: [
      ['door', 1.2, 6, 0.9], ['door', 5.75, 2.5, 0.8],
      ['window', 2.2, 0, 1.5], ['window', 4.5, 6, 1.5], ['window', 7, 4.2, 1.2], ['window', 7, 1.25, 0.6],
    ],
    items: [
      ['bed', 1.15, 1.4, 270], ['sofa', 3.2, 5.4, 180], ['table', 3.2, 3.2, 0], ['counter', 6.55, 4.0, 90],
      ['shower', 6.4, 0.6, 0], ['toilet', 5.0, 0.475, 0],
    ],
    rooms: [['Living', 2.5, 3.5], ['Bathroom', 5.5, 1.5]],
  },
  {
    id: 'house2', name: 'Two-bedroom house', desc: '12 × 9 m, about 100 m². Open living and kitchen, two bedrooms, bathroom.',
    size: [12, 9],
    interior: [[7, 0, 7, 9], [7, 3.5, 12, 3.5], [7, 5.5, 12, 5.5]],
    openings: [
      ['door', 1.2, 9, 1.0], ['door', 7, 2.5, 0.9], ['door', 7, 4.5, 0.8], ['door', 7, 7, 0.9],
      ['window', 2.5, 0, 1.5], ['window', 5, 0, 1.2], ['window', 9.5, 0, 1.5], ['window', 9.5, 9, 1.5],
      ['window', 4.5, 9, 1.5], ['window', 0, 5, 1.5], ['window', 12, 4.5, 0.6],
    ],
    items: [
      ['counter', 0.45, 1.5, 90], ['fridge', 0.475, 3.2, 90], ['table', 3.2, 2.6, 0], ['sofa', 4.5, 8.35, 180],
      ['bed', 10.85, 1.75, 90], ['wardrobe', 8.2, 0.45, 0],
      ['single', 10.85, 7.2, 90], ['desk', 8.4, 8.55, 180],
      ['bathtub', 11.0, 3.935, 0], ['toilet', 8.4, 5.115, 180], ['sink', 9.4, 5.215, 180],
    ],
    rooms: [['Living & kitchen', 3.5, 5.5], ['Bedroom 1', 9.5, 2], ['Bathroom', 9.5, 4.5], ['Bedroom 2', 9.5, 7.5]],
  },
];

/** Page size for a template in metres. */
export const templatePage = (t) => ({ w: t.size[0] + MARGIN * 2, h: t.size[1] + MARGIN * 2 });

/** Walls, openings, furniture and room names for a template at ppm pixels per metre. */
export function buildTemplate(t, ppm, thick = WALL_DEFAULTS) {
  const P = (m) => (m + MARGIN) * ppm;
  const ext = thick.exterior * ppm, int = thick.interior * ppm;
  let walls = roomWalls([P(0), P(0)], [P(t.size[0]), P(t.size[1])], ext).map((w) => ({ ...w, kind: 'exterior' }));
  for (const [x1, y1, x2, y2] of t.interior) {
    walls.push({ id: newId('w'), x1: P(x1), y1: P(y1), x2: P(x2), y2: P(y2), thickness: int, kind: 'interior' });
  }
  const openings = [];
  for (const [type, x, y, wM] of t.openings) {
    const hit = hitTest(P(x), P(y), walls, [], 1);
    const r = hit && cutOpening(walls, hit.id, P(x), P(y), wM * ppm, type);
    if (!r) throw new Error(`Template ${t.id}: no room for a ${type} at ${x}, ${y}`);
    walls = r.walls;
    openings.push(r.opening);
  }
  const items = t.items.map(([type, x, y, rot]) => newItem(type, P(x), P(y), ppm, rot));
  const roomNames = t.rooms.map(([name, x, y]) => ({ name, x: P(x), y: P(y) }));
  return { walls, openings, items, roomNames };
}
