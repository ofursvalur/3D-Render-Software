// Thin promise wrapper around the detection worker.
let worker = null;
let seq = 0;
const pending = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('../detection/worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const p = pending.get(e.data.reqId);
    if (!p) return;
    pending.delete(e.data.reqId);
    if (e.data.ok) p.resolve(e.data.result); else p.reject(new Error(e.data.error));
  };
  return worker;
}

function call(msg, transfer = []) {
  const reqId = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(reqId, { resolve, reject });
    getWorker().postMessage({ ...msg, reqId }, transfer);
  });
}

// hints: detection settings that come with the image (a PDF plan's widest door), used unless set by hand.
export const setImage = (rgba, width, height, hints = null) => call({ type: 'image', rgba: rgba.buffer, width, height, hints }, [rgba.buffer]);
export const detect = (params) => call({ type: 'detect', params });
export const rooms = (walls, openings, width, height, minArea) =>
  call({ type: 'rooms', walls, openings, width, height, minArea }).then((r) => ({ rooms: r.rooms, labels: new Int32Array(r.labels) }));
