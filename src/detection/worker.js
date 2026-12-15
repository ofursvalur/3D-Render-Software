import { rgbaToGray, detectPlan, computeRooms } from './core.js';
import { roomOutlines } from '../lib/outline.js';

let gray = null, W = 0, H = 0, hints = null;

self.onmessage = (e) => {
  const { type, reqId } = e.data;
  try {
    if (type === 'image') {
      const { rgba, width, height } = e.data;
      gray = rgbaToGray(new Uint8ClampedArray(rgba), width, height);
      W = width; H = height; hints = e.data.hints || null;
      self.postMessage({ type, reqId, ok: true });
    } else if (type === 'detect') {
      const r = detectPlan(gray, W, H, { ...(hints || {}), ...(e.data.params || {}) });
      self.postMessage({ type, reqId, ok: true, result: { walls: r.walls, openings: r.openings, threshold: r.threshold, minThickness: r.minThickness, estimate: r.estimate, pxPerMeter: r.pxPerMeter } });
    } else if (type === 'rooms') {
      const { walls, openings, width, height, minArea } = e.data;
      const r = computeRooms(walls, openings, width, height, { minArea });
      // Exact outlines on the wall faces; areaPx becomes the area inside them.
      roomOutlines(r.labels, r.rooms, width, height, [...walls, ...openings]);
      self.postMessage({ type, reqId, ok: true, result: { rooms: r.rooms, labels: r.labels.buffer } }, [r.labels.buffer]);
    }
  } catch (err) {
    self.postMessage({ type, reqId, ok: false, error: String(err && err.stack || err) });
  }
};
