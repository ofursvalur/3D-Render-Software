// Loading plans (images / PDF) and saving files, in Electron or a plain browser.
import * as pdfjs from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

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
