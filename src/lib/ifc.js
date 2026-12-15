// IFC4 export: the building model from bim.js written as an IFC (STEP) file, readable by Revit, ArchiCAD,
// BricsCAD, Solibri, BIMcollab, the free IFC viewers and others. No library needed: IFC is plain text.

const APP = 'Plan3D';
const VERSION = '1.0.0';

// ------------------------------------------------------------------ STEP basics

/** A STEP string: quotes doubled, backslashes doubled, anything outside plain ASCII as \X2\…\X0\. */
export function stepString(s) {
  if (s == null) return '$';
  let out = '', wide = '';
  const flush = () => { if (wide) { out += `\\X2\\${wide}\\X0\\`; wide = ''; } };
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (c >= 32 && c < 127) {
      flush();
      out += ch === "'" ? "''" : ch === '\\' ? '\\\\' : ch;
    } else if (c >= 32) {
      for (let i = 0; i < ch.length; i++) wide += ch.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
    }
  }
  flush();
  return `'${out}'`;
}

/** A STEP real: always with a decimal point, no exponent for ordinary sizes. */
export function stepReal(v) {
  let r = Math.round(v * 1e6) / 1e6;
  if (Object.is(r, -0) || Math.abs(r) < 1e-9) r = 0;
  const s = String(r);
  if (/e/i.test(s)) return r.toExponential().replace('e', 'E').replace(/^(-?\d+)E/, '$1.E');
  return s.includes('.') ? s : `${s}.`;
}

const IFC64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

/** A 22-character IFC GlobalId made from a text key, so the same element gets the same id in every export. */
export function ifcGuid(key) {
  // cyrb128: four 32-bit hashes of the key.
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0, k; i < key.length; i++) {
    k = key.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  const words = [(h1 ^ h2 ^ h3 ^ h4) >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0];
  const bytes = [];
  for (const w of words) bytes.push((w >>> 24) & 255, (w >>> 16) & 255, (w >>> 8) & 255, w & 255);
  const enc = (v, n) => { let s = ''; for (let i = 0; i < n; i++) { s = IFC64[v % 64] + s; v = Math.floor(v / 64); } return s; };
  let out = enc(bytes[0], 2);
  for (let i = 1; i < 16; i += 3) out += enc(bytes[i] * 65536 + bytes[i + 1] * 256 + bytes[i + 2], 4);
  return out;
}

// ------------------------------------------------------------------ writer

/**
 * Write the model as IFC4. Returns the file's text.
 * opts: { fileName, projectKey (keeps ids stable between exports), now (Date) }
 */
export function writeIfc(model, opts = {}) {
  const lines = [];
  let n = 0;
  const add = (s) => { lines.push(`#${++n}=${s};`); return `#${n}`; };
  const R = stepReal, Q = stepString;
  const list = (a) => `(${a.join(',')})`;
  const key = opts.projectKey || model.name || 'plan3d';
  const gid = (k) => Q(ifcGuid(`${key}/${k}`));
  const now = opts.now || new Date();

  // Owner, units, contexts.
  const person = add(`IFCPERSON($,${Q('User')},$,$,$,$,$,$)`);
  const org = add(`IFCORGANIZATION($,${Q(APP)},$,$,$)`);
  const po = add(`IFCPERSONANDORGANIZATION(${person},${org},$)`);
  const app = add(`IFCAPPLICATION(${org},${Q(VERSION)},${Q(APP)},${Q(APP)})`);
  const oh = add(`IFCOWNERHISTORY(${po},${app},$,.ADDED.,$,$,$,${Math.floor(now.getTime() / 1000)})`);
  const pt = (x, y, z) => add(z === undefined ? `IFCCARTESIANPOINT((${R(x)},${R(y)}))` : `IFCCARTESIANPOINT((${R(x)},${R(y)},${R(z)}))`);
  const dir = (x, y, z) => add(z === undefined ? `IFCDIRECTION((${R(x)},${R(y)}))` : `IFCDIRECTION((${R(x)},${R(y)},${R(z)}))`);
  const origin = pt(0, 0, 0);
  const dz = dir(0, 0, 1), dx = dir(1, 0, 0);
  const ax3 = (p, z = dz, x = dx) => add(`IFCAXIS2PLACEMENT3D(${p},${z},${x})`);
  const wcs = ax3(origin);
  const ctx = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${wcs},${dir(0, 1)})`);
  const body = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`);
  const axisCtx = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Axis','Model',*,*,*,*,${ctx},$,.GRAPH_VIEW.,$)`);
  const units = add(`IFCUNITASSIGNMENT((${[
    add('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)'),
    add('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)'),
    add('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)'),
    add('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)'),
  ].join(',')}))`);

  // Placement and shape helpers.
  const place = (rel, [x, y, z], d = null) => add(`IFCLOCALPLACEMENT(${rel || '$'},${ax3(pt(x, y, z), dz, d ? dir(d[0], d[1], 0) : dx)})`);
  const ring2 = (r) => { const ps = r.map(([x, y]) => pt(x, y)); return add(`IFCPOLYLINE((${[...ps, ps[0]].join(',')}))`); };
  const rect = (cx, cy, w, d) => add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${add(`IFCAXIS2PLACEMENT2D(${pt(cx, cy)},$)`)},${R(w)},${R(d)})`);
  const poly = (outer, holes = []) => (holes.length
    ? add(`IFCARBITRARYPROFILEDEFWITHVOIDS(.AREA.,$,${ring2(outer)},${list(holes.map(ring2))})`)
    : add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${ring2(outer)})`));
  const extrude = (profile, depth, z0 = 0, position = null) => add(`IFCEXTRUDEDAREASOLID(${profile},${position || ax3(pt(0, 0, z0))},${dz},${R(depth)})`);
  const styles = new Map();
  const style = (name, [r, g, b], transparency = 0) => {
    if (!styles.has(name)) {
      const col = add(`IFCCOLOURRGB($,${R(r)},${R(g)},${R(b)})`);
      const rend = add(`IFCSURFACESTYLERENDERING(${col},${R(transparency)},$,$,$,$,$,$,.NOTDEFINED.)`);
      styles.set(name, add(`IFCSURFACESTYLE(${Q(name)},.BOTH.,(${rend}))`));
    }
    return styles.get(name);
  };
  const shape = (solids, st, extra = []) => {
    for (const s of solids) if (st) add(`IFCSTYLEDITEM(${s},(${st}),$)`);
    const reps = [...extra, add(`IFCSHAPEREPRESENTATION(${body},'Body','SweptSolid',${list(solids)})`)];
    return add(`IFCPRODUCTDEFINITIONSHAPE($,$,${list(reps)})`);
  };
  /** A flat polygon in 3D (planar points), thickened by t along its normal (turned to `up` when given). */
  const planar = (pts, t, toward = null) => {
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1, z1] = pts[i], [x2, y2, z2] = pts[(i + 1) % pts.length];
      nx += (y1 - y2) * (z1 + z2); ny += (z1 - z2) * (x1 + x2); nz += (x1 - x2) * (y1 + y2);
    }
    const nl = Math.hypot(nx, ny, nz) || 1;
    let nrm = [nx / nl, ny / nl, nz / nl];
    if (toward && nrm[0] * toward[0] + nrm[1] * toward[1] + nrm[2] * toward[2] < 0) nrm = nrm.map((v) => -v);
    const p0 = pts[0];
    let xd = [pts[1][0] - p0[0], pts[1][1] - p0[1], pts[1][2] - p0[2]];
    const xl = Math.hypot(...xd) || 1;
    xd = xd.map((v) => v / xl);
    const yd = [nrm[1] * xd[2] - nrm[2] * xd[1], nrm[2] * xd[0] - nrm[0] * xd[2], nrm[0] * xd[1] - nrm[1] * xd[0]];
    const loc = pts.map((p) => { const v = [p[0] - p0[0], p[1] - p0[1], p[2] - p0[2]]; return [v[0] * xd[0] + v[1] * xd[1] + v[2] * xd[2], v[0] * yd[0] + v[1] * yd[1] + v[2] * yd[2]]; });
    const pos = ax3(pt(...p0), dir(...nrm), dir(...xd));
    return extrude(poly(loc), t, 0, pos);
  };

  // Properties and quantities.
  const rels = [];
  const val = (v) => (typeof v === 'boolean' ? `IFCBOOLEAN(${v ? '.T.' : '.F.'})` : typeof v === 'number' ? `IFCREAL(${R(v)})` : `IFCLABEL(${Q(v)})`);
  const pset = (k, objs, name, props) => {
    const ps = Object.entries(props).filter(([, v]) => v != null && v !== '').map(([p, v]) => add(`IFCPROPERTYSINGLEVALUE(${Q(p)},$,${val(v)},$)`));
    if (!ps.length) return;
    const set = add(`IFCPROPERTYSET(${gid(`${k}/${name}`)},${oh},${Q(name)},$,${list(ps)})`);
    rels.push(`IFCRELDEFINESBYPROPERTIES(${gid(`${k}/${name}/rel`)},${oh},$,$,${list(objs)},${set})`);
  };
  const qto = (k, obj, name, q) => {
    const qs = Object.entries(q).filter(([, v]) => v != null).map(([p, [kind, v]]) => add(kind === 'area'
      ? `IFCQUANTITYAREA(${Q(p)},$,$,${R(v)},$)` : kind === 'volume' ? `IFCQUANTITYVOLUME(${Q(p)},$,$,${R(v)},$)` : `IFCQUANTITYLENGTH(${Q(p)},$,$,${R(v)},$)`));
    const set = add(`IFCELEMENTQUANTITY(${gid(`${k}/${name}`)},${oh},${Q(name)},$,$,${list(qs)})`);
    rels.push(`IFCRELDEFINESBYPROPERTIES(${gid(`${k}/${name}/rel`)},${oh},$,$,(${obj}),${set})`);
  };
  const materials = new Map();
  const material = (name, obj) => {
    if (!materials.has(name)) materials.set(name, { mat: add(`IFCMATERIAL(${Q(name)},$,$)`), objs: [] });
    materials.get(name).objs.push(obj);
  };

  // Spatial structure.
  const project = add(`IFCPROJECT(${gid('project')},${oh},${Q(model.name)},$,$,$,$,(${ctx}),${units})`);
  const sitePl = place(null, [0, 0, 0]);
  const site = add(`IFCSITE(${gid('site')},${oh},'Site',$,$,${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`);
  const bldPl = place(sitePl, [0, 0, 0]);
  const siteContained = [];
  const building = add(`IFCBUILDING(${gid('building')},${oh},${Q(model.name)},$,$,${bldPl},$,$,.ELEMENT.,$,$,$)`);
  rels.push(`IFCRELAGGREGATES(${gid('rel/project')},${oh},$,$,${project},(${site}))`);
  rels.push(`IFCRELAGGREGATES(${gid('rel/site')},${oh},$,$,${site},(${building}))`);

  const C = {
    exterior: style('Exterior wall', [0.886, 0.839, 0.765]),
    interior: style('Interior wall', [0.953, 0.937, 0.906]),
    slab: style('Floor slab', [0.66, 0.66, 0.64]),
    door: style('Door', [0.55, 0.4, 0.28]),
    glass: style('Glass', [0.62, 0.78, 0.9], 0.6),
    space: style('Space', [0.45, 0.65, 0.85], 0.85),
    furniture: style('Furniture', [0.7, 0.6, 0.5]),
    sanitary: style('Sanitary', [0.96, 0.96, 0.97]),
    stair: style('Stairs', [0.61, 0.52, 0.41]),
    roof: style('Roof', [0.6, 0.29, 0.21]),
    column: style('Dark metal', [0.2, 0.21, 0.23]),
    flatRoof: style('Flat roof', [0.43, 0.45, 0.48]),
    plant: style('Planting', [0.31, 0.48, 0.23]),
  };

  const storeyEnts = [];
  for (const st of model.storeys) {
    const spl = place(bldPl, [0, 0, st.elevation]);
    const storey = add(`IFCBUILDINGSTOREY(${gid(`storey/${st.id}`)},${oh},${Q(st.name)},$,$,${spl},$,$,.ELEMENT.,${R(st.elevation)})`);
    storeyEnts.push(storey);
    const contained = [];

    // Walls, with their doors and windows.
    for (const w of st.walls) {
      const u = [(w.b[0] - w.a[0]) / w.length, (w.b[1] - w.a[1]) / w.length];
      const wpl = place(spl, [w.a[0], w.a[1], 0], u);
      const axis = add(`IFCSHAPEREPRESENTATION(${axisCtx},'Axis','Curve2D',(${add(`IFCPOLYLINE((${pt(0, 0)},${pt(w.length, 0)}))`)}))`);
      const solid = extrude(rect(w.length / 2, 0, w.length, w.thickness), w.height);
      const name = w.external ? 'Exterior wall' : 'Interior wall';
      const wall = add(`IFCWALL(${gid(`wall/${st.id}/${w.id}`)},${oh},${Q(name)},$,$,${wpl},${shape([solid], w.external ? C.exterior : C.interior, [axis])},$,.STANDARD.)`);
      contained.push(wall);
      material(w.external && w.finish ? `Exterior wall, ${w.finish.toLowerCase()}` : name, wall);
      pset(`wall/${st.id}/${w.id}`, [wall], 'Pset_WallCommon', { IsExternal: w.external, Reference: name });
      qto(`wall/${st.id}/${w.id}`, wall, 'Qto_WallBaseQuantities', { Length: ['len', w.length], Width: ['len', w.thickness], Height: ['len', w.height] });
      for (const o of w.openings) {
        const h = o.z1 - o.z0;
        if (h <= 0.01 || o.width <= 0.01) continue;
        const k = `${o.kind}/${st.id}/${o.id}`;
        const opl = place(wpl, [o.at, 0, o.z0]);
        const void_ = add(`IFCOPENINGELEMENT(${gid(`${k}/void`)},${oh},'Opening',$,$,${opl},${shape([extrude(rect(0, 0, o.width, w.thickness + 0.1), h)], null)},$,.OPENING.)`);
        rels.push(`IFCRELVOIDSELEMENT(${gid(`${k}/voids`)},${oh},$,$,${wall},${void_})`);
        let fill;
        const oname = Q(o.name || (o.kind === 'door' ? 'Door' : 'Window'));
        if (o.kind === 'door' && o.style === 'open') {
          // A doorway: only the opening, nothing fills it.
          continue;
        } else if (o.kind === 'door') {
          // The door's own frame faces the way it opens (+y); seen that way, a hinge on the −x side is a left-hand door.
          const fpl = place(opl, [0, 0, 0], o.swingLeft ? [1, 0] : [-1, 0]);
          const hingeX = (o.hingeAtEnd ? 1 : -1) * (o.swingLeft ? 1 : -1);
          const op = o.style === 'double' ? 'DOUBLE_DOOR_SINGLE_SWING' : o.style === 'sliding' ? 'DOUBLE_DOOR_SLIDING'
            : hingeX < 0 ? 'SINGLE_SWING_LEFT' : 'SINGLE_SWING_RIGHT';
          fill = add(`IFCDOOR(${gid(k)},${oh},${oname},$,$,${fpl},${shape([extrude(rect(0, 0, o.width, 0.05), h)], C.door)},$,${R(h)},${R(o.width)},.DOOR.,.${op}.,$)`);
          pset(k, [fill], 'Pset_DoorCommon', { IsExternal: w.external });
          material(o.style === 'sliding' ? 'Glass' : 'Timber', fill);
        } else {
          const fpl = place(opl, [0, 0, 0]);
          const frame = extrude(rect(0, 0, o.width, 0.08), h);
          // Panels as drawn in 3D: one for a fixed window, otherwise about one per 0.9 m of width.
          const panels = o.style === 'fixed' || o.width <= 1.3 ? 'SINGLE_PANEL' : Math.round(o.width / 0.9) === 2 ? 'DOUBLE_PANEL_VERTICAL' : Math.round(o.width / 0.9) === 3 ? 'TRIPLE_PANEL_VERTICAL' : 'NOTDEFINED';
          fill = add(`IFCWINDOW(${gid(k)},${oh},${oname},$,$,${fpl},${shape([frame], C.glass)},$,${R(h)},${R(o.width)},.WINDOW.,.${panels}.,$)`);
          pset(k, [fill], 'Pset_WindowCommon', { IsExternal: w.external });
          material('Glass', fill);
        }
        rels.push(`IFCRELFILLSELEMENT(${gid(`${k}/fills`)},${oh},$,$,${void_},${fill})`);
        contained.push(fill);
      }
    }

    // Floor slab, with openings where stairs come up.
    if (st.slab) {
      const solids = st.slab.polygons.map((p) => extrude(poly(p.outer, p.holes), st.slab.thickness, -st.slab.thickness));
      const k = `slab/${st.id}`;
      const slab = add(`IFCSLAB(${gid(k)},${oh},${Q(`${st.name} floor`)},$,$,${place(spl, [0, 0, 0])},${shape(solids, C.slab)},$,${st.index === 0 ? '.BASESLAB.' : '.FLOOR.'})`);
      contained.push(slab);
      material('Concrete', slab);
      const area = st.slab.polygons.reduce((s, p) => s + Math.abs(area2(p.outer)) - p.holes.reduce((t, h) => t + Math.abs(area2(h)), 0), 0);
      qto(k, slab, 'Qto_SlabBaseQuantities', { Depth: ['len', st.slab.thickness], GrossArea: ['area', area] });
      st.slab.voids.forEach((v, i) => {
        const vpl = place(spl, [0, 0, 0]);
        const op = add(`IFCOPENINGELEMENT(${gid(`${k}/stairwell/${i}`)},${oh},'Stair opening',$,$,${vpl},${shape([extrude(poly(v), st.slab.thickness + 0.1, -st.slab.thickness - 0.05)], null)},$,.OPENING.)`);
        rels.push(`IFCRELVOIDSELEMENT(${gid(`${k}/stairwell/${i}/rel`)},${oh},$,$,${slab},${op})`);
      });
    }

    // Spaces (rooms).
    const spaceEnts = [];
    for (const sp of st.spaces) {
      const k = `space/${sp.id}`;
      const space = add(`IFCSPACE(${gid(k)},${oh},${Q(sp.number)},$,$,${place(spl, [0, 0, 0])},${shape([extrude(poly(sp.outer, sp.holes), sp.height)], C.space)},${Q(sp.name)},.ELEMENT.,.INTERNAL.,$)`);
      spaceEnts.push(space);
      qto(k, space, 'Qto_SpaceBaseQuantities', { NetFloorArea: ['area', sp.area], GrossPerimeter: ['len', sp.perimeter], Height: ['len', sp.height] });
      pset(k, [space], 'Pset_SpaceCoveringRequirements', { FloorCovering: sp.floor, WallCovering: sp.wall });
    }
    if (spaceEnts.length) rels.push(`IFCRELAGGREGATES(${gid(`rel/spaces/${st.id}`)},${oh},$,$,${storey},${list(spaceEnts)})`);

    // Furniture, fittings and stairs.
    for (const it of st.items) {
      const k = `item/${st.id}/${it.id}`;
      const ipl = place(it.site ? sitePl : spl, [it.x, it.y, 0], it.dir);
      let solid;
      const extra = [];
      if (it.kind === 'stairs' && it.stair) {
        // Each flight: its side view (the steps, and a sloping underside) extruded across its width.
        // Each landing: a block (closed stairs) or a 20 cm slab (open stairs).
        const parts = it.stair.flights.map((f) => {
          const k = f.rise / f.run, T = 0.15 * Math.sqrt(1 + k * k), treads = f.risers - 1;
          const prof = [[0, 0]];
          for (let i = 0; i < treads; i++) prof.push([i * f.run, (i + 1) * f.rise], [(i + 1) * f.run, (i + 1) * f.rise]);
          prof.push([f.length, f.risers * f.rise], [f.length, Math.max(0, (f.risers - 1) * f.rise - T)], [Math.min(f.length, T / k), 0]);
          const px = f.uy, py = -f.ux; // across the flight, so that across × up the flight = up
          return extrude(poly(prof), f.width, 0, ax3(pt(f.x - (px * f.width) / 2, f.y - (py * f.width) / 2, f.z0), dir(px, py, 0), dir(f.ux, f.uy, 0)));
        });
        for (const l of it.stair.landings) {
          const t = it.stair.style === 'open' ? Math.min(0.2, l.z) : l.z;
          parts.push(extrude(rect((l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2, l.x1 - l.x0, l.y1 - l.y0), t, l.z - t));
        }
        solid = parts[0];
        extra.push(...parts.slice(1));
      } else if (it.kind === 'tree' || it.kind === 'conifer' || it.kind === 'shrub') {
        // A crown (an octagon as wide as the item) on a trunk.
        const oct = (rx, ry) => poly(Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4 + Math.PI / 8) * rx, Math.sin((i * Math.PI) / 4 + Math.PI / 8) * ry]));
        const crown0 = it.kind === 'shrub' ? 0 : it.kind === 'conifer' ? it.h * 0.15 : it.h * 0.4;
        solid = extrude(oct(it.w / 2, it.d / 2), it.h - crown0, crown0);
        if (crown0 > 0) extra.push(extrude(rect(0, 0, Math.max(0.15, it.w * 0.07), Math.max(0.15, it.w * 0.07)), crown0 + 0.2));
      } else if (it.outline) solid = extrude(poly(it.outline), it.h); // your own model: its outline from above
      else solid = extrude(rect(0, 0, it.w, it.d), it.h, it.z0 || 0);
      const st_ = it.ifc === 'IfcGeographicElement' ? C.plant : it.ifc === 'IfcSanitaryTerminal' ? C.sanitary : it.ifc === 'IfcStair' ? C.stair : it.ifc === 'IfcColumn' ? C.column : it.ifc === 'IfcSlab' ? C.slab : C.furniture;
      const ent = it.ifc.toUpperCase();
      const objType = it.predefined === 'USERDEFINED' ? Q(it.name) : '$';
      const e = add(`${ent}(${gid(k)},${oh},${Q(it.name)},$,${objType},${ipl},${shape([solid, ...extra], st_)},$,.${it.predefined}.)`);
      (it.site ? siteContained : contained).push(e);
      if (it.finish) material(it.finish, e);
      if (it.ifc === 'IfcTransportElement') material('Steel', e);
      if (it.ifc === 'IfcSlab') material(it.kind === 'path' ? { paving: 'Concrete paving', gravel: 'Gravel', asphalt: 'Asphalt' }[it.surface] || 'Concrete paving' : it.kind === 'paving' ? 'Concrete paving' : it.kind === 'parking' ? 'Asphalt' : 'Concrete', e);
    }

    // Railings: a 1 m high panel along each run.
    for (const r of st.railings || []) {
      const L = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]);
      if (L < 0.05) continue;
      const rpl = place(spl, [r.a[0], r.a[1], 0], [(r.b[0] - r.a[0]) / L, (r.b[1] - r.a[1]) / L]);
      const e = add(`IFCRAILING(${gid(`railing/${st.id}/${r.id}`)},${oh},'Railing',$,$,${rpl},${shape([extrude(rect(L / 2, 0, L, 0.05), r.h)], C.column)},$,.GUARDRAIL.)`);
      contained.push(e);
      material('Steel', e);
    }

    // Roofs sit on the storey of the building's top floor (the first keeps the id it always had).
    (model.roofs || []).filter((r) => r.storey === st.index).forEach((r, ri) => {
      const k = ri ? `roof/${st.id}/${ri}` : `roof/${st.id}`;
      let solids, st2;
      if (r.kind === 'flat') {
        solids = r.boxes.map((b) => extrude(rect((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, b.x1 - b.x0, b.y1 - b.y0), b.t, b.z));
        st2 = C.flatRoof;
      } else {
        solids = r.tiles.map((f) => planar(f, r.t, [0, 0, 1]));
        st2 = C.roof;
      }
      // Fascia boards are part of the roof.
      for (const f of r.fascia || []) solids.push(planar(f.pts, f.t, f.n));
      const type = r.kind === 'flat' ? 'FLAT_ROOF' : r.kind === 'hip' ? 'HIP_ROOF' : r.kind === 'shed' ? 'SHED_ROOF' : 'GABLE_ROOF';
      const roof = add(`IFCROOF(${gid(k)},${oh},'Roof',$,$,${place(spl, [0, 0, 0])},${shape(solids, st2)},$,.${type}.)`);
      contained.push(roof);
      (r.gables || []).forEach((g, i) => {
        // Gable walls: thickened towards the middle of the building.
        const c = g.reduce((s, p) => [s[0] + p[0] / g.length, s[1] + p[1] / g.length], [0, 0]);
        // The middle of this roof (its building, not the whole floor: there may be a shed beside it).
        const tp = (r.tiles || []).flat();
        const mid = tp.reduce((s, p) => [s[0] + p[0] / tp.length, s[1] + p[1] / tp.length], [0, 0]);
        const gw = add(`IFCWALL(${gid(`${k}/gable/${i}`)},${oh},'Gable wall',$,$,${place(spl, [0, 0, 0])},${shape([planar(g, 0.2, [mid[0] - c[0], mid[1] - c[1], 0])], C.exterior)},$,.STANDARD.)`);
        contained.push(gw);
        pset(`${k}/gable/${i}`, [gw], 'Pset_WallCommon', { IsExternal: true });
      });
      (r.parapets || []).forEach((p, i) => {
        const pw = add(`IFCWALL(${gid(`${k}/parapet/${i}`)},${oh},'Parapet',$,$,${place(spl, [0, 0, 0])},${shape([planar(p.pts, p.t, p.n)], C.exterior)},$,.PARAPET.)`);
        contained.push(pw);
        pset(`${k}/parapet/${i}`, [pw], 'Pset_WallCommon', { IsExternal: true });
      });
    });

    if (contained.length) rels.push(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${gid(`rel/contains/${st.id}`)},${oh},$,$,${list(contained)},${storey})`);
  }
  rels.push(`IFCRELAGGREGATES(${gid('rel/building')},${oh},$,$,${building},${list(storeyEnts)})`);
  // Trees, hedges, paving and the like on the ground belong to the site, not to a floor of the building.
  if (siteContained.length) rels.push(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${gid('rel/contains/site')},${oh},$,$,${list(siteContained)},${site})`);
  for (const [name, m] of materials) rels.push(`IFCRELASSOCIATESMATERIAL(${gid(`material/${name}`)},${oh},$,$,${list(m.objs)},${m.mat})`);
  for (const r of rels) add(r);

  const stamp = now.toISOString().replace(/\.\d+Z$/, '');
  return [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');",
    `FILE_NAME(${Q(opts.fileName || 'model.ifc')},${Q(stamp)},(''),(''),${Q(`${APP} ${VERSION}`)},${Q(`${APP} ${VERSION}`)},'');`,
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
    ...lines,
    'ENDSEC;',
    'END-ISO-10303-21;',
    '',
  ].join('\n');
}

const area2 = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + (p[0] * q[1] - q[0] * p[1]) / 2; }, 0);
