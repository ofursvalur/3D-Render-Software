// Printable plan sheets: one page per floor, drawn to an exact scale in millimetres (SVG),
// with wall lengths, overall dimensions, room names and areas, a scale bar and a title block.
import { doorSwing } from './geometry.js';
import { userModel, modelName } from './usermodels.js';
import { itemStairs, treadLines, flightCorners } from './stairs.js';
import { openingStyle } from './openings.js';
import { bandOutline, pathSurface, pathPoints } from './paths.js';
import { dimensionChains } from './dimchain.js';
import { buildingOutline, inRing } from './outline.js';
import { levelText, SPOT_LABEL } from './terrain.js';
import { FURNITURE, itemHalf, stairRails, balconyRails, arrivesInside, fromLocal } from './furniture.js';

export const PAPERS = { A4: [297, 210], A3: [420, 297], A2: [594, 420] }; // landscape, mm
export const SCALES = [20, 50, 100, 200, 500];

const MARGIN = 10;      // mm around the sheet
const TITLE_H = 30;     // mm, title strip at the bottom
const DIM_SPACE = 16;   // mm kept free around the drawing for dimension lines

/** Extent of a floor in plan pixels: walls, openings and furniture. */
export function levelExtent(lv, withItems = true) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y, px = 0, py = px) => { x0 = Math.min(x0, x - px); y0 = Math.min(y0, y - py); x1 = Math.max(x1, x + px); y1 = Math.max(y1, y + py); };
  for (const s of [...lv.walls, ...lv.openings]) { add(s.x1, s.y1, s.thickness / 2); add(s.x2, s.y2, s.thickness / 2); }
  for (const it of lv.items || []) if (withItems || FURNITURE[it.type]?.note) { const [hx, hy] = itemHalf(it); add(it.x, it.y, hx, hy); }
  return x1 < x0 ? null : [x0, y0, x1, y1];
}

/** Drawing area on a sheet (mm). */
const drawArea = (paper) => {
  const [W, H] = PAPERS[paper];
  return [W - 2 * MARGIN - 2 * DIM_SPACE, H - 2 * MARGIN - TITLE_H - 2 * DIM_SPACE];
};

/** Does a size in metres fit on the paper at 1:scale? */
export const fits = (sizeM, paper, scale) => {
  const [aw, ah] = drawArea(paper);
  return (sizeM[0] * 1000) / scale <= aw && (sizeM[1] * 1000) / scale <= ah;
};

/**
 * Choose paper and scale. Either may be 'auto'. Picks the most detailed standard scale that fits on A4 or A3
 * (the smaller paper when both take it), and only goes to A2 when neither does.
 * Returns { paper, scale, fit }.
 */
export function chooseLayout(sizeM, paper = 'auto', scale = 'auto') {
  const tries = paper === 'auto' ? [['A4', 'A3'], ['A2']] : [[paper]];
  const scales = scale === 'auto' ? SCALES : [scale];
  for (const papers of tries) {
    for (const s of scales) for (const p of papers) if (fits(sizeM, p, s)) return { paper: p, scale: s, fit: true };
  }
  const last = tries[tries.length - 1];
  return { paper: last[last.length - 1], scale: scales[scales.length - 1], fit: false };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const f2 = (v) => (Math.round(v * 100) / 100).toFixed(2);
const n = (v) => Math.round(v * 100) / 100;

/**
 * Build the printable document.
 * floors: [{ name, walls, openings, items, rooms: [{id, areaPx, label}], roomNames: {id: name} }]
 * Returns { html, paper, scale, fit, pages }.
 */
export function buildSheets({ floors, ppm, title, paper = 'auto', scale = 'auto', furniture = true, lengths = true, chains = true, date = new Date() }) {
  const ext = floors.map((lv) => levelExtent(lv, furniture)); // (not map(levelExtent): the index would be taken for withItems)
  const all = ext.filter(Boolean);
  if (!all.length) return null;
  // Same scale on every page; size from the largest floor.
  const sizeM = [Math.max(...all.map((e) => e[2] - e[0])) / ppm, Math.max(...all.map((e) => e[3] - e[1])) / ppm];
  const lay = chooseLayout(sizeM, paper, scale);
  const [W, H] = PAPERS[lay.paper];
  const k = 1000 / (lay.scale * ppm); // mm per plan pixel
  const dateStr = date.toISOString().slice(0, 10);

  const pages = floors.map((lv, i) => {
    const e = ext[i];
    if (!e) return null;
    const [aw, ah] = [W - 2 * MARGIN, H - 2 * MARGIN - TITLE_H];
    const cx = MARGIN + aw / 2, cy = MARGIN + ah / 2;
    const ox = cx - ((e[0] + e[2]) / 2) * k, oy = cy - ((e[1] + e[3]) / 2) * k;
    const X = (px) => n(ox + px * k), Y = (py) => n(oy + py * k);
    const out = [];
    const quad = (s, extendEnds) => {
      const dx = s.x2 - s.x1, dy = s.y2 - s.y1, L = Math.hypot(dx, dy) || 1;
      const nx = (-dy / L) * s.thickness / 2, ny = (dx / L) * s.thickness / 2;
      const ex = extendEnds ? (dx / L) * s.thickness / 2 : 0, ey = extendEnds ? (dy / L) * s.thickness / 2 : 0;
      return [[s.x1 - ex + nx, s.y1 - ey + ny], [s.x2 + ex + nx, s.y2 + ey + ny], [s.x2 + ex - nx, s.y2 + ey - ny], [s.x1 - ex - nx, s.y1 - ey - ny]]
        .map(([x, y]) => `${X(x)},${Y(y)}`).join(' ');
    };

    // Contour lines of the ground (ground floor), round the building but not through it, within the drawing.
    if (lv.contours?.length) {
      const bo = lv.W && lv.H ? buildingOutline(lv.walls, lv.openings, lv.W, lv.H) : [];
      const inside = (x, y) => bo.some((p) => inRing(x, y, p.outer) && !p.holes.some((h) => inRing(x, y, h)));
      const m = 1.5 * ppm, [cx0, cy0, cx1, cy1] = [e[0] - m, e[1] - m, e[2] + m, e[3] + m];
      out.push(`<clipPath id="cl${i}"><rect x="${X(cx0)}" y="${Y(cy0)}" width="${n((cx1 - cx0) * k)}" height="${n((cy1 - cy0) * k)}"/></clipPath><g class="contour" clip-path="url(#cl${i})">`);
      for (const c of lv.contours) {
        const d = c.segs.filter(([ax, ay, bx, by]) => !inside((ax + bx) / 2, (ay + by) / 2)).map(([ax, ay, bx, by]) => `M${X(ax)} ${Y(ay)}L${X(bx)} ${Y(by)}`).join('');
        if (d) out.push(`<path${c.major ? ' class="major"' : ''} d="${d}"/>`);
      }
      out.push('</g>');
    }

    // Furniture (under the walls).
    if (furniture) {
      for (const it of lv.items || []) {
        if (FURNITURE[it.type]?.note) continue; // drawn with the dimensions below
        if (it.type === 'path') {
          // Rotated with the item already: drawn in plan coordinates.
          const o = bandOutline(it.pts || [], it.pw || 0);
          const P = (pts) => pts.map(([x, y]) => `${n(x * k)},${n(y * k)}`).join(' ');
          let marks = '';
          if (it.surface === 'street') {
            // Kerb lines just inside the edges, and the dashed centre line on streets 4 m wide or more.
            const kb = bandOutline(it.pts || [], (it.pw || 0) - 0.15 * ppm), h = kb.length / 2;
            marks = `<polyline class="kerb" points="${P(kb.slice(0, h))}"/><polyline class="kerb" points="${P(kb.slice(h))}"/>`
              + ((it.pw || 0) >= 4 * ppm ? `<polyline class="centre" style="stroke-dasharray:${n(3 * ppm * k)}" points="${P(it.pts || [])}"/>` : '');
          }
          if (o.length) out.push(`<g transform="translate(${X(it.x)} ${Y(it.y)}) rotate(${it.rot || 0})" class="furn"><polygon class="path" style="fill:${pathSurface(it.surface).color}" points="${P(o)}"/>${marks}</g>`);
          continue;
        }
        const own = it.type === 'model' ? userModel(it.model) : null;
        const def = it.type === 'model' ? { name: modelName(it) } : FURNITURE[it.type] || {};
        const w = it.w * k, d = it.d * k;
        const g = [`<g transform="translate(${X(it.x)} ${Y(it.y)}) rotate(${it.rot || 0})" class="furn">`];
        const round = it.type === 'tree' || it.type === 'conifer' || it.type === 'shrub' || it.type === 'person' || it.type === 'lamp';
        if (own?.hull?.length >= 3) g.push(`<polygon points="${own.hull.map(([x, y]) => `${n(x * w)},${n(y * d)}`).join(' ')}"/>`);
        else if (round) g.push(`<ellipse cx="0" cy="0" rx="${n(w / 2)}" ry="${n(d / 2)}"${it.type === 'tree' || it.type === 'conifer' || it.type === 'shrub' ? ' class="plant"' : it.type === 'lamp' ? ' class="solid"' : ''}/>`);
        else g.push(`<rect x="${n(-w / 2)}" y="${n(-d / 2)}" width="${n(w)}" height="${n(d)}"${it.type === 'column' ? ' class="solid"' : it.type === 'hedge' ? ` class="plant" rx="${n(Math.min(w, d) / 2)}"` : it.type === 'car' ? ` rx="${n(Math.min(w, d) * 0.22)}"` : ''}/>`);
        if (it.type === 'tree' || it.type === 'conifer') g.push(`<circle cx="0" cy="0" r="${n(Math.max(0.4, Math.min(w, d) * 0.04))}" class="solid"/>`);
        if (it.type === 'parking') {
          const sp = Math.max(1, it.spaces || Math.round(it.w / ppm / 2.5));
          for (let i = 1; i < sp; i++) g.push(`<line x1="${n(-w / 2 + (i * w) / sp)}" y1="${n(-d / 2)}" x2="${n(-w / 2 + (i * w) / sp)}" y2="${n(d / 2 - 300)}"/>`);
        }
        if (it.type === 'lift') {
          const dw = Math.min(w * 0.35, 500); // mm
          g.push(`<line x1="${n(-w / 2)}" y1="${n(-d / 2)}" x2="${n(w / 2)}" y2="${n(d / 2)}"/><line x1="${n(w / 2)}" y1="${n(-d / 2)}" x2="${n(-w / 2)}" y2="${n(d / 2)}"/>`);
          g.push(`<rect x="${n(-dw)}" y="${n(d / 2 - 80)}" width="${n(2 * dw)}" height="80" class="solid"/>`);
        }
        if (it.type === 'car') g.push(`<rect x="${n(-w * 0.38)}" y="${n(-d * 0.22)}" width="${n(w * 0.76)}" height="${n(d * 0.42)}"/>`);
        if (def.site) { /* no name on outside items */ } else if (it.type === 'stairs') {
          // Flights, treads and landings, and the walking line with an arrow at the top.
          const lay = itemStairs(it, ppm);
          const P = ([x, y]) => `${n(x * k)},${n(y * k)}`;
          for (const f of lay.flights) {
            g.push(`<polygon points="${flightCorners(f).map(P).join(' ')}"/>`);
            for (const [a, b] of treadLines(f)) g.push(`<line x1="${n(a[0] * k)}" y1="${n(a[1] * k)}" x2="${n(b[0] * k)}" y2="${n(b[1] * k)}"/>`);
          }
          for (const l of lay.landings) g.push(`<rect x="${n(l.x0 * k)}" y="${n(l.y0 * k)}" width="${n((l.x1 - l.x0) * k)}" height="${n((l.y1 - l.y0) * k)}"/>`);
          const wl = lay.walk.map(([x, y]) => [x * k, y * k]);
          const [ex, ey] = wl[wl.length - 1], [qx, qy] = wl[wl.length - 2];
          const el = Math.hypot(ex - qx, ey - qy) || 1, ux = (ex - qx) / el, uy = (ey - qy) / el;
          const tx = ex - ux * 1.2, ty = ey - uy * 1.2, ah = Math.min(1.2, Math.min(w, d) / 4);
          const [sx, sy] = wl[0], [mx, my] = wl[1], sl = Math.hypot(mx - sx, my - sy) || 1;
          const pts = [[sx + ((mx - sx) / sl), sy + ((my - sy) / sl)], ...wl.slice(1, -1), [tx, ty]];
          g.push(`<path class="arrow" d="M${pts.map(([x, y]) => `${n(x)} ${n(y)}`).join(' L')} M${n(tx - ux * ah - uy * ah)} ${n(ty - uy * ah + ux * ah)} L${n(tx)} ${n(ty)} L${n(tx - ux * ah + uy * ah)} ${n(ty - uy * ah - ux * ah)}"/>`);
        } else if (Math.min(w, d) > 6 && def.name) {
          const fs = Math.min(1.8, w / Math.max(4, def.name.length) * 1.6);
          const flip = ((it.rot || 0) % 360 + 360) % 360 > 90 && ((it.rot || 0) % 360 + 360) % 360 <= 270; // keep names readable
          g.push(`<text class="fname"${flip ? ' transform="rotate(180)"' : ''} y="${n(fs / 3)}" font-size="${n(fs)}">${esc(def.name)}</text>`);
        }
        g.push('</g>');
        out.push(g.join(''));
      }
    }

    // Where stairs come up from the floor below: the opening (dashed) and the railing round it.
    const stairsBelow = (lv.below?.items || []).filter((x) => x.type === 'stairs');
    for (const st of stairsBelow) {
      if (!arrivesInside(st, lv.labels, lv.W, lv.H)) continue; // outside stairs: nothing to cut on this floor
      const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => fromLocal(st, (a * st.w) / 2, (b * st.d) / 2));
      out.push(`<polygon class="void" points="${c.map(([x, y]) => `${X(x)},${Y(y)}`).join(' ')}"/>`);
      for (const e of stairRails(st, lv.walls, ppm)) out.push(`<line class="rail" x1="${X(e.x1)}" y1="${Y(e.y1)}" x2="${X(e.x2)}" y2="${Y(e.y2)}"/>`);
    }
    // Balcony and gallery railings on upper floors.
    if (lv.below) {
      const balconies = (lv.items || []).filter((x) => x.type === 'landing');
      for (const b of balconies) for (const e of balconyRails(b, lv.walls, balconies, stairsBelow, ppm)) out.push(`<line class="rail" x1="${X(e.x1)}" y1="${Y(e.y1)}" x2="${X(e.x2)}" y2="${Y(e.y2)}"/>`);
    }

    // Walls.
    for (const s of lv.walls) out.push(`<polygon class="wall ${s.kind || ''}" points="${quad(s, s.extendEnds)}"/>`);
    // Openings: windows as a frame with the glass line, doors as leaf and swing arc.
    for (const o of lv.openings) {
      if (o.type === 'window') {
        out.push(`<polygon class="window" points="${quad(o)}"/>`);
        out.push(`<line class="glass" x1="${X(o.x1)}" y1="${Y(o.y1)}" x2="${X(o.x2)}" y2="${Y(o.y2)}"/>`);
      } else if (openingStyle(o) === 'sliding') {
        const sw = doorSwing(o), t = o.thickness * 0.18;
        for (const [a, b, side] of [[0, 0.55, -1], [0.45, 1, 1]]) {
          const p1 = [o.x1 + (o.x2 - o.x1) * a - sw.uy * t * side, o.y1 + (o.y2 - o.y1) * a + sw.ux * t * side];
          const p2 = [o.x1 + (o.x2 - o.x1) * b - sw.uy * t * side, o.y1 + (o.y2 - o.y1) * b + sw.ux * t * side];
          out.push(`<line class="leaf" x1="${X(p1[0])}" y1="${Y(p1[1])}" x2="${X(p2[0])}" y2="${Y(p2[1])}"/>`);
        }
      } else if (openingStyle(o) !== 'open') {
        const sw = doorSwing(o);
        const double = openingStyle(o) === 'double';
        const leaves = double ? [[sw.hinge, sw.ux, sw.uy], [sw.other, -sw.ux, -sw.uy]] : [[sw.hinge, sw.ux, sw.uy]];
        const r = sw.W / leaves.length;
        for (const [[hx, hy], ux, uy] of leaves) {
          const tx = hx + ux * r, ty = hy + uy * r;
          const lx = hx + sw.nx * r, ly = hy + sw.ny * r;
          const sweep = ux * sw.ny - uy * sw.nx > 0 ? 1 : 0;
          out.push(`<line class="leaf" x1="${X(hx)}" y1="${Y(hy)}" x2="${X(lx)}" y2="${Y(ly)}"/>`);
          out.push(`<path class="swing" d="M${X(tx)} ${Y(ty)} A${n(r * k)} ${n(r * k)} 0 0 ${sweep} ${X(lx)} ${Y(ly)}"/>`);
        }
      }
    }

    // Wall lengths, along each wall on its outer (or first) side.
    if (lengths) {
      for (const s of lv.walls) {
        const L = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
        const txt = `${f2(L / ppm)}`;
        if (L * k < txt.length * 1.3 + 2) continue;
        let ang = (Math.atan2(s.y2 - s.y1, s.x2 - s.x1) * 180) / Math.PI;
        if (ang > 90) ang -= 180; else if (ang <= -90) ang += 180;
        const ux = (s.x2 - s.x1) / L, uy = (s.y2 - s.y1) / L;
        // Text sits on the side away from the centre of the floor (outside for exterior walls).
        const mx = (s.x1 + s.x2) / 2, my = (s.y1 + s.y2) / 2;
        let nx = -uy, ny = ux;
        if ((mx - (e[0] + e[2]) / 2) * nx + (my - (e[1] + e[3]) / 2) * ny < 0) { nx = -nx; ny = -ny; }
        const off = (s.thickness / 2) * k + 1.6;
        const tx = X(mx) + nx * off, ty = Y(my) + ny * off;
        out.push(`<text class="len" transform="translate(${n(tx)} ${n(ty)}) rotate(${n(ang)})" y="0.7">${txt}</text>`);
      }
    }

    // Overall dimensions of the walls (outer faces): width above, depth on the left.
    const wb = levelExtent({ ...lv, items: [] }, false) || e; // the walls only
    const [ex0, ey0, ex1, ey1] = [X(wb[0]), Y(wb[1]), X(wb[2]), Y(wb[3])];
    const dimH = (x0, x1, y, label) => `<g class="dim"><line x1="${x0}" y1="${y}" x2="${x1}" y2="${y}"/><line x1="${x0}" y1="${n(y - 1.5)}" x2="${x0}" y2="${n(y + 1.5)}"/><line x1="${x1}" y1="${n(y - 1.5)}" x2="${x1}" y2="${n(y + 1.5)}"/>`
      + `<line class="ext" x1="${x0}" y1="${n(y + 1.5)}" x2="${x0}" y2="${n(ey0 - 1)}"/><line class="ext" x1="${x1}" y1="${n(y + 1.5)}" x2="${x1}" y2="${n(ey0 - 1)}"/>`
      + `<text x="${n((x0 + x1) / 2)}" y="${n(y - 1.2)}">${label}</text></g>`;
    const dimV = (y0, y1, x, label) => `<g class="dim"><line x1="${x}" y1="${y0}" x2="${x}" y2="${y1}"/><line x1="${n(x - 1.5)}" y1="${y0}" x2="${n(x + 1.5)}" y2="${y0}"/><line x1="${n(x - 1.5)}" y1="${y1}" x2="${n(x + 1.5)}" y2="${y1}"/>`
      + `<line class="ext" x1="${n(x + 1.5)}" y1="${y0}" x2="${n(ex0 - 1)}" y2="${y0}"/><line class="ext" x1="${n(x + 1.5)}" y1="${y1}" x2="${n(ex0 - 1)}" y2="${y1}"/>`
      + `<text transform="translate(${n(x - 1.2)} ${n((y0 + y1) / 2)}) rotate(-90)">${label}</text></g>`;
    out.push(dimH(ex0, ex1, n(Math.min(ey0, Y(e[1])) - 9), `${f2((wb[2] - wb[0]) / ppm)} m`));
    out.push(dimV(ey0, ey1, n(Math.min(ex0, X(e[0])) - 9), `${f2((wb[3] - wb[1]) / ppm)} m`));

    // Dimension chains: corners and the edges of doors and windows along each side, inside the overall dimensions.
    if (chains) {
      const ch = dimensionChains(lv.walls, lv.openings);
      const chain = (vals, at, face, horiz) => {
        const m = vals.map((v) => (horiz ? X(v) : Y(v)));
        const g = ['<g class="dim chain">'];
        const L = (a, b, c, d, cls = '') => g.push(`<line${cls} x1="${n(horiz ? a : b)}" y1="${n(horiz ? b : a)}" x2="${n(horiz ? c : d)}" y2="${n(horiz ? d : c)}"/>`);
        L(m[0], at, m[m.length - 1], at);
        const toward = Math.sign(face - at);
        for (const v of m) {
          L(v - 0.8, at + 0.8, v + 0.8, at - 0.8); // a slash tick
          L(v, at - toward * 0.8, v, face - toward * 1, ' class="ext"');
        }
        for (let j = 1; j < m.length; j++) {
          const len = Math.abs(m[j] - m[j - 1]), txt = f2(Math.abs(vals[j] - vals[j - 1]) / ppm);
          if (len < txt.length * 1.25 + 0.6) continue; // too short to label
          const c = (m[j] + m[j - 1]) / 2;
          g.push(horiz ? `<text x="${n(c)}" y="${n(at - 0.9)}">${txt}</text>` : `<text transform="translate(${n(at - 0.9)} ${n(c)}) rotate(-90)">${txt}</text>`);
        }
        g.push('</g>');
        out.push(g.join(''));
      };
      if (ch.top.length) chain(ch.top, Math.min(ey0, Y(e[1])) - 4.5, ey0, true);
      if (ch.bottom.length) chain(ch.bottom, Math.max(ey1, Y(e[3])) + 6, ey1, true);
      if (ch.left.length) chain(ch.left, Math.min(ex0, X(e[0])) - 4.5, ex0, false);
      if (ch.right.length) chain(ch.right, Math.max(ex1, X(e[2])) + 6, ex1, false);
    }

    // Rooms: name and area.
    let total = 0;
    for (const r of lv.rooms || []) {
      const a = r.areaPx / (ppm * ppm);
      total += a;
      const name = lv.roomNames?.[r.id];
      const x = X(r.label[0]), y = Y(r.label[1]);
      if (name) out.push(`<text class="rname" x="${x}" y="${n(y - 0.6)}">${esc(name)}</text><text class="rarea" x="${x}" y="${n(y + 3.2)}">${a.toFixed(1)} m²</text>`);
      else out.push(`<text class="rarea" x="${x}" y="${n(y + 1)}">${a.toFixed(1)} m²</text>`);
    }

    // Notes and dimension lines (also when furniture is left out).
    for (const it of lv.items || []) {
      if (it.type === 'spot' && Number.isFinite(it.level)) {
        // A spot height: a cross in a circle, its level above.
        const x = X(it.x), y = Y(it.y), r = n(0.1 * ppm * k), a = n(0.2 * ppm * k);
        out.push(`<g class="spot"><circle cx="${x}" cy="${y}" r="${r}"/><path d="M${n(x - a)} ${y}H${n(x + a)}M${x} ${n(y - a)}V${n(y + a)}"/>`
          + `<text x="${x}" y="${n(y - 0.17 * ppm * k)}" font-size="${n(SPOT_LABEL * ppm * k)}">${levelText(it.level)}</text></g>`);
      } else if (it.type === 'note' && it.text) {
        const r = (((it.rot || 0) % 360) + 360) % 360, a = r > 90 && r <= 270 ? r - 180 : r;
        out.push(`<text class="note" transform="translate(${X(it.x)} ${Y(it.y)}) rotate(${a})" y="${n((it.d / 1.3) * k * 0.35)}" font-size="${n((it.d / 1.3) * k)}">${esc(it.text)}</text>`);
      } else if (it.type === 'dim') {
        const [a, b] = pathPoints(it);
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 1e-6) continue;
        const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
        let ang = (Math.atan2(uy, ux) * 180) / Math.PI;
        if (ang > 90) ang -= 180; else if (ang <= -90) ang += 180;
        const tk = ([x, y]) => `<line x1="${n(X(x) - (ux - uy) * 0.8)}" y1="${n(Y(y) - (uy + ux) * 0.8)}" x2="${n(X(x) + (ux - uy) * 0.8)}" y2="${n(Y(y) + (uy + ux) * 0.8)}"/>`;
        out.push(`<g class="dim"><line x1="${X(a[0])}" y1="${Y(a[1])}" x2="${X(b[0])}" y2="${Y(b[1])}"/>${tk(a)}${tk(b)}`
          + `<text transform="translate(${n(X((a[0] + b[0]) / 2))} ${n(Y((a[1] + b[1]) / 2))}) rotate(${n(ang)})" y="-0.9">${f2(L / ppm)}</text></g>`);
      }
    }

    // Title block and scale bar.
    const tbY = H - MARGIN - TITLE_H + 4, tbH = TITLE_H - 4;
    const barM = [1, 2, 5, 10, 20, 50].find((m) => (m * 1000) / lay.scale >= 40) || 50;
    const barMM = (barM * 1000) / lay.scale;
    const seg = barM <= 2 ? barM * 2 : 5;
    const bx = MARGIN + 4, by = tbY + tbH - 7;
    const bar = [];
    for (let s = 0; s < seg; s++) bar.push(`<rect x="${n(bx + (barMM * s) / seg)}" y="${by}" width="${n(barMM / seg)}" height="1.6" class="${s % 2 ? 'b0' : 'b1'}"/>`);
    bar.push(`<text class="small" x="${bx}" y="${n(by - 1.2)}">0</text><text class="small" x="${n(bx + barMM)}" y="${n(by - 1.2)}">${barM} m</text>`);
    const tb = `<g class="tb">
      <rect class="frame" x="${MARGIN}" y="${tbY}" width="${W - 2 * MARGIN}" height="${tbH}"/>
      <line class="frame" x1="${W - MARGIN - 120}" y1="${tbY}" x2="${W - MARGIN - 120}" y2="${tbY + tbH}"/>
      ${bar.join('')}
      <text class="small" x="${bx}" y="${tbY + 6}">Scale bar</text>
      <text class="ttl" x="${W - MARGIN - 116}" y="${tbY + 8}">${esc(title)}</text>
      <text class="sub" x="${W - MARGIN - 116}" y="${tbY + 14}">${esc(lv.name || 'Floor plan')}${total ? ` · ${total.toFixed(1)} m² floor area` : ''}</text>
      <text class="sub" x="${W - MARGIN - 116}" y="${tbY + 20}">Scale 1:${lay.scale} on ${lay.paper} · ${dateStr}${floors.length > 1 ? ` · sheet ${i + 1} of ${floors.length}` : ''}</text>
      <text class="small" x="${W - MARGIN - 4}" y="${tbY + tbH - 2}" text-anchor="end">Measurements in metres · Plan3D</text>
    </g>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">${out.join('')}${tb}</svg>`;
  }).filter(Boolean);

  const css = `
    @page { size: ${lay.paper} landscape; margin: 0; }
    html, body { margin: 0; padding: 0; background: #fff; }
    .page { width: ${W}mm; height: ${H}mm; overflow: hidden; page-break-after: always; break-after: page; }
    .page:last-child { page-break-after: auto; break-after: auto; }
    svg { display: block; font-family: "Segoe UI", system-ui, sans-serif; }
    .wall { fill: #444; stroke: #222; stroke-width: 0.12; }
    .wall.exterior { fill: #222; }
    .window { fill: #fff; stroke: #222; stroke-width: 0.18; }
    .glass { stroke: #222; stroke-width: 0.18; }
    .leaf { stroke: #222; stroke-width: 0.3; }
    .swing { fill: none; stroke: #555; stroke-width: 0.15; stroke-dasharray: 0.8 0.6; }
    .furn rect, .furn line { fill: none; stroke: #8a8f98; stroke-width: 0.15; }
    .furn rect.solid, .furn circle.solid, .furn ellipse.solid { fill: #3b3d42; stroke: #2b2f36; }
    .furn ellipse, .furn polygon { fill: none; stroke: #8a8f98; stroke-width: 0.15; }
    .furn .path { fill-opacity: 0.35; stroke: #8a8f98; stroke-width: 0.15; }
    .furn .kerb { fill: none; stroke: #8a8f98; stroke-width: 0.15; }
    .furn .centre { fill: none; stroke: #6b7079; stroke-width: 0.2; }
    .furn .plant { fill: rgba(90, 150, 60, 0.18); stroke: #5f8a4a; }
    .void { fill: none; stroke: #8a8f98; stroke-width: 0.2; stroke-dasharray: 1 0.7; }
    .rail { stroke: #2b2f36; stroke-width: 0.45; stroke-linecap: square; }
    .furn .arrow { fill: none; stroke: #6b7079; stroke-width: 0.2; }
    .fname { fill: #8a8f98; text-anchor: middle; }
    .len { font-size: 2.2px; fill: #333; text-anchor: middle; }
    .dim line { stroke: #333; stroke-width: 0.15; }
    .dim line.ext { stroke: #888; stroke-width: 0.1; }
    .dim.chain text { font-size: 2.2px; font-weight: 400; }
    .note { fill: #111; text-anchor: middle; font-weight: 600; }
    .contour path { fill: none; stroke: #9a7b4f; stroke-width: 0.12; }
    .contour path.major { stroke-width: 0.25; }
    .spot circle, .spot path { fill: none; stroke: #5a3d16; stroke-width: 0.2; }
    .spot text { fill: #5a3d16; text-anchor: middle; font-weight: 600; }
    .dim text { font-size: 2.8px; fill: #111; text-anchor: middle; font-weight: 600; }
    .rname { font-size: 3.2px; font-weight: 700; fill: #111; text-anchor: middle; }
    .rarea { font-size: 2.6px; fill: #333; text-anchor: middle; }
    .tb .frame { fill: none; stroke: #222; stroke-width: 0.3; }
    .tb .ttl { font-size: 5px; font-weight: 700; fill: #111; }
    .tb .sub { font-size: 3.2px; fill: #222; }
    .tb .small { font-size: 2.4px; fill: #444; }
    .tb .b1 { fill: #222; } .tb .b0 { fill: #fff; stroke: #222; stroke-width: 0.15; }
  `;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${pages.map((p) => `<div class="page">${p}</div>`).join('')}</body></html>`;
  return { html, pages: pages.length, ...lay };
}
