import { newId } from '../detection/core.js';
import { openingSpan, classifyWalls } from './geometry.js';

/** Floor slab thickness between storeys, in metres. Floor-to-floor height = wall height + SLAB. */
export const SLAB = 0.25;
export const storeyHeight = (settings) => settings.wallHeight + SLAB;

/** A floor's wall height: its own (lv.wallHeight, metres) or the building's. */
export const levelWallHeight = (lv, settings) => (lv?.wallHeight > 0 ? lv.wallHeight : settings.wallHeight);

/** Height of each floor's floor above the ground floor's: the walls and slab of every floor below it. */
export function levelElevations(levels, settings) {
  const out = [];
  let z = 0;
  for (const lv of levels) { out.push(z); z += levelWallHeight(lv, settings) + SLAB; }
  return out;
}

export const newLevel = (name, walls = [], openings = [], items = []) => ({ id: newId('L'), name, walls, openings, items });

/** Name for the floor at index i: Ground floor, Floor 1, Floor 2… */
export const levelName = (i) => (i === 0 ? 'Ground floor' : `Floor ${i}`);

/**
 * A new floor above `below`: a copy of its outer walls, with the openings in them.
 * Doors in outer walls become windows (there is nothing to walk out onto upstairs).
 * With the floor's rooms (labels, W x H) the outer walls are the ones with the outside on one side,
 * whatever type they were given; without them, walls typed exterior (or every wall if none has a type).
 */
export function floorAbove(below, name, labels = null, W = 0, H = 0) {
  let typed = below.walls.some((w) => w.kind);
  let keep = below.walls.filter((w) => !typed || w.kind === 'exterior');
  if (labels && labels.some((l) => l)) {
    const found = classifyWalls(below.walls, labels, W, H, true);
    const outer = below.walls.filter((w, i) => found[i].kind === 'exterior');
    if (outer.length >= 3) { keep = outer; typed = true; }
  }
  const kept = new Set(keep);
  const ids = new Map(keep.map((w) => [w.id, newId('w')]));
  const walls = keep.map((w) => ({ ...w, id: ids.get(w.id), ...(typed ? { kind: 'exterior' } : {}) }));
  const openings = [];
  for (const o of below.openings) {
    const sp = openingSpan(below.walls, below.openings, o.id);
    const inKept = sp && ((sp.A && kept.has(sp.A)) || (sp.B && kept.has(sp.B)));
    if (inKept || !typed) openings.push({ ...o, id: newId('o'), type: typed ? 'window' : o.type });
  }
  return newLevel(name, walls, openings, []);
}
