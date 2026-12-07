// Reading your own GLB / glTF models into Three.js, and placing copies of them in the 3D scene.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { userModel, modelScale, guessUnits, footprintOutline } from './usermodels.js';

/** Read models: id → a group in metres, centred over the origin and standing on y = 0. */
const cache = new Map();

let loader = null;
function gltfLoader() {
  if (!loader) {
    loader = new GLTFLoader();
    const draco = new DRACOLoader(); // compressed meshes (its decoder comes with the app)
    loader.setDRACOLoader(draco);
    loader.setMeshoptDecoder(MeshoptDecoder);
  }
  return loader;
}

export const hasModelObject = (id) => cache.has(id);

/**
 * Read a GLB (or a self-contained .gltf) and keep it for the scene under id.
 * units: metres per model unit; leave it out to guess. Returns { units, w, d, h, hull } (metres).
 */
export async function readModel(id, bytes, units) {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  let gltf;
  try {
    gltf = await gltfLoader().parseAsync(buf, '');
  } catch (e) {
    const msg = String(e?.message || e);
    if (/fetch|load|\.bin|uri/i.test(msg)) throw new Error('this .gltf uses separate files. Save it as a single .glb file instead');
    throw new Error(msg);
  }
  const src = gltf.scene || gltf.scenes?.[0];
  if (!src) throw new Error('the file has no 3D scene');
  src.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(src);
  if (box.isEmpty()) throw new Error('the file has no meshes');
  const size = box.getSize(new THREE.Vector3());
  const u = units > 0 ? units : guessUnits(Math.max(size.x, size.y, size.z));

  // Outline from above: corners of every mesh (up to ~40 000 points in all), x across and z towards the front.
  const pts = [];
  let total = 0;
  src.traverse((o) => { if (o.isMesh && o.geometry?.attributes.position) total += o.geometry.attributes.position.count; });
  const step = Math.max(1, Math.ceil(total / 40000));
  const v = new THREE.Vector3();
  src.traverse((o) => {
    const pos = o.isMesh && o.geometry?.attributes.position;
    if (!pos) return;
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      pts.push([v.x * u, v.z * u]);
    }
  });
  const w = size.x * u, h = size.y * u, d = size.z * u;
  const hull = footprintOutline(pts, box.min.x * u, box.min.z * u, w, d);

  // In metres, centred over the origin, standing on the ground.
  const inner = new THREE.Group();
  inner.add(src);
  inner.scale.setScalar(u);
  const c = box.getCenter(new THREE.Vector3());
  inner.position.set(-c.x * u, -box.min.y * u, -c.z * u);
  const root = new THREE.Group();
  root.add(inner);
  root.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.userData.shared = true; }
  });
  cache.set(id, root);
  const r = (x) => Math.round(x * 1000) / 1000;
  return { units: u, w: r(w), d: r(d), h: r(h), hull };
}

/** Forget models that are no longer in the project. */
export function dropModelsExcept(ids) {
  const keep = new Set(ids);
  for (const [id, root] of cache) {
    if (keep.has(id)) continue;
    root.traverse((o) => { if (o.isMesh) { o.geometry?.dispose(); for (const m of [].concat(o.material || [])) m.dispose(); } });
    cache.delete(id);
  }
}

/** A copy of the model for an item W × D metres, or null when the model is not there. Its front faces +z. */
export function placeModel(id, W, D) {
  const root = cache.get(id), m = userModel(id);
  if (!root || !m) return null;
  const g = cloneSkinned(root);
  const [sx, sy, sz] = modelScale(m, W, D);
  g.scale.set(sx, sy, sz);
  return g;
}
