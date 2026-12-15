// Three.js scene: builds walls, openings and floors from the 2D model, and handles
// orbit / top / walk-through cameras plus GLB and PNG export.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { roomColor, doorSwing } from './geometry.js';
import { wallPaint, outsideSide } from './roomtools.js';
import { floorFinish, facadeFinish, DEFAULT_FACADE, FRAME_COLORS } from './finishes.js';
import { SLAB } from './levels.js';
import { stairRails, balconyRails, arrivesInside, FURNITURE, itemSeed } from './furniture.js';
import { buildSiteItem, buildPath } from './site3d.js';
import { placeModel } from './usermodels3d.js';
import { stairLayout, stairOptions } from './stairs.js';
import { openingStyle, openingHeights } from './openings.js';
import { sunDirection } from './sun.js';
import { modelName } from './usermodels.js';
import { buildingRoofs, roofFaces, roofTrim } from './roof.js';
import { finishTexture, skyTexture } from './textures.js';
import { buildingOutline } from './outline.js';
import { groundModel } from './terrain.js';
import { terrainGeometry, foundation, drape, setOnGround } from './terrain3d.js';

/**
 * Texture coordinates in metres on a box (L along x, h tall, T deep), so repeating textures keep their real size.
 * y0: height of the bottom of the box, so boards line up from one box to the next.
 */
function worldUV(geo, L, h, T, y0 = 0) {
  const uv = geo.attributes.uv;
  // BoxGeometry faces, 4 vertices each: +x, −x (ends), +y, −y (top, bottom), +z, −z (the long faces).
  const dims = [[T, h], [T, h], [L, T], [L, T], [L, h], [L, h]];
  for (let f = 0; f < 6; f++) {
    const [du, dv] = dims[f];
    for (let i = f * 4; i < f * 4 + 4; i++) uv.setXY(i, uv.getX(i) * du, uv.getY(i) * dv + (f === 2 || f === 3 ? 0 : y0));
  }
  uv.needsUpdate = true;
}

/** A box between two 3D points (a long edge), h high and t thick: hanging down from the edge (down = true) or standing on it, set in towards n. */
function edgeBox(a, b, h, t, n, down, material) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const L = A.distanceTo(B);
  if (L < 1e-4) return null;
  const x = B.clone().sub(A).normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const y = up.clone().sub(x.clone().multiplyScalar(up.dot(x))).normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  const geo = new THREE.BoxGeometry(L, h, t);
  worldUV(geo, L, h, t);
  const mesh = new THREE.Mesh(geo, material);
  mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  const inward = new THREE.Vector3(n[0], 0, n[1]);
  mesh.position.copy(A).add(B).multiplyScalar(0.5).addScaledVector(y, down ? -h / 2 : h / 2).addScaledVector(inward, t / 2);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export class Viewer3D {
  constructor(container, { onWalkChange } = {}) {
    this.container = container;
    this.onWalkChange = onWalkChange;
    const w = container.clientWidth || 800, h = container.clientHeight || 600;

    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    const labels = new CSS2DRenderer();
    labels.setSize(w, h);
    labels.domElement.className = 'labels3d';
    container.appendChild(labels.domElement);
    this.labelRenderer = labels;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#dfe6ee');
    scene.fog = new THREE.Fog('#dfe6ee', 60, 160);
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(45, w / h, 0.05, 500);
    camera.position.set(12, 14, 16);
    this.camera = camera;

    this.hemi = new THREE.HemisphereLight('#ffffff', '#b7a98f', 1.6);
    scene.add(this.hemi);
    const sun = new THREE.DirectionalLight('#fff4e0', 2.2);
    sun.position.set(10, 20, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    scene.add(sun, sun.target);
    this.sun = sun;

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(150, 64),
      new THREE.MeshStandardMaterial({ color: '#cfd6cc', roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    scene.add(ground);
    this.ground = ground;
    this._flatGround = ground.geometry; // put back when the ground is level again
    this.look = 'simple';

    this.model = new THREE.Group();
    this.model.name = 'FloorPlan';
    scene.add(this.model);

    const orbit = new OrbitControls(camera, renderer.domElement);
    orbit.enableDamping = true;
    orbit.maxPolarAngle = Math.PI / 2 - 0.02;
    orbit.screenSpacePanning = false;
    this.orbit = orbit;

    // Walk-through mode.
    this.walk = new PointerLockControls(camera, renderer.domElement);
    this.keys = {};
    this.walk.addEventListener('unlock', () => this.setWalk(false));
    this._onKey = (e) => { this.keys[e.code] = e.type === 'keydown'; };
    window.addEventListener('keydown', this._onKey);
    window.addEventListener('keyup', this._onKey);

    this.last = performance.now();
    orbit.addEventListener('start', () => { this.autoFit = null; });
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      if (this.walking) this._stepWalk(dt);
      else {
        orbit.update();
        // On sloping ground, never orbit down into the hillside.
        const t = this.terrain, c = camera.position;
        if (t) { const floor = t.height(c.x, c.z) + 0.5; if (c.y < floor) c.y = floor; }
      }
      if (this.composer) this.composer.render(); else renderer.render(scene, camera);
      labels.render(scene, camera);
    };
    loop();

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer?.setSize(w, h);
    this.labelRenderer.setSize(w, h);
    // Until the user moves the camera, keep the model framed when the pane resizes.
    if (this.autoFit === 'overview') this.resetView();
    else if (this.autoFit === 'top') this.topView();
  }

  /**
   * 'simple': flat light background, plain ground. 'realistic': sky, sun with soft shadows, light from the
   * surroundings, ambient occlusion (soft shading where surfaces meet) and grass.
   */
  setLook(look) {
    if (look === this.look) return;
    this.look = look;
    const real = look === 'realistic';
    const { scene, renderer } = this;
    if (real) {
      if (!this.envMap) {
        const pm = new THREE.PMREMGenerator(renderer);
        this.envMap = pm.fromScene(new RoomEnvironment(), 0.04).texture;
        pm.dispose();
      }
      scene.background = skyTexture();
      scene.environment = this.envMap;
      scene.environmentIntensity = 0.35;
      scene.fog = new THREE.Fog('#dfe9f3', 90, 320);
      this.hemi.intensity = 0.9;
      this.sun.intensity = 2.8;
      this.sun.shadow.mapSize.set(4096, 4096);
      this.sun.shadow.radius = 3;
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
      const grass = finishTexture({ pattern: 'grass', color: '#6f9a4a', tile: 3 });
      grass.repeat.set(100, 100);
      this.ground.material.map = grass;
      this.ground.material.color.set('#ffffff');
      this.ground.material.needsUpdate = true;
      const w = this.container.clientWidth || 800, h = this.container.clientHeight || 600;
      const composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, this.camera));
      const ao = new GTAOPass(scene, this.camera, w, h);
      ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.5, scale: 1.2, samples: 16 });
      ao.blendIntensity = 0.9;
      composer.addPass(ao);
      composer.addPass(new OutputPass());
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(w, h);
      this.composer = composer;
    } else {
      scene.background = new THREE.Color('#dfe6ee');
      scene.environment = null;
      scene.fog = new THREE.Fog('#dfe6ee', 60, 160);
      this.hemi.intensity = 1.6;
      this.sun.intensity = 2.2;
      this.sun.shadow.mapSize.set(2048, 2048);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
      this.ground.material.map = null;
      this.ground.material.color.set('#cfd6cc');
      this.ground.material.needsUpdate = true;
      this.composer?.dispose();
      this.composer = null;
    }
  }

  /** Stand on the ground at a corner of the building, as a person would see it (each call: the next corner). */
  streetView() {
    if (!this.bounds) return;
    this.setWalk(false);
    this.autoFit = null;
    const { center, size } = this.bounds;
    const i = (this._corner = ((this._corner ?? -1) + 1) % 4);
    const dir = new THREE.Vector3([1, -1, -1, 1][i] * 0.85, 0, [1, 1, -1, -1][i]).normalize();
    const r = 0.5 * Math.hypot(size.x, size.z);
    const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * this.camera.aspect);
    const d = (r / Math.tan(hfov / 2)) * 1.05 + 2;
    const px = center.x + dir.x * d, pz = center.z + dir.z * d;
    const eye = 1.6 + (this.terrain ? this.terrain.height(px, pz) : 0);
    this.camera.position.set(px, eye, pz);
    this.orbit.target.set(center.x, Math.min(1.6 + size.y * 0.25, size.y * 0.5), center.z); // the middle of the house, also from up or down a slope
    this.camera.lookAt(this.orbit.target);
    this.orbit.update();
  }

  /** A large still image of the current view (PNG bytes), longSide pixels on its longer side. */
  async renderImage(longSide = 2560) {
    const { renderer } = this;
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const pr = renderer.getPixelRatio();
    const k = Math.min(4, longSide / Math.max(w, h));
    renderer.setPixelRatio(k);
    renderer.setSize(w, h, false);
    if (this.composer) { this.composer.setPixelRatio(k); this.composer.setSize(w, h); this.composer.render(); } else renderer.render(this.scene, this.camera);
    const png = await new Promise((resolve) => renderer.domElement.toBlob((b) => b.arrayBuffer().then(resolve), 'image/png'));
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    if (this.composer) { this.composer.setPixelRatio(pr); this.composer.setSize(w, h); }
    return png;
  }

  /**
   * A path-traced picture of the current view (real reflections, light bouncing between surfaces,
   * daylight from the sky), on the graphics card with WebGPU. Slow: samples per pixel decide the time.
   * onProgress({ stage, done }) as it goes; signal (AbortSignal) stops it early with what it has.
   * Returns the PNG (ArrayBuffer).
   */
  async renderImageHQ(longSide = 1600, { samples = 128, onProgress, signal, maxSeconds = 240 } = {}) {
    if (!navigator.gpu) throw new Error('this computer’s graphics driver does not offer WebGPU, which the high-quality render needs');
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('no WebGPU graphics adapter was found');
    // Loaded only when needed: the WebGPU renderer and the path tracer are large.
    const [{ WebGPURenderer }, { WebGPUPathTracer }] = await Promise.all([import('three/webgpu'), import('three-gpu-pathtracer/webgpu')]);
    const w = this.container.clientWidth || 1600, h = this.container.clientHeight || 900;
    const k = longSide / Math.max(w, h);
    const W = Math.round(w * k), H = Math.round(h * k);
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const renderer = new WebGPURenderer({ canvas, antialias: false, alpha: false, trackTimestamp: true });
    renderer.setPixelRatio(1);
    renderer.setSize(W, H, false);
    await renderer.init();
    renderer.toneMapping = this.renderer.toneMapping;
    renderer.toneMappingExposure = this.renderer.toneMappingExposure;
    const cam = this.camera.clone();
    cam.aspect = W / H;
    cam.updateProjectionMatrix();

    // Light from the sky picture all round (the room-light environment and fog belong to the live view).
    const { scene } = this;
    const saved = { env: scene.environment, envI: scene.environmentIntensity, bg: scene.background, fog: scene.fog };
    const sky = skyTexture();
    sky.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = sky;
    scene.environmentIntensity = 0.9;
    scene.background = sky;
    scene.fog = null;
    const hidden = [];
    scene.traverse((o) => { if (o.isCSS2DObject && o.visible) { o.visible = false; hidden.push(o); } });
    let pt = null;
    try {
      pt = new WebGPUPathTracer(renderer);
      pt.maxSamples = samples;
      pt.renderDelay = 0;
      pt.fadeDuration = 0;
      pt.dynamicLowRes = false;
      // Not interactive: somewhat bigger batches of work per step, but short enough that Windows does not
      // reset the graphics card (it does when one piece of work runs for about two seconds).
      pt.targetFrameTime = 40;
      pt.frameBudget = 500000;
      pt.synchronizeRenderSize = false;
      pt.setSize?.(W, H);
      pt.addEventListener('progress', (e) => onProgress?.({ stage: e.stage, done: e.stage === 'rendering' && e.samples ? Math.min(1, (e.samples.avg || 0) / samples) : e.progress }));
      onProgress?.({ stage: 'building', done: null });
      await pt.setScene(scene, cam);
      const t0 = performance.now();
      await new Promise((resolve) => {
        let finished = false;
        pt.addEventListener('complete', () => { finished = true; });
        // A timer, not requestAnimationFrame: that stops while the window is behind others.
        const tick = async () => {
          if (finished || signal?.aborted || performance.now() - t0 > maxSeconds * 1000) return resolve();
          pt.renderSample();
          await renderer.backend?.device?.queue?.onSubmittedWorkDone?.(); // one batch at a time
          setTimeout(tick, 0);
        };
        tick();
      });
      pt.renderSample(); // draw the last state to the canvas before reading it
      await renderer.backend?.device?.queue?.onSubmittedWorkDone?.();
      return await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? b.arrayBuffer().then(resolve, reject) : reject(new Error('could not read the picture'))), 'image/png'));
    } finally {
      scene.environment = saved.env;
      scene.environmentIntensity = saved.envI;
      scene.background = saved.bg;
      scene.fog = saved.fog;
      for (const o of hidden) o.visible = true;
      pt?.dispose?.();
      renderer.dispose();
    }
  }

  /** Distance at which a sphere of radius r fits the view in both directions. */
  _fitDistance(r) {
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    return (r / Math.sin(Math.min(vfov, hfov) / 2)) * 1.02;
  }

  /** Roof meshes from a roofPlan (metres; y = 0 is the top of the walls). */
  _buildRoof(rp, wallMat, { color, edge = 'none', H = 0 } = {}) {
    if (!rp) return null;
    const group = new THREE.Group();
    group.name = 'Roof';
    const add = (geo, material) => {
      const mesh = new THREE.Mesh(geo, material);
      mesh.name = 'Roof';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    };
    if (rp.kind === 'flat') {
      const mat = new THREE.MeshStandardMaterial({ color: color || '#6e737a', roughness: 0.9 });
      this._mats.push(mat);
      for (const [x0, z0, x1, z1] of rp.rects) {
        const g = new THREE.BoxGeometry(x1 - x0, 0.22, z1 - z0);
        g.translate((x0 + x1) / 2, 0.11, (z0 + z1) / 2);
        add(g, mat);
      }
      this._roofTrim(group, rp, edge, mat, wallMat, H);
      return group;
    }
    const tiles = new THREE.MeshStandardMaterial({ color: color || '#9a4b36', roughness: 0.85, side: THREE.DoubleSide });
    const gableMat = wallMat.clone();
    gableMat.side = THREE.DoubleSide;
    this._mats.push(tiles, gableMat);
    const tris = (...faces) => {
      const pos = [];
      for (const f of faces) for (let i = 1; i < f.length - 1; i++) pos.push(...f[0], ...f[i], ...f[i + 1]);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      return g;
    };
    const { tiles: roofTiles, gables } = roofFaces(rp);
    add(tris(...roofTiles), tiles);
    if (gables.length) {
      // Gable walls in the facade finish: texture coordinates along the wall and up from the floor.
      const g = tris(...gables);
      const pos = g.attributes.position, uv = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i += 3) {
        const ax = pos.getX(i + 1) - pos.getX(i), az = pos.getZ(i + 1) - pos.getZ(i);
        const L = Math.hypot(ax, az) || 1;
        for (let j = i; j < i + 3; j++) { uv[j * 2] = (pos.getX(j) * ax + pos.getZ(j) * az) / L; uv[j * 2 + 1] = pos.getY(j) + H; }
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      add(g, gableMat);
    }
    this._roofTrim(group, rp, edge, tiles, wallMat, H);
    return group;
  }

  /** Fascia boards along the roof's edges, or a parapet round a flat roof. */
  _roofTrim(group, rp, edge, roofMat, wallMat, H) {
    const trim = roofTrim(rp, edge);
    const fasciaMat = new THREE.MeshStandardMaterial({ color: roofMat.color.clone().multiplyScalar(0.8), roughness: 0.7 });
    this._mats.push(fasciaMat);
    for (const p of trim.fascia) { const m = edgeBox(p.a, p.b, p.h, p.t, p.n, true, fasciaMat); if (m) { m.name = 'Fascia'; group.add(m); } }
    for (const p of trim.parapet) {
      // Lengthen each piece by its thickness at both ends so the corners close.
      const L = Math.hypot(p.b[0] - p.a[0], p.b[2] - p.a[2]) || 1, ux = (p.b[0] - p.a[0]) / L, uz = (p.b[2] - p.a[2]) / L;
      const a = [p.a[0] - ux * p.t, p.a[1], p.a[2] - uz * p.t], b = [p.b[0] + ux * p.t, p.b[1], p.b[2] + uz * p.t];
      const m = edgeBox(a, b, p.h, p.t, p.n, false, wallMat);
      if (m) { m.name = 'Parapet'; group.add(m); }
    }
  }

  /** Rebuild the model. */
  setModel(m) {
    const firstBuild = !this.bounds;
    this._clearModel();
    if (!m || !m.levels?.length) return;
    const { width, height, ppm, image, settings } = m;
    const S = 1 / ppm;
    const H0 = settings.wallHeight;
    const toX = (px) => px * S;
    const toZ = (py) => py * S;

    // Sloped ground from the spot heights on the ground floor (null: level ground, as before).
    const lv0 = m.ground ? m.levels.find((l, i) => (l.index ?? i) === 0) : null;
    const outline0 = lv0 ? this._outline(lv0, width, height) : [];
    const ground = m.ground ? groundModel(m.ground.spots, outline0, ppm, m.ground.floorLevel) : null;
    this.terrain = ground;
    this._setGround(ground, ground && { spots: m.ground.spots, outline0, width: width * S, height: height * S });
    if (ground) {
      const base = new THREE.MeshStandardMaterial({ color: '#8e8c87', roughness: 0.95 });
      this._mats.push(base);
      const f = foundation(ground, outline0, ppm, base);
      if (f) this.model.add(f);
    }
    /** Height of the ground at world x, z (0 on level ground). */
    const groundAt = (x, z) => (ground ? ground.height(x, z) : 0);

    const side = new THREE.MeshStandardMaterial({ color: settings.wallColor || '#f3efe7', roughness: 0.92 });
    const top = new THREE.MeshStandardMaterial({ color: '#3d424a', roughness: 0.8 });
    const wallMats = [side, side, top, side, side, side];
    // Outside finishes (textures in metres), one material each.
    const facadeMats = new Map();
    const facadeMat = (id) => {
      const f = facadeFinish(id || settings.facade || DEFAULT_FACADE);
      if (!facadeMats.has(f.id)) {
        const t = finishTexture(f);
        t.repeat.set(1 / f.tile, 1 / f.tile);
        const metal = f.pattern === 'ribs';
        const mm = new THREE.MeshStandardMaterial({ map: t, roughness: metal ? 0.5 : 0.92, metalness: metal ? 0.35 : 0 });
        facadeMats.set(f.id, mm);
        this._mats.push(mm);
      }
      return facadeMats.get(f.id);
    };
    const outside = facadeMat(null);
    /** Materials for an outer wall piece: its finish on the outside face (side from outsideSide), the inside colour on the other. */
    const extMats = (s, sideOut) => {
      if (sideOut === null) return wallMats;
      const f = facadeMat(s.facade);
      return [f, f, top, top, sideOut === -1 ? side : f, sideOut === 1 ? side : f];
    };
    const frameColor = settings.frameColor || FRAME_COLORS[0].color;
    const glass = new THREE.MeshStandardMaterial({ color: '#a8d8ff', transparent: true, opacity: 0.35, roughness: 0.05, metalness: 0.1, depthWrite: false });
    const frame = new THREE.MeshStandardMaterial({ color: '#6b5a48', roughness: 0.6 });
    const leaf = new THREE.MeshStandardMaterial({ color: '#a07850', roughness: 0.7 });
    const winFrame = new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.45, metalness: 0.2 });
    const frontDoor = new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.5, metalness: 0.15 });
    const sillMat = new THREE.MeshStandardMaterial({ color: '#c9ccd0', roughness: 0.5, metalness: 0.3 });
    const darkGlass = new THREE.MeshStandardMaterial({ color: '#2a3440', roughness: 0.1, metalness: 0.4 });
    this._mats.push(side, top, glass, frame, leaf, winFrame, frontDoor, sillMat, darkGlass);
    this.setLook(settings.look || 'simple');
    const matCache = new Map();
    const mat = (color, opts = {}) => {
      const key = color + JSON.stringify(opts);
      if (!matCache.has(key)) {
        const mm = new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...opts });
        matCache.set(key, mm);
        this._mats.push(mm);
      }
      return matCache.get(key);
    };

    const box = (s, y0, y1, mats, extend = 0) => {
      const L = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) * S + extend * 2;
      const T = Math.max(0.03, s.thickness * S);
      if (L <= 0.001 || y1 - y0 <= 0.001) return null;
      const geo = new THREE.BoxGeometry(L, y1 - y0, T);
      worldUV(geo, L, y1 - y0, T, y0);
      const mesh = new THREE.Mesh(geo, mats);
      mesh.position.set(toX((s.x1 + s.x2) / 2), (y0 + y1) / 2, toZ((s.y1 + s.y2) / 2));
      mesh.rotation.y = -Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    };

    this.labelObjs = [];
    let active = null;
    // Roofs: one for each separate building, on its own top floor (only when all floors are shown).
    const roofs = m.roof ? buildingRoofs(m.levels, ppm, m.roof) : [];
    m.levels.forEach((lv, li) => {
      const group = new THREE.Group();
      group.name = lv.name || `Floor ${li}`;
      group.position.y = lv.elevation || 0;
      // Upper floors: walls run down through the floor slab so the storeys meet without a gap.
      const k = lv.index ?? li; // which storey this is (0 = ground floor)
      // This floor's wall height (floors can have their own) and floor-to-floor height.
      const H = lv.wallH > 0 ? lv.wallH : H0;
      const storey = H + SLAB;
      const base = k ? -SLAB : 0;

      const wallGroup = new THREE.Group();
      wallGroup.name = 'Walls';
      const outSide = (s) => outsideSide(s, lv.labels, width, height, ppm);
      for (const s of lv.walls) {
        const mesh = box(s, base, H, s.kind === 'exterior' ? extMats(s, outSide(s)) : wallMats, s.extendEnds ? (s.thickness * S) / 2 : 0);
        if (mesh) { mesh.name = `Wall ${s.id}`; wallGroup.add(mesh); }
      }

      const openGroup = new THREE.Group();
      openGroup.name = 'Openings';
      // Wall above and below an opening: the finish of the wall it is in (outer walls look different).
      const hostOf = (o) => {
        const tol = Math.max(2, o.thickness);
        return lv.walls.find((w) => [[o.x1, o.y1], [o.x2, o.y2]].some(([x, y]) =>
          Math.hypot(x - w.x1, y - w.y1) <= tol || Math.hypot(x - w.x2, y - w.y2) <= tol));
      };
      /** A piece of the opening from a to b (px along it), shifted sideways by off px, t px thick. */
      const part = (o, a, b, t, off = 0) => {
        const L = Math.hypot(o.x2 - o.x1, o.y2 - o.y1) || 1;
        const ux = (o.x2 - o.x1) / L, uy = (o.y2 - o.y1) / L, nx = -uy * off, ny = ux * off;
        return { x1: o.x1 + ux * a + nx, y1: o.y1 + uy * a + ny, x2: o.x1 + ux * b + nx, y2: o.y1 + uy * b + ny, thickness: t };
      };
      for (const o of lv.openings) {
        const { z0: oz0, z1: oz1 } = openingHeights(o, settings, H);
        const style = openingStyle(o);
        const host = hostOf(o);
        const ext = host?.kind === 'exterior';
        const sideOut = ext ? outSide(o) : null;
        const om = ext ? extMats({ ...o, facade: host.facade }, sideOut) : wallMats;
        const L = Math.hypot(o.x2 - o.x1, o.y2 - o.y1);
        const Lm = L * S;
        const lintel = box(o, oz1, H, om);
        if (lintel) openGroup.add(lintel);
        const add = (mesh) => mesh && openGroup.add(mesh);
        const fw = 0.06 * ppm, fd = Math.min(o.thickness * 0.6, 0.08 * ppm);
        if (o.type === 'window') {
          const y0 = oz0, y1 = oz1;
          add(box(o, base, y0, om)); // wall under the window (none for a window to the floor)
          const pane = box({ ...o, thickness: Math.max(1, o.thickness * 0.15) }, y0, y1, glass);
          if (pane) { pane.castShadow = false; openGroup.add(pane); }
          // Frame: jambs, head and bottom rail; a fixed window has nothing else, others get mullions
          // when wide and a transom when tall.
          add(box(part(o, 0, fw, fd), y0, y1, winFrame));
          add(box(part(o, L - fw, L, fd), y0, y1, winFrame));
          add(box(part(o, fw, L - fw, fd), y1 - 0.06, y1, winFrame));
          add(box(part(o, fw, L - fw, fd), y0, y0 + (style === 'french' ? 0.1 : 0.06), winFrame));
          if (style !== 'fixed') {
            const panes = Lm > 1.3 ? Math.round(Lm / 0.9) : 1;
            for (let i = 1; i < panes; i++) { const c = (L * i) / panes; add(box(part(o, c - fw / 2, c + fw / 2, fd), y0, y1, winFrame)); }
            if (style !== 'french' && y1 - y0 > 1.3) { const ty = y1 - (y1 - y0) * 0.28; add(box(part(o, fw, L - fw, fd), ty - 0.03, ty + 0.03, winFrame)); }
          }
          // Outside sill board, sticking out a little.
          if (ext && style !== 'french') add(box({ ...o, thickness: o.thickness + 0.1 * ppm }, y0 - 0.03, y0, sillMat));
        } else {
          if (base < 0) add(box(o, base, 0, om));
          const ux = (o.x2 - o.x1) / L, uy = (o.y2 - o.y1) / L;
          const jw = Math.min(0.05 * ppm, L * 0.1);
          const doorTop = oz1;
          // Lining / frame round the doorway.
          for (const [a, b] of [[0, jw], [L - jw, L]]) add(box({ x1: o.x1 + ux * a, y1: o.y1 + uy * a, x2: o.x1 + ux * b, y2: o.y1 + uy * b, thickness: o.thickness * 1.05 }, 0, doorTop, ext ? winFrame : frame));
          if (style === 'open') add(box({ ...part(o, jw, L - jw, o.thickness * 1.05) }, doorTop - 0.04, doorTop, ext ? winFrame : frame));
          else if (style === 'sliding') {
            // Two glazed panels in the frame colour, one in front of the other, the inner one half open.
            const pw = (L - 2 * jw) / 2 + 0.03 * ppm, off = 0.03 * ppm;
            for (const [a, side] of [[jw, -1], [jw + pw * 0.5, 1]]) {
              const b = Math.min(L - jw, a + pw);
              for (const [ca, cb] of [[a, a + fw], [b - fw, b]]) add(box(part(o, ca, cb, 0.04 * ppm, side * off), 0, doorTop - 0.02, winFrame));
              add(box(part(o, a, b, 0.04 * ppm, side * off), 0, 0.1, winFrame));
              add(box(part(o, a, b, 0.04 * ppm, side * off), doorTop - 0.08, doorTop - 0.02, winFrame));
              const gl = box(part(o, a + fw, b - fw, 0.01 * ppm, side * off), 0.1, doorTop - 0.08, glass);
              if (gl) { gl.castShadow = false; openGroup.add(gl); }
            }
          } else if (ext) {
            // Front doors are shown closed, in the frame colour, with a narrow glass strip on the handle side.
            const leaves = style === 'double' ? [[jw, L / 2, true], [L / 2, L - jw, false]] : [[jw, L - jw, o.hinge !== 2]];
            for (const [a, b, latchAtEnd] of leaves) {
              const d = box(part(o, a, b - (leaves.length > 1 && a === jw ? 0.005 * ppm : 0), 0.05 * ppm), 0, doorTop - 0.02, frontDoor);
              if (d) { d.name = `Door ${o.id}`; openGroup.add(d); }
              const g0 = latchAtEnd ? b - 0.28 * ppm : a + 0.16 * ppm;
              add(box(part(o, g0, g0 + 0.12 * ppm, 0.06 * ppm), 0.3, doorTop - 0.3, darkGlass));
            }
          } else {
            // Inside doors stand open 90° on their hinge side (a double door: both leaves, from both jambs).
            const sw = doorSwing(o);
            const off = o.thickness / 2; // the leaf hangs at the face of the wall it opens towards
            const hinges = style === 'double' ? [[sw.hinge, 1], [sw.other, -1]] : [[sw.hinge, 1]];
            const lw = (sw.W - 2 * jw) / hinges.length;
            for (const [[hx, hy], dir] of hinges) {
              const bx = hx + sw.ux * jw * dir + sw.nx * off, by = hy + sw.uy * jw * dir + sw.ny * off;
              const d = box({ x1: bx, y1: by, x2: bx + sw.nx * lw, y2: by + sw.ny * lw, thickness: 0.04 * ppm }, 0, doorTop - 0.02, leaf);
              if (d) { d.name = `Door ${o.id}`; openGroup.add(d); }
            }
          }
        }
      }

      // Paint on the walls of rooms that have their own wall colour.
      const paint = {};
      for (const [id, f] of Object.entries(lv.roomFinish || {})) if (f.wall) paint[id] = f.wall;
      for (const pn of wallPaint([...lv.walls, ...lv.openings], lv.labels, width, height, ppm, paint)) {
        const sg = pn.seg;
        const oh = sg.type ? openingHeights(sg, settings, H) : null;
        const spans = !sg.type ? [[0, H]] : [[0, oh.z0], [oh.z1, H]];
        const L = Math.hypot(sg.x2 - sg.x1, sg.y2 - sg.y1) || 1;
        const ux = (sg.x2 - sg.x1) / L, uy = (sg.y2 - sg.y1) / L;
        const nx = -uy * pn.s, ny = ux * pn.s;
        const off = Math.max(0.03, sg.thickness * S) / 2 + 0.003;
        const t = (pn.a + pn.b) / 2;
        for (const [y0, y1] of spans) {
          if (y1 - y0 < 0.01) continue;
          const pm = new THREE.Mesh(new THREE.PlaneGeometry((pn.b - pn.a) * S, y1 - y0), mat(pn.color, { roughness: 0.92 }));
          pm.name = 'Paint';
          pm.position.set(toX(sg.x1 + ux * t) + nx * off, (y0 + y1) / 2, toZ(sg.y1 + uy * t) + ny * off);
          pm.rotation.y = Math.atan2(nx, ny);
          pm.receiveShadow = true;
          wallGroup.add(pm);
        }
      }

      // Floor: room colours (or the original plan) painted onto a plane, with openings where stairs come up.
      const floorCanvas = document.createElement('canvas');
      const fs = Math.min(1, 2048 / Math.max(width, height));
      floorCanvas.width = Math.max(1, Math.round(width * fs));
      floorCanvas.height = Math.max(1, Math.round(height * fs));
      const fctx = floorCanvas.getContext('2d');
      const usePlan = settings.floorStyle === 'plan' && image && k === 0;
      if (usePlan) fctx.drawImage(image, 0, 0, floorCanvas.width, floorCanvas.height);
      if (lv.labels) {
        // Each room: its own finish if it has one, otherwise the model's floor style (the plan image shows through).
        const wood = settings.floorStyle === 'wood';
        const look = lv.rooms.map((r) => floorFinish(lv.roomFinish?.[r.id]?.floor) || (usePlan ? null : wood ? WOOD : { color: roomColor(r.id) }));
        const full = document.createElement('canvas');
        full.width = width; full.height = height;
        const ctx = full.getContext('2d');
        const id = ctx.createImageData(width, height);
        const lut = look.map((f) => f && hexToRgb(f.color));
        for (let i = 0; i < lv.labels.length; i++) {
          const l = lv.labels[i];
          if (!l || !lut[l - 1]) continue;
          const c = lut[l - 1];
          id.data[i * 4] = c[0]; id.data[i * 4 + 1] = c[1]; id.data[i * 4 + 2] = c[2]; id.data[i * 4 + 3] = 255;
        }
        ctx.putImageData(id, 0, 0);
        fctx.drawImage(full, 0, 0, floorCanvas.width, floorCanvas.height);
        // Planks, tiles and carpet texture, each over only the rooms that have it.
        const groups = new Map();
        look.forEach((f, i) => { if (f?.pattern) groups.set(f, [...(groups.get(f) || []), i + 1]); });
        for (const [f, ids] of groups) drawPattern(fctx, floorCanvas, lv.labels, width, height, fs, new Set(ids), f, ppm * fs);
      }
      for (const st of (lv.below?.items || []).filter((x) => x.type === 'stairs')) {
        fctx.save();
        fctx.translate(st.x * fs, st.y * fs);
        fctx.rotate(((st.rot || 0) * Math.PI) / 180);
        fctx.clearRect((-st.w / 2) * fs, (-st.d / 2) * fs, st.w * fs, st.d * fs);
        fctx.restore();
      }
      const tex = new THREE.CanvasTexture(floorCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      const floorMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, transparent: !usePlan, alphaTest: 0.5, side: k ? THREE.DoubleSide : THREE.FrontSide });
      this._mats.push(floorMat);
      this._texs.push(tex);
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(width * S, height * S), floorMat);
      floor.name = 'Floor';
      floor.rotation.x = -Math.PI / 2;
      floor.position.set((width * S) / 2, 0.005, (height * S) / 2);
      floor.receiveShadow = true;

      // Furniture and stairs (stairs rise one storey), balconies and columns.
      const itemGroup = new THREE.Group();
      itemGroup.name = 'Furniture';
      const topFloor = !!lv.top;
      for (const it of lv.items || []) {
        if (FURNITURE[it.type]?.note) continue; // notes and dimensions are for plans only
        const finish = it.type === 'column' ? facadeMat(it.facade || 'boards-dark') : null;
        // Your own models; one that is missing from the project shows as a grey box.
        const own = it.type === 'model' ? placeModel(it.model, it.w * S, it.d * S)
          : it.type === 'path' ? buildPath((it.pts || []).map(([x, y]) => [x * S, y * S]), (it.pw || 0) * S, it.surface) : null;
        const g = own
          || (FURNITURE[it.type]?.site
            ? buildSiteItem(it.type, it.w * S, it.d * S, mat, itemSeed(it.id), { spaces: it.spaces })
            : buildItem(it.type, it.w * S, it.d * S, storey, mat, { k, H, topFloor, finish, stair: it.type === 'stairs' ? stairOptions(it, 1) : null }));
        g.name = `${it.type === 'model' ? modelName(it) : FURNITURE[it.type]?.name || it.type} ${it.id}`;
        g.position.set(toX(it.x), 0, toZ(it.y));
        g.rotation.y = (-(it.rot || 0) * Math.PI) / 180;
        // On sloped ground, outside things on the ground floor stand on it (not those inside the house).
        if (ground && k === 0 && (FURNITURE[it.type]?.site || it.type === 'model') && !ground.inside(g.position.x, g.position.z)) {
          if (it.type === 'path') drape(g, groundAt, 0.03);
          else setOnGround(g, it.type, it.w * S, it.d * S, groundAt);
        }
        itemGroup.add(g);
      }

      // Railings, 1 m high with balusters about 11 cm apart, along plan segments.
      const railMat = mat('#2f3236', { roughness: 0.45, metalness: 0.3 });
      const railing = (e) => {
        const ax = toX(e.x1), az = toZ(e.y1), bx = toX(e.x2), bz = toZ(e.y2);
        const len = Math.hypot(bx - ax, bz - az);
        const rail = new THREE.Group();
        rail.name = 'Railing';
        rail.position.set((ax + bx) / 2, 0, (az + bz) / 2);
        rail.rotation.y = -Math.atan2(bz - az, bx - ax);
        const piece = (w, h, d, x, y) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), railMat); m.position.set(x, y + h / 2, 0); m.castShadow = true; rail.add(m); };
        piece(len + 0.05, 0.05, 0.05, 0, 0.95);                    // handrail
        piece(len, 0.03, 0.03, 0, 0.08);                            // bottom rail
        const n = Math.max(1, Math.round(len / 0.11));
        for (let i = 0; i <= n; i++) piece(i === 0 || i === n ? 0.06 : 0.02, i === 0 || i === n ? 1.0 : 0.87, i === 0 || i === n ? 0.06 : 0.02, -len / 2 + (len * i) / n, i === 0 || i === n ? 0 : 0.08);
        itemGroup.add(rail);
      };
      // Round the opening where stairs come up inside from the floor below (not on the side you step off).
      const stairsBelow = (lv.below?.items || []).filter((x) => x.type === 'stairs');
      for (const st of stairsBelow) {
        if (!arrivesInside(st, lv.labels, width, height)) continue; // outside stairs arrive at a balcony
        for (const e of stairRails(st, lv.walls, ppm)) railing(e);
      }
      // Round balconies and galleries on upper floors: their open edges.
      if (k > 0) {
        const balconies = (lv.items || []).filter((x) => x.type === 'landing');
        for (const b of balconies) for (const e of balconyRails(b, lv.walls, balconies, stairsBelow, ppm)) railing(e);
      }

      group.add(floor, wallGroup, openGroup, itemGroup);
      this.model.add(group);

      // Room labels for the floor being edited.
      if (li === m.active || (m.active == null && li === 0)) {
        active = { lv, elevation: lv.elevation || 0, wallGroup, floor };
        // No labels under a roof, or on a floor covered by the floors shown above it.
        const covered = li < m.levels.length - 1 || roofs.some((r) => r.level === li);
        if (settings.showLabels && lv.rooms && !covered) {
          for (const r of lv.rooms) {
            const name = lv.roomNames?.[r.id];
            const m2 = r.areaPx / (ppm * ppm);
            if (settings.labelMode === 'named' && !name) continue;
            if (m2 < (settings.labelMinArea || 0)) continue;
            const el = document.createElement('div');
            el.className = 'room-label3d';
            el.innerHTML = `${name ? `<b>${escapeHtml(name)}</b>` : ''}<span>${(r.areaPx / (ppm * ppm)).toFixed(1)} m²</span>`;
            const obj = new CSS2DObject(el);
            obj.position.set(toX(r.label[0]), (lv.elevation || 0) + 0.1, toZ(r.label[1]));
            this.scene.add(obj);
            this.labelObjs.push(obj);
          }
        }
      }
    });

    // The roofs, when they are in view.
    for (const r of roofs) {
      const lv = m.levels[r.level];
      const H = lv.wallH > 0 ? lv.wallH : H0; // that floor's own wall height
      const roof = this._buildRoof(r.rp, outside, { color: r.opts.color, edge: r.opts.edge, H: (lv.elevation || 0) + H });
      if (roof) { roof.position.y = (lv.elevation || 0) + H; this.model.add(roof); }
    }

    // Bounds, shadows and camera: all visible floors.
    this.model.updateMatrixWorld(true); // floors are raised by their group: apply that before measuring
    // The camera frames the building; shadows cover the trees, cars and paving round it as well.
    const bb = new THREE.Box3(), all = new THREE.Box3();
    this.model.traverse((o) => {
      if (!o.isMesh || o.name === 'Floor' || o.name === 'Roof') return;
      all.expandByObject(o);
      if (!o.userData.site) bb.expandByObject(o);
    });
    if (bb.isEmpty()) bb.setFromObject(this.model);
    if (all.isEmpty()) all.copy(bb);
    const size = bb.getSize(new THREE.Vector3());
    const center = bb.getCenter(new THREE.Vector3());
    const a = active || { lv: m.levels[0], elevation: 0 };
    this.bounds = { center, size, rooms: a.lv.rooms, ppm, labels: a.lv.labels, width, eyeY: a.elevation + 1.6, groundFloor: (a.lv.index ?? 0) === 0 };
    const allSize = all.getSize(new THREE.Vector3()), allCenter = all.getCenter(new THREE.Vector3());
    const r = Math.max(allSize.x, allSize.z) * 0.75 + 2;
    const sc = this.sun.shadow.camera;
    sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = 0.5; sc.far = r * 6;
    sc.updateProjectionMatrix();
    this.sun.target.position.copy(allCenter);
    // The sun: from a place, date and time when set (shadow studies), otherwise from the front left.
    if (settings.sun?.on) {
      const d = sunDirection(settings.sun);
      this.sun.position.copy(allCenter).add(new THREE.Vector3(d.x, d.y, d.z).multiplyScalar(r * 2.2));
      // A low sun throws long shadows: cover more ground (up to four times as far).
      const reach = r * Math.min(4, 1 + 0.5 / Math.tan(Math.max(2, d.altitude) * Math.PI / 180));
      sc.left = -reach; sc.right = reach; sc.top = reach; sc.bottom = -reach;
      sc.far = r * 2.2 + reach * 2;
      sc.updateProjectionMatrix();
    } else this.sun.position.copy(allCenter).add(new THREE.Vector3(r * 0.8, r * 1.8, r * 0.6));
    if (firstBuild || m.refit) this.resetView();
  }

  resetView() {
    if (!this.bounds) return;
    this.setWalk(false);
    const { center, size } = this.bounds;
    const r = Math.max(2, 0.5 * Math.hypot(size.x, size.y, size.z));
    const dir = new THREE.Vector3(0.45, 0.75, 0.8).normalize();
    // Aim at the middle of what is shown: an upper floor on its own, or a whole tall building.
    this.camera.position.copy(center).addScaledVector(dir, this._fitDistance(r));
    this.orbit.target.copy(center);
    this.orbit.update();
    this.autoFit = 'overview';
  }

  topView() {
    if (!this.bounds) return;
    this.setWalk(false);
    const { center, size } = this.bounds;
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const needV = size.z / 2 / Math.tan(vfov / 2);
    const needH = size.x / 2 / (Math.tan(vfov / 2) * this.camera.aspect);
    const topY = center.y + size.y / 2;
    this.camera.position.set(center.x, topY + Math.max(needV, needH) * 1.1 + 2, center.z + 0.001);
    this.orbit.target.copy(center).setY(topY - size.y);
    this.orbit.update();
    this.autoFit = 'top';
  }

  setWalk(on) {
    if (on === !!this.walking) return;
    if (on) {
      if (!this.bounds) return;
      this.walking = true;
      this.autoFit = null;
      // Start in the middle of the largest room.
      const { rooms, ppm } = this.bounds;
      const big = rooms && rooms.length ? [...rooms].sort((a, b) => b.areaPx - a.areaPx)[0] : null;
      const eye = this.bounds.eyeY ?? 1.6;
      const p = big ? new THREE.Vector3(big.label[0] / ppm, eye, big.label[1] / ppm) : this.bounds.center.clone().setY(eye);
      this.camera.position.copy(p);
      this.camera.lookAt(p.x + 1, eye, p.z);
      this.orbit.enabled = false;
      this.walk.lock();
    } else {
      this.walking = false;
      this.orbit.enabled = true;
      if (this.walk.isLocked) this.walk.unlock();
      if (this.bounds) {
        this.orbit.target.copy(this.camera.position).add(this.camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(3)).setY(0.5);
      }
    }
    this.onWalkChange?.(!!this.walking);
  }

  _stepWalk(dt) {
    const k = this.keys;
    const speed = (k.ShiftLeft || k.ShiftRight ? 4.5 : 2.2) * dt;
    if (k.KeyW || k.ArrowUp) this.walk.moveForward(speed);
    if (k.KeyS || k.ArrowDown) this.walk.moveForward(-speed);
    if (k.KeyA || k.ArrowLeft) this.walk.moveRight(-speed);
    if (k.KeyD || k.ArrowRight) this.walk.moveRight(speed);
    this.camera.position.y = this._eyeAt(this.camera.position.x, this.camera.position.z);
  }

  /** Eye height when walking: on the ground floor and outside the house, 1.6 m above the sloping ground. */
  _eyeAt(x, z) {
    const eye = this.bounds?.eyeY ?? 1.6;
    const t = this.terrain;
    if (!t || !this.bounds?.groundFloor || t.inside(x, z)) return eye;
    return t.height(x, z) + 1.6;
  }

  exportGLB() {
    const exporter = new GLTFExporter();
    return new Promise((resolve, reject) => {
      exporter.parse(this.model, (glb) => resolve(glb), reject, { binary: true });
    });
  }

  screenshot() {
    this.renderer.render(this.scene, this.camera);
    return new Promise((resolve) => this.renderer.domElement.toBlob((b) => b.arrayBuffer().then(resolve), 'image/png'));
  }

  /** The ground floor's outline (plan px), kept while its walls and openings stay the same. */
  _outline(lv, width, height) {
    const c = this._outlineCache;
    if (c && c.walls === lv.walls && c.openings === lv.openings && c.width === width && c.height === height) return c.outline;
    const outline = buildingOutline(lv.walls, lv.openings, width, height);
    this._outlineCache = { walls: lv.walls, openings: lv.openings, width, height, outline };
    return outline;
  }

  /** The ground mesh: level (the original disc) or shaped by spot heights. Rebuilt only when its shape changes. */
  _setGround(ground, info) {
    const g = this.ground;
    const key = ground ? JSON.stringify([info.spots.map((s) => [s.x, s.y, s.level]), info.outline0, ground.points]) : null;
    if (key === this._groundKey) return;
    this._groundKey = key;
    if (g.geometry !== this._flatGround) g.geometry.dispose();
    if (!ground) {
      g.geometry = this._flatGround;
      g.rotation.x = -Math.PI / 2;
      g.position.y = -0.02;
      g.castShadow = false;
      return;
    }
    // Around the building and the spot heights; the plan page when there is no building.
    const box = ground.box ? { ...ground.box } : { x0: 0, y0: 0, x1: info.width, y1: info.height };
    for (const p of ground.points) { box.x0 = Math.min(box.x0, p.x); box.x1 = Math.max(box.x1, p.x); box.y0 = Math.min(box.y0, p.y); box.y1 = Math.max(box.y1, p.y); }
    g.geometry = terrainGeometry(ground, box);
    g.rotation.x = 0;
    g.position.y = 0;
    g.castShadow = true; // hills shade what lies behind them
  }

  _clearModel() {
    for (const o of this.labelObjs || []) { o.element.remove(); this.scene.remove(o); }
    this.labelObjs = [];
    this.model.traverse((o) => { if (o.geometry && !o.userData.shared) o.geometry.dispose(); }); // shared: your own models, kept for reuse
    this.model.clear();
    for (const m of this._mats || []) m.dispose();
    for (const t of this._texs || []) t.dispose();
    this._mats = [];
    this._texs = [];
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    window.removeEventListener('keydown', this._onKey);
    window.removeEventListener('keyup', this._onKey);
    this._clearModel();
    this.orbit.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labelRenderer.domElement.remove();
  }
}

/**
 * A simple 3D model of a furniture item, W × D metres, centred on the origin, standing on y = 0.
 * Local −z is the back (headboard, sofa back, top of the stairs). wallH is the wall height (stairs rise to it).
 */
function buildItem(type, W, D, wallH, mat, { k = 0, H = wallH, topFloor = false, finish = null, stair = null } = {}) {
  const f = FURNITURE[type] || { color: '#aaaaaa', h: 0.8 };
  const g = new THREE.Group();
  const add = (w, h, d, x, y, z, m) => {
    if (w <= 0 || h <= 0 || d <= 0) return;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y + h / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
  };
  const body = mat(f.color);
  const white = mat('#f4f6f8', { roughness: 0.35 });
  const back = -D / 2, front = D / 2;
  switch (type) {
    case 'bed': case 'single': {
      add(W, 0.3, D, 0, 0, 0, body);                                    // frame
      add(W - 0.06, 0.2, D - 0.08, 0, 0.3, 0.02, mat('#fbfaf7'));      // mattress
      add(W, 0.95, 0.06, 0, 0, back + 0.03, body);                      // headboard
      add(W - 0.04, 0.06, D * 0.62, 0, 0.47, front - D * 0.31, mat('#7d93ad', { roughness: 0.95 })); // blanket
      const n = type === 'bed' ? 2 : 1, pw = (W * 0.8) / n;
      for (let i = 0; i < n; i++) add(pw * 0.9, 0.12, 0.35, -W * 0.4 + pw * (i + 0.5), 0.5, back + 0.3, mat('#ffffff', { roughness: 0.95 }));
      break;
    }
    case 'sofa': {
      const fabric = mat(f.color, { roughness: 0.95 });
      const arm = Math.min(0.2, W * 0.12);
      add(W, 0.42, D, 0, 0, 0, fabric);
      add(W, 0.4, 0.22, 0, 0.42, back + 0.11, fabric);
      add(arm, 0.2, D, -W / 2 + arm / 2, 0.42, 0, fabric);
      add(arm, 0.2, D, W / 2 - arm / 2, 0.42, 0, fabric);
      break;
    }
    case 'table': case 'desk': {
      const top = 0.74, leg = 0.05, t = 0.04;
      add(W, t, D, 0, top - t, 0, body);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(leg, top - t, leg, sx * (W / 2 - leg), 0, sz * (D / 2 - leg), body);
      break;
    }
    case 'counter': {
      add(W, 0.86, D - 0.03, 0, 0, 0.015, body);
      add(W, 0.04, D, 0, 0.86, 0, mat('#4a4f57', { roughness: 0.4 }));  // worktop
      break;
    }
    case 'bathtub': {
      add(W, 0.55, D, 0, 0, 0, white);
      add(W - 0.14, 0.01, D - 0.14, 0, 0.5, 0, mat('#9fd0ee', { roughness: 0.1 }));
      break;
    }
    case 'shower': {
      add(W, 0.05, D, 0, 0, 0, white);
      const glass = mat('#bfe3f7', { transparent: true, opacity: 0.3, roughness: 0.05, depthWrite: false });
      add(W, 1.95, 0.01, 0, 0.05, front, glass);
      add(0.01, 1.95, D, W / 2, 0.05, 0, glass);
      break;
    }
    case 'toilet': {
      add(W, 0.8, 0.18, 0, 0, back + 0.09, white);                         // tank
      add(W * 0.85, 0.42, D - 0.18, 0, 0, back + 0.18 + (D - 0.18) / 2, white); // bowl
      break;
    }
    case 'sink': {
      add(W, 0.8, D, 0, 0, 0, mat('#d7d0c4'));
      add(W, 0.05, D, 0, 0.8, 0, white);
      break;
    }
    case 'landing': {
      // A balcony or gallery: on upper floors a slab whose top is the floor level (railings are added
      // along its open edges, see balconyRails); on the ground floor a low terrace.
      if (k > 0) add(W, SLAB, D, 0, -SLAB, 0, body);
      else add(W, 0.15, D, 0, 0, 0, mat('#9c9a94', { roughness: 0.9 }));
      break;
    }
    case 'column': {
      // Floor to floor; on the top floor up to the roof.
      const h = topFloor ? H : wallH;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(W, h, D), finish || body);
      worldUV(mesh.geometry, W, h, D);
      mesh.position.y = h / 2;
      mesh.castShadow = mesh.receiveShadow = true;
      g.add(mesh);
      break;
    }
    case 'lift': {
      // The car (brushed steel) standing at this floor, with its closed doors at the front.
      const steel = mat('#c9ced3', { roughness: 0.4, metalness: 0.15 });
      const frame = mat('#6d7278', { roughness: 0.45, metalness: 0.15 });
      const car = Math.min(2.3, wallH - 0.05);
      add(W - 0.1, car, D - 0.1, 0, 0, 0, steel);
      const dw = Math.min(1.0, W * 0.7), dh = Math.min(2.1, car - 0.05);
      add(dw + 0.16, dh + 0.08, 0.04, 0, 0, front - 0.02, frame);                // frame
      add(dw / 2 - 0.005, dh, 0.03, -dw / 4, 0, front + 0.005, steel);          // two leaves, a seam between
      add(dw / 2 - 0.005, dh, 0.03, dw / 4, 0, front + 0.005, steel);
      break;
    }
    case 'stairs':
      g.add(buildStairs(W, D, wallH, stair || stairOptions({}, 1), mat));
      break;
    default:
      add(W, f.h || 0.8, D, 0, 0, 0, body);
  }
  return g;
}

/**
 * Stairs W × D rising H (metres): straight, L- or U-shaped flights with their landings, closed (a solid
 * flight with a sloping underside) or open (timber treads between two stringers), with handrails.
 * In the item's frame: x across, z towards the front (the bottom of the first flight).
 */
function buildStairs(W, D, H, opt, mat) {
  const g = new THREE.Group();
  g.name = 'Stairs';
  const lay = stairLayout(W, D, H, opt, 0.18);
  const open = opt.style === 'open';
  const stone = mat('#cfcac2', { roughness: 0.85 });
  const wood = mat('#b98d5f', { roughness: 0.6 });
  const stringerMat = mat('#e8e4dc', { roughness: 0.7 });
  const railMat = mat('#3f444c', { roughness: 0.45, metalness: 0.3 });
  const mesh = (geo, m, parent = g) => { const o = new THREE.Mesh(geo, m); o.castShadow = o.receiveShadow = true; parent.add(o); return o; };
  const boxAt = (w, h, d, x, y, z, m, parent = g) => { if (w > 0 && h > 0 && d > 0) mesh(new THREE.BoxGeometry(w, h, d), m, parent).position.set(x, y + h / 2, z); };
  const Z = new THREE.Vector3(0, 0, 1);
  /** A bar from a to b (points in the stairs' frame, [x, y up, z]). */
  const bar = (a, b, t, m) => {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), len = A.distanceTo(B);
    if (len < 1e-3) return;
    const o = mesh(new THREE.BoxGeometry(t, t, len), m);
    o.position.copy(A).add(B).multiplyScalar(0.5);
    o.quaternion.setFromUnitVectors(Z, B.clone().sub(A).normalize());
  };

  for (const f of lay.flights) {
    // The flight in its own frame: it starts at z = 0 and goes up towards −z.
    const fg = new THREE.Group();
    fg.position.set(f.x, f.z0, f.y);
    fg.rotation.y = Math.atan2(-f.ux, -f.uy);
    g.add(fg);
    const { run, rise } = f, treads = f.risers - 1, len = f.length, k = rise / run;
    if (!open) {
      // Side view: the steps on top, a sloping underside 15 cm under them, made as one solid across the width.
      const T = 0.15 * Math.sqrt(1 + k * k);
      const sh = new THREE.Shape();
      sh.moveTo(0, 0);
      for (let i = 0; i < treads; i++) { sh.lineTo(i * run, (i + 1) * rise); sh.lineTo((i + 1) * run, (i + 1) * rise); }
      sh.lineTo(len, f.risers * rise);
      const s0 = Math.min(len, T / k);
      sh.lineTo(len, Math.max(0, f.risers * rise - T - rise));
      sh.lineTo(s0, 0);
      sh.closePath();
      const geo = new THREE.ExtrudeGeometry(sh, { depth: f.width, bevelEnabled: false });
      const o = mesh(geo, stone, fg);
      o.rotation.y = Math.PI / 2; // side view x → up the flight (−z), extruded across (+x)
      o.position.x = -f.width / 2;
      // Timber treads on top.
      for (let i = 0; i < treads; i++) boxAt(f.width - 0.02, 0.03, run + 0.02, 0, (i + 1) * rise, -(i + 0.5) * run + 0.01, wood, fg);
    } else {
      // Two stringers along the sides, treads between them, open risers.
      const sw = 0.05, depth = 0.24;
      for (const side of [-1, 1]) {
        const x = side * (f.width / 2 - sw / 2);
        const a = [x, rise - depth / 2 + 0.06, 0], b = [x, f.risers * rise - depth / 2 + 0.06, -len];
        const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), L = A.distanceTo(B);
        const o = mesh(new THREE.BoxGeometry(sw, depth, L), stringerMat, fg);
        o.position.copy(A).add(B).multiplyScalar(0.5);
        o.quaternion.setFromUnitVectors(Z, B.clone().sub(A).normalize()); // tilts about x: up the slope
      }
      for (let i = 0; i < treads; i++) boxAt(f.width - 2 * sw, 0.045, run + 0.03, 0, (i + 1) * rise - 0.045, -(i + 0.5) * run + 0.015, wood, fg);
    }
  }

  // Landings: solid down to the floor (closed), or a timber platform on posts (open).
  for (const l of lay.landings) {
    const w = l.x1 - l.x0, d = l.y1 - l.y0, cx = (l.x0 + l.x1) / 2, cz = (l.y0 + l.y1) / 2;
    if (!open) {
      boxAt(w, l.z - 0.03, d, cx, 0, cz, stone);
      boxAt(w, 0.03, d, cx, l.z - 0.03, cz, wood);
    } else {
      boxAt(w, 0.06, d, cx, l.z - 0.06, cz, wood);
      boxAt(w, 0.16, d - 0.1, cx, l.z - 0.22, cz, stringerMat);
      for (const [x, z] of [[l.x0 + 0.04, l.y0 + 0.04], [l.x1 - 0.04, l.y0 + 0.04], [l.x0 + 0.04, l.y1 - 0.04], [l.x1 - 0.04, l.y1 - 0.04]]) boxAt(0.08, l.z - 0.22, 0.08, x, 0, z, stringerMat);
    }
  }

  // Handrails 0.9 m above the treads, with balusters: one per tread on flights, every 12 cm on landings.
  const RH = 0.9;
  for (const r of lay.rails) {
    const [ax, ay, az] = r.a, [bx, by, bz] = r.b;
    bar([ax, az + RH, ay], [bx, bz + RH, by], 0.045, railMat);
    const L = Math.hypot(bx - ax, by - ay);
    if (r.flight) {
      const f = lay.flights.find((q) => Math.abs((ax - q.x) * q.ux + (ay - q.y) * q.uy) < 1e-6 && Math.abs(-(ax - q.x) * q.uy + (ay - q.y) * q.ux) <= q.width / 2 + 1e-6);
      const n = f ? f.risers - 1 : Math.round(L / 0.25);
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n, x = ax + (bx - ax) * t, z = ay + (by - ay) * t;
        const y0 = (f ? f.z0 : az) + (i + 1) * (f ? f.rise : (bz - az) / n);
        boxAt(0.022, az + (bz - az) * t + RH - y0, 0.022, x, y0, z, railMat);
      }
      boxAt(0.07, RH + 0.08, 0.07, ax, az - (f ? f.rise : 0), ay, railMat); // newel post at the bottom
    } else {
      const n = Math.max(1, Math.round(L / 0.12));
      for (let i = 0; i <= n; i++) boxAt(0.022, RH, 0.022, ax + ((bx - ax) * i) / n, az, ay + ((by - ay) * i) / n, railMat);
    }
  }
  return g;
}

const WOOD = { color: '#c9a27a', pattern: 'planks' };

/** Draw a floor pattern over the floor canvas, only where the room label is one of ids. */
function drawPattern(fctx, canvas, labels, W, H, fs, ids, f, ppm) {
  const w = canvas.width, h = canvas.height;
  const layer = document.createElement('canvas');
  layer.width = w; layer.height = h;
  const lc = layer.getContext('2d');
  if (f.pattern === 'planks') drawPlanks(lc, layer, ppm);
  else if (f.pattern === 'tiles') {
    const step = Math.max(3, (f.size || 0.3) * ppm);
    lc.strokeStyle = f.grout || 'rgba(0,0,0,0.3)';
    lc.lineWidth = Math.max(1, ppm * 0.008);
    lc.beginPath();
    for (let x = 0; x < w; x += step) { lc.moveTo(x, 0); lc.lineTo(x, h); }
    for (let y = 0; y < h; y += step) { lc.moveTo(0, y); lc.lineTo(w, y); }
    lc.stroke();
    if (f.speckle) speckle(lc, w, h, ppm);
  } else if (f.pattern === 'speckle') speckle(lc, w, h, ppm);
  // Keep the pattern only inside these rooms.
  const mask = lc.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const ly = Math.min(H - 1, Math.floor((y + 0.5) / fs)) * W;
    for (let x = 0; x < w; x++) if (ids.has(labels[ly + Math.min(W - 1, Math.floor((x + 0.5) / fs))])) mask.data[(y * w + x) * 4 + 3] = 255;
  }
  const mc = document.createElement('canvas');
  mc.width = w; mc.height = h;
  mc.getContext('2d').putImageData(mask, 0, 0);
  lc.globalCompositeOperation = 'destination-in';
  lc.drawImage(mc, 0, 0);
  fctx.drawImage(layer, 0, 0);
}

function speckle(ctx, w, h, ppm) {
  const n = Math.min(60000, Math.round((w * h) / Math.max(4, ppm * ppm * 0.004)));
  const sz = Math.max(1, ppm * 0.012);
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.10)';
    ctx.fillRect(Math.random() * w, Math.random() * h, sz, sz);
  }
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Subtle plank lines (on a clear layer that is then laid over the floor colour). */
function drawPlanks(ctx, canvas, ppm) {
  const plank = Math.max(3, ppm * 0.18);
  ctx.save();
  ctx.strokeStyle = 'rgba(90,60,30,0.25)';
  ctx.lineWidth = Math.max(1, ppm * 0.008);
  for (let y = 0; y < canvas.height; y += plank) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
    const row = Math.round(y / plank);
    for (let x = ((row * 37) % 5) * ppm * 0.3; x < canvas.width; x += ppm * 1.5) {
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + plank); ctx.stroke();
    }
  }
  for (let i = 0; i < 2500; i++) {
    ctx.fillStyle = `rgba(${Math.random() < 0.5 ? '255,240,220' : '80,50,20'},0.05)`;
    ctx.fillRect(Math.random() * canvas.width, Math.random() * canvas.height, ppm * 0.4, Math.max(1, plank * 0.3));
  }
  ctx.restore();
}
