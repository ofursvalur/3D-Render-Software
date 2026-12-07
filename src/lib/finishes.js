// Floor finishes and wall paints that can be set per room.

/** pattern: how the 3D floor is drawn on top of the base colour; size: tile or plank size in metres. */
export const FLOOR_FINISHES = [
  { id: 'oak', name: 'Light oak', color: '#c9a27a', pattern: 'planks' },
  { id: 'walnut', name: 'Dark wood', color: '#7b553a', pattern: 'planks' },
  { id: 'tile-white', name: 'White tiles', color: '#e6e3dc', pattern: 'tiles', size: 0.3, grout: 'rgba(120,120,120,0.45)' },
  { id: 'tile-grey', name: 'Grey tiles', color: '#9da2a6', pattern: 'tiles', size: 0.6, grout: 'rgba(60,60,60,0.45)' },
  { id: 'stone', name: 'Stone', color: '#b7ab98', pattern: 'tiles', size: 0.6, grout: 'rgba(90,80,70,0.45)', speckle: true },
  { id: 'carpet-beige', name: 'Beige carpet', color: '#cbb89b', pattern: 'speckle' },
  { id: 'carpet-grey', name: 'Grey carpet', color: '#81868d', pattern: 'speckle' },
  { id: 'concrete', name: 'Concrete', color: '#a9a8a3', pattern: 'speckle' },
];
export const floorFinish = (id) => FLOOR_FINISHES.find((f) => f.id === id) || null;

export const DEFAULT_WALL = '#f3efe7';
export const WALL_PAINTS = [
  { color: '#f3efe7', name: 'White' },
  { color: '#ece0c8', name: 'Warm white' },
  { color: '#d3d6d9', name: 'Light grey' },
  { color: '#b9c4ab', name: 'Sage green' },
  { color: '#b4c8da', name: 'Sky blue' },
  { color: '#e3c3b8', name: 'Blush' },
  { color: '#c98a68', name: 'Terracotta' },
  { color: '#585d65', name: 'Charcoal' },
];

/**
 * Outside finishes for exterior walls (and columns). pattern: how the texture is drawn; size: board or rib
 * width in metres. The texture repeats every `tile` metres in both directions.
 */
export const FACADES = [
  { id: 'render', name: 'Beige render', color: '#e2d6c3', pattern: 'render', tile: 2 },
  { id: 'render-white', name: 'White render', color: '#eeede9', pattern: 'render', tile: 2 },
  { id: 'render-grey', name: 'Grey render', color: '#a9acaf', pattern: 'render', tile: 2 },
  { id: 'boards-light', name: 'Light horizontal boards', color: '#dcdcd9', pattern: 'hboards', size: 0.12, tile: 1.2 },
  { id: 'boards-dark', name: 'Dark vertical boards', color: '#3b3d42', pattern: 'vboards', size: 0.1, tile: 1.2 },
  { id: 'metal-dark', name: 'Dark ribbed metal', color: '#2e3034', pattern: 'ribs', size: 0.2, tile: 1.2 },
  { id: 'timber', name: 'Timber cladding', color: '#a8794e', pattern: 'vboards', size: 0.14, tile: 1.4 },
  { id: 'brick', name: 'Red brick', color: '#9c5340', pattern: 'brick', tile: 1.29 },
  { id: 'concrete', name: 'Concrete', color: '#a7a6a1', pattern: 'concrete', tile: 2.4 },
];
export const DEFAULT_FACADE = 'render';
export const facadeFinish = (id) => FACADES.find((f) => f.id === id) || FACADES[0];

export const FRAME_COLORS = [
  { color: '#2b2d31', name: 'Anthracite' },
  { color: '#f2f2ef', name: 'White' },
  { color: '#6b5a48', name: 'Wood' },
];
export const ROOF_COLORS = [
  { color: '#9a4b36', name: 'Red tiles' },
  { color: '#3a3d42', name: 'Dark grey' },
  { color: '#6e737a', name: 'Grey' },
  { color: '#22252a', name: 'Black' },
];
