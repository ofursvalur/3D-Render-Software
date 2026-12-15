// Loading plans (images / PDF) and saving files, in Electron or a plain browser.
import * as pdfjs from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { shapesFromOps, wallImage } from './pdfplan.js';

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export const MAX_SIDE = 1800;
// Small images are upscaled first: thin walls of 2–4 px are too coarse to separate from text.
export const MIN_SIDE = 1400;
const bridge = typeof window !== 'undefined' ? window.plan3d : undefined;
export const isElectron = !!bridge;

/** Ask the user for a plan file. Resolves to { name, bytes } or null. */
export function pickPlanFile() {
  if (bridge) return bridge.openPlan().then((r) => (r ? { name: r.name, bytes: r.data } : null));
  return pickBrowser('.png,.jpg,.jpeg,.bmp,.webp,.pdf').then(async (f) => (f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null));
}

/** Ask the user for a project. Resolves to { text, path } (path is null outside the desktop app) or null. */
export async function pickProjectFile() {
  if (bridge) {
    const r = await bridge.openProject();
    return typeof r === 'string' ? { text: r, path: null } : r;
  }
  const f = await pickBrowser('.plan3d,.json');
  return f ? { text: await f.text(), path: null } : null;
}

/** Ask the user for an IFC model. Resolves to { name, text } or null. */
export async function pickIfcFile() {
  if (bridge?.openIfc) return bridge.openIfc();
  const f = await pickBrowser('.ifc');
  return f ? { name: f.name, text: await f.text() } : null;
}

/** Save a project again to the file it came from or was last saved to (desktop app only). */
export const writeProject = (filePath, data) => bridge.writeProject(filePath, data);
export const canQuickSave = !!bridge?.writeProject;

function pickBrowser(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files[0] || null);
    input.click();
  });
}

/** Render a plan file to a canvas no larger than MAX_SIDE. */
export async function planToCanvas(name, bytes) {
  const isPdf = /\.pdf$/i.test(name) || (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46);
  if (isPdf) {
    const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const page = await doc.getPage(1);
    const vp1 = page.getViewport({ scale: 1 });
    const scale = MAX_SIDE / Math.max(vp1.width, vp1.height);
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas: c }).promise;
    return c;
  }
  const blob = new Blob([bytes]);
  const bmp = await createImageBitmap(blob);
  return imageToCanvas(bmp, bmp.width, bmp.height);
}

export const isPdfBytes = (name, bytes) => /\.pdf$/i.test(name) || (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46);
export const openPdf = (bytes) => pdfjs.getDocument({ data: bytes.slice() }).promise;

/** A page of a PDF drawn to a canvas whose longer side is maxSide px; scale = px per page point. */
export async function pdfPageCanvas(doc, n, maxSide) {
  const page = await doc.getPage(n);
  const vp1 = page.getViewport({ scale: 1 });
  const scale = maxSide / Math.max(vp1.width, vp1.height);
  const vp = page.getViewport({ scale });
  const c = document.createElement('canvas');
  c.width = Math.round(vp.width);
  c.height = Math.round(vp.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp, canvas: c }).promise;
  return { canvas: c, scale, width: vp1.width, height: vp1.height };
}

/**
 * The plan on page n of a PDF, in region [x0, y0, x1, y1] (page points; null = the whole page), as a canvas.
 * A plan drawn in CAD (walls as dark shapes) also gets canvas.detect: a clean drawing of just its walls, the
 * same size, for detection to read instead of the picture ({ rgba, width, height, hints }).
 */
export async function pdfPlan(doc, n, region = null, { scale: fixed = null } = {}) {
  const page = await doc.getPage(n);
  const vp1 = page.getViewport({ scale: 1 });
  const full = [0, 0, vp1.width, vp1.height];
  const R = region || full;
  const ol = await page.getOperatorList();
  const img = wallImage(shapesFromOps(ol.fnArray, ol.argsArray, pdfjs.OPS, vp1.transform), R, { page: full, pxPerWall: 10, scale: fixed });
  // Without walls drawn as shapes (a scan saved as PDF): the picture of the region, as before.
  const scale = img ? img.scale : fixed || MAX_SIDE / Math.max(R[2] - R[0], R[3] - R[1]);
  const vp = page.getViewport({ scale, offsetX: -R[0] * scale, offsetY: -R[1] * scale });
  const c = document.createElement('canvas');
  c.width = img ? img.width : Math.round((R[2] - R[0]) * scale);
  c.height = img ? img.height : Math.round((R[3] - R[1]) * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp, canvas: c }).promise;
  c.pxPerPt = scale; // plans from one sheet are all drawn at this scale
  if (img) {
    const rgba = new Uint8ClampedArray(img.width * img.height * 4);
    for (let i = 0; i < img.gray.length; i++) { const v = img.gray[i]; rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255; }
    // A door is at most about ten walls wide; wider gaps between walls are open plan.
    // The dark fill of a CAD plan is usually the wall's core (concrete, blocks): about 0.2 m.
    c.detect = { rgba, width: img.width, height: img.height, hints: { maxDoor: 10 * img.t * img.scale, wallMetres: 0.2 } };
  }
  return c;
}

/** The pixels detection should read for a plan canvas: its clean wall drawing if it has one. */
export function detectPixels(canvas) {
  if (canvas.detect) return { rgba: new Uint8ClampedArray(canvas.detect.rgba), width: canvas.detect.width, height: canvas.detect.height, hints: canvas.detect.hints };
  const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  return { rgba: new Uint8ClampedArray(data), width: canvas.width, height: canvas.height, hints: null };
}

export function imageToCanvas(img, w, h, { upscale = true } = {}) {
  const long = Math.max(w, h);
  const s = upscale && long < MIN_SIDE ? MIN_SIDE / long : Math.min(1, MAX_SIDE / long);
  const c = document.createElement('canvas');
  c.width = Math.round(w * s);
  c.height = Math.round(h * s);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

export function loadImageUrl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

/** Save data (string or Uint8Array/ArrayBuffer) with a native dialog, or as a download. */
export async function saveFile(defaultName, filters, data) {
  if (bridge) {
    const payload = typeof data === 'string' ? data : new Uint8Array(data instanceof ArrayBuffer ? data : data.buffer);
    return bridge.saveFile(defaultName, filters, payload);
  }
  const blob = new Blob([data]);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = defaultName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  return defaultName;
}

/** Save an HTML document as PDF (desktop), or open it in a new tab to print (web version). */
export async function savePdf(html, defaultName, pageSize) {
  if (bridge?.savePdf) return bridge.savePdf(html, defaultName, pageSize);
  const w = window.open('', '_blank');
  if (!w) return null;
  w.document.write(html);
  w.document.close();
  setTimeout(() => w.print(), 300);
  return defaultName;
}
