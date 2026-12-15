// Sloped ground in 3D: the ground mesh, the foundation the house stands on, and putting outside items on the slope.
// World axes as in scene3d: x = plan x in metres, z = plan y in metres, y up; the ground floor is at y = 0.
import * as THREE from 'three';
import { TessellateModifier } from 'three/addons/modifiers/TessellateModifier.js';

/** How far the ground reaches from the middle of the plan (metres), as the flat ground did. */
const FAR = 300;

/** Grid coordinates from lo to hi: every `cell` inside a..b, then wider and wider steps out to the ends. */
function axis(lo, a, b, hi, cell) {
  const inner = [];
  const n = Math.max(1, Math.ceil((b - a) / cell));
  for (let i = 0; i <= n; i++) inner.push(a + ((b - a) * i) / n);
  const out = (from, to, dir) => {
    const r = [];
    let x = from, step = cell;
    while ((to - x) * dir > step * 1.2) { step *= 1.3; x += step * dir; if ((to - x) * dir < step * 0.5) break; r.push(x); }
    r.push(to);
    return r;
  };
  return [...out(a, lo, -1).reverse(), ...inner, ...out(b, hi, 1)];
}

/**
 * The ground mesh for a groundModel (see terrain.js): fine near the building and the spot heights (box, metres),
 * coarser further away. Texture coordinates as the flat ground had (one unit per 300 m).
 */
export function terrainGeometry(ground, box) {
  const margin = 25;
  const a = { x: box.x0 - margin, z: box.y0 - margin }, b = { x: box.x1 + margin, z: box.y1 + margin };
  const cell = Math.max(0.4, Math.max(b.x - a.x, b.z - a.z) / 220);
  const cx = (box.x0 + box.x1) / 2, cz = (box.y0 + box.y1) / 2;
  const xs = axis(Math.min(cx - FAR, a.x - 10), a.x, b.x, Math.max(cx + FAR, b.x + 10), cell);
  const zs = axis(Math.min(cz - FAR, a.z - 10), a.z, b.z, Math.max(cz + FAR, b.z + 10), cell);
  const nx = xs.length, nz = zs.length;
  const pos = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, x = xs[i], z = zs[j];
    pos[k * 3] = x; pos[k * 3 + 1] = ground.height(x, z); pos[k * 3 + 2] = z;
    uv[k * 2] = x / 300; uv[k * 2 + 1] = z / 300;
  }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let t = 0;
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const p = j * nx + i, q = p + 1, r = p + nx, s = r + 1;
    idx[t++] = p; idx[t++] = r; idx[t++] = q; // counter-clockwise seen from above: facing up
    idx[t++] = q; idx[t++] = r; idx[t++] = s;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  return geo;
}

/**
 * The foundation: the building's outline (polygons in plan px) from the floor down into the ground, so that
 * where the ground falls away from the house you see a concrete base, not a gap. null when the ground is
 * at floor level all round (nothing to see).
 */
export function foundation(ground, outline, ppm, material) {
  if (!outline?.length) return null;
  const S = 1 / ppm;
  let low = Infinity;
  for (const p of outline) for (const r of [p.outer, ...p.holes]) for (let i = 0; i < r.length; i++) {
    const [ax, ay] = r[i], [bx, by] = r[(i + 1) % r.length];
    const L = Math.hypot(bx - ax, by - ay) * S, n = Math.max(1, Math.ceil(L / 0.25));
    for (let k = 0; k <= n; k++) {
      const x = (ax + ((bx - ax) * k) / n) * S, y = (ay + ((by - ay) * k) / n) * S;
      // Just outside the wall: where the ground meets it.
      low = Math.min(low, ground.height(x, y));
    }
  }
  if (!(low < -0.05)) return null;
  const depth = -low + 0.3;
  const shapes = outline.map((p) => {
    const sh = new THREE.Shape(p.outer.map(([x, y]) => new THREE.Vector2(x * S, y * S)));
    for (const h of p.holes) sh.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x * S, y * S))));
    return sh;
  });
  const geo = new THREE.ExtrudeGeometry(shapes, { depth, bevelEnabled: false });
  // Shape x, y → world x, z; the extrusion goes down. Texture in metres on the sides.
  geo.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(geo, material);
  m.name = 'Foundation';
  m.position.y = -0.001;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Lay an object (a path, laid out in the xz plane) on the ground: its lowest part `lift` above it, the rest
 * (kerbs) as high above that again. It must already have its position and turn; it is cut into small triangles first.
 */
export function drape(obj, heightAt, lift = 0.03) {
  obj.updateMatrixWorld(true);
  // Parts keep their height above the lowest one (a street's kerbs stand on it); that one goes onto the ground.
  let base = Infinity;
  const w = new THREE.Vector3();
  obj.traverse((o) => {
    if (!o.isMesh) return;
    const p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) base = Math.min(base, w.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).y);
  });
  obj.traverse((o) => {
    if (!o.isMesh) return;
    const mod = new TessellateModifier(0.5, 10);
    const geo = mod.modify(o.geometry);
    o.geometry.dispose();
    o.geometry = geo;
    const inv = new THREE.Matrix4().copy(o.matrixWorld).invert();
    const up = UP.clone().transformDirection(inv); // world up, in the mesh's own axes
    const p = geo.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      const dy = heightAt(v.x, v.z) + lift - base;
      p.setXYZ(i, p.getX(i) + up.x * dy, p.getY(i) + up.y * dy, p.getZ(i) + up.z * dy);
    }
    p.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
  });
}

/** Items that lie on the slope (a car on a sloping drive) rather than standing upright (trees, people, lamps). */
const TILTS = new Set(['car', 'bench', 'paving', 'parking']);

/**
 * Put an outside item (group g, already at its x, z and turned) on the ground. w, d: its footprint in metres.
 * Upright things stand at the lowest ground under them, so none floats; flat things follow the slope.
 */
export function setOnGround(g, type, w, d, heightAt) {
  const x = g.position.x, z = g.position.z;
  const yaw = g.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw);
  // Corners of the footprint in the world (the group is turned by yaw about y).
  const corners = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([lx, lz]) => [x + lx * c + lz * s, z - lx * s + lz * c]);
  const hs = corners.map(([px, pz]) => heightAt(px, pz));
  const h0 = heightAt(x, z);
  if (!TILTS.has(type)) {
    // Big upright things (a hedge) sink a little at the high end rather than float at the low end.
    g.position.y = Math.max(w, d) > 1.5 ? Math.min(h0, ...hs) : h0;
    return;
  }
  // Tilt to the plane of the ground under it: slopes along the item's own width and depth.
  const along = ((hs[2] + hs[3]) - (hs[0] + hs[1])) / 2 / (d || 1); // rise towards local +z
  const across = ((hs[1] + hs[2]) - (hs[0] + hs[3])) / 2 / (w || 1); // rise towards local +x
  g.position.y = (hs[0] + hs[1] + hs[2] + hs[3]) / 4;
  const tilt = new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(-across, 1, -along).normalize());
  g.quaternion.premultiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -yaw, 0))); // back to unturned
  g.quaternion.premultiply(tilt).premultiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)));
}
