// Textures drawn on a canvas: facade finishes and grass. Each covers `tile` metres in both directions
// and repeats, so walls get texture coordinates in metres (see worldUV in scene3d.js).
import * as THREE from 'three';

const cache = new Map();

/** A seeded random number generator, so textures look the same every time. */
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const shade = (hex, k) => {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(v * k))));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
};

/** Canvas for a finish { color, pattern, size, tile }. */
export function drawFinish(f, px = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d');
  const r = rng(px + f.color.length * 7 + (f.pattern || '').length);
  const m = px / f.tile; // pixels per metre
  g.fillStyle = f.color;
  g.fillRect(0, 0, px, px);
  const speckle = (n, a) => {
    for (let i = 0; i < n; i++) {
      g.fillStyle = r() < 0.5 ? `rgba(0,0,0,${a * r()})` : `rgba(255,255,255,${a * r()})`;
      g.fillRect(r() * px, r() * px, 1 + r() * 2, 1 + r() * 2);
    }
  };
  switch (f.pattern) {
    case 'hboards': case 'vboards': {
      // Boards with a dark groove between them and a slight change of shade from board to board.
      const w = f.size * m, n = Math.round(px / w), bw = px / n;
      for (let i = 0; i < n; i++) {
        g.fillStyle = shade(f.color, 0.94 + r() * 0.12);
        if (f.pattern === 'hboards') g.fillRect(0, i * bw, px, bw); else g.fillRect(i * bw, 0, bw, px);
        g.fillStyle = shade(f.color, 0.55);
        if (f.pattern === 'hboards') g.fillRect(0, i * bw, px, Math.max(1, bw * 0.08)); else g.fillRect(i * bw, 0, Math.max(1, bw * 0.08), px);
        g.fillStyle = 'rgba(255,255,255,0.08)';
        if (f.pattern === 'hboards') g.fillRect(0, i * bw + bw * 0.08, px, bw * 0.12); else g.fillRect(i * bw + bw * 0.08, 0, bw * 0.12, px);
      }
      speckle(px * 2, 0.05);
      break;
    }
    case 'ribs': {
      // Trapezoid metal ribs: light ridge, dark shadow.
      const w = f.size * m, n = Math.round(px / w), bw = px / n;
      for (let i = 0; i < n; i++) {
        const x = i * bw;
        g.fillStyle = shade(f.color, 1.5); g.fillRect(x, 0, bw * 0.12, px);
        g.fillStyle = shade(f.color, 0.6); g.fillRect(x + bw * 0.12, 0, bw * 0.08, px);
      }
      break;
    }
    case 'brick': {
      // 215 × 65 mm bricks with 10 mm joints: tile 1.29 m = 6 bricks across, 17.2 courses.
      const bw = 0.225 * m, bh = 0.075 * m, j = Math.max(1, 0.01 * m);
      g.fillStyle = '#c9c2b6'; g.fillRect(0, 0, px, px);
      for (let row = 0, y = 0; y < px; row++, y += bh) {
        for (let x = row % 2 ? -bw / 2 : 0; x < px; x += bw) {
          g.fillStyle = shade(f.color, 0.85 + r() * 0.3);
          g.fillRect(x + j / 2, y + j / 2, bw - j, bh - j);
        }
      }
      speckle(px * 3, 0.08);
      break;
    }
    case 'concrete': speckle(px * 12, 0.1); break;
    case 'pavers': {
      // Square concrete slabs, each a slightly different shade, with joints between them.
      const w = f.size * m, n = Math.round(px / w), bw = px / n, j = Math.max(1, bw * 0.04);
      g.fillStyle = shade(f.color, 0.6); g.fillRect(0, 0, px, px);
      for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) {
        g.fillStyle = shade(f.color, 0.92 + r() * 0.14);
        g.fillRect(i * bw + j / 2, k * bw + j / 2, bw - j, bw - j);
      }
      speckle(px * 8, 0.08);
      break;
    }
    case 'grass': {
      for (let i = 0; i < px * 40; i++) {
        const k = 0.75 + r() * 0.5;
        g.fillStyle = shade(f.color, k);
        g.fillRect(r() * px, r() * px, 1 + r() * 1.5, 2 + r() * 3);
      }
      break;
    }
    default: speckle(px * 6, 0.06); // render
  }
  return c;
}

/** A repeating texture for a finish (cached). */
export function finishTexture(f) {
  const key = `${f.pattern}|${f.color}|${f.size}|${f.tile}`;
  if (cache.has(key)) return cache.get(key);
  const t = new THREE.CanvasTexture(drawFinish(f));
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  cache.set(key, t);
  return t;
}

/** Sky: a soft gradient with a few clouds, as an equirectangular background. */
export function skyTexture() {
  if (cache.has('sky')) return cache.get('sky');
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 1024;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#3f6fb5');
  grad.addColorStop(0.6, '#86afe0');
  grad.addColorStop(1, '#dfe9f3');
  g.fillStyle = grad;
  g.fillRect(0, 0, 2048, 512);
  g.fillStyle = '#dfe3e6';
  g.fillRect(0, 512, 2048, 512);
  const r = rng(42);
  // Clouds: clusters of soft white blobs, flatter near the horizon.
  for (let k = 0; k < 26; k++) {
    const cx = r() * 2048, cy = 120 + r() * 330, s = 30 + r() * 60;
    for (let i = 0; i < 14; i++) {
      const x = cx + (r() - 0.5) * s * 4, y = cy + (r() - 0.5) * s * 0.8 * (1 - cy / 700), rad = s * (0.5 + r());
      const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, 'rgba(255,255,255,0.55)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.beginPath(); g.ellipse(x, y, rad, rad * 0.55, 0, 0, Math.PI * 2); g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  cache.set('sky', t);
  return t;
}
