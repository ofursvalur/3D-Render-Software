// Room schedules and area reports from the building model (bim.js): the rooms on each floor, areas per floor,
// a door and window schedule and wall quantities. Shown in the app, printed to PDF or saved for Excel.

import { writeXlsx } from './xlsx.js';

const ringArea = (r) => Math.abs(r.reduce((s, [x, y], i) => { const [x2, y2] = r[(i + 1) % r.length]; return s + x * y2 - x2 * y; }, 0) / 2);
const r2 = (v) => Math.round(v * 100) / 100;

/**
 * Everything the reports show, in metres:
 * { floors: [{ floor, elevation, wallHeight, rooms, net, gross, volume }], rooms: [{ floor, number, name, area, perimeter, height, volume, floorFinish, wallFinish }],
 *   openings: [{ mark, kind, name, width, height, sill, count, floors }], walls: [{ floor, extLength, extArea, openArea, intLength }], totals }
 */
export function buildSchedules(model) {
  const floors = [], rooms = [], walls = [];
  const op = new Map();
  for (const s of model.storeys) {
    const spaces = [...s.spaces].sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
    for (const sp of spaces) {
      rooms.push({ floor: s.name, number: sp.number, name: sp.name, area: r2(sp.area), perimeter: r2(sp.perimeter), height: r2(sp.height), volume: r2(sp.area * sp.height), floorFinish: sp.floor || '', wallFinish: sp.wall || '' });
    }
    const net = spaces.reduce((t, sp) => t + sp.area, 0);
    const gross = (s.slab?.polygons || []).reduce((t, p) => t + ringArea(p.outer) - p.holes.reduce((h, r) => h + ringArea(r), 0), 0)
      - (s.slab?.voids || []).reduce((t, v) => t + ringArea(v), 0);
    floors.push({ floor: s.name, elevation: r2(s.elevation), wallHeight: r2(s.wallHeight), rooms: spaces.length, net: r2(net), gross: r2(gross), volume: r2(spaces.reduce((t, sp) => t + sp.area * sp.height, 0)) });

    let extLength = 0, extArea = 0, openArea = 0, intLength = 0;
    for (const w of s.walls) {
      if (w.external) { extLength += w.length; extArea += w.length * w.height; } else intLength += w.length;
      for (const o of w.openings) {
        const h = o.z1 - o.z0;
        if (w.external) openArea += o.width * h;
        const key = `${o.kind}|${o.name}|${o.width.toFixed(2)}|${h.toFixed(2)}|${o.kind === 'window' ? o.z0.toFixed(2) : ''}`;
        const e = op.get(key) || { kind: o.kind, name: o.name, width: r2(o.width), height: r2(h), sill: o.kind === 'window' ? r2(o.z0) : null, count: 0, floors: new Map() };
        e.count++;
        e.floors.set(s.name, (e.floors.get(s.name) || 0) + 1);
        op.set(key, e);
      }
    }
    walls.push({ floor: s.name, extLength: r2(extLength), extArea: r2(extArea), openArea: r2(openArea), netArea: r2(extArea - openArea), intLength: r2(intLength) });
  }
  // Marks: D1, D2 … for doors, W1 … for windows, from the narrowest up.
  const openings = [...op.values()].sort((a, b) => (a.kind === b.kind ? a.width - b.width || a.height - b.height || a.name.localeCompare(b.name) : a.kind === 'door' ? -1 : 1));
  let nd = 0, nw = 0;
  for (const o of openings) {
    o.mark = o.kind === 'door' ? `D${++nd}` : `W${++nw}`;
    o.floors = [...o.floors].map(([f, c]) => (model.storeys.length > 1 ? `${f} ${c}` : `${c}`)).join(', ');
  }
  const sum = (arr, k) => r2(arr.reduce((t, x) => t + x[k], 0));
  const totals = {
    net: sum(floors, 'net'), gross: sum(floors, 'gross'), volume: sum(floors, 'volume'), rooms: rooms.length,
    doors: openings.filter((o) => o.kind === 'door').reduce((t, o) => t + o.count, 0),
    windows: openings.filter((o) => o.kind === 'window').reduce((t, o) => t + o.count, 0),
    extLength: sum(walls, 'extLength'), extArea: sum(walls, 'extArea'), openArea: sum(walls, 'openArea'), netArea: sum(walls, 'netArea'), intLength: sum(walls, 'intLength'),
  };
  return { name: model.name, floors, rooms, openings, walls, totals };
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const f1 = (v) => (v == null ? '' : v.toFixed(1));
const f2 = (v) => (v == null ? '' : v.toFixed(2));

/** The report as an HTML document for printing (A4 portrait). */
export function scheduleHtml(sc, { title = sc.name, date = new Date(), estimated = false } = {}) {
  const multi = sc.floors.length > 1;
  const table = (head, rows, foot = []) => `<table><thead><tr>${head.map(([t, num]) => `<th${num ? ' class="n"' : ''}>${t}</th>`).join('')}</tr></thead><tbody>${
    rows.map((r) => `<tr>${r.map((c, i) => `<td${head[i][1] ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody>${
    foot.length ? `<tfoot>${foot.map((r) => `<tr>${r.map((c, i) => `<td${head[i][1] ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tfoot>` : ''}</table>`;

  const parts = [];
  parts.push(`<h1>${esc(title)}</h1><p class="sub">Room schedule and area report · ${date.toISOString().slice(0, 10)}${estimated ? ' · <b>the scale has not been measured: sizes are estimates</b>' : ''}</p>`);
  parts.push('<h2>Areas</h2>');
  parts.push(table(
    [['Floor'], ['Floor level (m)', 1], ['Wall height (m)', 1], ['Rooms', 1], ['Net floor area (m²)', 1], ['Gross floor area (m²)', 1], ['Room volume (m³)', 1]],
    sc.floors.map((f) => [esc(f.floor), f2(f.elevation), f2(f.wallHeight), f.rooms, f1(f.net), f1(f.gross), f1(f.volume)]),
    multi ? [['Total', '', '', sc.totals.rooms, f1(sc.totals.net), f1(sc.totals.gross), f1(sc.totals.volume)]] : [],
  ));
  parts.push('<p class="note">Net floor area: the rooms, inside the walls. Gross floor area: inside the outer face of the outside walls, less stair openings.</p>');

  parts.push('<h2>Rooms</h2>');
  for (const f of sc.floors) {
    const rs = sc.rooms.filter((r) => r.floor === f.floor);
    if (!rs.length) continue;
    if (multi) parts.push(`<h3>${esc(f.floor)}</h3>`);
    parts.push(table(
      [['No.'], ['Room'], ['Area (m²)', 1], ['Perimeter (m)', 1], ['Height (m)', 1], ['Volume (m³)', 1], ['Floor'], ['Walls']],
      rs.map((r) => [esc(r.number), esc(r.name), f1(r.area), f2(r.perimeter), f2(r.height), f1(r.volume), esc(r.floorFinish), esc(r.wallFinish)]),
      [['', `${rs.length} ${rs.length === 1 ? 'room' : 'rooms'}`, f1(rs.reduce((t, r) => t + r.area, 0)), '', '', f1(rs.reduce((t, r) => t + r.volume, 0)), '', '']],
    ));
  }

  if (sc.openings.length) {
    parts.push('<h2>Doors and windows</h2>');
    parts.push(table(
      [['Mark'], ['Type'], ['Width (m)', 1], ['Height (m)', 1], ['Sill (m)', 1], ['Number', 1], multi ? ['Per floor'] : ['']],
      sc.openings.map((o) => [o.mark, esc(o.name), f2(o.width), f2(o.height), o.sill == null ? '' : f2(o.sill), o.count, multi ? esc(o.floors) : '']),
      [['', `${sc.totals.doors} doors, ${sc.totals.windows} windows`, '', '', '', sc.totals.doors + sc.totals.windows, '']],
    ));
  }

  parts.push('<div class="keep"><h2>Walls</h2>');
  parts.push(table(
    [['Floor'], ['Outside walls (m)', 1], ['Facade area (m²)', 1], ['Openings (m²)', 1], ['Net facade (m²)', 1], ['Inside walls (m)', 1]],
    sc.walls.map((w) => [esc(w.floor), f2(w.extLength), f1(w.extArea), f1(w.openArea), f1(w.netArea), f2(w.intLength)]),
    multi ? [['Total', f2(sc.totals.extLength), f1(sc.totals.extArea), f1(sc.totals.openArea), f1(sc.totals.netArea), f2(sc.totals.intLength)]] : [],
  ));
  parts.push('<p class="note">Wall lengths along the centre line, outside walls to their outer corners. Facade area: outside wall length × wall height of the floor.</p></div>');

  const css = `
    @page { size: A4 portrait; margin: 14mm 14mm 16mm; }
    body { font-family: "Segoe UI", system-ui, sans-serif; color: #111; font-size: 9.5pt; margin: 0; }
    h1 { font-size: 17pt; margin: 0 0 1mm; }
    h2 { font-size: 12pt; margin: 7mm 0 2mm; border-bottom: 0.4mm solid #222; padding-bottom: 1mm; }
    h2, h3 { break-after: avoid; page-break-after: avoid; }
    .keep { break-inside: avoid; page-break-inside: avoid; }
    h3 { font-size: 10pt; margin: 4mm 0 1.5mm; }
    .sub { color: #444; margin: 0 0 2mm; }
    .note { color: #555; font-size: 8pt; margin: 1.5mm 0 0; }
    table { width: 100%; border-collapse: collapse; page-break-inside: auto; }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
    th { text-align: left; font-weight: 600; border-bottom: 0.3mm solid #222; padding: 1.2mm 1.5mm; font-size: 8.5pt; }
    td { padding: 1mm 1.5mm; border-bottom: 0.15mm solid #ddd; }
    .n { text-align: right; font-variant-numeric: tabular-nums; }
    @media screen { body { padding: 6mm 8mm; } }
    tfoot td { font-weight: 700; border-top: 0.3mm solid #222; border-bottom: none; }
  `;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${parts.join('')}</body></html>`;
}

/** The report as an Excel workbook (bytes of an .xlsx file). */
export function scheduleXlsx(sc) {
  return writeXlsx([
    {
      name: 'Areas',
      columns: [{ title: 'Floor', width: 18 }, { title: 'Floor level (m)', decimals: 2 }, { title: 'Wall height (m)', decimals: 2 }, { title: 'Rooms' },
        { title: 'Net floor area (m²)', decimals: 1, width: 20 }, { title: 'Gross floor area (m²)', decimals: 1, width: 22 }, { title: 'Room volume (m³)', decimals: 1, width: 18 }],
      rows: sc.floors.map((f) => [f.floor, f.elevation, f.wallHeight, f.rooms, f.net, f.gross, f.volume]),
      totals: [['Total', null, null, sc.totals.rooms, sc.totals.net, sc.totals.gross, sc.totals.volume]],
    },
    {
      name: 'Rooms',
      columns: [{ title: 'Floor', width: 18 }, { title: 'No.', width: 8 }, { title: 'Room', width: 24 }, { title: 'Area (m²)', decimals: 1 }, { title: 'Perimeter (m)', decimals: 2, width: 14 },
        { title: 'Height (m)', decimals: 2 }, { title: 'Volume (m³)', decimals: 1, width: 13 }, { title: 'Floor', width: 18 }, { title: 'Walls', width: 18 }],
      rows: sc.rooms.map((r) => [r.floor, r.number, r.name, r.area, r.perimeter, r.height, r.volume, r.floorFinish, r.wallFinish]),
      totals: [['Total', null, `${sc.rooms.length} rooms`, sc.totals.net, null, null, sc.totals.volume]],
    },
    {
      name: 'Doors and windows',
      columns: [{ title: 'Mark', width: 8 }, { title: 'Type', width: 22 }, { title: 'Width (m)', decimals: 2 }, { title: 'Height (m)', decimals: 2 }, { title: 'Sill (m)', decimals: 2 }, { title: 'Number' }, { title: 'Per floor', width: 30 }],
      rows: sc.openings.map((o) => [o.mark, o.name, o.width, o.height, o.sill, o.count, o.floors]),
      totals: [['Total', `${sc.totals.doors} doors, ${sc.totals.windows} windows`, null, null, null, sc.totals.doors + sc.totals.windows]],
    },
    {
      name: 'Walls',
      columns: [{ title: 'Floor', width: 18 }, { title: 'Outside walls (m)', decimals: 2, width: 17 }, { title: 'Facade area (m²)', decimals: 1, width: 17 }, { title: 'Openings (m²)', decimals: 1, width: 14 },
        { title: 'Net facade (m²)', decimals: 1, width: 16 }, { title: 'Inside walls (m)', decimals: 2, width: 16 }],
      rows: sc.walls.map((w) => [w.floor, w.extLength, w.extArea, w.openArea, w.netArea, w.intLength]),
      totals: [['Total', sc.totals.extLength, sc.totals.extArea, sc.totals.openArea, sc.totals.netArea, sc.totals.intLength]],
    },
  ]);
}

