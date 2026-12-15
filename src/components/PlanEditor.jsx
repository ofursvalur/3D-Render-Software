import { useEffect, useRef, useCallback } from 'react';
import { newId } from '../detection/core.js';
import { hitTest, snapPoint, snapDraw, snapToGrid, axisLock, cutOpening, roomWalls, parseTyped, roomColor, fmtArea, fmtLen } from '../lib/geometry.js';
import { userModel, modelName } from '../lib/usermodels.js';
import { itemStairs, treadLines, flightCorners } from '../lib/stairs.js';
import { openingStyle } from '../lib/openings.js';
import { makePath, pathPoints, bandOutline, pathSurface } from '../lib/paths.js';
import { makeNote, makeDim, dimText } from '../lib/notes.js';
import { makeSpot, levelText, SPOT_LABEL } from '../lib/terrain.js';
import { FURNITURE, newItem, hitItem, snapItem, snapToWalls, stairRails, balconyRails, arrivesInside, isSite, isNote } from '../lib/furniture.js';
import { doorSwing } from '../lib/geometry.js';
import { selSet, selKey, boxSelect, moveParts } from '../lib/selection.js';

/**
 * 2D editor: shows the plan with detected walls, openings and rooms on top.
 * Tools: select (click / drag endpoints or furniture / pan), wall, room, door, window, furniture, measure.
 * In drawing mode the page is blank: gridPx (= 1 m) draws a grid and snapPx snaps new points to it.
 */
export default function PlanEditor({
  plan, walls, openings, rooms, labels, ppm, tool, selection = [], onSelect, onCommit, onMeasure, onMove, onRoomPick, cursorRef,
  roomNames, planOpacity, showRooms, wallThicknessPx, doorWidthM, windowWidthM, fitKey,
  gridPx = 0, snapPx = 0, showLengths = false, items = [], wallKind, itemType = 'bed', itemModel = null, itemRot = 0, below = null, gaps = [], underlay = null, pathOpts = null, ground = null,
}) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const view = useRef({ scale: 1, ox: 0, oy: 0 });
  const drag = useRef(null);
  const hover = useRef(null);
  const roomLayer = useRef(null);
  const ghost = useRef(null); // cursor position for the furniture preview
  const pathDraft = useRef(null); // points of a path being drawn
  useEffect(() => { pathDraft.current = null; }, [tool, itemType]);
  const props = useRef({});
  props.current = { walls, openings, rooms, labels, ppm, tool, selection, roomNames, planOpacity, showRooms, wallThicknessPx, doorWidthM, windowWidthM, plan, gridPx, snapPx, showLengths, items, wallKind, itemType, itemModel, itemRot, below, gaps, underlay, pathOpts, ground };

  /** A new item of the chosen type (not yet placed). */
  const freshItem = (id) => {
    const p = props.current;
    if (p.itemType === 'note') return makeNote(id, 0, 0, p.ppm, 'Text', undefined, p.itemRot);
    if (p.itemType === 'spot') return makeSpot(id, 0, 0, p.ppm, 0);
    return newItem(p.itemType, 0, 0, p.ppm, p.itemRot, p.itemModel);
  };
  /** A spot height starts at the height the ground already has there, so placing one changes nothing. */
  const levelHere = (it) => { if (it.type === 'spot') it.level = Math.round((props.current.ground?.levelAt(it.x, it.y) ?? 0) * 100) / 100; };

  /** Where an item ends up when dropped at (x, y): on the grid, then flat against a nearby wall. Shift places it freely. */
  const placeItem = (it, x, y, free) => {
    const p = props.current;
    if (free) return [x, y];
    const g = snapItem(it, x, y, p.snapPx);
    if (isSite(it.type) || isNote(it.type)) return g; // trees, cars, people and notes do not stick to walls
    return snapToWalls(it, g[0], g[1], [...p.walls, ...p.openings], Math.max(0.25 * p.ppm, 8 / view.current.scale));
  };

  // Pre-render the room tint layer whenever rooms change.
  useEffect(() => {
    if (!labels || !plan) { roomLayer.current = null; return; }
    const c = document.createElement('canvas');
    c.width = plan.width; c.height = plan.height;
    const ctx = c.getContext('2d');
    const id = ctx.createImageData(plan.width, plan.height);
    const lut = (rooms || []).map((r) => {
      const n = parseInt(roomColor(r.id).slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    });
    for (let i = 0; i < labels.length; i++) {
      const l = labels[i];
      if (!l || !lut[l - 1]) continue;
      const k = i * 4, col = lut[l - 1];
      id.data[k] = col[0]; id.data[k + 1] = col[1]; id.data[k + 2] = col[2]; id.data[k + 3] = 255;
    }
    ctx.putImageData(id, 0, 0);
    roomLayer.current = c;
    draw();
  }, [labels, rooms, plan]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const p = props.current;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#1b1e24';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!p.plan) return;
    const v = view.current;
    const s = v.scale * dpr;
    ctx.setTransform(s, 0, 0, s, v.ox * dpr, v.oy * dpr);

    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, p.plan.width, p.plan.height);
    ctx.globalAlpha = p.planOpacity;
    if (p.underlay) {
      // This floor's own plan image, placed where its walls are.
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, p.plan.width, p.plan.height); ctx.clip();
      ctx.translate(p.underlay.dx, p.underlay.dy); ctx.scale(p.underlay.s, p.underlay.s);
      ctx.drawImage(p.underlay.img, 0, 0);
      ctx.restore();
    } else ctx.drawImage(p.plan, 0, 0);
    ctx.globalAlpha = 1;
    if (p.gridPx) drawGrid(ctx, p.plan.width, p.plan.height, p.gridPx, v.scale);
    if (p.showRooms && roomLayer.current) {
      ctx.globalAlpha = 0.38;
      ctx.drawImage(roomLayer.current, 0, 0);
      ctx.globalAlpha = 1;
    }

    const px = 1 / v.scale; // one screen pixel in plan units
    const sel = selSet(p.selection);
    const one = p.selection.length === 1 ? p.selection[0] : null;
    const hov = hover.current;

    const strokeSeg = (seg, fill, stroke, extra = 0) => {
      const dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1;
      const L = Math.hypot(dx, dy) || 1;
      const nx = (-dy / L) * (seg.thickness / 2 + extra), ny = (dx / L) * (seg.thickness / 2 + extra);
      const ex = seg.extendEnds ? (dx / L) * seg.thickness / 2 : 0, ey = seg.extendEnds ? (dy / L) * seg.thickness / 2 : 0;
      ctx.beginPath();
      ctx.moveTo(seg.x1 - ex + nx, seg.y1 - ey + ny);
      ctx.lineTo(seg.x2 + ex + nx, seg.y2 + ey + ny);
      ctx.lineTo(seg.x2 + ex - nx, seg.y2 + ey - ny);
      ctx.lineTo(seg.x1 - ex - nx, seg.y1 - ey - ny);
      ctx.closePath();
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5 * px; ctx.stroke(); }
    };

    // The floor below, faint grey, to line walls and stairs up with.
    if (p.below) {
      ctx.save();
      ctx.globalAlpha = 0.45;
      for (const w of p.below.walls) strokeSeg(w, 'rgba(120,130,145,0.35)', null);
      ctx.setLineDash([5 * px, 4 * px]);
      for (const it of p.below.items || []) if (it.type === 'stairs') drawItem(ctx, it, px, false, false, p.ppm);
      ctx.restore();
      // The railing round each stair opening on this floor.
      ctx.save();
      ctx.strokeStyle = '#3f444c'; ctx.lineWidth = Math.max(2 * px, 0.05 * p.ppm); ctx.lineCap = 'square';
      const stairsBelow = (p.below.items || []).filter((x) => x.type === 'stairs');
      for (const st of stairsBelow) {
        if (!arrivesInside(st, p.labels, p.plan.width, p.plan.height)) continue; // outside stairs arrive at a balcony
        for (const e of stairRails(st, p.walls, p.ppm)) { ctx.beginPath(); ctx.moveTo(e.x1, e.y1); ctx.lineTo(e.x2, e.y2); ctx.stroke(); }
      }
      ctx.restore();
    }
    // Contour lines of the ground (ground floor, from the spot heights): every fifth one a little stronger.
    if (p.ground?.contours?.length) {
      ctx.save();
      ctx.strokeStyle = '#8a6a3a';
      for (const c of p.ground.contours) {
        ctx.globalAlpha = c.major ? 0.7 : 0.4; ctx.lineWidth = (c.major ? 1.4 : 0.8) * px;
        ctx.beginPath();
        for (const [ax, ay, bx, by] of c.segs) { ctx.moveTo(ax, ay); ctx.lineTo(bx, by); }
        ctx.stroke();
      }
      ctx.restore();
    }
    for (const it of p.items) {
      drawItem(ctx, it, px, sel.has(`item:${it.id}`), hov?.kind === 'item' && hov.id === it.id, p.ppm);
    }
    // Railings round balconies and galleries on upper floors.
    if (p.below) {
      const balconies = p.items.filter((x) => x.type === 'landing');
      const stairsBelow = (p.below.items || []).filter((x) => x.type === 'stairs');
      ctx.save();
      ctx.strokeStyle = '#3f444c'; ctx.lineWidth = Math.max(2 * px, 0.05 * p.ppm); ctx.lineCap = 'square';
      for (const b of balconies) for (const e of balconyRails(b, p.walls, balconies, stairsBelow, p.ppm)) { ctx.beginPath(); ctx.moveTo(e.x1, e.y1); ctx.lineTo(e.x2, e.y2); ctx.stroke(); }
      ctx.restore();
    }
    if (p.tool === 'furniture' && FURNITURE[p.itemType]?.drawn) {
      // The path or dimension being drawn, with the next stretch to the cursor.
      const pts = [...(pathDraft.current || []), ...(ghost.current ? [pathPoint(ghost.current)] : [])];
      const pw = pathOpts0(p).pw;
      if (p.itemType === 'dim') {
        if (pts.length >= 2) drawDimLine(ctx, pts[0], pts[1], px, p.ppm, '#c2410c');
      } else if (pts.length >= 2) {
        const o = bandOutline(pts, pw);
        ctx.globalAlpha = 0.6; ctx.fillStyle = pathSurface(pathOpts0(p).surface).color;
        ctx.beginPath(); o.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (p.itemType !== 'dim') {
        ctx.strokeStyle = '#c2410c'; ctx.lineWidth = 1.5 * px; ctx.setLineDash([4 * px, 3 * px]);
        ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.fillStyle = '#c2410c';
      for (const [x, y] of pathDraft.current || []) { ctx.beginPath(); ctx.arc(x, y, 3 * px, 0, Math.PI * 2); ctx.fill(); }
    } else if (p.tool === 'furniture' && ghost.current && !drag.current && FURNITURE[p.itemType] && (p.itemType !== 'model' || p.itemModel)) {
      const g = freshItem('ghost');
      [g.x, g.y] = placeItem(g, ghost.current[0], ghost.current[1], ghost.current.free);
      levelHere(g);
      ctx.globalAlpha = 0.6; drawItem(ctx, g, px, false, true, p.ppm); ctx.globalAlpha = 1;
    }

    for (const w of p.walls) {
      const isSel = sel.has(`wall:${w.id}`);
      const isHov = hov?.kind === 'wall' && hov.id === w.id;
      // Exterior walls darker, interior walls lighter; walls with no type (scans) as before.
      const base = w.kind === 'interior' ? 'rgba(245,140,70,0.5)' : w.kind === 'exterior' ? 'rgba(200,70,25,0.68)' : 'rgba(240,96,40,0.55)';
      strokeSeg(w, isSel ? 'rgba(255,196,0,0.75)' : isHov ? 'rgba(255,140,60,0.75)' : base, isSel ? '#ffc400' : 'rgba(150,40,0,0.9)');
    }
    for (const o of p.openings) {
      const isSel = sel.has(`opening:${o.id}`);
      const isHov = hov?.kind === 'opening' && hov.id === o.id;
      const base = o.type === 'window' ? '52,152,219' : '39,174,96';
      strokeSeg(o, `rgba(${base},${isSel || isHov ? 0.85 : 0.6})`, isSel ? '#ffc400' : `rgb(${base})`);
      ctx.save();
      ctx.setLineDash([4 * px, 3 * px]);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.2 * px;
      ctx.beginPath(); ctx.moveTo(o.x1, o.y1); ctx.lineTo(o.x2, o.y2); ctx.stroke();
      ctx.restore();
      const st = openingStyle(o);
      if (o.type === 'door' && st === 'sliding') {
        // Two panels side by side in the wall, overlapping in the middle.
        const s = doorSwing(o), t = o.thickness * 0.18;
        ctx.beginPath();
        for (const [a, b, side] of [[0, 0.55, -1], [0.45, 1, 1]]) {
          ctx.moveTo(o.x1 + (o.x2 - o.x1) * a - s.uy * t * side, o.y1 + (o.y2 - o.y1) * a + s.ux * t * side);
          ctx.lineTo(o.x1 + (o.x2 - o.x1) * b - s.uy * t * side, o.y1 + (o.y2 - o.y1) * b + s.ux * t * side);
        }
        ctx.strokeStyle = isSel ? '#e0a800' : 'rgba(30,110,60,0.95)'; ctx.lineWidth = 2.5 * px; ctx.stroke();
      } else if (o.type === 'door' && st !== 'open') {
        // Door leaf (two for a double door), open 90°, and the arc it sweeps.
        const s = doorSwing(o);
        const leaves = st === 'double' ? [[s.hinge, s.ux, s.uy], [s.other, -s.ux, -s.uy]] : [[s.hinge, s.ux, s.uy]];
        const r = s.W / leaves.length;
        for (const [[hx, hy], ux, uy] of leaves) {
          const a0 = Math.atan2(uy, ux), a1 = Math.atan2(s.ny, s.nx);
          const ccw = (ux * s.ny - uy * s.nx) < 0;
          ctx.beginPath();
          ctx.moveTo(hx, hy); ctx.lineTo(hx + s.nx * r, hy + s.ny * r);
          ctx.strokeStyle = isSel ? '#e0a800' : 'rgba(30,110,60,0.95)'; ctx.lineWidth = 2 * px; ctx.stroke();
          ctx.beginPath();
          ctx.arc(hx, hy, r, a0, a1, ccw);
          ctx.setLineDash([3 * px, 3 * px]); ctx.lineWidth = 1 * px; ctx.stroke(); ctx.setLineDash([]);
        }
      }
    }

    // Endpoint handles on the selected wall.
    if (one?.kind === 'wall') {
      const w = p.walls.find((x) => x.id === one.id);
      if (w) for (const [x, y] of [[w.x1, w.y1], [w.x2, w.y2]]) {
        ctx.beginPath();
        ctx.arc(x, y, 5 * px, 0, Math.PI * 2);
        ctx.fillStyle = '#fff'; ctx.fill();
        ctx.strokeStyle = '#ffc400'; ctx.lineWidth = 2 * px; ctx.stroke();
      }
    }

    // Previews.
    const d = drag.current;
    const dEnd = d?.cur && (d.mode === 'draw' || d.mode === 'room') ? typedEnd(d, p.ppm) : null;
    if (d?.mode === 'draw' && dEnd) {
      strokeSeg({ x1: d.start[0], y1: d.start[1], x2: dEnd[0], y2: dEnd[1], thickness: p.wallThicknessPx, extendEnds: true }, 'rgba(255,196,0,0.5)', '#ffc400');
    }
    if (d?.mode === 'room' && dEnd) {
      for (const w of roomWalls(d.start, dEnd, p.wallThicknessPx)) strokeSeg(w, 'rgba(255,196,0,0.5)', '#ffc400');
    }
    if (d?.mode === 'box' && d.cur) {
      ctx.save();
      ctx.fillStyle = 'rgba(255,196,0,0.08)'; ctx.strokeStyle = '#ffc400'; ctx.lineWidth = 1.2 * px;
      ctx.setLineDash([5 * px, 4 * px]);
      const [bx, by] = [Math.min(d.start[0], d.cur[0]), Math.min(d.start[1], d.cur[1])];
      ctx.fillRect(bx, by, Math.abs(d.cur[0] - d.start[0]), Math.abs(d.cur[1] - d.start[1]));
      ctx.strokeRect(bx, by, Math.abs(d.cur[0] - d.start[0]), Math.abs(d.cur[1] - d.start[1]));
      ctx.restore();
    }
    if (d?.mode === 'measure' && d.cur) {
      ctx.strokeStyle = '#ff3d71'; ctx.lineWidth = 2 * px;
      ctx.beginPath(); ctx.moveTo(d.start[0], d.start[1]); ctx.lineTo(d.cur[0], d.cur[1]); ctx.stroke();
      for (const [x, y] of [d.start, d.cur]) { ctx.beginPath(); ctx.arc(x, y, 4 * px, 0, Math.PI * 2); ctx.fillStyle = '#ff3d71'; ctx.fill(); }
    }

    // Screen-space text.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const toS = (x, y) => [x * v.scale + v.ox, y * v.scale + v.oy];
    if (p.showRooms && p.rooms) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const r of p.rooms) {
        const [sx, sy] = toS(r.label[0], r.label[1]);
        const name = p.roomNames?.[r.id];
        const area = fmtArea(r.areaPx, p.ppm);
        ctx.font = '600 12px system-ui, sans-serif';
        const lines = name ? [name, area] : [area];
        const wTxt = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 12;
        const hTxt = lines.length * 15 + 6;
        ctx.fillStyle = 'rgba(20,22,26,0.78)';
        roundRect(ctx, sx - wTxt / 2, sy - hTxt / 2, wTxt, hTxt, 5);
        ctx.fill();
        ctx.fillStyle = '#fff';
        lines.forEach((l, i) => {
          ctx.font = i === 0 && name ? '600 12px system-ui, sans-serif' : '12px system-ui, sans-serif';
          ctx.fillText(l, sx, sy - (lines.length - 1) * 7.5 + i * 15);
        });
      }
    }
    const lenLabel = (a, b, typed = false) => {
      const [sx, sy] = toS((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      const t = fmtLen(Math.hypot(b[0] - a[0], b[1] - a[1]), p.ppm);
      ctx.font = '600 12px system-ui, sans-serif';
      const tw = ctx.measureText(t).width + 10;
      ctx.fillStyle = typed ? '#c2410c' : '#111';
      roundRect(ctx, sx - tw / 2, sy - 22, tw, 18, 4); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(t, sx, sy - 13);
    };
    if (p.showLengths) {
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const w of p.walls) {
        const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
        const t = fmtLen(L, p.ppm);
        const tw = ctx.measureText(t).width + 8;
        if (L * v.scale < tw + 10) continue; // too short on screen to label
        const [sx, sy] = toS((w.x1 + w.x2) / 2, (w.y1 + w.y2) / 2);
        ctx.fillStyle = 'rgba(20,22,26,0.82)';
        roundRect(ctx, sx - tw / 2, sy - 8, tw, 16, 4); ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.fillText(t, sx, sy);
      }
    }
    // Gaps where a wall stops just short of another: red rings, so rooms that will not close are easy to spot.
    if (p.gaps?.length) {
      for (const g of p.gaps) {
        const [sx, sy] = toS(g.x, g.y);
        ctx.beginPath(); ctx.arc(sx, sy, 11, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(220,38,38,0.18)'; ctx.fill();
        ctx.lineWidth = 2.5; ctx.strokeStyle = '#dc2626'; ctx.stroke();
        ctx.beginPath(); ctx.arc(sx, sy, 2.5, 0, Math.PI * 2); ctx.fillStyle = '#dc2626'; ctx.fill();
      }
    }
    if (d?.mode === 'measure' && d.cur) lenLabel(d.start, d.cur);
    if (d?.mode === 'draw' && dEnd) lenLabel(d.start, dEnd, !!d.typed);
    if (d?.mode === 'room' && dEnd) {
      const n = parseTyped(d.typed);
      const [x0, x1] = [Math.min(d.start[0], dEnd[0]), Math.max(d.start[0], dEnd[0])];
      const [y0, y1] = [Math.min(d.start[1], dEnd[1]), Math.max(d.start[1], dEnd[1])];
      lenLabel([x0, y0], [x1, y0], n.length > 0);
      lenLabel([x0, y0], [x0, y1], n.length > 1);
    }
    // What has been typed so far, next to the cursor.
    if (d?.typed && d.cur) {
      const [sx, sy] = toS(d.cur[0], d.cur[1]);
      const t = `${d.typed}▏ m`;
      ctx.font = '600 13px system-ui, sans-serif';
      const tw = ctx.measureText(t).width + 12;
      ctx.fillStyle = '#c2410c';
      roundRect(ctx, sx + 14, sy + 10, tw, 22, 5); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(t, sx + 20, sy + 21);
    }
  }, []);

  // Typing a size while dragging a wall or room: digits, decimal point, "x" between width and depth.
  useEffect(() => {
    const onKey = (e) => {
      if (pathDraft.current) {
        if (e.key === 'Enter') finishPath();
        else if (e.key === 'Escape') pathDraft.current = null;
        else if (e.key === 'Backspace') { pathDraft.current.pop(); if (!pathDraft.current.length) pathDraft.current = null; }
        else return;
        e.preventDefault();
        e.stopImmediatePropagation();
        draw();
        return;
      }
      const d = drag.current;
      if (!d || (d.mode !== 'draw' && d.mode !== 'room')) return;
      if (/^[0-9.,]$/.test(e.key) || (d.mode === 'room' && /^[x*× ]$/i.test(e.key))) d.typed += e.key;
      else if (e.key === 'Backspace') d.typed = d.typed.slice(0, -1);
      else if (e.key === 'Escape') drag.current = null;
      else return;
      e.preventDefault();
      e.stopImmediatePropagation(); // keep Backspace / Escape from reaching the app's shortcuts
      draw();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [draw]);

  // Keep the canvas sized to its container.
  useEffect(() => {
    const wrap = wrapRef.current, canvas = canvasRef.current;
    const ro = new ResizeObserver(() => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = wrap.clientWidth * dpr;
      canvas.height = wrap.clientHeight * dpr;
      canvas.style.width = wrap.clientWidth + 'px';
      canvas.style.height = wrap.clientHeight + 'px';
      draw();
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [draw]);

  // Fit the plan into view when a new plan is loaded.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!plan || !wrap) return;
    const fit = () => {
      const W = wrap.clientWidth, H = wrap.clientHeight;
      if (!W || !H) return requestAnimationFrame(fit);
      const s = Math.min(W / plan.width, H / plan.height) * 0.92;
      view.current = { scale: s, ox: (W - plan.width * s) / 2, oy: (H - plan.height * s) / 2 };
      draw();
    };
    fit();
  }, [plan, fitKey, draw]);

  useEffect(() => { draw(); });

  const toPlan = (e) => {
    const r = canvasRef.current.getBoundingClientRect();
    const v = view.current;
    return [(e.clientX - r.left - v.ox) / v.scale, (e.clientY - r.top - v.oy) / v.scale];
  };

  const onWheel = (e) => {
    const r = canvasRef.current.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const v = view.current;
    const f = Math.exp(-e.deltaY * 0.0015);
    const ns = Math.max(0.05, Math.min(40, v.scale * f));
    v.ox = mx - ((mx - v.ox) * ns) / v.scale;
    v.oy = my - ((my - v.oy) * ns) / v.scale;
    v.scale = ns;
    draw();
  };

  const onPointerDown = (e) => {
    const p = props.current;
    if (!p.plan) return;
    canvasRef.current.setPointerCapture(e.pointerId);
    const pt = toPlan(e);
    const tol = 6 / view.current.scale;

    if (e.button === 1 || e.button === 2) {
      drag.current = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: view.current.ox, oy: view.current.oy };
      return;
    }

    if (p.tool === 'select') {
      // Grab an endpoint handle of the selected wall?
      const one = p.selection.length === 1 ? p.selection[0] : null;
      if (one?.kind === 'wall') {
        const w = p.walls.find((x) => x.id === one.id);
        if (w) for (const end of [1, 2]) {
          const ex = end === 1 ? w.x1 : w.x2, ey = end === 1 ? w.y1 : w.y2;
          if (Math.hypot(pt[0] - ex, pt[1] - ey) <= 8 / view.current.scale) {
            drag.current = { mode: 'end', id: w.id, end, moved: false };
            return;
          }
        }
      }
      const hit = pick(pt, tol);
      const h = hit ? { kind: hit.kind, id: hit.id } : null;
      // Shift or Ctrl: add to or take from the selection; on empty space, drag a box.
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        if (h) {
          const k = selKey(h);
          onSelect(p.selection.some((s) => selKey(s) === k) ? p.selection.filter((s) => selKey(s) !== k) : [...p.selection, h]);
        } else drag.current = { mode: 'box', start: pt, cur: pt, sx: e.clientX, sy: e.clientY };
        return;
      }
      if (!h) {
        onSelect([]);
        drag.current = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: view.current.ox, oy: view.current.oy };
        return;
      }
      const already = p.selection.some((s) => selKey(s) === selKey(h));
      const sel = already ? p.selection : [h];
      if (!already) onSelect(sel);
      if (sel.length === 1 && h.kind === 'item') {
        const it = p.items.find((x) => x.id === h.id);
        drag.current = { mode: 'item', id: it.id, dx: pt[0] - it.x, dy: pt[1] - it.y, moved: false };
      } else if (!(sel.length === 1 && h.kind === 'opening')) {
        // Drag to move everything selected (a lone door or window stays in its wall).
        drag.current = { mode: 'move', sel, hit: h, start: pt, sx: e.clientX, sy: e.clientY, moved: false, base: { walls: p.walls, openings: p.openings, items: p.items } };
      }
      return;
    }
    if (p.tool === 'wall') {
      const s = snapDraw(pt[0], pt[1], p.walls, 10 / view.current.scale, p.snapPx);
      const start = [s[0], s[1]];
      drag.current = { mode: 'draw', start, cur: start, typed: '' };
      return;
    }
    if (p.tool === 'room') {
      const s = snapDraw(pt[0], pt[1], p.walls, 10 / view.current.scale, p.snapPx);
      drag.current = { mode: 'room', start: [s[0], s[1]], cur: [s[0], s[1]], typed: '' };
      return;
    }
    if (p.tool === 'door' || p.tool === 'window') {
      const hit = hitTest(pt[0], pt[1], p.walls, [], tol);
      if (hit?.kind === 'wall') {
        const widthPx = (p.tool === 'door' ? p.doorWidthM : p.windowWidthM) * p.ppm;
        const at = p.snapPx ? snapToGrid(pt[0], pt[1], p.snapPx) : pt; // centre on the grid in drawings
        const r = cutOpening(p.walls, hit.id, at[0], at[1], widthPx, p.tool);
        if (r) {
          onCommit(r.walls, [...p.openings, r.opening]);
          onSelect({ kind: 'opening', id: r.opening.id });
        }
      }
      return;
    }
    if (p.tool === 'furniture' && FURNITURE[p.itemType]?.drawn) {
      const q = pathPoint(e.shiftKey ? Object.assign(pt, { free: true }) : pt);
      const d0 = pathDraft.current;
      const last = d0?.[d0.length - 1];
      if (last && Math.hypot(q[0] - last[0], q[1] - last[1]) < 2 / view.current.scale) return; // the second click of a double-click
      pathDraft.current = [...(d0 || []), q];
      if (p.itemType === 'dim' && pathDraft.current.length === 2) { finishPath(); return; } // a dimension has two ends
      draw();
      return;
    }
    if (p.tool === 'furniture') {
      if (!FURNITURE[p.itemType] || (p.itemType === 'model' && !p.itemModel)) return;
      const it = freshItem(newId('f'));
      [it.x, it.y] = placeItem(it, pt[0], pt[1], e.shiftKey);
      it.x = r1(it.x); it.y = r1(it.y);
      levelHere(it);
      onCommit(walls, openings, [...p.items, it]);
      onSelect({ kind: 'item', id: it.id });
      return;
    }
    if (p.tool === 'measure') {
      drag.current = { mode: 'measure', start: pt, cur: pt };
    }
  };

  /** A point of a path being drawn: on the grid unless Shift is held. */
  const pathPoint = (pt) => {
    const p = props.current;
    if (!pt.free && p.itemType === 'dim') {
      // Dimensions catch the ends of walls, doors and windows first.
      const q = snapPoint(pt[0], pt[1], [...p.walls, ...p.openings], 10 / view.current.scale);
      if (q[0] !== pt[0] || q[1] !== pt[1]) return q;
    }
    return pt.free || !p.snapPx ? [r1(pt[0]), r1(pt[1])] : snapToGrid(pt[0], pt[1], p.snapPx);
  };

  /** Turn the drawn points into a path item. */
  const finishPath = () => {
    const p = props.current;
    const pts = pathDraft.current;
    pathDraft.current = null;
    if (!pts || pts.length < 2) { draw(); return; }
    const o = pathOpts0(p);
    const it = p.itemType === 'dim' ? makeDim(newId('f'), pts[0], pts[pts.length - 1], p.ppm) : makePath(newId('f'), pts, o.pw, o.surface);
    onCommit(p.walls, p.openings, [...p.items, it]);
    onSelect({ kind: 'item', id: it.id });
  };

  /** What is under the cursor: openings first, then furniture, then walls. */
  const pick = (pt, tol) => {
    const p = props.current;
    const h = hitTest(pt[0], pt[1], p.walls, p.openings, tol);
    if (h?.kind === 'opening') return h;
    const it = hitItem(pt[0], pt[1], p.items);
    return it ? { kind: 'item', id: it.id } : h;
  };

  const onPointerMove = (e) => {
    const p = props.current;
    const d = drag.current;
    const pt = toPlan(e);
    if (cursorRef) cursorRef.current = pt;
    if (!d) {
      if (p.tool === 'furniture') { ghost.current = Object.assign(pt, { free: e.shiftKey }); draw(); return; }
      if (p.tool === 'select' || p.tool === 'door' || p.tool === 'window') {
        const tol = 6 / view.current.scale;
        const h = p.tool === 'select' ? pick(pt, tol) : hitTest(pt[0], pt[1], p.walls, [], tol);
        const prev = hover.current;
        hover.current = h;
        if ((prev?.id || null) !== (h?.id || null)) draw();
      }
      return;
    }
    if (d.mode === 'pan') {
      view.current.ox = d.ox + (e.clientX - d.sx);
      view.current.oy = d.oy + (e.clientY - d.sy);
      draw();
    } else if (d.mode === 'draw') {
      let cur = e.shiftKey ? pt : axisLock(d.start[0], d.start[1], pt[0], pt[1]);
      const snapped = snapPoint(cur[0], cur[1], p.walls, 10 / view.current.scale);
      if (snapped[0] !== cur[0] || snapped[1] !== cur[1]) cur = snapped;
      else if (p.snapPx) cur = snapToGrid(cur[0], cur[1], p.snapPx);
      if (!e.shiftKey) cur = axisLock(d.start[0], d.start[1], cur[0], cur[1]);
      d.cur = cur;
      draw();
    } else if (d.mode === 'room') {
      const s = snapDraw(pt[0], pt[1], p.walls, 10 / view.current.scale, p.snapPx);
      d.cur = [s[0], s[1]];
      draw();
    } else if (d.mode === 'box') {
      d.cur = pt;
      draw();
    } else if (d.mode === 'move') {
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return; // a click, not a drag
      d.moved = true;
      d.delta = moveDelta(pt[0] - d.start[0], pt[1] - d.start[1], e.shiftKey ? 0 : p.snapPx);
      const r = moveParts(d.base, d.sel, d.delta[0], d.delta[1]);
      Object.assign(props.current, { walls: r.walls, openings: r.openings, items: r.items });
      draw();
    } else if (d.mode === 'measure') {
      d.cur = e.shiftKey ? pt : axisLock(d.start[0], d.start[1], pt[0], pt[1]);
      draw();
    } else if (d.mode === 'item') {
      const it = items.find((x) => x.id === d.id);
      if (!it) return;
      const [x, y] = placeItem(it, pt[0] - d.dx, pt[1] - d.dy, e.shiftKey);
      d.moved = d.moved || Math.hypot(x - it.x, y - it.y) > 0.5;
      d.preview = { ...it, x, y };
      // Live preview without committing to history.
      props.current.items = items.map((x2) => (x2.id === it.id ? d.preview : x2));
      draw();
    } else if (d.mode === 'end') {
      const w = p.walls.find((x) => x.id === d.id);
      if (!w) return;
      const other = d.end === 1 ? [w.x2, w.y2] : [w.x1, w.y1];
      let q = snapDraw(pt[0], pt[1], p.walls, 10 / view.current.scale, p.snapPx, w.id);
      if (!e.shiftKey) q = axisLock(other[0], other[1], q[0], q[1]);
      d.moved = true;
      d.preview = d.end === 1 ? { ...w, x1: q[0], y1: q[1] } : { ...w, x2: q[0], y2: q[1] };
      // Live preview without committing to history.
      props.current.walls = p.walls.map((x) => (x.id === w.id ? d.preview : x));
      draw();
    }
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const p = props.current;
    if (d.mode === 'draw') {
      const end = typedEnd(d, p.ppm);
      const L = Math.hypot(end[0] - d.start[0], end[1] - d.start[1]);
      if (L > 4 / view.current.scale) {
        const w = { id: newId('w'), x1: r1(d.start[0]), y1: r1(d.start[1]), x2: r1(end[0]), y2: r1(end[1]), thickness: p.wallThicknessPx, extendEnds: true, ...(p.wallKind ? { kind: p.wallKind } : {}) };
        onCommit([...walls, w], openings);
        onSelect({ kind: 'wall', id: w.id });
      }
    } else if (d.mode === 'room') {
      const end = typedEnd(d, p.ppm);
      const min = 4 / view.current.scale;
      if (Math.abs(end[0] - d.start[0]) > min && Math.abs(end[1] - d.start[1]) > min) {
        const added = roomWalls(d.start, end, p.wallThicknessPx, walls).map((w) => (p.wallKind ? { ...w, kind: p.wallKind } : w));
        if (added.length) onCommit([...walls, ...added], openings);
        onSelect(null);
      }
    } else if (d.mode === 'measure') {
      const L = Math.hypot(d.cur[0] - d.start[0], d.cur[1] - d.start[1]);
      if (L > 3) onMeasure(L, d);
      else draw();
    } else if (d.mode === 'item' && d.moved && d.preview) {
      onCommit(walls, openings, items.map((x) => (x.id === d.id ? { ...d.preview, x: r1(d.preview.x), y: r1(d.preview.y) } : x)));
    } else if (d.mode === 'box') {
      if (Math.hypot(d.cur[0] - d.start[0], d.cur[1] - d.start[1]) * view.current.scale > 3) {
        const got = boxSelect(d.start, d.cur, p.walls, p.openings, p.items);
        const have = selSet(p.selection);
        onSelect([...p.selection, ...got.filter((s) => !have.has(selKey(s)))]);
      }
    } else if (d.mode === 'move' && !d.moved) {
      if (d.sel.length > 1) onSelect([d.hit]); // a plain click on one of several: just that one
    } else if (d.mode === 'move' && d.delta && (d.delta[0] || d.delta[1])) {
      onMove(d.sel, d.delta[0], d.delta[1]);
    } else if (d.mode === 'end' && d.moved && d.preview) {
      const pv = { ...d.preview, x1: r1(d.preview.x1), y1: r1(d.preview.y1), x2: r1(d.preview.x2), y2: r1(d.preview.y2) };
      onCommit(walls.map((x) => (x.id === pv.id ? pv : x)), openings);
    }
    draw();
  };

  // Double-click inside a room: select the room with its walls, doors, windows and furniture.
  const onDoubleClick = (e) => {
    const p = props.current;
    if (p.tool === 'furniture' && FURNITURE[p.itemType]?.drawn) { finishPath(); return; }
    if (p.tool !== 'select' || !labels || !plan || !onRoomPick) return;
    const pt = toPlan(e);
    if (pick(pt, 6 / view.current.scale)) return;
    const x = Math.round(pt[0]), y = Math.round(pt[1]);
    if (x < 0 || y < 0 || x >= plan.width || y >= plan.height) return;
    const id = labels[y * plan.width + x];
    if (id) onRoomPick(id, pt);
  };

  const cursor = { select: 'default', wall: 'crosshair', room: 'crosshair', door: 'copy', window: 'copy', furniture: 'copy', measure: 'crosshair' }[tool] || 'default';

  return (
    <div ref={wrapRef} className="plan-editor" onContextMenu={(e) => e.preventDefault()}>
      <canvas
        ref={canvasRef}
        style={{ cursor }}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={onDoubleClick}
        onPointerLeave={() => { if (cursorRef) cursorRef.current = null; if (hover.current || ghost.current) { hover.current = null; ghost.current = null; draw(); } }}
      />
    </div>
  );
}

const r1 = (v) => Math.round(v * 10) / 10;

/** How far a dragged selection moves: whole grid steps in drawings (unless Shift), tenths of a pixel otherwise. */
function moveDelta(dx, dy, grid) {
  if (grid) return [Math.round(dx / grid) * grid, Math.round(dy / grid) * grid].map(r1);
  return [r1(dx), r1(dy)];
}

/**
 * Where a wall or room drag ends, taking typed sizes (metres) into account.
 * Wall: the typed length along the dragged direction (to the right if there is no direction yet).
 * Room: typed width and depth, in the direction of the drag; a missing value follows the mouse.
 */
function typedEnd(d, ppm) {
  const n = parseTyped(d.typed || '');
  if (!n.length) return d.cur;
  const dx = d.cur[0] - d.start[0], dy = d.cur[1] - d.start[1];
  if (d.mode === 'draw') {
    const L = Math.hypot(dx, dy);
    const [ux, uy] = L > 1e-6 ? [dx / L, dy / L] : [1, 0];
    return [d.start[0] + ux * n[0] * ppm, d.start[1] + uy * n[0] * ppm];
  }
  const w = n[0] * ppm, h = n.length > 1 ? n[1] * ppm : Math.abs(dy);
  return [d.start[0] + (dx < 0 ? -w : w), d.start[1] + (dy < 0 ? -h : h)];
}

const pathOpts0 = (p) => ({ pw: p.pathOpts?.pw || 1.2 * p.ppm, surface: p.pathOpts?.surface || 'paving' });

/** A dimension line from a to b: ticks at the ends and its length above the middle. */
function drawDimLine(ctx, a, b, px, ppm, color) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (L < 1e-6) return;
  const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, t = 5 * px;
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.2 * px;
  ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
  // Architectural ticks: short slashes at 45°.
  for (const [x, y] of [a, b]) { ctx.moveTo(x - (ux - uy) * t, y - (uy + ux) * t); ctx.lineTo(x + (ux - uy) * t, y + (uy + ux) * t); }
  ctx.stroke();
  let ang = Math.atan2(uy, ux);
  if (ang > Math.PI / 2) ang -= Math.PI; else if (ang <= -Math.PI / 2) ang += Math.PI;
  ctx.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); ctx.rotate(ang);
  ctx.font = `600 ${12 * px}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  ctx.fillText(dimText(L, ppm), 0, -3 * px);
  ctx.restore();
}

/** A text note: its text in the box, turned with the item but never upside down. */
function drawNote(ctx, it, px, selected, hovered) {
  ctx.save();
  ctx.translate(it.x, it.y);
  const r = (((it.rot || 0) % 360) + 360) % 360;
  ctx.rotate(((r > 90 && r <= 270 ? r - 180 : r) * Math.PI) / 180);
  if (selected || hovered) { ctx.strokeStyle = selected ? '#e0a800' : '#c2410c'; ctx.lineWidth = 1.2 * px; ctx.setLineDash([3 * px, 2 * px]); ctx.strokeRect(-it.w / 2, -it.d / 2, it.w, it.d); ctx.setLineDash([]); }
  ctx.fillStyle = '#1f2329'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `600 ${it.d / 1.3}px system-ui, sans-serif`;
  ctx.fillText(it.text || '', 0, 0, it.w);
  ctx.restore();
}

/** A spot height: a small cross in a circle at the point, its level written above. */
function drawSpot(ctx, it, px, selected, hovered, ppm) {
  const c = selected ? '#e0a800' : hovered ? '#c2410c' : '#6b4a1f';
  const r = 0.1 * ppm, arm = 0.2 * ppm;
  ctx.save();
  ctx.translate(it.x, it.y);
  ctx.strokeStyle = c; ctx.lineWidth = Math.max(1.2 * px, 0.02 * ppm);
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.moveTo(-arm, 0); ctx.lineTo(arm, 0); ctx.moveTo(0, -arm); ctx.lineTo(0, arm);
  ctx.stroke();
  ctx.fillStyle = c; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.font = `600 ${SPOT_LABEL * ppm}px system-ui, sans-serif`;
  ctx.fillText(Number.isFinite(it.level) ? levelText(it.level) : '?', 0, -0.17 * ppm);
  ctx.restore();
}

/** A drawn path: the band along its points in its surface colour; a street also its kerbs and dashed centre line. */
function drawPathItem(ctx, it, px, selected, hovered, ppm = 50) {
  const o = bandOutline(pathPoints(it), it.pw);
  if (!o.length) return;
  ctx.save();
  ctx.beginPath(); o.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
  ctx.fillStyle = pathSurface(it.surface).color; ctx.globalAlpha = hovered || selected ? 0.85 : 0.65; ctx.fill();
  ctx.globalAlpha = 1;
  ctx.lineWidth = (selected ? 2.5 : 1) * px; ctx.strokeStyle = selected ? '#e0a800' : '#5b6170'; ctx.stroke();
  if (it.surface === 'street') {
    const pts = pathPoints(it);
    // Kerbs: a light line just inside each edge.
    ctx.strokeStyle = '#c9c7c1'; ctx.lineWidth = 0.15 * ppm;
    const k = bandOutline(pts, it.pw - 0.15 * ppm), n = k.length / 2;
    for (const side of [k.slice(0, n), k.slice(n)]) { ctx.beginPath(); side.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); }
    if (it.pw >= 4 * ppm) {
      ctx.setLineDash([3 * ppm, 3 * ppm]); ctx.strokeStyle = '#eeece6'; ctx.lineWidth = 0.12 * ppm;
      ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
    }
  }
  ctx.restore();
}

/** A piece of furniture seen from above: footprint, a few details, and its name when it fits. */
function drawItem(ctx, it, px, selected, hovered, ppm = 50) {
  const f = FURNITURE[it.type] || { name: it.type };
  if (it.type === 'path') return drawPathItem(ctx, it, px, selected, hovered, ppm);
  if (it.type === 'dim') { const [a, b] = pathPoints(it); return drawDimLine(ctx, a, b, px, ppm, selected ? '#e0a800' : hovered ? '#c2410c' : '#2b2f36'); }
  if (it.type === 'note') return drawNote(ctx, it, px, selected, hovered);
  if (it.type === 'spot') return drawSpot(ctx, it, px, selected, hovered, ppm);
  if (f.site) return drawSiteItem(ctx, it, px, selected, hovered, ppm);
  if (it.type === 'model') return drawModelItem(ctx, it, px, selected, hovered);
  const w = it.w, d = it.d, x0 = -w / 2, y0 = -d / 2;
  const rot = ((it.rot || 0) * Math.PI) / 180;
  ctx.save();
  ctx.translate(it.x, it.y);
  ctx.rotate(rot);
  ctx.fillStyle = hovered || selected ? '#fff3d6' : '#f7f4ef';
  ctx.fillRect(x0, y0, w, d);
  ctx.beginPath();
  const line = (a, b, c, e) => { ctx.moveTo(a, b); ctx.lineTo(c, e); };
  const t = it.type;
  if (t === 'bed' || t === 'single') {
    // Pillows at the head (the back), and the fold of the blanket.
    const n = t === 'bed' ? 2 : 1;
    const pw = (w * (n === 2 ? 0.84 : 0.8)) / n, ph = Math.min(d * 0.15, w * 0.3);
    const gap = (w - n * pw) / (n + 1);
    for (let i = 0; i < n; i++) ctx.rect(x0 + gap + i * (pw + gap), y0 + d * 0.05, pw, ph);
    line(x0, y0 + d * 0.32, x0 + w, y0 + d * 0.32);
  } else if (t === 'sofa') {
    const a = Math.min(w, d) * 0.2;
    ctx.rect(x0 + a, y0 + a, w - 2 * a, d - a);
  } else if (t === 'stairs') {
    // Flights with their treads, landings, and the walking line with an arrow at the top.
    const lay = itemStairs(it, ppm);
    for (const f of lay.flights) {
      const c = flightCorners(f);
      ctx.moveTo(...c[0]); for (const q of c.slice(1)) ctx.lineTo(...q); ctx.closePath();
      for (const [a, b] of treadLines(f)) line(a[0], a[1], b[0], b[1]);
    }
    for (const l of lay.landings) ctx.rect(l.x0, l.y0, l.x1 - l.x0, l.y1 - l.y0);
    const wl = lay.walk;
    const inset = Math.min(w, d) * 0.08;
    // Start a little inside the bottom edge, end a little before the top edge.
    const [sx, sy] = wl[0], [nx, ny] = wl[1];
    const sl = Math.hypot(nx - sx, ny - sy) || 1;
    ctx.moveTo(sx + ((nx - sx) / sl) * inset, sy + ((ny - sy) / sl) * inset);
    for (const q of wl.slice(1, -1)) ctx.lineTo(...q);
    const [ex, ey] = wl[wl.length - 1], [qx, qy] = wl[wl.length - 2];
    const el = Math.hypot(ex - qx, ey - qy) || 1, ux = (ex - qx) / el, uy = (ey - qy) / el;
    const tx = ex - ux * inset, ty = ey - uy * inset, ah = Math.min(w, d) * 0.15;
    ctx.lineTo(tx, ty);
    line(tx - ux * ah - uy * ah, ty - uy * ah + ux * ah, tx, ty);
    line(tx - ux * ah + uy * ah, ty - uy * ah - ux * ah, tx, ty);
  } else if (t === 'bathtub' || t === 'sink' || t === 'table' || t === 'desk') {
    const m = Math.min(w, d) * (t === 'table' || t === 'desk' ? 0.08 : 0.15);
    ctx.rect(x0 + m, y0 + m, w - 2 * m, d - 2 * m);
  } else if (t === 'toilet') {
    ctx.rect(x0, y0, w, d * 0.28);
    ctx.moveTo(w * 0.42, y0 + d * 0.62);
    ctx.ellipse(0, y0 + d * 0.62, w * 0.42, d * 0.32, 0, 0, Math.PI * 2);
  } else if (t === 'shower') {
    line(x0, y0, x0 + w, y0 + d);
    line(x0 + w, y0, x0, y0 + d);
  } else if (t === 'landing') {
    ctx.fillStyle = hovered || selected ? '#efe6d2' : '#e6e4df';
    ctx.fillRect(x0, y0, w, d);
  } else if (t === 'column') {
    ctx.fillStyle = '#3b3d42';
    ctx.fillRect(x0, y0, w, d);
  } else if (t === 'lift') {
    // The usual lift symbol: a cross over the shaft, and the doors along the front.
    line(x0, y0, x0 + w, y0 + d);
    line(x0 + w, y0, x0, y0 + d);
    ctx.rect(-Math.min(w * 0.35, 0.5 * ppm), y0 + d - 0.08 * ppm, 2 * Math.min(w * 0.35, 0.5 * ppm), 0.08 * ppm);
  } else if (t === 'counter' || t === 'wardrobe' || t === 'fridge') {
    line(x0, y0 + d * 0.85, x0 + w, y0 + d * 0.85);
  }
  ctx.rect(x0, y0, w, d);
  ctx.strokeStyle = selected ? '#e0a800' : '#5b6170';
  ctx.lineWidth = (selected ? 2.5 : 1.2) * px;
  ctx.stroke();
  // Name, kept upright, only when it fits.
  ctx.rotate(-rot);
  const fs = 11 * px;
  ctx.font = `${fs}px system-ui, sans-serif`;
  const [bw, bh] = (it.rot || 0) % 180 === 90 ? [d, w] : [w, d];
  if (t !== 'stairs' && ctx.measureText(f.name).width < bw * 0.9 && fs * 1.8 < bh) {
    ctx.fillStyle = '#3a3f4a'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(f.name, 0, 0);
  }
  ctx.restore();
}

/** Your own 3D model: its outline seen from above, and its name when it fits. */
function drawModelItem(ctx, it, px, selected, hovered) {
  const w = it.w, d = it.d;
  const rot = ((it.rot || 0) * Math.PI) / 180;
  const m = userModel(it.model);
  ctx.save();
  ctx.translate(it.x, it.y);
  ctx.rotate(rot);
  ctx.beginPath();
  if (m?.hull?.length >= 3) {
    m.hull.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * d) : ctx.moveTo(x * w, y * d)));
    ctx.closePath();
  } else ctx.rect(-w / 2, -d / 2, w, d);
  ctx.fillStyle = hovered || selected ? '#fff3d6' : '#eef0f4';
  ctx.fill();
  ctx.strokeStyle = selected ? '#e0a800' : m ? '#5b6170' : '#c0392b';
  ctx.lineWidth = (selected ? 2.5 : 1.2) * px;
  if (!m) ctx.setLineDash([4 * px, 3 * px]);
  ctx.stroke();
  ctx.setLineDash([]);
  // The footprint it is sized to, faintly, when selected.
  if (selected) {
    ctx.strokeStyle = 'rgba(224, 168, 0, 0.5)';
    ctx.lineWidth = 1 * px;
    ctx.strokeRect(-w / 2, -d / 2, w, d);
  }
  ctx.rotate(-rot);
  const name = modelName(it);
  const fs = 11 * px;
  ctx.font = `${fs}px system-ui, sans-serif`;
  const [bw, bh] = (it.rot || 0) % 180 === 90 ? [d, w] : [w, d];
  if (ctx.measureText(name).width < bw * 0.9 && fs * 1.8 < bh) {
    ctx.fillStyle = '#3a3f4a'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(name, 0, 0);
  }
  ctx.restore();
}

/** Outside items in plan: tree crowns, shrubs, a hedge, paving, a car, a person, a bench, a lamp. */
function drawSiteItem(ctx, it, px, selected, hovered, ppm) {
  const w = it.w, d = it.d, x0 = -w / 2, y0 = -d / 2, t = it.type;
  ctx.save();
  ctx.translate(it.x, it.y);
  ctx.rotate(((it.rot || 0) * Math.PI) / 180);
  ctx.lineWidth = (selected ? 2.5 : 1.2) * px;
  ctx.strokeStyle = selected ? '#e0a800' : t === 'paving' || t === 'car' || t === 'bench' || t === 'lamp' ? '#5b6170' : '#4d7a3a';
  const hl = hovered || selected;
  ctx.beginPath();
  if (t === 'tree' || t === 'conifer' || t === 'shrub') {
    // Crown seen from above: a wavy circle (tree) or a star of branches (conifer), and the trunk.
    const rx = w / 2, ry = d / 2, n = t === 'conifer' ? 14 : 11;
    for (let i = 0; i <= n * 2; i++) {
      const a = (i / (n * 2)) * Math.PI * 2, k = t === 'conifer' ? (i % 2 ? 0.72 : 1) : (i % 2 ? 0.9 : 1);
      const x = Math.cos(a) * rx * k, y = Math.sin(a) * ry * k;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = hl ? 'rgba(224,168,0,0.25)' : t === 'conifer' ? 'rgba(47,110,70,0.28)' : 'rgba(90,150,60,0.25)';
    ctx.fill();
    ctx.stroke();
    if (t !== 'shrub') {
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(2 * px, Math.min(rx, ry) * 0.08), 0, Math.PI * 2);
      ctx.fillStyle = '#6b5440';
      ctx.fill();
    }
  } else if (t === 'hedge') {
    ctx.fillStyle = hl ? 'rgba(224,168,0,0.3)' : 'rgba(69,111,50,0.35)';
    ctx.roundRect(x0, y0, w, d, Math.min(w, d) / 2);
    ctx.fill();
    ctx.stroke();
  } else if (t === 'paving') {
    ctx.fillStyle = hl ? '#f1e6cc' : '#e4e1db';
    ctx.fillRect(x0, y0, w, d);
    const step = Math.max(2 * px, 0.4 * ppm); // 40 cm slabs
    ctx.beginPath();
    for (let x = x0 + step; x < x0 + w - 1e-6; x += step) { ctx.moveTo(x, y0); ctx.lineTo(x, y0 + d); }
    for (let y = y0 + step; y < y0 + d - 1e-6; y += step) { ctx.moveTo(x0, y); ctx.lineTo(x0 + w, y); }
    ctx.strokeStyle = 'rgba(90,90,90,0.35)'; ctx.lineWidth = px; ctx.stroke();
    ctx.beginPath(); ctx.rect(x0, y0, w, d);
    ctx.strokeStyle = selected ? '#e0a800' : '#5b6170'; ctx.lineWidth = (selected ? 2.5 : 1.2) * px; ctx.stroke();
  } else if (t === 'parking') {
    // Asphalt, a line between the spaces and along the back, open at the front.
    ctx.fillStyle = hl ? '#8d8a80' : '#6f7276';
    ctx.fillRect(x0, y0, w, d);
    const n = Math.max(1, it.spaces || Math.round(w / ppm / 2.5));
    ctx.beginPath();
    for (let i = 0; i <= n; i++) { const x = x0 + (i * w) / n; ctx.moveTo(x, y0); ctx.lineTo(x, y0 + d - 0.3 * ppm); }
    ctx.moveTo(x0, y0); ctx.lineTo(x0 + w, y0);
    ctx.strokeStyle = '#f4f2ec'; ctx.lineWidth = Math.max(px, 0.1 * ppm); ctx.stroke();
    if (selected) { ctx.beginPath(); ctx.rect(x0, y0, w, d); ctx.strokeStyle = '#e0a800'; ctx.lineWidth = 2.5 * px; ctx.stroke(); }
  } else if (t === 'car') {
    // Body with rounded corners; windscreen towards the front (+y), rear window at the back.
    ctx.fillStyle = hl ? '#fff3d6' : '#f2f3f5';
    ctx.roundRect(x0, y0, w, d, Math.min(w, d) * 0.22);
    ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.rect(x0 + w * 0.12, y0 + d * 0.28, w * 0.76, d * 0.42);
    ctx.moveTo(x0 + w * 0.12, y0 + d * 0.7); ctx.lineTo(x0 + w * 0.2, y0 + d * 0.8); ctx.lineTo(x0 + w * 0.8, y0 + d * 0.8); ctx.lineTo(x0 + w * 0.88, y0 + d * 0.7);
    ctx.stroke();
  } else if (t === 'person') {
    ctx.fillStyle = hl ? '#fff3d6' : '#f2f3f5';
    ctx.ellipse(0, 0, w / 2, d / 2, 0, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, Math.min(w, d) * 0.3, 0, Math.PI * 2);
    ctx.stroke();
  } else if (t === 'lamp') {
    ctx.fillStyle = '#3b3d42';
    ctx.arc(0, 0, Math.min(w, d) / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, Math.min(w, d) * 1.6, 0, Math.PI * 2);
    ctx.setLineDash([3 * px, 3 * px]); ctx.stroke(); ctx.setLineDash([]);
  } else {
    // Bench: seat and back.
    ctx.fillStyle = hl ? '#fff3d6' : '#f7f4ef';
    ctx.rect(x0, y0, w, d);
    ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x0, y0 + d * 0.25); ctx.lineTo(x0 + w, y0 + d * 0.25); ctx.stroke();
  }
  ctx.restore();
}

/** Grid over the page: 1 m lines, 0.5 m lines when zoomed in, stronger every 5 m. */
function drawGrid(ctx, W, H, mPx, scale) {
  const px = 1 / scale;
  const line = (step, color, skip) => {
    ctx.beginPath();
    for (let i = 0, x = 0; x <= W + 1e-6; i++, x = i * step) if (!skip?.(i)) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let i = 0, y = 0; y <= H + 1e-6; i++, y = i * step) if (!skip?.(i)) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.strokeStyle = color; ctx.lineWidth = px; ctx.stroke();
  };
  if (mPx * 0.5 * scale >= 10) line(mPx / 2, '#eef1f5', (i) => i % 2 === 0);
  if (mPx * scale >= 6) line(mPx, '#d9dee6', (i) => i % 5 === 0);
  line(mPx * 5, '#b4bdca');
  ctx.strokeStyle = '#8b95a3'; ctx.lineWidth = 1.5 * px;
  ctx.strokeRect(0, 0, W, H);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

