// Kinds of doors and windows, and the heights of each opening. An opening can have its own heights;
// otherwise it takes the building's (settings.doorHeight, settings.sillHeight, settings.windowTop).
// On an opening: style; height (doors), sill and top (windows), in metres.

export const DOOR_STYLES = [
  { id: 'single', name: 'Single' },
  { id: 'double', name: 'Double' },
  { id: 'sliding', name: 'Sliding' },
  { id: 'open', name: 'No door' },
];
export const WINDOW_STYLES = [
  { id: 'casement', name: 'Window' },
  { id: 'fixed', name: 'Fixed' },
  { id: 'french', name: 'To the floor' },
];

/** The opening's style, with its default. */
export function openingStyle(o) {
  if (o.type === 'window') return WINDOW_STYLES.some((s) => s.id === o.style) ? o.style : 'casement';
  return DOOR_STYLES.some((s) => s.id === o.style) ? o.style : 'single';
}

/** Bottom and top of the opening in metres above the floor, at most H (the wall height). */
export function openingHeights(o, settings, H = Infinity) {
  const c = (v) => Math.max(0, Math.min(v, H));
  if (o.type === 'window') {
    const top = c(o.top ?? settings.windowTop);
    const sill = openingStyle(o) === 'french' ? 0 : c(o.sill ?? settings.sillHeight);
    return { z0: Math.min(sill, top), z1: top };
  }
  return { z0: 0, z1: c(o.height ?? settings.doorHeight) };
}

/** Name for exports and lists. */
export function openingName(o) {
  const st = openingStyle(o);
  if (o.type === 'window') return st === 'fixed' ? 'Fixed window' : st === 'french' ? 'French window' : 'Window';
  return st === 'double' ? 'Double door' : st === 'sliding' ? 'Sliding door' : st === 'open' ? 'Doorway' : 'Door';
}
