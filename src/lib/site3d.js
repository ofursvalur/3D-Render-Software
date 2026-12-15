// 3D models of the things around a building: trees, shrubs, hedges, paving, cars, people, benches, lamps.
// Everything is generated here, with no model files: trees grow branches from a seed and carry hundreds of
// see-through leaf cards; cars are shaped from a side profile with wheel arches; people have jointed limbs.
// Each item gets its own look from a seed (0..1, from the item's id), so a row of trees or a car park is not
// all identical, and the same every time. Local −z is the item's back (the rear of a car), +z its front.
import * as THREE from 'three';
import { finishTexture } from './textures.js';
import { bandOutline } from './paths.js';

function rng(seed) {
  let s = Math.floor(seed * 4294967296) >>> 0 || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const CAR_PAINT = ['#e8e9eb', '#1d1f23', '#8a9099', '#5d6670', '#2b4a7a', '#8c1f22', '#c9ccd0', '#3d5a45', '#f2f2ef', '#4a4d52'];
const SHIRTS = ['#3d5a80', '#c8553d', '#e0c88f', '#2f2f35', '#6b8f71', '#f2f2f0', '#7a4e8c', '#d17a22', '#9aa7b4', '#8b2e3c'];
const TROUSERS = ['#2a3242', '#3b3b40', '#5a4a3a', '#1f2430', '#6b6f78', '#c8b89a'];
const SKIN = ['#f1c9a5', '#e0ac85', '#c68863', '#8d5a3b', '#5c3a26'];
const HAIR = ['#2b2018', '#6b4a2b', '#1a1a1a', '#a8865a', '#8a8a8a', '#4a2f1d'];
// Leaf tints, multiplied with the leaf texture: fresh, yellow-green, blue-green, deep.
const LEAF_TINTS = ['#ffffff', '#f1f7c8', '#d7e8d6', '#c9d9b0'];

// ---------------------------------------------------------------------------------------------
// Shared textures and materials (made once; they outlive any one model).

let shared = null;
function sharedMats() {
  if (shared) return shared;
  const leafTex = canvasTexture(drawLeaves(256));
  const needleTex = canvasTexture(drawNeedles(256, 128));
  const card = (map) => new THREE.MeshStandardMaterial({ map, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85 });
  // Shadows with holes where the leaves have gaps.
  const depth = (map) => new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.45 });
  shared = {
    leaf: card(leafTex), leafDepth: depth(leafTex),
    needle: card(needleTex), needleDepth: depth(needleTex),
    paving: new THREE.MeshStandardMaterial({ map: finishTexture({ id: 'pavers', color: '#b9b5ad', pattern: 'pavers', size: 0.4, tile: 2 }), roughness: 0.9 }),
    gravel: new THREE.MeshStandardMaterial({ map: canvasTexture(drawGravel(256)), roughness: 1 }),
    asphalt: new THREE.MeshStandardMaterial({ color: '#4d5054', roughness: 0.95 }),
    street: new THREE.MeshStandardMaterial({ color: '#46494d', roughness: 0.95 }),
    roadLine: new THREE.MeshStandardMaterial({ color: '#e9e7e0', roughness: 0.7 }),
    kerb: new THREE.MeshStandardMaterial({ color: '#a7a59f', roughness: 0.9 }),
  };
  return shared;
}

function canvasTexture(c) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A round cluster of leaves on a transparent background. */
function drawLeaves(px) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d');
  const r = rng(0.137);
  for (let i = 0; i < 90; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * px * 0.38;
    const x = px / 2 + Math.cos(a) * d, y = px / 2 + Math.sin(a) * d;
    const len = px * (0.07 + r() * 0.05), wid = len * (0.42 + r() * 0.15);
    g.save();
    g.translate(x, y);
    g.rotate(r() * Math.PI * 2);
    const l = 22 + r() * 22;
    g.fillStyle = `hsl(${92 + r() * 22}, ${38 + r() * 20}%, ${l}%)`;
    g.beginPath();
    g.ellipse(0, 0, len / 2, wid / 2, 0, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = `hsla(90, 40%, ${l + 14}%, 0.6)`; // midrib
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(-len / 2, 0); g.lineTo(len / 2, 0); g.stroke();
    g.restore();
  }
  return c;
}

/** A spruce branch seen from above: a stem with needles, tapering to its tip (left = trunk end). */
function drawNeedles(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const r = rng(0.271);
  const stem = (x0, y0, x1, y1, spread) => {
    g.strokeStyle = '#3b2f22'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    const n = Math.round(Math.hypot(x1 - x0, y1 - y0) / 2.2);
    for (let i = 0; i < n; i++) {
      const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
      const L = spread * (1 - t * 0.75) * (0.7 + r() * 0.5);
      for (const s of [-1, 1]) {
        const a = Math.atan2(y1 - y0, x1 - x0) + s * (0.9 + r() * 0.4);
        g.strokeStyle = `hsl(${135 + r() * 20}, ${30 + r() * 15}%, ${14 + r() * 16}%)`;
        g.lineWidth = 1.6;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L); g.stroke();
      }
    }
  };
  // Main stem and side shoots.
  stem(0, h / 2, w * 0.98, h / 2, h * 0.22);
  for (let i = 0; i < 7; i++) {
    const x = w * (0.08 + i * 0.12), s = i % 2 ? 1 : -1, L = (w - x) * 0.45;
    stem(x, h / 2, x + L * 0.8, h / 2 + s * L * 0.55 * (h / w) * 2.2, h * 0.14 * (1 - i / 9));
  }
  return c;
}

// ---------------------------------------------------------------------------------------------

/** Leaf cards: one instanced mesh, each card placed by its matrix and tinted by its colour. */
function cards(material, depthMaterial, list) {
  const geo = new THREE.PlaneGeometry(1, 1);
  const m = new THREE.InstancedMesh(geo, material, list.length);
  list.forEach((c, i) => { m.setMatrixAt(i, c.matrix); m.setColorAt(i, c.color); });
  m.instanceMatrix.needsUpdate = true;
  if (m.instanceColor) m.instanceColor.needsUpdate = true;
  m.customDepthMaterial = depthMaterial;
  m.castShadow = true;
  m.receiveShadow = true;
  m.computeBoundingBox();
  m.computeBoundingSphere();
  return m;
}

const Z = new THREE.Vector3(0, 0, 1), UP = new THREE.Vector3(0, 1, 0);
/** A card at p, facing roughly along n, turned by roll, size s; tint × brightness. */
function card(p, n, roll, s, tint, k) {
  const q = new THREE.Quaternion().setFromUnitVectors(Z, n.clone().normalize());
  q.multiply(new THREE.Quaternion().setFromAxisAngle(Z, roll));
  return { matrix: new THREE.Matrix4().compose(p, q, new THREE.Vector3(s, s, s)), color: tint.clone().multiplyScalar(k) };
}

/** A tapered round limb from a to b. */
function limb(a, b, r0, r1, material, sides = 7) {
  const d = b.clone().sub(a), L = d.length();
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, L, sides, 1), material);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(UP, d.normalize());
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** A random direction on the unit sphere. */
function sphereDir(r) {
  const z = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - z * z);
  return new THREE.Vector3(Math.cos(a) * s, z, Math.sin(a) * s);
}

/**
 * The 3D model of an outside item, W × D metres on the ground. mat(color, opts) gives shared materials.
 */
/**
 * A drawn path: a flat band of width pw (metres) along points [[x, z], ...] (metres, round the item's
 * centre), a little above the grass, in paving, gravel or asphalt.
 */
export function buildPath(pts, pw, surface) {
  const S = sharedMats();
  const g = new THREE.Group();
  g.name = 'Path';
  const outline = bandOutline(pts, pw);
  if (outline.length < 3) return g;
  // Drawn in x and −z so that, laid flat (turned −90° about x), it lands on x and z.
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geo = new THREE.ShapeGeometry(shape);
  const uv = geo.attributes.uv; // shape coordinates, in metres; the textures repeat every 2 m
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 2, uv.getY(i) / 2);
  const o = new THREE.Mesh(geo, S[surface] || S.paving);
  o.rotation.x = -Math.PI / 2;
  o.position.y = 0.02;
  o.receiveShadow = true;
  g.add(o);
  if (surface === 'street') streetMarks(g, pts, pw, S);
  g.traverse((q) => { q.userData.site = true; }); // not part of the building when framing the camera
  return g;
}

/** A street's dashed centre line (3 m line, 3 m gap) and a 15 cm kerb, 12 cm high, along each edge. */
function streetMarks(g, pts, pw, S) {
  const flat = (geo, m, y) => { const o = new THREE.Mesh(geo, m); o.position.y = y; o.receiveShadow = true; g.add(o); return o; };
  const DASH = 3, GAP = 3, LW = 0.12, KW = 0.15, KH = 0.12;
  let run = 0; // distance along the street, so dashes carry on round corners
  for (let i = 1; i < pts.length; i++) {
    const [x0, z0] = pts[i - 1], [x1, z1] = pts[i];
    const L = Math.hypot(x1 - x0, z1 - z0);
    if (L < 1e-6) continue;
    const ux = (x1 - x0) / L, uz = (z1 - z0) / L, ang = Math.atan2(-uz, ux);
    if (pw >= 4) {
      for (let s = -(run % (DASH + GAP)); s < L; s += DASH + GAP) {
        const a = Math.max(0, s), b = Math.min(L, s + DASH);
        if (b - a < 0.05) continue;
        const m = (a + b) / 2;
        const o = flat(new THREE.BoxGeometry(b - a, 0.004, LW), S.roadLine, 0.024);
        o.position.x = x0 + ux * m; o.position.z = z0 + uz * m; o.rotation.y = ang;
      }
    }
    run += L;
    // Kerbs: straight pieces along each side; the outline's corners are close enough for a kerb.
    for (const side of [1, -1]) {
      const off = (pw / 2 - KW / 2) * side;
      const k = new THREE.Mesh(new THREE.BoxGeometry(L + (i < pts.length - 1 ? KW : 0), KH, KW), S.kerb);
      k.position.set((x0 + x1) / 2 - uz * off, 0.02 + KH / 2, (z0 + z1) / 2 + ux * off);
      k.rotation.y = ang;
      k.castShadow = true; k.receiveShadow = true;
      g.add(k);
    }
  }
}

/** Gravel: small light and dark stones. */
function drawGravel(n) {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const x = c.getContext('2d');
  x.fillStyle = '#c4b8a0';
  x.fillRect(0, 0, n, n);
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < n * 9; i++) {
    const v = 150 + Math.floor(rnd() * 90);
    x.fillStyle = `rgb(${v},${v - 8},${v - 24})`;
    x.beginPath();
    x.arc(rnd() * n, rnd() * n, 0.8 + rnd() * 1.6, 0, Math.PI * 2);
    x.fill();
  }
  return c;
}

export function buildSiteItem(type, W, D, mat, seed = 0.5, { spaces } = {}) {
  const g = new THREE.Group();
  const r = rng(seed);
  for (let i = 0; i < 3; i++) r(); // decorrelate nearby seeds
  const pick = (list) => list[Math.floor(r() * list.length) % list.length];
  const S = sharedMats();
  const mesh = (geo, m, x = 0, y = 0, z = 0) => {
    const o = new THREE.Mesh(geo, m);
    o.position.set(x, y, z);
    o.castShadow = true;
    o.receiveShadow = true;
    g.add(o);
    return o;
  };
  const box = (w, h, d, x, y, z, m) => mesh(new THREE.BoxGeometry(w, h, d), m, x, y + h / 2, z);
  const bark = mat('#5e4b3a', { roughness: 0.95 });

  switch (type) {
    case 'tree': tree(g, W, D, r, bark, S); break;
    case 'conifer': conifer(g, W, D, r, bark, S); break;
    case 'shrub': {
      const h = Math.min(1.4, Math.max(0.5, Math.min(W, D) * 0.75)), cy = h * 0.5;
      const rx = W / 2, rz = D / 2, ry = h / 2;
      const core = mesh(new THREE.IcosahedronGeometry(1, 1), mat('#2f4a24', { roughness: 1 }), 0, cy, 0);
      core.scale.set(rx * 0.75, ry * 0.75, rz * 0.75);
      const tint = new THREE.Color(pick(LEAF_TINTS)), list = [];
      const n = Math.min(260, Math.round(50 + W * D * 40)), s = Math.min(W, D) * 0.38;
      for (let i = 0; i < n; i++) {
        const d = sphereDir(r);
        if (d.y < -0.4) d.y = -0.4;
        const f = 0.55 + 0.45 * Math.sqrt(r());
        const p = new THREE.Vector3(d.x * rx * f, cy + d.y * ry * f, d.z * rz * f);
        list.push(card(p, d.clone().add(sphereDir(r).multiplyScalar(0.5)), r() * 6.3, s * (0.8 + r() * 0.4), tint, 0.65 + 0.45 * f));
      }
      g.add(cards(S.leaf, S.leafDepth, list));
      break;
    }
    case 'hedge': {
      const h = 1.3;
      box(W * 0.9, h * 0.9, D * 0.8, 0, 0, 0, mat('#2c4722', { roughness: 1 }));
      const tint = new THREE.Color(pick(LEAF_TINTS)), list = [];
      const faces = [ // [normal, centre, half-size along u, along v, u axis, v axis]
        [[0, 0, 1], [0, h / 2, D / 2], W / 2, h / 2, [1, 0, 0], [0, 1, 0]],
        [[0, 0, -1], [0, h / 2, -D / 2], W / 2, h / 2, [1, 0, 0], [0, 1, 0]],
        [[1, 0, 0], [W / 2, h / 2, 0], D / 2, h / 2, [0, 0, 1], [0, 1, 0]],
        [[-1, 0, 0], [-W / 2, h / 2, 0], D / 2, h / 2, [0, 0, 1], [0, 1, 0]],
        [[0, 1, 0], [0, h, 0], W / 2, D / 2, [1, 0, 0], [0, 0, 1]],
      ];
      const area = faces.map((f) => 4 * f[2] * f[3]), total = area.reduce((a, b) => a + b, 0);
      const n = Math.min(2000, Math.round(total / 0.05));
      for (let i = 0; i < n; i++) {
        let t = r() * total, k = 0;
        while (t > area[k] && k < 4) t -= area[k++];
        const [nn, c, hu, hv, u, v] = faces[k];
        const a = (r() * 2 - 1) * hu, b = (r() * 2 - 1) * hv, out = (r() - 0.6) * 0.12;
        const p = new THREE.Vector3(c[0] + u[0] * a + v[0] * b + nn[0] * out, c[1] + u[1] * a + v[1] * b + nn[1] * out, c[2] + u[2] * a + v[2] * b + nn[2] * out);
        if (p.y < 0.1) p.y = 0.1;
        const nrm = new THREE.Vector3(...nn).add(sphereDir(r).multiplyScalar(0.6));
        list.push(card(p, nrm, r() * 6.3, 0.32 + r() * 0.16, tint, 0.75 + r() * 0.35));
      }
      g.add(cards(S.leaf, S.leafDepth, list));
      break;
    }
    case 'paving': {
      // 40 cm slabs, a few centimetres proud of the grass.
      const geo = new THREE.BoxGeometry(W, 0.03, D);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * W) / 2, (uv.getY(i) * D) / 2);
      const o = mesh(geo, S.paving, 0, 0.015, 0);
      o.castShadow = false;
      break;
    }
    case 'parking': {
      // Asphalt, a white line between the spaces and along the back; the front is open to drive in.
      const n = Math.max(1, spaces || Math.round(W / 2.5)), LW = 0.1;
      const o = mesh(new THREE.BoxGeometry(W, 0.03, D), S.asphalt, 0, 0.015, 0);
      o.castShadow = false;
      const line = (w, d, x, z) => { const l = mesh(new THREE.BoxGeometry(w, 0.004, d), S.roadLine, x, 0.032, z); l.castShadow = false; };
      for (let i = 0; i <= n; i++) line(LW, D - 0.3, -W / 2 + (i * W) / n + (i === 0 ? LW / 2 : i === n ? -LW / 2 : 0), -0.15);
      line(W, LW, 0, -D / 2 + LW / 2);
      break;
    }
    case 'car': car(g, W, D, r, mat, pick); break;
    case 'person': person(g, r, mat, pick); break;
    case 'bench': {
      const wood = mat('#8c6a4f', { roughness: 0.8 }), iron = mat('#2f3236', { roughness: 0.5, metalness: 0.4 });
      for (let i = 0; i < 4; i++) box(W, 0.035, D * 0.16, 0, 0.43, -D / 2 + D * 0.12 + i * D * 0.2, wood);
      for (let i = 0; i < 2; i++) { const b = box(W, D * 0.15, 0.035, 0, 0.58 + i * 0.16, -D / 2 + 0.05, wood); b.rotation.x = -0.15; }
      for (const sx of [-1, 1]) {
        box(0.06, 0.43, D * 0.8, sx * (W / 2 - 0.15), 0, 0, iron);
        box(0.06, 0.45, 0.05, sx * (W / 2 - 0.15), 0.43, -D / 2 + 0.06, iron);
        box(0.05, 0.04, D * 0.55, sx * (W / 2 - 0.15), 0.62, -D * 0.1, iron); // arm rest
      }
      break;
    }
    case 'lamp': {
      const iron = mat('#3b3d42', { roughness: 0.5, metalness: 0.5 });
      const R = Math.min(W, D) / 2;
      mesh(new THREE.CylinderGeometry(R * 0.7, R * 0.8, 0.5, 12), iron, 0, 0.25, 0);          // base
      mesh(new THREE.CylinderGeometry(R * 0.25, R * 0.45, 3.6, 12), iron, 0, 2.3, 0);           // pole
      mesh(new THREE.CylinderGeometry(R * 1.5, R * 0.6, 0.28, 16), iron, 0, 4.15, 0);           // shade
      mesh(new THREE.CylinderGeometry(R * 1.35, R * 1.35, 0.03, 16), mat('#fff6dc', { emissive: '#ffe7a8', emissiveIntensity: 0.9 }), 0, 4.0, 0);
      break;
    }
    default:
      box(W, 0.8, D, 0, 0, 0, mat('#aaaaaa'));
  }
  // Mark everything as part of the site, so the camera frames the building and not the car park.
  g.traverse((o) => { o.userData.site = true; });
  return g;
}

// ---------------------------------------------------------------------------------------------
// Trees

/** A broadleaf tree: trunk, main limbs and twigs reaching into the crown, and leaf cards filling it. */
function tree(g, W, D, r, bark, S) {
  const R = Math.min(W, D) / 2;
  const Ht = Math.max(3, R * 2 * (1.25 + r() * 0.35));
  const Rv = R * (0.8 + r() * 0.15);                     // crown half-height
  const cy = Math.max(Ht - Rv, 1.6 + Rv * 0.8);          // crown centre
  const rx = W / 2, rz = D / 2;
  const r0 = Math.max(0.07, R * 0.065);
  const lean = new THREE.Vector3((r() - 0.5) * R * 0.15, 0, (r() - 0.5) * R * 0.15);
  const top = new THREE.Vector3(lean.x, cy - Rv * 0.15, lean.z);
  g.add(limb(new THREE.Vector3(0, 0, 0), top, r0 * 1.25, r0 * 0.7, bark, 9));
  g.add(limb(top, new THREE.Vector3(lean.x * 1.5, cy + Rv * 0.55, lean.z * 1.5), r0 * 0.7, r0 * 0.2, bark));   // leader
  const n = 4 + Math.floor(r() * 3);
  const ends = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + r() * 0.8;
    const h = cy - Rv * (0.55 - r() * 0.45);
    const start = new THREE.Vector3(lean.x * (h / top.y), Math.min(h, top.y), lean.z * (h / top.y));
    const end = new THREE.Vector3(Math.cos(a) * rx * 0.62, cy + (r() - 0.25) * Rv * 0.55, Math.sin(a) * rz * 0.62);
    g.add(limb(start, end, r0 * 0.55, r0 * 0.22, bark));
    for (let j = 0; j < 3; j++) {
      const b = a + (r() - 0.5) * 1.3;
      const tip = new THREE.Vector3(Math.cos(b) * rx * 0.9, cy + (r() - 0.3) * Rv * 0.9, Math.sin(b) * rz * 0.9);
      const from = start.clone().lerp(end, 0.55 + r() * 0.45);
      g.add(limb(from, tip, r0 * 0.22, r0 * 0.07, bark, 5));
      ends.push(tip);
    }
  }
  // Leaves: more towards the outside of the crown, brighter there, darker inside where they are shaded.
  const tint = new THREE.Color(LEAF_TINTS[Math.floor(r() * LEAF_TINTS.length)]);
  const count = Math.min(700, Math.round(140 + R * R * 32));
  const list = [];
  for (let i = 0; i < count; i++) {
    const d = sphereDir(r);
    const f = 0.3 + 0.7 * Math.pow(r(), 0.45);
    // Squash the crown's underside a little, like a real canopy.
    const dy = d.y < 0 ? d.y * 0.75 : d.y;
    const p = new THREE.Vector3(d.x * rx * f, cy + dy * Rv * f, d.z * rz * f);
    const s = R * (0.36 + r() * 0.2);
    list.push(card(p, d.clone().add(sphereDir(r).multiplyScalar(0.7)), r() * 6.3, s, tint, 0.55 + 0.55 * f));
  }
  // A few clusters on the twig tips, so the branches end in leaves.
  for (const t of ends) list.push(card(t, sphereDir(r), r() * 6.3, R * 0.45, tint, 1.05));
  g.add(cards(S.leaf, S.leafDepth, list));
}

/** A spruce: a straight trunk and whorls of drooping branches, wide at the bottom, narrowing to the tip. */
function conifer(g, W, D, r, bark, S) {
  const R = Math.min(W, D) / 2;
  const Ht = R * 2 * (2.2 + r() * 0.6);
  g.add(limb(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, Ht * 0.98, 0), R * 0.08, R * 0.015, bark, 8));
  const tint = new THREE.Color(r() < 0.5 ? '#ffffff' : '#dfe9e0');
  const whorls = Math.min(34, Math.max(8, Math.round(Ht / 0.3)));
  const list = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < whorls; i++) {
    const t = i / whorls;
    const y = Ht * (0.12 + t * 0.86);
    const reach = (R * Math.pow(1 - t, 0.9) + 0.12) * (0.9 + r() * 0.2);
    const per = Math.max(4, Math.round(5 + reach * 2.5));
    const droop = 0.42 - t * 0.25;
    const k = 0.55 + 0.5 * t;
    for (let j = 0; j < per; j++) {
      const az = (j / per) * Math.PI * 2 + i * 0.9 + r() * 0.5;
      for (const roll of [0, 1.1]) {
        // The card lies flat (in x–z), runs from the trunk outwards along +x, droops, and is turned to az.
        e.set(0, -az, 0, 'YXZ');
        q.setFromEuler(e);
        const qd = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -droop - r() * 0.15);
        const qf = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2 + roll * (r() < 0.5 ? 1 : -1));
        q.multiply(qd).multiply(qf);
        const L = reach * (0.85 + r() * 0.25), w = Math.max(0.25, L * 0.55);
        const off = new THREE.Vector3(L / 2, 0, 0).applyQuaternion(q);
        m.compose(new THREE.Vector3(off.x, y + off.y, off.z), q, new THREE.Vector3(L, w, 1));
        list.push({ matrix: m.clone(), color: tint.clone().multiplyScalar(k * (0.85 + r() * 0.3)) });
      }
    }
  }
  g.add(cards(S.needle, S.needleDepth, list));
}

// ---------------------------------------------------------------------------------------------
// Car

/** A car shaped from its side profile: body with wheel arches, glass cabin, roof, wheels, lights, mirrors. */
function car(g, W, D, r, mat, pick) {
  const L = D, wr = 0.32, wz = L / 2 - Math.min(0.9, L * 0.2);   // wheel radius, axle positions ±wz
  const hatch = r() < 0.4;
  const paint = mat(pick(CAR_PAINT), { roughness: 0.25, metalness: 0.65 });
  const glass = mat('#1a2229', { roughness: 0.05, metalness: 0.6 });
  const trim = mat('#1e1f22', { roughness: 0.6 });
  const tyre = mat('#18181a', { roughness: 0.95 });
  const rim = mat('#c3c7cc', { roughness: 0.25, metalness: 0.85 });
  const add = (geo, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; g.add(o); return o; };

  // Lower body: side profile in (z, y), from the rear bumper along the bottom (over the wheel arches) to the
  // front, then back over the bonnet and the waist line.
  const p = [];
  const arch = (zc) => { const ra = wr + 0.06; for (let i = 0; i <= 12; i++) { const a = Math.PI - (i / 12) * Math.PI; p.push([zc + Math.cos(a) * ra, wr + Math.sin(a) * ra * 1.02]); } };
  const z0 = -L / 2, z1 = L / 2, sill = 0.24;
  p.push([z0 + 0.08, sill + 0.06]);
  arch(-wz);
  arch(wz);
  p.push([z1 - 0.06, sill + 0.08], [z1, 0.42], [z1 + 0.01, 0.6], [z1 - 0.06, 0.72], [z1 - 0.5, 0.8], [z1 - 1.0, 0.88]);
  const rearTop = hatch ? 0.92 : 0.9;
  p.push([z0 + 0.95, 0.95], [z0 + 0.25, rearTop], [z0 + 0.02, 0.78], [z0 - 0.01, 0.5], [z0 + 0.02, 0.32]);
  const body = extrudeSide(p, W, 0.05);
  shapeBody(body, W, L, 0.62);
  add(body, paint);

  // Glass cabin and the roof over it.
  const ws = z1 - 1.0, roofF = z1 - (hatch ? 1.75 : 1.85), roofR = z0 + (hatch ? 0.45 : 1.15), back = hatch ? z0 + 0.25 : z0 + 0.8;
  const cab = [[ws, 0.87], [roofF, 1.42], [roofR, 1.45], [back, hatch ? 0.93 : 0.95]];
  const cabin = extrudeSide(cab, W * 0.86, 0.04);
  shapeBody(cabin, W * 0.86, L, 1.0);
  add(cabin, glass);
  const roof = extrudeSide([[roofF - 0.05, 1.41], [roofF - 0.1, 1.48], [roofR + 0.08, 1.5], [roofR + 0.02, 1.43]], W * 0.8, 0.03);
  add(roof, paint);
  for (const sx of [-1, 1]) {
    // B-pillar and door gap.
    add(new THREE.BoxGeometry(0.03, 0.52, 0.09), paint, sx * W * 0.405, 1.17, (roofF + roofR) / 2 + 0.1).rotation.x = -0.08;
    add(new THREE.BoxGeometry(0.006, 0.5, 0.006), trim, sx * W * 0.5, 0.62, (roofF + roofR) / 2 + 0.1);
    // Mirror.
    add(new THREE.BoxGeometry(0.16, 0.09, 0.08), paint, sx * (W * 0.5 + 0.05), 0.98, ws - 0.15);
    // Door handle.
    add(new THREE.BoxGeometry(0.01, 0.025, 0.12), trim, sx * W * 0.505, 0.85, (roofF + roofR) / 2 + 0.35);
  }

  // Wheels: tyre, rim and five spokes.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (W / 2 - 0.13), z = sz * wz;
    const t = new THREE.CylinderGeometry(wr, wr, 0.21, 28); t.rotateZ(Math.PI / 2);
    add(t, tyre, x, wr, z);
    const rr = new THREE.CylinderGeometry(wr * 0.62, wr * 0.62, 0.012, 24); rr.rotateZ(Math.PI / 2);
    add(rr, rim, x + sx * 0.1, wr, z);
    for (let k = 0; k < 5; k++) {
      const s = add(new THREE.BoxGeometry(0.02, wr * 0.55, 0.05), rim, x + sx * 0.11, wr, z);
      s.rotation.x = (k / 5) * Math.PI * 2;
      s.translateY(wr * 0.28);
    }
    const hub = new THREE.CylinderGeometry(0.05, 0.05, 0.03, 12); hub.rotateZ(Math.PI / 2);
    add(hub, trim, x + sx * 0.12, wr, z);
  }

  // Lights, grille, number plates.
  const head = mat('#f4f1e6', { emissive: '#fffbe8', emissiveIntensity: 0.5, roughness: 0.1 });
  const tail = mat('#a5141a', { emissive: '#5a0000', emissiveIntensity: 0.5, roughness: 0.2 });
  for (const sx of [-1, 1]) {
    add(new THREE.BoxGeometry(W * 0.2, 0.07, 0.05), head, sx * W * 0.33, 0.66, z1 - 0.04).rotation.x = 0.3;
    add(new THREE.BoxGeometry(W * 0.2, 0.08, 0.04), tail, sx * W * 0.34, 0.74, z0 + 0.01);
  }
  add(new THREE.BoxGeometry(W * 0.38, 0.12, 0.03), trim, 0, 0.55, z1 + 0.0);
  const plate = mat('#f2f2f0', { roughness: 0.5 });
  add(new THREE.BoxGeometry(0.5, 0.11, 0.01), plate, 0, 0.4, z1 + 0.015);
  add(new THREE.BoxGeometry(0.5, 0.11, 0.01), plate, 0, 0.52, z0 - 0.02);
  add(new THREE.BoxGeometry(W * 0.96, 0.08, L * 0.6), trim, 0, sill - 0.02, 0); // underside between the wheels
}

/** Extrude a side profile [z, y] across the car, width w, rounded edges; centred on x = 0. */
function extrudeSide(pts, w, bevel) {
  const s = new THREE.Shape();
  pts.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.01, w - 2 * bevel), bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 6 });
  geo.rotateY(-Math.PI / 2);          // shape x (along the car) → +z; extrusion → −x
  geo.translate((w - 2 * bevel) / 2, 0, 0);
  geo.computeVertexNormals();
  return geo;
}

/** Round the car in plan (narrower at the bumpers) and pull the sides in above the waist (tumblehome). */
function shapeBody(geo, w, L, waist) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i);
    const y = p.getY(i), z = p.getZ(i);
    const end = Math.max(0, (Math.abs(z) - (L / 2 - 0.55)) / 0.55);
    x *= 1 - 0.1 * end * end;
    if (y > waist) x *= 1 - Math.min(0.12, (y - waist) * 0.16);
    p.setX(i, x);
  }
  geo.computeVertexNormals();
}

// ---------------------------------------------------------------------------------------------
// Person

/** A person, 1.55–1.92 m tall, standing or walking towards the front (+z), in trousers or a skirt. */
function person(g, r, mat, pick) {
  const H = 1.55 + r() * 0.37, k = H / 1.75;
  const skin = mat(pick(SKIN), { roughness: 0.65 });
  const shirt = mat(pick(SHIRTS), { roughness: 0.9 });
  const legsMat = mat(pick(TROUSERS), { roughness: 0.9 });
  const hairMat = mat(pick(HAIR), { roughness: 0.85 });
  const shoes = mat(r() < 0.6 ? '#1d1d1f' : '#e8e6e0', { roughness: 0.7 });
  const skirt = r() < 0.3, longHair = r() < 0.45, walking = r() < 0.6, jacket = r() < 0.35;
  const swing = walking ? 0.32 + r() * 0.12 : 0.04;
  const p = new THREE.Group();
  const part = (geo, m, parent = p) => { const o = new THREE.Mesh(geo, m); o.castShadow = true; o.receiveShadow = true; parent.add(o); return o; };
  const seg = (len, r0, r1, m, parent) => { const o = part(new THREE.CylinderGeometry(r1, r0, len, 10), m, parent); o.position.y = -len / 2; return o; };
  const joint = (parent, x, y, z) => { const j = new THREE.Group(); j.position.set(x, y, z); parent.add(j); return j; };

  // Legs: hip → knee → ankle, swinging in opposite directions when walking.
  const hipY = 0.92;
  for (const sx of [-1, 1]) {
    const hip = joint(p, sx * 0.09, hipY, 0);
    hip.rotation.x = sx * swing;
    seg(0.45, 0.085, 0.062, skirt ? skin : legsMat, hip);
    const knee = joint(hip, 0, -0.45, 0);
    knee.rotation.x = walking ? (sx > 0 ? 0.35 : 0.08) : 0;
    seg(0.42, 0.058, 0.042, skirt ? skin : legsMat, knee);
    const foot = part(new THREE.CapsuleGeometry(0.045, 0.14, 4, 8), shoes, knee);
    foot.rotation.x = Math.PI / 2;
    foot.position.set(0, -0.43, 0.05);
  }
  // Torso: hips to shoulders, a turned profile flattened front to back.
  const torsoPts = [[0.001, 0], [0.15, 0], [0.16, 0.08], [0.145, 0.2], [0.15, 0.32], [0.175, 0.44], [0.18, 0.5], [0.12, 0.56], [0.05, 0.58], [0.001, 0.58]]
    .map(([x, y]) => new THREE.Vector2(x, y));
  const torso = part(new THREE.LatheGeometry(torsoPts, 16), shirt);
  torso.position.y = hipY - 0.04;
  torso.scale.set(1, 1, 0.62);
  if (skirt) {
    const sk = part(new THREE.CylinderGeometry(0.16, 0.26, 0.42, 16, 1, true), mat(pick(SHIRTS), { roughness: 0.9, side: THREE.DoubleSide }));
    sk.position.y = hipY - 0.17;
  } else {
    const pelvis = part(new THREE.CylinderGeometry(0.155, 0.15, 0.12, 14), legsMat);
    pelvis.position.y = hipY - 0.01;
    pelvis.scale.z = 0.7;
  }
  if (jacket) {
    const j = part(new THREE.LatheGeometry(torsoPts.slice(0, 8).map((v) => new THREE.Vector2(v.x * 1.07, v.y)), 16), mat(pick(TROUSERS), { roughness: 0.9 }));
    j.position.y = hipY - 0.08;
    j.scale.set(1, 1.02, 0.66);
  }
  // Arms: shoulder → elbow → wrist, swinging against the legs.
  const shY = hipY + 0.47;
  for (const sx of [-1, 1]) {
    const sh = joint(p, sx * 0.185, shY - 0.02, 0);
    sh.rotation.x = -sx * swing * 0.8;
    sh.rotation.z = sx * 0.07;
    part(new THREE.SphereGeometry(0.047, 10, 8), shirt, sh).position.x = -sx * 0.01;
    seg(0.3, 0.05, 0.042, shirt, sh);
    const el = joint(sh, 0, -0.3, 0);
    el.rotation.x = -0.15 - (walking ? 0.1 : 0);
    seg(0.26, 0.038, 0.03, jacket ? shirt : skin, el);
    const hand = part(new THREE.SphereGeometry(0.042, 10, 8), skin, el);
    hand.position.y = -0.29;
    hand.scale.set(0.8, 1.2, 0.9);
  }
  // Neck and head, with hair.
  const neck = part(new THREE.CylinderGeometry(0.045, 0.052, 0.1, 10), skin);
  neck.position.y = shY + 0.1;
  const head = part(new THREE.SphereGeometry(0.1, 20, 14), skin);
  head.position.set(0, shY + 0.24, 0.01);
  head.scale.set(0.88, 1.12, 1);
  const nose = part(new THREE.SphereGeometry(0.018, 8, 6), skin);
  nose.position.set(0, shY + 0.23, 0.105);
  const hair = part(new THREE.SphereGeometry(0.104, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.52), hairMat);
  hair.position.set(0, shY + 0.255, 0.0);
  hair.scale.set(0.92, 1.12, 1.04);
  hair.rotation.x = -0.25;
  if (longHair) {
    const back = part(new THREE.CylinderGeometry(0.09, 0.1, 0.22, 14, 1, true, Math.PI * 0.6, Math.PI * 0.8), mat(hairMat.color.getStyle(), { roughness: 0.85, side: THREE.DoubleSide }));
    back.position.set(0, shY + 0.15, -0.015);
  }
  p.scale.setScalar(k);
  g.add(p);
}
