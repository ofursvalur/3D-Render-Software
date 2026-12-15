import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import PlanEditor from './components/PlanEditor.jsx';
import Viewer3DView from './components/Viewer3DView.jsx';
import * as engine from './lib/engine.js';
import { pickPlanFile, pickProjectFile, pickIfcFile, planToCanvas, imageToCanvas, loadImageUrl, saveFile, savePdf, isElectron, writeProject, canQuickSave, isPdfBytes, openPdf, pdfPlan, pdfPageCanvas, detectPixels } from './lib/files.js';
import { buildSheets, PAPERS, SCALES } from './lib/printplan.js';
import { buildSchedules, scheduleHtml, scheduleXlsx } from './lib/schedule.js';
import { newId } from './detection/core.js';
import { arcWall, roomColor, fmtArea, len, drawingScale, resizeWall, openingSpan, placeOpening, sideName, classifyWalls, findGaps, closeGaps } from './lib/geometry.js';
import { newLevel, levelName, floorAbove, levelWallHeight, levelElevations } from './lib/levels.js';
import { FURNITURE, FURNITURE_TYPES, rotateItem, parkingSpaces } from './lib/furniture.js';
import { TEMPLATES, WALL_DEFAULTS, templatePage, buildTemplate } from './lib/templates.js';
import { selKey, selSet, selectAll, moveParts, rotateParts, copyParts, pasteParts, deleteParts } from './lib/selection.js';
import { roomParts } from './lib/roomtools.js';
import { fitFloor, transformFloor, thenTransform, wallBox, alignByWalls } from './lib/align.js';
import { buildModel } from './lib/bim.js';
import { writeIfc } from './lib/ifc.js';
import { importIfc } from './lib/ifcimport.js';
import { wallBuildings } from './lib/roof.js';
import { levelsToMetres, levelsFromMetres, roomsToMetres, roomsFromMetres, shiftLevels, levelsExtent } from './lib/projectfile.js';
import { FLOOR_FINISHES, WALL_PAINTS, DEFAULT_WALL, floorFinish, FACADES, DEFAULT_FACADE, facadeFinish, FRAME_COLORS, ROOF_COLORS } from './lib/finishes.js';
import { drawFinish } from './lib/textures.js';
import { STAIR_SHAPES, STAIR_STYLES, stairOptions } from './lib/stairs.js';
import { PATH_SURFACES, setPathWidth, lineLength } from './lib/paths.js';
import { noteBox, NOTE_SIZE } from './lib/notes.js';
import { groundModel, planContours } from './lib/terrain.js';
import { sunDirection, describeSun } from './lib/sun.js';
import { DOOR_STYLES, WINDOW_STYLES, openingStyle, openingHeights } from './lib/openings.js';
import { setUserModels, toBase64, fromBase64, modelHeight } from './lib/usermodels.js';
import { readModel, dropModelsExcept } from './lib/usermodels3d.js';

const DEFAULT_SETTINGS = { wallHeight: 2.6, doorHeight: 2.1, sillHeight: 0.9, windowTop: 2.1, floorStyle: 'rooms', showLabels: true, labelMode: 'all', labelMinArea: 0, roof: 'none', roofPitch: 30, roofOverhang: 0.4,
  // Look of the 3D view, outside wall finish (walls can have their own), window/door frame colour, roof colour ('' = by kind) and edge.
  look: 'simple', facade: DEFAULT_FACADE, frameColor: FRAME_COLORS[0].color, roofColor: '', roofEdge: 'none' };
const TOOLS = [
  { id: 'select', label: 'Select', key: 'V', icon: '➤', hint: 'Click to select; Shift+click adds more. Shift+drag a box to select everything in it. Double-click a room to select it with its walls and furniture. Drag a selection to move it. Drag empty space to pan, scroll to zoom.' },
  { id: 'wall', label: 'Wall', key: 'W', icon: '▬', hint: 'Drag to draw a wall. It locks to horizontal or vertical and snaps to wall ends. Hold Shift for any angle. While dragging, type a length such as 4.2 and let go.',
    drawHint: 'Drag to draw a wall. It snaps to the grid and to wall ends, and locks to horizontal or vertical. Hold Shift for any angle. While dragging, type a length such as 4.2 and let go.' },
  { id: 'room', label: 'Room', key: 'R', icon: '▭', hint: 'Drag from one corner to the other to draw a room: four walls at once. While dragging, type the size such as 4x3 and let go. Sides that already have a wall are not doubled.' },
  { id: 'door', label: 'Door', key: 'D', icon: '🚪', hint: 'Click on a wall to cut a door into it.' },
  { id: 'window', label: 'Window', key: 'N', icon: '🪟', hint: 'Click on a wall to cut a window into it.' },
  { id: 'furniture', label: 'Furniture', key: 'F', icon: '🛋', hint: 'Pick an item in the left panel, then click to place it. It snaps to the grid and flat against nearby walls (hold Shift to place freely). Select it to move, rotate or resize it.' },
  { id: 'measure', label: 'Measure', key: 'M', icon: '📏', hint: 'Drag along something with a known length, such as a dimension line or a whole wall, then enter its real length to set the scale.',
    drawHint: 'Drag to measure a distance.' },
];
const SNAP_STEPS = [[0, 'Off'], [0.05, '5 cm'], [0.1, '10 cm'], [0.25, '25 cm'], [0.5, '50 cm'], [1, '1 m']];
const DEFAULT_PAGE = { w: 20, h: 15 };
const PAGE_MIN = 3, PAGE_MAX = 200;
const NO_ROOMS = { rooms: [], labels: null };
const TEMPLATE_KEY = 'plan3d.templates';
function loadUserTemplates() {
  try { return JSON.parse(localStorage.getItem(TEMPLATE_KEY)) || []; } catch { return []; }
}
const storeUserTemplates = (list) => localStorage.setItem(TEMPLATE_KEY, JSON.stringify(list));

/** Copies of walls or openings with ids of their own (one floor's copy must not share ids with another's). */
const copyIds = (list, p = 'w') => list.map((x) => ({ ...x, id: newId(p) }));

export default function App() {
  const [plan, setPlan] = useState(null);          // HTMLCanvasElement of the plan
  const [planName, setPlanName] = useState('');
  // The document is a list of floors (levels); undo and redo cover all of them.
  // Room names and finishes (points on a floor; see roomInfoAll) are part of it too.
  const [editState, dispatch] = useReducer(editReducer, { doc: { levels: [newLevel(levelName(0))], rooms: [] }, past: [], future: [] });
  const levels = editState.doc.levels;
  const [level, setLevel] = useState(0);
  const li = Math.min(level, levels.length - 1);  // the floor being edited
  const doc = levels[li];
  const history = editState;
  const [ppm, setPpm] = useState(50);
  const [calibrated, setCalibrated] = useState(false);
  const [detectInfo, setDetectInfo] = useState(null);
  const [params, setParams] = useState({ threshold: null, minThickness: null });
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [roomsAll, setRoomsAll] = useState([]);           // per floor: { rooms, labels }
  const roomsData = roomsAll[li] || NO_ROOMS;
  const roomNameList = editState.doc.rooms || [];          // [{x, y, level, name?, floor?, wall?}]
  const setRoomNameList = useCallback((rooms) => dispatch({ type: 'rooms', rooms, quiet: true }), []);
  const editRooms = useCallback((fn) => dispatch({ type: 'rooms', rooms: fn }), []);
  // Floors shown in 3D: null = follow the floor being edited (it and the floors below), or a list of floor ids.
  const [shown3d, setShown3d] = useState(null);
  const [view, setView] = useState('split');
  const [tool, setTool] = useState('select');
  const [selection, setSelection] = useState([]);     // [{kind, id}]
  const one = selection.length === 1 ? selection[0] : null;
  // The editor may hand over one item, a list, or null (nothing).
  const selectSome = useCallback((s) => setSelection(!s ? [] : Array.isArray(s) ? s : [{ kind: s.kind, id: s.id }]), []);
  const roomSel = useRef(null);   // the last room picked by double-click: { sel, clip, level }
  const clipboard = useRef(null);
  const cursorRef = useRef(null); // where the mouse is on the 2D plan (plan px), for pasting
  const [openRoom, setOpenRoom] = useState(null); // room whose finishes are shown: { level, x, y }
  const [planOpacity, setPlanOpacity] = useState(0.7);
  const [showRooms, setShowRooms] = useState(true);
  const [doorWidthM, setDoorWidthM] = useState(0.9);
  const [windowWidthM, setWindowWidthM] = useState(1.2);
  // New walls are exterior or interior; each type has its own thickness.
  const [wallKind, setWallKind] = useState('exterior');
  const [thickM, setThickM] = useState(WALL_DEFAULTS);
  const wallThicknessM = thickM[wallKind];
  const [itemType, setItemType] = useState('bed');
  const [itemRot, setItemRot] = useState(0);
  const [pathOpts, setPathOpts] = useState({ surface: 'paving', w: 1.2 }); // new paths: surface and width in m
  // Your own 3D models (GLB), kept in the project; itemModelId is the one being placed.
  const [userModels, setUserModelsList] = useState([]);
  const [itemModelId, setItemModelId] = useState(null);
  const modelsRef = useRef(userModels);
  const modelFileRef = useRef(null);
  const updateModels = useCallback((list) => {
    modelsRef.current = list;
    setUserModels(list); // the plan, print, IFC and 3D code look models up here
    setUserModelsList(list);
  }, []);
  const [busy, setBusy] = useState('');
  const [toast, setToast] = useState('');
  const [measure, setMeasure] = useState(null);    // { px }
  const [fitKey, setFitKey] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  // 'scan' = a loaded floor plan image; 'drawing' = a blank page drawn from scratch.
  const [mode, setMode] = useState('scan');
  const [page, setPage] = useState(null);          // drawing page size in metres { w, h }
  const [snapM, setSnapM] = useState(0.1);
  const [showGrid, setShowGrid] = useState(true);
  const [showLengths, setShowLengths] = useState(false);
  const [gapM, setGapM] = useState(0.3); // largest gap between walls that counts as a mistake
  const gaps = useMemo(() => (plan ? findGaps(doc.walls, doc.openings, gapM * ppm) : []), [plan, doc.walls, doc.openings, gapM, ppm]);
  const [askNewDrawing, setAskNewDrawing] = useState(false);
  const drawing = mode === 'drawing';
  const viewerRef = useRef(null);
  const classifyNext = useRef(null); // floor whose walls get types once its rooms are known (after detection)
  const [userTemplates, setUserTemplates] = useState(loadUserTemplates);
  const [askTemplateName, setAskTemplateName] = useState(false);
  const [askPrint, setAskPrint] = useState(false);
  // The .plan3d file this project was opened from or last saved to: Ctrl+S writes straight to it.
  const [projectPath, setProjectPath] = useState(null);
  const saved = useRef({ doc: null, settings: null });
  const [, setSavedTick] = useState(0); // re-render after a save, so the unsaved mark clears
  const markSaved = useRef(false);

  const notify = useCallback((msg) => {
    setToast(msg);
    clearTimeout(notify.t);
    notify.t = setTimeout(() => setToast(''), 3500);
  }, []);

  // ------------------------------------------------------------ editing with undo
  // items is optional: leave it out to keep the furniture as it is.
  // rooms (optional): new room names and finishes, or a function of the old ones.
  const commitTo = useCallback((level, walls, openings, items, rooms) => dispatch({ type: 'commit', level, doc: { walls, openings, ...(items ? { items } : {}) }, rooms }), []);
  const commit = useCallback((walls, openings, items, rooms) => commitTo(li, walls, openings, items, rooms), [li, commitTo]);
  const resetLevels = useCallback((lv) => { dispatch({ type: 'reset', levels: lv }); setLevel(0); }, []);
  const resetDoc = useCallback((walls, openings, items = []) => resetLevels([newLevel(levelName(0), walls, openings, items)]), [resetLevels]);
  const setLevels = useCallback((lv) => dispatch({ type: 'levels', levels: lv }), []);
  const undo = useCallback(() => { dispatch({ type: 'undo' }); setSelection([]); }, []);
  const redo = useCallback(() => { dispatch({ type: 'redo' }); setSelection([]); }, []);

  // ------------------------------------------------------------ loading + detection
  // fresh: a newly opened plan (starts a new project); otherwise only the ground floor's walls and openings are replaced.
  const runDetect = useCallback(async (p = params, { keepScale = calibrated, fresh = false } = {}) => {
    setBusy('Detecting walls, doors and windows…');
    try {
      const clean = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== null && v !== undefined));
      const r = await engine.detect(clean);
      if (fresh) resetDoc(r.walls, r.openings);
      else dispatch({ type: 'commit', level: 0, doc: { walls: r.walls, openings: r.openings } });
      classifyNext.current = 0; // give the walls types once their rooms are known
      setSelection([]);
      setDetectInfo(r);
      if (!keepScale) setPpm(r.pxPerMeter);
      const s = keepScale ? ppm : r.pxPerMeter;
      const m = (px, dflt) => Math.round((px / s) * 100) / 100 || dflt;
      setThickM({ exterior: m(r.estimate.dominant, WALL_DEFAULTS.exterior), interior: m(r.estimate.thinnest, WALL_DEFAULTS.interior) });
      notify(`Found ${r.walls.length} walls, ${r.openings.filter((o) => o.type === 'door').length} doors and ${r.openings.filter((o) => o.type === 'window').length} windows.`);
      return r;
    } catch (e) {
      console.error(e);
      notify('Detection failed: ' + e.message);
    } finally {
      setBusy('');
    }
  }, [params, calibrated, ppm, notify, resetDoc]);

  const loadCanvas = useCallback(async (canvas, name, { detectNow = true } = {}) => {
    setProjectPath(null);
    setMode('scan');
    setPage(null);
    setShowLengths(false);
    setPlan(canvas);
    setPlanName(name);
    setFitKey((k) => k + 1);
    setRoomNameList([]);
    const px = detectPixels(canvas);
    await engine.setImage(px.rgba, px.width, px.height, px.hints);
    if (detectNow) {
      setCalibrated(false);
      setParams({ threshold: null, minThickness: null });
      return runDetect({}, { keepScale: false, fresh: true });
    }
    return null;
  }, [runDetect]);

  // A PDF: choose the page, and the plan on it when the sheet has several; then read its walls from its lines.
  const [pdfPick, setPdfPick] = useState(null); // { doc, name, resolve }
  // Resolves to [{ canvas, name, count }]: one plan, or (multi) several from one sheet, bottom floor first,
  // count = how many floors each serves. null when cancelled.
  const readPlan = useCallback(async (f, { multi = false } = {}) => {
    if (!isPdfBytes(f.name, f.bytes)) { setBusy('Reading plan…'); return [{ canvas: await planToCanvas(f.name, f.bytes), name: null, count: 1 }]; }
    setBusy('Reading PDF…');
    const doc = await openPdf(f.bytes);
    setBusy('');
    const choice = await new Promise((resolve) => setPdfPick({ doc, name: f.name, multi, resolve }));
    setPdfPick(null);
    if (!choice) return null;
    setBusy('Reading the walls from the drawing…');
    const plans = [];
    for (const p of choice.plans) {
      const canvas = await pdfPlan(doc, choice.page, p.region, { scale: plans[0]?.canvas.pxPerPt });
      plans.push({ canvas, name: p.name || null, count: p.count || 1 });
    }
    return plans;
  }, []);

  /**
   * The other plans of a sheet onto the floors above the ground floor (r0: what was found on it): each is
   * detected, moved so its walls stand on those of the floor below (same scale: one sheet), and shown under
   * its floor. Gaps between walls are closed on every floor. Starts the project again with all the floors.
   */
  const addSheetFloors = async (plans, r0) => {
    const tidy = (walls, openings, s) => closeGaps(walls, findGaps(walls, openings, gapM * s));
    const s0 = r0.pxPerMeter;
    const lv = [];
    const ground = tidy(r0.walls, r0.openings, s0);
    for (let k = 0; k < plans[0].count; k++) lv.push(newLevel(k ? `${plans[0].name || levelName(0)} (${k + 1})` : plans[0].name || levelName(0), copyIds(ground), copyIds(r0.openings, 'o')));
    let below = ground;
    try {
      for (let i = 1; i < plans.length; i++) {
        setBusy(`Reading ${plans[i].name || `plan ${i + 1}`}…`);
        const px = detectPixels(plans[i].canvas);
        await engine.setImage(px.rgba, px.width, px.height, px.hints);
        const r = await engine.detect({});
        const walls = tidy(r.walls, r.openings, s0);
        const { dx, dy } = alignByWalls(walls, below, 0.2 * s0);
        const placed = transformFloor({ walls, openings: r.openings }, { s: 1, dx, dy });
        const underlay = { src: plans[i].canvas.toDataURL('image/png'), name: plans[i].name || '', s: 1, dx, dy };
        for (let k = 0; k < plans[i].count; k++) {
          const name = plans[i].name ? (plans[i].count > 1 ? `${plans[i].name} (${k + 1})` : plans[i].name) : levelName(lv.length);
          lv.push({ ...newLevel(name, copyIds(placed.walls), copyIds(placed.openings, 'o')), underlay });
        }
        below = placed.walls;
      }
    } finally {
      const p0 = detectPixels(plans[0].canvas);
      await engine.setImage(p0.rgba, p0.width, p0.height, p0.hints);
    }
    resetLevels(lv);
    classifyNext.current = lv.map((_, i) => i);
    notify(`${lv.length} floors made from ${plans.length} plans, each lined up on the floor below. Check each with the floor tabs, and the scale with Set scale.`);
  };

  const openSheet = useCallback(async (f) => {
    const plans = await readPlan(f, { multi: true });
    if (!plans) return;
    const r0 = await loadCanvas(plans[0].canvas, f.name);
    if (r0 && (plans.length > 1 || plans[0].count > 1)) await addSheetFloors(plans, r0);
    setBusy('');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readPlan, loadCanvas, gapM]);

  const openPlan = useCallback(async (file) => {
    try {
      const f = file || (await pickPlanFile());
      if (!f) return;
      await openSheet(f);
    } catch (e) {
      console.error(e);
      notify('Could not open that file: ' + e.message);
      setBusy('');
    }
  }, [notify, openSheet]);

  const openSample = useCallback(async () => {
    setBusy('Loading sample…');
    const img = await loadImageUrl('./sample-plan.jpg');
    await loadCanvas(imageToCanvas(img, img.naturalWidth, img.naturalHeight), 'sample-plan.jpg');
  }, [loadCanvas]);

  // A blank page of pg.w × pg.h metres at a fixed, exact scale. Nothing to detect or calibrate.
  // A template fills the page with a ready-made layout.
  const startDrawing = useCallback((pg, name = 'New drawing', fixedPpm, template) => {
    setProjectPath(null);
    const s = fixedPpm || drawingScale(pg.w, pg.h);
    const c = document.createElement('canvas');
    c.width = Math.round(pg.w * s);
    c.height = Math.round(pg.h * s);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    setMode('drawing');
    setPage(pg);
    setPpm(s);
    setCalibrated(true);
    setDetectInfo(null);
    setShowLengths(true);
    setPlan(c);
    setPlanName(name);
    setFitKey((k) => k + 1);
    setThickM(WALL_DEFAULTS);
    setWallKind('exterior');
    if (template?.levels) {
      // One of your own templates: a saved drawing.
      resetLevels(template.levels.map((l) => newLevel(l.name, l.walls || [], l.openings || [], l.items || [])));
      setRoomNameList(template.roomNames || []);
      if (template.thickness) setThickM(template.thickness);
      setTool('select');
    } else if (template) {
      const t = buildTemplate(template, s, WALL_DEFAULTS);
      resetDoc(t.walls, t.openings, t.items);
      setRoomNameList(t.roomNames);
      setTool('select');
    } else {
      setRoomNameList([]);
      resetDoc([], [], []);
      setTool('wall');
    }
    setSelection([]);
    setSettings((st) => (st.floorStyle === 'plan' ? { ...st, floorStyle: 'rooms' } : st));
  }, [resetDoc, resetLevels]);

  // ------------------------------------------------------------ rooms (recomputed after every edit, per floor)
  const roomCache = useRef(new WeakMap()); // walls array → { openings, plan, ppm, r }
  useEffect(() => {
    if (!plan) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const out = [];
        for (const l of levels) {
          const c = roomCache.current.get(l.walls);
          if (c && c.openings === l.openings && c.plan === plan && c.ppm === ppm) { out.push(c.r); continue; }
          const r = await engine.rooms(l.walls, l.openings, plan.width, plan.height, Math.round(ppm * ppm * 0.8));
          if (cancelled) return;
          roomCache.current.set(l.walls, { openings: l.openings, plan, ppm, r });
          out.push(r);
        }
        if (cancelled) return;
        setRoomsAll(out);
        // After detection: mark walls exterior or interior from which side the outside is on.
        const pending = classifyNext.current === null ? [] : [].concat(classifyNext.current);
        const ready = pending.filter((cl) => levels[cl] && out[cl]?.labels);
        if (ready.length) {
          const left = pending.filter((cl) => !ready.includes(cl));
          classifyNext.current = left.length ? left : null;
          for (const cl of ready) dispatch({ type: 'patch', level: cl, doc: { walls: classifyWalls(levels[cl].walls, out[cl].labels, plan.width, plan.height) } });
        }
      } catch (e) { console.error(e); }
    }, 60);
    return () => { cancelled = true; clearTimeout(t); };
  }, [levels, plan, ppm]);

  // Room names and finishes are stored as points; they belong to the room on their floor that contains the point.
  const labelAt = (labels, x, y) => (labels && plan ? labels[Math.round(y) * plan.width + Math.round(x)] || 0 : 0);
  const roomInfoAll = useMemo(() => levels.map((_, i) => {
    const out = {};
    const labels = roomsAll[i]?.labels;
    if (!labels || !plan) return out;
    for (const n of roomNameList) {
      if ((n.level || 0) !== i) continue;
      const id = labels[Math.round(n.y) * plan.width + Math.round(n.x)];
      if (!id) continue;
      const o = (out[id] ||= {});
      for (const k of ['name', 'floor', 'wall']) if (n[k]) o[k] = n[k];
    }
    return out;
  }), [levels, roomsAll, roomNameList, plan]);
  const roomNamesAll = useMemo(() => roomInfoAll.map((m) => Object.fromEntries(Object.entries(m).filter(([, v]) => v.name).map(([id, v]) => [id, v.name]))), [roomInfoAll]);
  const roomNames = roomNamesAll[li] || {};
  const roomInfo = roomInfoAll[li] || {};

  /** Change a room's name or finishes (patch: { name?, floor?, wall? }; '' clears). One entry per room is kept. */
  const setRoomInfo = (room, patch, rooms = [room]) => {
    const labels = roomsData.labels;
    editRooms((list) => {
      let out = list;
      for (const rm of rooms) {
        const mine = (n) => (n.level || 0) === li && labels[Math.round(n.y) * plan.width + Math.round(n.x)] === rm.id;
        const merged = { ...Object.assign({}, ...out.filter(mine)), ...patch, x: rm.label[0], y: rm.label[1], level: li };
        for (const k of ['name', 'floor', 'wall']) if (!merged[k]) delete merged[k];
        out = out.filter((n) => !mine(n));
        if (merged.name || merged.floor || merged.wall) out = [...out, merged];
      }
      return out;
    });
  };
  const setRoomName = (room, name) => { if ((roomNames[room.id] || '') !== name) setRoomInfo(room, { name }); };

  // ------------------------------------------------------------ floors
  // A new floor straight above the one being edited, starting with its outer walls.
  const addFloor = () => {
    const at = li + 1;
    const lv = floorAbove(doc, levelName(at), roomsData.labels, plan.width, plan.height);
    // Floors above keep their place; ones still called by their default name are renumbered.
    const above = levels.slice(at).map((l, k) => (l.name === levelName(at + k) ? { ...l, name: levelName(at + k + 1) } : l));
    dispatch({ type: 'levels', levels: [...levels.slice(0, at), lv, ...above],
      rooms: (list) => list.map((n) => ((n.level || 0) >= at ? { ...n, level: n.level + 1 } : n)) });
    setLevel(at);
    setShown3d(null);
    setSelection([]);
    notify(`${lv.name} added with the outer walls of ${doc.name}. Doors in them became windows.`);
  };
  const deleteFloor = () => {
    if (levels.length < 2) return;
    dispatch({ type: 'levels', levels: levels.filter((_, i) => i !== li),
      rooms: (list) => list.filter((n) => (n.level || 0) !== li).map((n) => ((n.level || 0) > li ? { ...n, level: n.level - 1 } : n)) });
    setLevel(Math.max(0, li - 1));
    setShown3d(null);
    setSelection([]);
  };
  const renameFloor = (name) => setLevels(levels.map((l, i) => (i === li ? { ...l, name } : l)));
  /** This floor's own wall height (null: the building's). */
  const setFloorWallHeight = (h) => setLevels(levels.map((l, i) => (i === li ? { ...l, wallHeight: h > 0 ? h : undefined } : l)));
  const goFloor = (i) => { setLevel(i); setSelection([]); };

  // ------------------------------------------------------------ a floor's own plan (an upper floor scanned on its own)
  /** Detect walls on another plan image and put them on this floor, lined up with the floor below. */
  const importFloorPlan = async () => {
    const f = await pickPlanFile();
    if (!f) return;
    const at = li;
    setBusy(`Detecting walls on the plan for ${doc.name}…`);
    try {
      const canvas = (await readPlan(f))?.[0]?.canvas;
      if (!canvas) { setBusy(''); return; }
      setBusy(`Detecting walls on the plan for ${doc.name}…`);
      const px = detectPixels(canvas);
      await engine.setImage(px.rgba, px.width, px.height, px.hints);
      let r;
      try { r = await engine.detect({}); } finally {
        // Detection works on one image at a time: give it the main plan back.
        if (!drawing) {
          const p0 = detectPixels(plan);
          await engine.setImage(p0.rgba, p0.width, p0.height, p0.hints);
        }
      }
      const ref = levels[at - 1] || (at === 0 ? null : levels[0]);
      const t = fitFloor(r.walls, ref?.walls, r.pxPerMeter, ppm, [plan.width, plan.height]);
      const placed = transformFloor({ walls: r.walls, openings: r.openings, items: [] }, t);
      const underlay = { src: canvas.toDataURL('image/png'), name: f.name, s: t.s, dx: t.dx, dy: t.dy };
      dispatch({ type: 'commit', level: at, doc: { walls: placed.walls, openings: placed.openings, underlay } });
      classifyNext.current = at;
      setSelection([]);
      notify(t.fitted
        ? `Found ${r.walls.length} walls on ${f.name}, lined up with the outer walls of ${ref.name}. Check the fit; the arrows under Floors move it.`
        : `Found ${r.walls.length} walls on ${f.name}. ${ref ? `Its outline does not match ${ref.name}, so it` : 'It'} is placed at its own scale, centred. Line it up with the arrows and size buttons under Floors.`);
    } catch (e) {
      console.error(e);
      notify('Could not read that plan: ' + e.message);
    } finally { setBusy(''); }
  };
  /**
   * Make the drawing page larger or smaller (w × h m). where: 'around' adds or takes the space evenly round the
   * drawing, 'after' on the right and below, 'before' on the left and above. Everything on every floor keeps its
   * place relative to the rest. The drawing is reopened from metres, so the scale can change with the size.
   */
  const resizePage = async (w, h, where) => {
    if (!drawing || !page) return;
    w = Math.round(w * 10) / 10; h = Math.round(h * 10) / 10;
    if (w === page.w && h === page.h) return;
    const f = where === 'around' ? 0.5 : where === 'before' ? 1 : 0;
    const dx = Math.round((w - page.w) * f * 10) / 10, dy = Math.round((h - page.h) * f * 10) / 10;
    const lvM = shiftLevels(levelsToMetres(plainLevels(), ppm), dx, dy);
    const ext = levelsExtent(lvM);
    if (ext && (ext[0] < -0.01 || ext[1] < -0.01 || ext[2] > w + 0.01 || ext[3] > h + 0.01)) {
      const need = [Math.ceil(ext[2] - ext[0] + 1), Math.ceil(ext[3] - ext[1] + 1)];
      return notify(`The drawing would not fit on a ${w} × ${h} m page here. It needs about ${need[0]} × ${need[1]} m; try a larger page, or putting the space elsewhere.`);
    }
    const rooms = roomsToMetres(roomNameList, ppm).map((n) => ({ ...n, x: n.x + dx, y: n.y + dy }));
    const keepFloor = li, sc = Math.min(ppm, drawingScale(w, h));
    try {
      await loadProject({ app: 'plan3d', mode: 'drawing', name: planName, page: { w, h }, ppm: sc, calibrated: true, units: 'm',
        levels: lvM, settings, roomNames: rooms, thickness: thickM, models: userModels }, projectPath);
    } catch (e) { console.error(e); setBusy(''); return notify('Could not change the page size: ' + e.message); }
    markSaved.current = false; // changed, not saved
    setLevel(Math.min(keepFloor, lvM.length - 1));
    notify(`The page is now ${w} × ${h} m.${sc !== ppm ? ' It is drawn at a smaller scale on screen so it stays quick; sizes in metres are unchanged.' : ''} Undo history starts again from here.`);
  };

  /** Move or resize this floor's plan image together with everything drawn on it (and its room names). */
  const adjustFloor = (u) => {
    const r = transformFloor(doc, u);
    const underlay = doc.underlay ? { ...doc.underlay, ...thenTransform(doc.underlay, u) } : undefined;
    dispatch({ type: 'commit', level: li, doc: { ...r, ...(underlay ? { underlay } : {}) },
      rooms: (list) => list.map((n) => ((n.level || 0) === li ? { ...n, x: u.s * n.x + u.dx, y: u.s * n.y + u.dy } : n)) });
  };
  const nudgeFloor = (mx, my) => adjustFloor({ s: 1, dx: mx * 0.05 * ppm, dy: my * 0.05 * ppm });
  const scaleFloor = (k) => {
    const b = wallBox(doc.walls) || [0, 0, plan.width, plan.height];
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    adjustFloor({ s: k, dx: cx * (1 - k), dy: cy * (1 - k) });
  };
  const refitFloor = () => {
    const ref = levels[li - 1];
    if (!ref) return;
    const t = fitFloor(doc.walls, ref.walls, ppm, ppm);
    if (!t.fitted) return notify(`The outline of ${doc.name} does not match ${ref.name} closely enough to fit it automatically.`);
    adjustFloor(t);
    notify(`${doc.name} lined up with the outer walls of ${ref.name}.`);
  };
  const removeUnderlay = () => dispatch({ type: 'commit', level: li, doc: { underlay: undefined } });

  // Plan images of floors, decoded once.
  const [underlayImgs, setUnderlayImgs] = useState({});
  useEffect(() => {
    for (const l of levels) {
      const src = l.underlay?.src;
      if (!src || underlayImgs[src]) continue;
      const img = new Image();
      img.onload = () => setUnderlayImgs((m) => ({ ...m, [src]: img }));
      img.src = src;
    }
  }, [levels, underlayImgs]);
  const underlay = doc.underlay && underlayImgs[doc.underlay.src] ? { img: underlayImgs[doc.underlay.src], ...doc.underlay } : null;

  // ------------------------------------------------------------ 3D model
  const model = useMemo(() => {
    if (!plan) return null;
    const elev = levelElevations(levels, settings);
    let shown = shown3d ? [...levels.keys()].filter((i) => shown3d.includes(levels[i].id)) : [...levels.keys()].slice(0, li + 1);
    if (!shown.length) shown = [li];
    return {
      levels: shown.map((i) => ({
        ...levels[i], rooms: roomsAll[i]?.rooms || [], labels: roomsAll[i]?.labels || null, roomNames: roomNamesAll[i] || {}, roomFinish: roomInfoAll[i] || {},
        index: i, elevation: elev[i], wallH: levelWallHeight(levels[i], settings), below: levels[i - 1] || null, top: i === levels.length - 1,
      })),
      // Room labels go on the floor being edited, or on the top floor shown when that one is hidden.
      active: shown.includes(li) ? shown.indexOf(li) : shown.length - 1, width: plan.width, height: plan.height, ppm, image: plan, settings, refit: false,
      shownKey: shown.map((i) => levels[i].id).join(','),
      // Sloped ground from the spot heights on the ground floor, when the ground floor is shown.
      ground: shown.includes(0) ? { spots: (levels[0].items || []).filter((it) => it.type === 'spot'), floorLevel: settings.groundLevel || 0 } : null,
      // Roofs only go on when every floor is shown, so a floor on its own can be seen into. This is every
      // building's roof unless its walls carry one of their own (Selection panel); a parapet means no overhang.
      roof: shown.length === levels.length
        ? { kind: settings.roof, pitch: settings.roofPitch, color: settings.roofColor || null, edge: settings.roofEdge, overhang: settings.roofOverhang } : null,
    };
  }, [levels, li, shown3d, roomsAll, roomNamesAll, roomInfoAll, plan, ppm, settings, userModels]);
  const shownIds = model ? model.shownKey.split(',') : [];

  // Spot heights on the ground floor: contour lines on its plan, and the ground's level anywhere (for new spots).
  const floorLevel = settings.groundLevel || 0;
  const spotsKey = JSON.stringify((levels[0]?.items || []).filter((it) => it.type === 'spot').map((s) => [s.x, s.y, s.level]));
  const groundPlan = useMemo(() => {
    if (!plan) return null;
    const spots = JSON.parse(spotsKey).map(([x, y, level]) => ({ x, y, level }));
    const g = groundModel(spots, [], ppm, floorLevel);
    return {
      count: spots.length,
      contours: planContours(spots, ppm, floorLevel, { x0: 0, y0: 0, x1: plan.width, y1: plan.height }),
      levelAt: (x, y) => (g ? g.natural(x / ppm, y / ppm) + floorLevel : floorLevel),
    };
  }, [spotsKey, ppm, floorLevel, plan]);
  /** Turn one floor on or off in 3D (at least one stays on). */
  const toggle3d = (id) => {
    const next = shownIds.includes(id) ? shownIds.filter((x) => x !== id) : [...shownIds, id];
    if (next.length) setShown3d(next);
  };
  const lastFit = useRef({ plan: null, ppm: 0 });
  const model3d = useMemo(() => {
    if (!model) return null;
    // Frame the model again for a new plan or scale, or when other floors are shown or hidden.
    const refit = lastFit.current.plan !== plan || Math.abs(lastFit.current.ppm - ppm) > 1e-6 || lastFit.current.shown !== model.shownKey;
    lastFit.current = { plan, ppm, shown: model.shownKey };
    return { ...model, refit };
  }, [model, plan, ppm]);

  // ------------------------------------------------------------ project files & export
  const baseName = (planName || 'floorplan').replace(/\.[^.]+$/, '');

  // underlay: a floor's own plan image (an upper floor scanned separately), kept in the project but not in templates.
  const plainLevels = (withImages = true) => levels.map(({ name, walls, openings, items, underlay, wallHeight }) => ({ name, walls, openings, items, ...(wallHeight > 0 ? { wallHeight } : {}), ...(withImages && underlay ? { underlay } : {}) }));

  /** Save the project: to the same file as before (quick save), or, the first time or with asNew, where the user chooses. */
  const saveProject = useCallback(async (asNew = false) => {
    if (!plan) return;
    const data = JSON.stringify({
      // Version 3: walls, openings, furniture and room points in metres (ppm still maps the plan image).
      app: 'plan3d', version: 3, units: 'm', name: planName, mode,
      ...(drawing ? { page } : { image: plan.toDataURL('image/png') }),
      levels: levelsToMetres(plainLevels(), ppm), ppm, calibrated, settings, roomNames: roomsToMetres(roomNameList, ppm), thickness: thickM,
      // Your own 3D models, each with its GLB file (base64).
      ...(userModels.length ? { models: userModels } : {}),
    });
    const doc = editState.doc;
    if (projectPath && !asNew && canQuickSave) {
      try {
        await writeProject(projectPath, data);
        saved.current = { doc, settings, models: modelsRef.current };
        setSavedTick((t) => t + 1);
        notify(`Saved to ${fileName(projectPath)}.`);
        return true;
      } catch (e) {
        notify(`Could not save to ${fileName(projectPath)}: ${e.message}. Choose where to save it.`);
      }
    }
    const p = await saveFile(projectPath ? fileName(projectPath) : `${baseName}.plan3d`, [{ name: 'Plan3D project', extensions: ['plan3d'] }], data);
    if (!p) return false;
    saved.current = { doc, settings, models: modelsRef.current };
    setSavedTick((t) => t + 1);
    if (canQuickSave && /\.plan3d$/i.test(p)) {
      setProjectPath(p);
      notify(`Saved to ${fileName(p)}. Ctrl+S now saves to this file.`);
    } else notify('Project saved.');
    return true;
  }, [plan, planName, mode, drawing, page, levels, ppm, calibrated, settings, roomNameList, thickM, baseName, notify, projectPath, editState.doc, userModels]);
  const unsaved = !!plan && (saved.current.doc !== editState.doc || saved.current.settings !== settings || (saved.current.models !== undefined && saved.current.models !== userModels));
  // After opening a project, what was opened counts as saved (once its state has settled).
  useEffect(() => {
    if (markSaved.current) { markSaved.current = false; saved.current = { doc: editState.doc, settings, models: modelsRef.current }; }
  }, [editState.doc, settings]);
  useEffect(() => {
    const name = projectPath ? fileName(projectPath) : planName;
    document.title = plan ? `${unsaved ? '• ' : ''}${name || 'Untitled'} – Plan3D` : 'Plan3D';
  }, [plan, projectPath, planName, unsaved]);
  // Tell the desktop app, so closing the window can offer to save.
  useEffect(() => { window.plan3d?.setUnsaved?.(unsaved); }, [unsaved]);
  // Leave the field being typed in first (a room name or size is kept when it loses focus), then save what that gives.
  const saveRef = useRef(saveProject);
  saveRef.current = saveProject;
  const saveSoon = useCallback((asNew = false) => new Promise((resolve) => {
    const el = document.activeElement;
    if (el && el !== document.body && el.blur) el.blur();
    setTimeout(() => Promise.resolve(saveRef.current(asNew)).then(resolve, () => resolve(false)), 30);
  }), []);

  // Your own templates: the current drawing, kept in this app's local storage.
  const saveAsTemplate = (name) => {
    const t = { id: newId('t'), name, desc: `Your template · ${page.w} × ${page.h} m page · ${levels.length} floor${levels.length > 1 ? 's' : ''}`,
      page, ppm, levels: plainLevels(false), roomNames: roomNameList, thickness: thickM };
    const list = [...userTemplates.filter((x) => x.name !== name), t];
    try {
      storeUserTemplates(list);
      setUserTemplates(list);
      notify(`Saved “${name}” as a template. Find it under New.`);
    } catch (e) { notify('Could not save the template: ' + e.message); }
  };
  const deleteTemplate = (id) => {
    const list = userTemplates.filter((x) => x.id !== id);
    storeUserTemplates(list);
    setUserTemplates(list);
  };

  /** Show a project (as saved in a .plan3d file, or made from an IFC model). path: the file to save back to, if any. */
  const loadProject = useCallback(async (p, path) => {
      setBusy('Opening project…');
      if (p.mode === 'drawing') {
        if (!(p.page?.w > 0 && p.page?.h > 0)) throw new Error('Drawing has no page size');
        startDrawing(p.page, p.name || 'drawing', p.ppm);
        setTool('select');
      } else {
        const img = await loadImageUrl(p.image);
        await loadCanvas(imageToCanvas(img, img.naturalWidth, img.naturalHeight, { upscale: false }), p.name || 'project', { detectNow: false });
      }
      // Version 1 projects have a single floor at the top level.
      if (p.units === 'm' && !(p.ppm > 0)) throw new Error('The project has no scale');
      const metric = p.units === 'm';
      const lv0 = p.levels?.length ? p.levels : [{ name: levelName(0), walls: p.walls, openings: p.openings, items: p.items }];
      const lv = metric ? levelsFromMetres(lv0, p.ppm) : lv0;
      // Your own 3D models: read them before the floors, so the 3D view has them.
      const models = [], failed = [];
      for (const m of p.models || []) {
        try { await readModel(m.id, fromBase64(m.data), m.units); models.push(m); } catch (e) { failed.push(m.name || m.id); }
      }
      dropModelsExcept(models.map((m) => m.id));
      updateModels(models);
      if (failed.length) setTimeout(() => notify(`Could not read ${failed.length === 1 ? 'the 3D model' : 'these 3D models'} ${failed.join(', ')}; ${failed.length === 1 ? 'it shows' : 'they show'} as a grey box.`), 0);
      resetLevels(lv.map((l, i) => ({ ...newLevel(l.name || levelName(i), l.walls || [], l.openings || [], l.items || []), ...(l.underlay?.src ? { underlay: l.underlay } : {}), ...(l.wallHeight > 0 ? { wallHeight: l.wallHeight } : {}) })));
      if (p.thickness?.exterior > 0 && p.thickness?.interior > 0) setThickM(p.thickness);
      setPpm(p.ppm);
      setCalibrated(!!p.calibrated);
      setSettings({ ...DEFAULT_SETTINGS, ...p.settings });
      setRoomNameList(metric ? roomsFromMetres(p.roomNames || [], p.ppm) : p.roomNames || []);
      setSelection([]);
      setProjectPath(path);
      markSaved.current = !!path; // a model read from IFC has not been saved as a project yet
      setBusy('');
  }, [loadCanvas, startDrawing, notify, resetLevels, updateModels]);

  const openProject = useCallback(async () => {
    try {
      const picked = await pickProjectFile();
      if (!picked) return;
      const p = JSON.parse(picked.text);
      if (p.app !== 'plan3d') throw new Error('Not a Plan3D project file');
      await loadProject(p, picked.path);
    } catch (e) {
      setBusy('');
      notify('Could not open project: ' + e.message);
    }
  }, [loadProject, notify]);

  /** Read an IFC model (from Revit, ArchiCAD and others) into a new drawing: storeys, walls, doors, windows, rooms. */
  const openIfcModel = useCallback(async (file) => {
    try {
      const picked = file || await pickIfcFile();
      if (!picked) return;
      setBusy('Reading IFC model…');
      await new Promise((r) => setTimeout(r, 30)); // let the busy note show
      const r = importIfc(picked.text, { ppmFor: (w, h) => drawingScale(w, h) });
      const name = picked.name.replace(/\.ifc$/i, '') || r.name;
      await loadProject({ app: 'plan3d', mode: 'drawing', name, page: r.page, ppm: r.ppm, calibrated: true, levels: r.levels, settings: r.settings, roomNames: r.roomNames }, null);
      setPlanName(name);
      const c = r.counts;
      notify(`Read ${name}: ${c.storeys} ${c.storeys === 1 ? 'floor' : 'floors'}, ${c.walls} walls, ${c.doors} doors, ${c.windows} windows, ${c.rooms} named rooms${c.stairs ? `, ${c.stairs} stairs` : ''}.`
        + (c.skipped ? ` ${c.skipped} ${c.skipped === 1 ? 'part was' : 'parts were'} left out (gables, parapets, or shapes it could not read).` : '')
        + ' Floors and roofs are made from the walls; check them and save it as a project.');
    } catch (e) {
      console.error(e);
      setBusy('');
      notify('Could not read the IFC model: ' + e.message);
    }
  }, [loadProject, notify]);

  /** Add one of your own 3D models (a .glb, or a .gltf with everything in it) to the project, ready to place. */
  const importModelFile = useCallback(async (file) => {
    if (!file) return;
    if (!/\.(glb|gltf)$/i.test(file.name)) return notify('Choose a .glb or .gltf file.');
    if (file.size > 80e6) return notify(`${file.name} is ${Math.round(file.size / 1e6)} MB; models up to 80 MB can be added. Reduce it first (in Blender: Decimate, or export with compression).`);
    setBusy('Reading 3D model…');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const id = newId('m');
      const info = await readModel(id, bytes);
      const entry = { id, name: file.name.replace(/\.(glb|gltf)$/i, ''), ...info, data: toBase64(bytes) };
      updateModels([...modelsRef.current, entry]);
      setItemType('model');
      setItemModelId(id);
      const f = (v) => (v >= 10 ? v.toFixed(1) : v.toFixed(2));
      notify(`Added “${entry.name}”: ${f(info.w)} × ${f(info.d)} m, ${f(info.h)} m tall`
        + (info.units !== 1 ? ` (it looked as if it was drawn in ${info.units === 0.01 ? 'centimetres' : 'millimetres'})` : '')
        + '. Click on the plan to place it. If the size is wrong, select it and set its size.');
    } catch (e) {
      console.error(e);
      notify(`Could not read ${file.name}: ${e.message}.`);
    } finally { setBusy(''); }
  }, [notify, updateModels]);

  /** Take a model out of the project (only when nothing uses it). */
  const removeModel = (id) => {
    const used = levels.reduce((n, l) => n + l.items.filter((it) => it.type === 'model' && it.model === id).length, 0);
    if (used) return notify(`This model is placed ${used} ${used === 1 ? 'time' : 'times'}. Delete ${used === 1 ? 'it' : 'those'} from the plan first.`);
    const list = modelsRef.current.filter((m) => m.id !== id);
    updateModels(list);
    dropModelsExcept(list.map((m) => m.id));
    if (itemModelId === id) { setItemModelId(null); setItemType('bed'); }
  };

  const exportGLB = useCallback(async () => {
    if (!plan || !viewerRef.current) return;
    setBusy('Exporting 3D model…');
    try {
      const glb = await viewerRef.current.exportGLB();
      const p = await saveFile(`${baseName}.glb`, [{ name: 'glTF binary', extensions: ['glb'] }], glb);
      if (p) notify('3D model exported. Open it in Blender, SketchUp, Windows 3D Viewer and similar apps.');
    } catch (e) { notify('Export failed: ' + e.message); }
    finally { setBusy(''); }
  }, [plan, baseName, notify]);

  /** Export the building model as IFC (for Revit, ArchiCAD and other BIM software). */
  const exportIFC = useCallback(async () => {
    if (!plan) return;
    if (roomsAll.length < levels.length) return notify('Still working out the rooms; try again in a moment.');
    setBusy('Exporting BIM model (IFC)…');
    await new Promise((r) => setTimeout(r, 30)); // let the busy note show
    try {
      const model = buildModel({ name: baseName, levels, rooms: roomsAll, roomInfo: roomInfoAll, settings, ppm, width: plan.width, height: plan.height });
      const text = writeIfc(model, { fileName: `${baseName}.ifc`, projectKey: baseName });
      setBusy('');
      const p = await saveFile(`${baseName}.ifc`, [{ name: 'IFC (BIM model)', extensions: ['ifc'] }], text);
      const counts = model.storeys.reduce((c, s) => ({ walls: c.walls + s.walls.length, rooms: c.rooms + s.spaces.length }), { walls: 0, rooms: 0 });
      if (p) notify(`BIM model exported: ${model.storeys.length} ${model.storeys.length === 1 ? 'floor' : 'floors'}, ${counts.walls} walls, ${counts.rooms} rooms. Open it in Revit, ArchiCAD, BricsCAD or an IFC viewer.`
        + (calibrated ? '' : ' The scale has not been measured, so its sizes are estimates: use Measure to set it.'));
    } catch (e) {
      console.error(e);
      notify('IFC export failed: ' + e.message);
    } finally { setBusy(''); }
  }, [plan, levels, roomsAll, roomInfoAll, settings, ppm, baseName, calibrated, notify]);

  /** Room schedule and area report, from the same building model as the IFC export. */
  const [schedule, setSchedule] = useState(null);
  const openSchedule = useCallback(() => {
    if (!plan) return;
    if (roomsAll.length < levels.length) return notify('Still working out the rooms; try again in a moment.');
    try {
      const model = buildModel({ name: baseName, levels, rooms: roomsAll, roomInfo: roomInfoAll, settings, ppm, width: plan.width, height: plan.height });
      const sc = buildSchedules(model);
      setSchedule({ sc, html: scheduleHtml(sc, { title: baseName, estimated: !calibrated }) });
    } catch (e) {
      console.error(e);
      notify('Could not make the report: ' + e.message);
    }
  }, [plan, levels, roomsAll, roomInfoAll, settings, ppm, baseName, calibrated, notify]);

  /** High-quality (path-traced) picture of the 3D view. It can be stopped early; it keeps what it has. */
  const hqAbort = useRef(null);
  const [hqProgress, setHqProgress] = useState(null); // { stage, done } while rendering
  const exportHQ = useCallback(async () => {
    if (!plan || !viewerRef.current || hqAbort.current) return;
    const ac = new AbortController();
    hqAbort.current = ac;
    setHqProgress({ stage: 'starting', done: null });
    window.plan3d?.setBackgroundThrottling?.(false);
    let png;
    try {
      png = await viewerRef.current.renderImageHQ(1600, { samples: 128, signal: ac.signal, onProgress: (p) => setHqProgress(p) });
    } catch (e) {
      console.error(e);
      notify(`The high-quality render did not work: ${e.message}. The normal 📷 render still works.`);
    } finally { hqAbort.current = null; setHqProgress(null); window.plan3d?.setBackgroundThrottling?.(true); }
    if (!png) return;
    const p = await saveFile(`${baseName}-render.png`, [{ name: 'PNG image', extensions: ['png'] }], png);
    if (p) notify('High-quality render saved (1600 px wide).');
  }, [plan, baseName, notify]);

  const exportPNG = useCallback(async () => {
    if (!plan || !viewerRef.current) return;
    setBusy('Rendering image…');
    let png;
    try { png = await viewerRef.current.renderImage(2560); } finally { setBusy(''); }
    const p = await saveFile(`${baseName}-3d.png`, [{ name: 'PNG image', extensions: ['png'] }], png);
    if (p) notify(`Image saved (2560 px wide).${settings.look === 'realistic' ? '' : ' For sky, grass and soft shading, set Look to Realistic under 3D model.'}`);
  }, [plan, baseName, notify, settings.look]);

  // ------------------------------------------------------------ selection edits
  const selWall = one?.kind === 'wall' ? doc.walls.find((w) => w.id === one.id) : null;
  const selOpening = one?.kind === 'opening' ? doc.openings.find((o) => o.id === one.id) : null;
  const selItem = one?.kind === 'item' ? doc.items.find((x) => x.id === one.id) : null;
  const selModel = selItem?.type === 'model' ? userModels.find((m) => m.id === selItem.model) || null : null;

  const deleteSelection = useCallback((fill = false) => {
    if (!selection.length) return;
    if (selection.length > 1) {
      const r = deleteParts(doc, selection);
      commit(r.walls, r.openings, r.items);
    } else if (one.kind === 'item') commit(doc.walls, doc.openings, doc.items.filter((x) => x.id !== one.id));
    else if (one.kind === 'wall') commit(doc.walls.filter((w) => w.id !== one.id), doc.openings);
    else {
      const o = doc.openings.find((x) => x.id === one.id);
      const walls = fill && o ? [...doc.walls, { id: newId('w'), x1: o.x1, y1: o.y1, x2: o.x2, y2: o.y2, thickness: o.thickness }] : doc.walls;
      commit(walls, doc.openings.filter((x) => x.id !== one.id));
    }
    setSelection([]);
  }, [selection, one, doc, commit]);

  // ------------------------------------------------------------ several things at once: move, copy, paste
  /** Room names and finishes of the rooms whose walls are all in the selection: they move and copy with it. */
  const carriedRooms = (sel) => {
    const labels = roomsData.labels;
    if (!labels) return [];
    const keys = selSet(sel);
    return roomNameList.filter((n) => {
      if ((n.level || 0) !== li) return false;
      const id = labelAt(labels, n.x, n.y);
      if (!id) return false;
      const ws = roomParts(id, labels, plan.width, plan.height, ppm, doc.walls, doc.openings).sel.filter((s) => s.kind === 'wall');
      return ws.length >= 3 && ws.every((s) => keys.has(selKey(s)));
    });
  };
  const moveSel = (sel, dx, dy) => {
    if (!sel.length || (!dx && !dy)) return;
    const r = moveParts(doc, sel, dx, dy);
    const carried = new Set(carriedRooms(sel));
    commit(r.walls, r.openings, r.items, carried.size ? (list) => list.map((n) => (carried.has(n) ? { ...n, x: n.x + dx, y: n.y + dy } : n)) : undefined);
    setSelection(r.sel);
  };
  const rotateSel = () => {
    const r = rotateParts(doc, selection, drawing ? snapM * ppm : 1);
    if (!r) return;
    const carried = new Set(carriedRooms(selection));
    commit(r.walls, r.openings, r.items, carried.size ? (list) => list.map((n) => { if (!carried.has(n)) return n; const [x, y] = r.rotate(n.x, n.y); return { ...n, x, y }; }) : undefined);
  };
  /** Copy what is selected; a room picked by double-click is copied with its walls cut back to the room. */
  const makeClip = () => {
    const rs = roomSel.current;
    const clip = copyParts(doc, selection, rs && rs.sel === selection && rs.level === li ? rs.clip : null);
    if (clip) clip.rooms = carriedRooms(selection).map(({ level, ...n }) => n);
    return clip;
  };
  const copySel = (cut = false) => {
    const clip = makeClip();
    if (!clip) { if (selection.length) notify('Doors and windows are copied together with their walls.'); return; }
    clipboard.current = clip;
    if (cut) deleteSelection();
    else notify(`Copied ${describeSel(selection)}. Ctrl+V pastes it where the mouse is.`);
  };
  /** Paste onto a floor. at: 'mouse' (centred on the mouse, or 1 m off), 'offset' (1 m off), 'place' (where it was). */
  const pasteClip = (clip, level, at) => {
    if (!clip) return null;
    const target = levels[level];
    const g = drawing ? snapM * ppm : 1;
    const snap = (v) => (g ? Math.round(v / g) * g : v);
    let dx = 0, dy = 0;
    const cur = cursorRef.current;
    if (at === 'mouse' && cur && view !== '3d') { dx = snap(cur[0] - clip.cx); dy = snap(cur[1] - clip.cy); }
    else if (at !== 'place') { dx = snap(ppm); dy = snap(ppm); }
    const r = pasteParts(target, clip, dx, dy);
    if (!r.sel.length) { notify(`Nothing to paste: it is all already on ${target.name}.`); return null; }
    const names = (clip.rooms || []).map((n) => ({ ...n, x: n.x + dx, y: n.y + dy, level }));
    commitTo(level, r.walls, r.openings, r.items, names.length ? (list) => [...list, ...names] : undefined);
    if (level !== li) setLevel(level);
    setSelection(r.sel);
    return r;
  };
  const copyToFloor = (level) => {
    const clip = makeClip();
    if (!clip) return notify('Doors and windows are copied together with their walls.');
    if (pasteClip(clip, level, 'place')) notify(`Copied to ${levels[level].name}, in the same place.`);
  };
  const pickRoom = (id) => {
    const r = roomParts(id, roomsData.labels, plan.width, plan.height, ppm, doc.walls, doc.openings, doc.items);
    roomSel.current = { sel: r.sel, clip: r.clip, level: li };
    setSelection(r.sel);
    const rm = roomsData.rooms.find((x) => x.id === id);
    if (rm) setOpenRoom({ level: li, x: rm.label[0], y: rm.label[1] });
  };
  const openRoomId = openRoom && openRoom.level === li ? labelAt(roomsData.labels, openRoom.x, openRoom.y) : 0;

  /** Bend the selected wall into an arc (bulge in metres, to its left or right), as a chain of short walls. */
  const bendWall = (m) => {
    if (!selWall || !m) return;
    const parts = arcWall(selWall, m * ppm, 0.4 * ppm, newId);
    commit(doc.walls.flatMap((w) => (w.id === selWall.id ? parts : [w])), doc.openings);
    setSelection(parts.map((p) => ({ kind: 'wall', id: p.id })));
    notify(`Bent into an arc of ${parts.length} pieces. They stay selected together; Ctrl+Z undoes it.`);
  };
  const updateWall = (patch) => commit(doc.walls.map((w) => (w.id === selWall.id ? { ...w, ...patch } : w)), doc.openings);
  const updateOpening = (patch) => commit(doc.walls, doc.openings.map((o) => (o.id === selOpening.id ? { ...o, ...patch } : o)));
  const updateItem = (fn) => commit(doc.walls, doc.openings, doc.items.map((x) => (x.id === selItem.id ? fn(x) : x)));
  // Outside finish of the selected walls (all of them when several are selected); '' = the building's finish.
  const selWalls = selection.filter((s) => s.kind === 'wall').map((s) => doc.walls.find((w) => w.id === s.id)).filter(Boolean);
  const setWallsFacade = (id) => {
    const ids = new Set(selWalls.map((w) => w.id));
    commit(doc.walls.map((w) => { if (!ids.has(w.id)) return w; const { facade, ...rest } = w; return id ? { ...rest, facade: id } : rest; }), doc.openings);
  };
  // The separate buildings on this floor (a house, a shed beside it): which one each wall belongs to.
  const buildingOfWall = useMemo(() => (doc ? wallBuildings(doc.walls, doc.openings, ppm) : new Map()), [doc?.walls, doc?.openings, ppm]);
  // The walls of the building(s) the selected walls belong to, and that building's own roof if it has one.
  const selBuildings = new Set(selWalls.map((w) => buildingOfWall.get(w.id)).filter((k) => k != null));
  const buildingWalls = selBuildings.size ? doc.walls.filter((w) => selBuildings.has(buildingOfWall.get(w.id))) : [];
  const buildingRoof = buildingWalls.find((w) => w.roof)?.roof || null;
  const setBuildingRoof = (roof) => {
    const ids = new Set(buildingWalls.map((w) => w.id));
    commit(doc.walls.map((w) => { if (!ids.has(w.id)) return w; const { roof: _old, ...rest } = w; void _old; return roof ? { ...rest, roof } : rest; }), doc.openings);
  };
  // Stairs, a lift, columns…: the selected items copied to the same place on every other floor.
  const repeatable = selection.filter((s) => s.kind === 'item').map((s) => doc.items.find((x) => x.id === s.id))
    .filter((it) => it && !FURNITURE[it.type]?.site && !FURNITURE[it.type]?.note);
  const repeatOnFloors = () => {
    let added = 0;
    const floors = new Set();
    const next = levels.map((l, i) => {
      if (i === li) return l;
      const extra = [];
      for (const it of repeatable) {
        // Stairs rise one storey: none on the top floor, where they would run into the roof.
        if (it.type === 'stairs' && i === levels.length - 1) continue;
        if ((l.items || []).some((x) => x.type === it.type && Math.hypot(x.x - it.x, x.y - it.y) < 0.2 * ppm)) continue;
        extra.push({ ...it, id: newId('f') });
      }
      if (!extra.length) return l;
      added += extra.length; floors.add(i);
      return { ...l, items: [...(l.items || []), ...extra] };
    });
    if (!added) { notify('Every floor already has it in that place.'); return; }
    setLevels(next);
    notify(`Added to ${floors.size} floor${floors.size > 1 ? 's' : ''}. Ctrl+Z undoes it.`);
  };
  // A shed or garage built onto the house: its walls marked as a building of their own (its own roof).
  const selOwnIds = new Set(selWalls.map((w) => w.building).filter(Boolean));
  const setOwnBuilding = (on) => {
    const sel = new Set(selWalls.map((w) => w.id)), id = 'b' + Math.random().toString(36).slice(2, 8);
    commit(doc.walls.map((w) => {
      if (on) return sel.has(w.id) ? { ...w, building: id } : w;
      if (!selOwnIds.has(w.building)) return w;
      const { building: _b, ...rest } = w; void _b; return rest;
    }), doc.openings);
  };
  // Changing a wall's type also gives it that type's thickness.
  const setSelWallKind = (kind) => updateWall({ kind, thickness: Math.max(1, thickM[kind] * ppm) });

  // Which end of the selected wall moves when its length is typed in (1 = start, 2 = end).
  const [growEnd, setGrowEnd] = useState(2);
  const setWallLength = (m) => {
    const r = resizeWall(doc.walls, doc.openings, selWall.id, m * ppm, growEnd);
    if (r) commit(r.walls, r.openings);
    else notify('That length does not fit: another wall would shrink to nothing.');
  };
  const span = selOpening ? openingSpan(doc.walls, doc.openings, selOpening.id) : null;
  const placeSel = (offsetPx, widthPx) => {
    const r = placeOpening(doc.walls, doc.openings, selOpening.id, offsetPx, widthPx);
    if (r) commit(r.walls, r.openings);
    else notify(`That does not fit. This stretch of wall is ${(span.total / ppm).toFixed(2)} m long.`);
  };
  const setOpeningWidth = (m) => {
    const w = m * ppm;
    const off = Math.max(0, Math.min(span.total - w, span.offset + (span.width - w) / 2)); // keep it centred
    placeSel(off, w);
  };

  // ------------------------------------------------------------ keyboard + menu
  useEffect(() => {
    const onKey = (e) => {
      if (document.pointerLockElement) return;
      const mod = e.ctrlKey || e.metaKey;
      // Save, open and new work everywhere, also while a field in the side panels has the focus.
      if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); saveSoon(true); return; }
      if (mod && !e.shiftKey && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 's') { e.preventDefault(); saveSoon(); return; }
        if (k === 'o') { e.preventDefault(); openPlan(); return; }
        if (k === 'n') { e.preventDefault(); setAskNewDrawing(true); return; }
      }
      // Everything else is left to text fields, sliders and lists (typing, Ctrl+Z / Ctrl+C in a name, arrow keys…).
      if (e.target.closest('input, select, textarea')) return;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (mod && plan && view !== '3d') {
        const k = e.key.toLowerCase();
        if (k === 'a') { e.preventDefault(); setSelection(selectAll(doc)); return; }
        if (k === 'c' && selection.length) { e.preventDefault(); copySel(); return; }
        if (k === 'x' && selection.length) { e.preventDefault(); copySel(true); return; }
        if (k === 'v' && clipboard.current) { e.preventDefault(); pasteClip(clipboard.current, li, e.shiftKey ? 'place' : 'mouse'); return; }
        if (k === 'd' && selection.length) { e.preventDefault(); const c = makeClip(); if (c) pasteClip(c, li, 'offset'); return; }
      }
      if (mod) return;
      if (e.key.startsWith('Arrow') && selection.length && view !== '3d') {
        // Nudge: one grid step (5 cm on scans), ten with Shift.
        e.preventDefault();
        const step = (drawing && snapM ? snapM : 0.05) * ppm * (e.shiftKey ? 10 : 1);
        const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        moveSel(selection, Math.round(dx * step * 10) / 10, Math.round(dy * step * 10) / 10);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') { deleteSelection(one?.kind === 'opening'); return; }
      if (e.key === 'Escape') { setSelection([]); setTool('select'); return; }
      const t = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase());
      if (t && plan) setTool(t.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // re-bound every render: the handlers read the current selection, floor and clipboard

  useEffect(() => {
    if (!window.plan3d) return;
    return window.plan3d.onMenu((ch) => {
      if (ch === 'new-drawing') setAskNewDrawing(true);
      if (ch === 'open') openPlan();
      if (ch === 'open-project') openProject();
      if (ch === 'open-ifc') openIfcModel();
      if (ch === 'save-project') saveSoon();
      if (ch === 'save-project-as') saveSoon(true);
      // Closing with unsaved changes and the user chose Save: close once it is saved (not if the save was cancelled).
      if (ch === 'save-and-close') saveSoon().then((ok) => { if (ok) window.plan3d.closeNow(); });
      if (ch === 'export-glb') exportGLB();
      if (ch === 'export-ifc') exportIFC();
      if (ch === 'export-png') exportPNG();
      if (ch === 'export-pdf' && plan) setAskPrint(true);
    });
  }, [openPlan, openProject, saveProject, exportGLB, exportIFC, exportPNG, plan]);

  // Drag and drop a plan file anywhere.
  const onDrop = async (e) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files[0];
    if (!f) return;
    if (/\.plan3d$/i.test(f.name)) return notify('Use “Open project” for .plan3d files.');
    if (/\.ifc$/i.test(f.name)) return openIfcModel({ name: f.name, text: await f.text() });
    openPlan({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  };

  const totalArea = roomsData.rooms.reduce((s, r) => s + r.areaPx, 0);
  const toolInfo = TOOLS.find((t) => t.id === tool);
  const set = (k) => (e) => setSettings((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'range' || e.target.type === 'number' ? parseFloat(e.target.value) : e.target.value }));

  return (
    <div className="app" onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={onDrop}>
      <header className="toolbar">
        <div className="brand"><span className="logo">◧</span> Plan3D</div>
        <div className="group">
          <button onClick={() => setAskNewDrawing(true)} title="New drawing: draw a floor plan from scratch (Ctrl+N)">New</button>
          <button onClick={() => openPlan()} title="Open floor plan (Ctrl+O)">Open plan</button>
          <button onClick={openProject}>Open project</button>
          <button onClick={() => saveSoon()} disabled={!plan}
            title={projectPath ? `Save to ${fileName(projectPath)} (Ctrl+S). Ctrl+Shift+S saves a copy elsewhere.` : 'Save project (Ctrl+S)'}>Save{unsaved ? ' •' : ''}</button>
        </div>
        <div className="group tools">
          {TOOLS.map((t) => (
            <button key={t.id} className={tool === t.id ? 'active' : ''} disabled={!plan} onClick={() => setTool(t.id)} title={`${t.label} (${t.key})`}>
              <span className="ic">{t.icon}</span><span className="lbl">{t.label}</span>
            </button>
          ))}
        </div>
        <div className="group">
          <button onClick={undo} disabled={!history.past.length} title="Undo (Ctrl+Z)">↶</button>
          <button onClick={redo} disabled={!history.future.length} title="Redo (Ctrl+Y)">↷</button>
        </div>
        <div className="group seg">
          {['2d', 'split', '3d'].map((v) => (
            <button key={v} className={view === v ? 'active' : ''} onClick={() => setView(v)}>{v === 'split' ? '2D | 3D' : v.toUpperCase()}</button>
          ))}
        </div>
        <div className="spacer" />
        <div className="group">
          <button onClick={() => setAskPrint(true)} disabled={!plan} title="Print the 2D plan to scale, or save it as PDF (Ctrl+Shift+P)" aria-label="Print plan or save as PDF">🖨</button>
          <button onClick={exportPNG} disabled={!plan} title="Render the 3D view as a large image (PNG, 2560 px)">📷</button>
          <button onClick={exportHQ} disabled={!plan || !!hqProgress} title="High-quality render of the 3D view: real reflections, light bouncing between surfaces and daylight from the sky (path tracing). Takes one to a few minutes.">📷✨</button>
          <button onClick={openSchedule} disabled={!plan} title="Room schedule and area report: rooms, floor areas, doors and windows, walls. Save it as PDF or for Excel.">📋 Areas</button>
          <button onClick={exportIFC} disabled={!plan} title="Export a BIM model (IFC) with walls, doors, windows, rooms, floors and roof, for Revit, ArchiCAD, BricsCAD and IFC viewers (Ctrl+Shift+E)">⬇ IFC</button>
          <button className="primary" onClick={exportGLB} disabled={!plan} title="Export the 3D model as GLB, for Blender, SketchUp and others">⬇ Export 3D</button>
        </div>
      </header>

      <div className="body">
        <aside className="sidebar left">
          {plan ? (
            <>
              {drawing && (
                <Section title="Drawing">
                  <div className="row"><span>Page</span><b>{page.w} × {page.h} m</b></div>
                  <PageSizer page={page} onApply={resizePage} />
                  <label className="field"><span>Snap to grid</span>
                    <select value={snapM} onChange={(e) => setSnapM(parseFloat(e.target.value))}>
                      {SNAP_STEPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </label>
                  <p className="muted small">Sizes are exact: everything is drawn in metres. Wall ends always snap to other wall ends.</p>
                  <button className="wide" onClick={() => setAskTemplateName(true)} title="Keep this drawing, all floors included, as a starting point under New">☆ Save as template…</button>
                </Section>
              )}
              {!drawing && (<>
              <Section title="Detection">
                <p className="muted small">{planName} · {plan.width}×{plan.height}px</p>
                <Slider label="Ink darkness" value={params.threshold ?? detectInfo?.threshold ?? 128} min={40} max={240} step={1}
                  auto={params.threshold === null} onChange={(v) => setParams((p) => ({ ...p, threshold: v }))} onAuto={() => setParams((p) => ({ ...p, threshold: null }))}
                  fmt={(v) => v} help="Pixels darker than this count as ink. Raise it for faint scans." />
                <Slider label="Min. wall thickness" value={params.minThickness ?? detectInfo?.minThickness ?? 4} min={2} max={40} step={1}
                  auto={params.minThickness === null} onChange={(v) => setParams((p) => ({ ...p, minThickness: v }))} onAuto={() => setParams((p) => ({ ...p, minThickness: null }))}
                  fmt={(v) => `${v}px`} help="Strokes thinner than this are ignored (text, furniture, dimensions)." />
                <button className="wide" onClick={() => runDetect(params)} disabled={!!busy}>↻ Detect again</button>
                <p className="muted small">Detecting again replaces the walls, doors and windows of the ground floor (Ctrl+Z brings them back). Furniture and other floors stay.</p>
                <button className="wide" disabled={!roomsData.labels || !doc.walls.length}
                  onClick={() => { commit(classifyWalls(doc.walls, roomsData.labels, plan.width, plan.height, true), doc.openings); notify('Walls marked exterior or interior by which side the outside is on.'); }}
                  title="Walls with the outside on one side become exterior, walls between rooms interior. Thicknesses stay as they are.">Find wall types again</button>
              </Section>

              <Section title="Scale">
                <div className="row"><span>1 m =</span><b>{ppm.toFixed(1)} px</b>
                  <span className={`badge ${calibrated ? 'ok' : 'warn'}`}>{calibrated ? 'calibrated' : 'estimated'}</span></div>
                {!calibrated && <p className="muted small">Sizes are a guess. Use <b>Measure</b> on a dimension line or a wall of known length to set the real scale.</p>}
                <button className="wide" onClick={() => setTool('measure')}>📏 Set scale</button>
              </Section>
              </>)}

              <Section title={gaps.length ? `Gaps in walls (${gaps.length})` : 'Gaps in walls'}>
                {gaps.length ? (<>
                  <p className="muted small">{gaps.length === 1 ? 'One wall stops' : `${gaps.length} walls stop`} just short of another (red rings). A room with a gap does not close, so it gets no floor colour or area.</p>
                  <button className="wide primary" onClick={() => { commit(closeGaps(doc.walls, gaps), doc.openings); notify(gaps.length === 1 ? 'Gap closed.' : `${gaps.length} gaps closed.`); }}
                    title="Extend the walls until they meet (or bridge the gap with a short wall). Ctrl+Z undoes it.">Close {gaps.length === 1 ? 'the gap' : `all ${gaps.length} gaps`}</button>
                </>) : <p className="muted small">No gaps found{levels.length > 1 ? ' on this floor' : ''}.</p>}
                <NumField label="Largest gap to look for (m)" value={gapM} step={0.05} min={0.02} onCommit={(v) => setGapM(Math.min(v, 2))} />
              </Section>

              <Section title={`Floors (${levels.length})`}>
                <label className="field"><span>Name of this floor</span>
                  <input type="text" key={doc.id} defaultValue={doc.name} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== doc.name && renameFloor(e.target.value.trim())}
                    onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
                </label>
                <NumField label="Wall height of this floor (m)" value={+levelWallHeight(levels[li], settings).toFixed(3)} step={0.05} min={0.3} onCommit={(m) => setFloorWallHeight(m)} />
                {levels[li]?.wallHeight > 0
                  ? <button className="wide" onClick={() => setFloorWallHeight(null)}>Use the building's wall height ({settings.wallHeight.toFixed(2)} m)</button>
                  : levels.length > 1 && <p className="muted small">Floors can have their own wall height, such as a tall ground floor; the floors above move up with it.</p>}
                <button className="wide" onClick={addFloor} title="New floor straight above this one, starting with its outer walls">＋ Add floor above</button>
                {li > 0 && (
                  <button className="wide" onClick={importFloorPlan} disabled={!!busy}
                    title={`Detect the walls, doors and windows on a separate plan of ${doc.name} and line them up with the floor below. Replaces what is drawn on ${doc.name}.`}>
                    📄 Plan for {doc.name} from a file…</button>
                )}
                {doc.underlay && (
                  <div className="floor-fit">
                    <p className="muted small">{doc.name} uses its own plan ({doc.underlay.name}). If it does not sit on the floor below, move or resize it here; walls, doors, furniture and room names move with it.</p>
                    <div className="fit-row">
                      <div className="pad4">
                        <span />
                        <button onClick={() => nudgeFloor(0, -1)} title="Move up 5 cm" aria-label="Move this floor up 5 cm">↑</button>
                        <span />
                        <button onClick={() => nudgeFloor(-1, 0)} title="Move left 5 cm" aria-label="Move this floor left 5 cm">←</button>
                        <span />
                        <button onClick={() => nudgeFloor(1, 0)} title="Move right 5 cm" aria-label="Move this floor right 5 cm">→</button>
                        <span />
                        <button onClick={() => nudgeFloor(0, 1)} title="Move down 5 cm" aria-label="Move this floor down 5 cm">↓</button>
                        <span />
                      </div>
                      <div className="fit-size">
                        <button onClick={() => scaleFloor(1 / 1.005)} title="Make this floor 0.5% smaller">− Smaller</button>
                        <button onClick={() => scaleFloor(1.005)} title="Make this floor 0.5% larger">＋ Larger</button>
                      </div>
                    </div>
                    {li > 0 && <button className="wide" onClick={refitFloor} title={`Scale and move ${doc.name} so its outer walls sit on those of ${levels[li - 1].name}`}>Fit to {levels[li - 1].name}</button>}
                    <button className="wide" onClick={removeUnderlay} title="Stop showing this floor's plan image; what is drawn stays">Hide plan image</button>
                  </div>
                )}
                {levels.length > 1 && <button className="wide danger" onClick={deleteFloor}>Delete {doc.name}</button>}
                {levels.length > 1 && <p className="muted small">The floor below shows faintly in grey. Stairs on it cut an opening in this floor. For outside stairs, add a <b>Balcony / gallery</b> here at the top of the stairs and a door in the wall.</p>}
              </Section>

              <Section title="Selection">
                {!selection.length && <p className="muted small">Nothing selected. Double-click a room to pick it with its walls and furniture; Shift+drag a box to pick several things.</p>}
                {selection.length > 1 && (
                  <>
                    <div className="row"><b>{selection.length} selected</b></div>
                    <p className="muted small">{cap(describeSel(selection))}.</p>
                    <div className="seg full">
                      <button onClick={() => copySel()} title="Copy (Ctrl+C). Paste with Ctrl+V where the mouse is.">⧉ Copy</button>
                      <button onClick={() => { const c = makeClip(); if (c) pasteClip(c, li, 'offset'); }} title="Duplicate, 1 m to the side (Ctrl+D)">⿻ Duplicate</button>
                      <button onClick={rotateSel} title="Turn a quarter turn clockwise">⟳ Rotate</button>
                    </div>
                    <button className="wide danger" onClick={() => deleteSelection()}>Delete {selection.length} things</button>
                    <p className="muted small">Drag any of them to move them all; walls joined on stretch along. Arrow keys nudge (Shift: ten times as far).</p>
                  </>
                )}
                {levels.length > 1 && selection.length > 0 && !(one?.kind === 'opening') && (
                  <label className="field"><span>Copy to another floor, same place</span>
                    <select value="" onChange={(e) => e.target.value !== '' && copyToFloor(+e.target.value)}>
                      <option value="">Choose a floor…</option>
                      {levels.map((l, i) => (i === li ? null : <option key={l.id} value={i}>{l.name}</option>))}
                    </select>
                  </label>
                )}
                {selWall && (
                  <>
                    <div className="seg full">
                      {['exterior', 'interior'].map((k) => (
                        <button key={k} className={selWall.kind === k ? 'active' : ''} onClick={() => setSelWallKind(k)}
                          title={`Make this an ${k} wall (${thickM[k]} m thick)`}>{cap(k)}</button>
                      ))}
                    </div>
                    <NumField label="Length (m)" value={+(len(selWall) / ppm).toFixed(3)} step={0.05} min={0.05} onCommit={setWallLength} />
                    <div className="field"><span className="muted small">A new length moves the</span>
                      <div className="seg full">
                        {[1, 2].map((e) => {
                          const me = e === 1 ? [selWall.x1, selWall.y1] : [selWall.x2, selWall.y2];
                          const other = e === 1 ? [selWall.x2, selWall.y2] : [selWall.x1, selWall.y1];
                          return <button key={e} className={growEnd === e ? 'active' : ''} onClick={() => setGrowEnd(e)}>{cap(sideName(me, other))} end</button>;
                        })}
                      </div>
                    </div>
                    <NumField label="Thickness (m)" value={+(selWall.thickness / ppm).toFixed(3)} step={0.01} min={0.02}
                      onCommit={(v) => updateWall({ thickness: Math.max(1, v * ppm) })} />
                    <BendField length={len(selWall) / ppm} onBend={bendWall} />
                    {selWall.kind === 'exterior' && <FacadePicker label="Outside finish" value={selWall.facade || ''} building={settings.facade} onPick={setWallsFacade} />}
                    <button className="wide danger" onClick={() => deleteSelection()}>Delete wall</button>
                  </>
                )}
                {selOpening && (
                  <>
                    <div className="seg full">
                      {['door', 'window'].map((t) => (
                        <button key={t} className={selOpening.type === t ? 'active' : ''} onClick={() => updateOpening({ type: t })}>{t === 'door' ? '🚪 Door' : '🪟 Window'}</button>
                      ))}
                    </div>
                    <div className="field"><span>Kind</span>
                      <div className="seg full">
                        {(selOpening.type === 'door' ? DOOR_STYLES : WINDOW_STYLES).map((x) => (
                          <button key={x.id} className={openingStyle(selOpening) === x.id ? 'active' : ''} onClick={() => updateOpening({ style: x.id })}>{x.name}</button>
                        ))}
                      </div>
                    </div>
                    {selOpening.type === 'door' && ['single', 'double'].includes(openingStyle(selOpening)) && (
                      <div className="seg full">
                        {openingStyle(selOpening) === 'single' && <button onClick={() => updateOpening({ hinge: selOpening.hinge === 2 ? 1 : 2 })} title="Move the hinges to the other side of the doorway">⇆ Flip hinge</button>}
                        <button onClick={() => updateOpening({ swing: selOpening.swing === -1 ? 1 : -1 })} title="Open into the room on the other side">⇅ Flip swing</button>
                      </div>
                    )}
                    {(() => {
                      // Its own heights; until changed it uses the building's (3D model panel).
                      const hts = openingHeights(selOpening, settings);
                      const own = selOpening.height != null || selOpening.sill != null || selOpening.top != null;
                      return (
                        <>
                          {selOpening.type === 'door'
                            ? <NumField label="Height (m)" value={+hts.z1.toFixed(3)} step={0.05} min={1.5} onCommit={(m) => updateOpening({ height: m })} />
                            : (
                              <>
                                {openingStyle(selOpening) !== 'french' && <NumField label="Sill height (m)" value={+hts.z0.toFixed(3)} step={0.05} min={0} onCommit={(m) => updateOpening({ sill: Math.min(m, hts.z1 - 0.2) })} />}
                                <NumField label="Top (m)" value={+hts.z1.toFixed(3)} step={0.05} min={0.3} onCommit={(m) => updateOpening({ top: Math.max(m, hts.z0 + 0.2) })} />
                              </>
                            )}
                          {own
                            ? <button className="wide" onClick={() => updateOpening({ height: undefined, sill: undefined, top: undefined })}>Use the building's {selOpening.type === 'door' ? 'door height' : 'window heights'}</button>
                            : <p className="muted small">Set here for this {selOpening.type} only; the building's heights are under <i>3D model</i>.</p>}
                        </>
                      );
                    })()}
                    {span && (
                      <>
                        <NumField label="Width (m)" value={+(span.width / ppm).toFixed(3)} step={0.05} min={0.1} onCommit={setOpeningWidth} />
                        <NumField label={`Distance from ${sideName(span.start, span.end)} (m)`} value={+(span.offset / ppm).toFixed(3)} step={0.05} min={0}
                          onCommit={(m) => placeSel(m * ppm, span.width)} />
                        <NumField label={`Distance from ${sideName(span.end, span.start)} (m)`} value={+(span.rest / ppm).toFixed(3)} step={0.05} min={0}
                          onCommit={(m) => placeSel(span.total - span.width - m * ppm, span.width)} />
                        <p className="muted small">Measured to the end of this stretch of wall: {(span.total / ppm).toFixed(2)} m in all.</p>
                      </>
                    )}
                    <button className="wide" onClick={() => deleteSelection(true)}>Replace with wall</button>
                    <button className="wide danger" onClick={() => deleteSelection(false)}>Remove (leave open)</button>
                  </>
                )}
                {selection.length > 1 && selWalls.length === selection.length && selWalls.some((w) => w.kind === 'exterior') && (
                  <FacadePicker label={`Outside finish of these ${selWalls.length} walls`} value={selWalls.every((w) => w.facade === selWalls[0].facade) ? selWalls[0].facade || '' : null}
                    building={settings.facade} onPick={setWallsFacade} />
                )}
                {buildingWalls.length > 0 && (
                  <>
                    <label className="field"><span>{selBuildings.size > 1 ? 'Roof of these buildings' : 'Roof of this building'}</span>
                      <select value={buildingRoof ? buildingRoof.kind : 'same'}
                        onChange={(e) => { const v = e.target.value; setBuildingRoof(v === 'same' ? null : { kind: v, pitch: buildingRoof?.pitch ?? settings.roofPitch, overhang: buildingRoof?.overhang ?? settings.roofOverhang }); }}>
                        <option value="same">Same as the others ({ROOF_KINDS.find(([k]) => k === settings.roof)?.[1] || 'No roof'})</option>
                        {ROOF_KINDS.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
                      </select>
                    </label>
                    {buildingRoof && buildingRoof.kind !== 'none' && (<>
                      {buildingRoof.kind !== 'flat' && <NumField label="Its roof pitch (°)" value={buildingRoof.pitch} step={1} min={buildingRoof.kind === 'shed' ? 2 : 10}
                        onCommit={(v) => setBuildingRoof({ ...buildingRoof, pitch: Math.max(buildingRoof.kind === 'shed' ? 2 : 10, Math.min(50, v)) })} />}
                      <NumField label="Its overhang (m)" value={buildingRoof.overhang} step={0.05} min={0}
                        onCommit={(v) => setBuildingRoof({ ...buildingRoof, overhang: Math.max(0, Math.min(1.2, v)) })} />
                    </>)}
                    <p className="muted small">Each separate building (a house, a shed beside it) gets its own roof. Colour and edge are the same for all (3D model panel).</p>
                  </>
                )}
                {levels.length > 1 && repeatable.length > 0 && (
                  <>
                    <button className="wide" onClick={repeatOnFloors}>Repeat on every floor</button>
                    <p className="muted small">Puts {repeatable.length > 1 ? 'these' : 'this'} in the same place on all the other floors (for a stair core or a lift shaft). Stairs go on every floor but the top one, since each flight rises to the floor above. Floors that already have it there are left as they are.</p>
                  </>
                )}
                {selWalls.length > 0 && (selOwnIds.size > 0
                  ? <button className="wide" onClick={() => setOwnBuilding(false)}>Join to the building it is built onto</button>
                  : <>
                      <button className="wide" onClick={() => setOwnBuilding(true)}>Make {selWalls.length > 1 ? 'these walls' : 'this wall'} a building of their own</button>
                      <p className="muted small">For a shed or garage built onto the house: select all its walls (Shift-click, or Shift-drag a box), then press this. It then gets a roof of its own; a one-slope roof rises towards the house.</p>
                    </>)}
                {selItem && (
                  <>
                    <div className="row"><b>{FURNITURE[selItem.type]?.icon} {selModel ? selModel.name : selItem.type === 'model' ? 'Missing 3D model' : FURNITURE[selItem.type]?.name || selItem.type}</b></div>
                    {selItem.type === 'lift' && <p className="muted small">Make it the size of the inside of the shaft; the doors are on the side with the bar. Put a lift on every floor it stops at (copy it and paste it on the next floor).</p>}
                    {selItem.type === 'column' && <FacadePicker label="Finish" value={selItem.facade || 'boards-dark'} onPick={(id) => updateItem((x) => ({ ...x, facade: id || 'boards-dark' }))} />}
                    {FURNITURE[selItem.type]?.site && selItem.type !== 'spot' && <p className="muted small">{selItem.type === 'tree' || selItem.type === 'conifer' ? 'Width and depth set the crown; the tree is about 1.4 times (conifer 2.5 times) as tall as it is wide.' : 'Outside item: it shows in 3D and in renders.'}</p>}
                    {selItem.type === 'parking' && (() => {
                      const n = parkingSpaces(selItem, selItem.w / ppm), each = selItem.w / ppm / n;
                      return (<>
                        <NumField label="Spaces" value={n} step={1} min={1} onCommit={(v) => { const k = Math.max(1, Math.min(60, Math.round(v))); updateItem((x) => ({ ...x, spaces: k, w: k * each * ppm })); }} />
                        <NumField label="Width of a space (m)" value={+each.toFixed(2)} step={0.1} min={2} onCommit={(v) => { const e = Math.max(2, Math.min(5, v)); updateItem((x) => ({ ...x, spaces: n, w: n * e * ppm })); }} />
                        <p className="muted small">Spaces are 2.5 × 5 m to start; make one 3.6 m wide or more for wheelchair users (a row of its own). The front is open, for driving in: turn the row so it faces the street or the aisle. For a car park, put two rows facing each other with a Street (6 m) between them.</p>
                      </>);
                    })()}
                    {selItem.type === 'stairs' && (() => {
                      const o = stairOptions(selItem);
                      const seg = (label, list, value, key) => (
                        <div className="field"><span>{label}</span>
                          <div className="seg full">
                            {list.map((x) => <button key={x.id} className={value === x.id ? 'active' : ''} onClick={() => updateItem((it) => ({ ...it, [key]: x.id }))}>{x.name}</button>)}
                          </div>
                        </div>
                      );
                      return (
                        <>
                          {seg('Shape', STAIR_SHAPES, o.shape, 'shape')}
                          {o.shape !== 'straight' && seg('Turns', [{ id: 'right', name: 'Right' }, { id: 'left', name: 'Left' }], o.turn, 'turn')}
                          {seg('Style', STAIR_STYLES, o.style, 'style')}
                          {o.shape !== 'straight' && <NumField label="Flight width (m)" value={o.flightW} step={0.05} min={0.6} onCommit={(m) => updateItem((it) => ({ ...it, flightW: m }))} />}
                          <p className="muted small">{o.shape === 'straight' ? 'You go up from the front (the end without the arrow) to the back.' : o.shape === 'L' ? 'Up one side, a landing in the corner, then across the back. Width and depth are the whole stairs.' : 'Up one side, a landing across the back, then up the other side back towards the front. Make it at least two flights wide.'} The stairs rise one floor and cut an opening in the floor above.</p>
                        </>
                      );
                    })()}
                    {selItem.type === 'landing' && <p className="muted small">On an upper floor it is a balcony or gallery at floor level, with a railing along every edge that is not against a wall, another balcony or the top of stairs. Put several side by side for a long gallery. On the ground floor it is a terrace.</p>}
                    {selItem.type === 'note' ? (
                      <>
                        <label className="field"><span>Text</span>
                          <input type="text" key={selItem.id} defaultValue={selItem.text || ''} autoFocus={selItem.text === 'Text'}
                            onBlur={(e) => { const t = e.target.value.trim(); if (t && t !== selItem.text) updateItem((x) => ({ ...x, text: t, ...noteBox(t, x.size || NOTE_SIZE, ppm) })); }}
                            onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); e.stopPropagation(); }} />
                        </label>
                        <NumField label="Text height (m)" value={selItem.size || NOTE_SIZE} step={0.05} min={0.05} onCommit={(m) => updateItem((x) => ({ ...x, size: m, ...noteBox(x.text, m, ppm) }))} />
                        <p className="muted small">At 1:100 a 0.3 m high text prints 3 mm high.</p>
                      </>
                    ) : selItem.type === 'spot' ? (
                      <>
                        <NumField label="Ground height here (m)" value={selItem.level ?? 0} step={0.1} min={-10000} onCommit={(m) => updateItem((x) => ({ ...x, level: Math.round(m * 100) / 100 }))} />
                        <NumField label="Ground floor level (m)" value={floorLevel} step={0.1} min={-10000} onCommit={(m) => setSettings((st) => ({ ...st, groundLevel: Math.round(m * 100) / 100 }))} />
                        <p className="muted small">Heights are levels, and the ground floor level is in the same system. Leave it at 0 to measure from the floor (−0.50 is half a metre below it). Or type the levels from a survey and set the ground floor level to match (for example 24.50). Raise the ground floor level and the house rises out of the ground.</p>
                        <p className="muted small">{groundPlan?.count >= 3 ? `${groundPlan.count} spot heights shape the ground.` : groundPlan?.count === 2 ? 'Two spot heights: the ground slopes along the line between them. Add a third to shape it freely.' : 'One spot height: the ground is level at this height. Add more to make it slope.'} Next to the house the ground is dug out to floor level; on the downhill side the foundation shows.</p>
                      </>
                    ) : selItem.type === 'dim' ? (
                      <p className="muted small">{(lineLength(selItem.pts || []) / ppm).toFixed(2)} m. To measure something else, delete it and draw a new one.</p>
                    ) : selItem.type === 'path' ? (
                      <>
                        <div className="field"><span>Surface</span>
                          <div className="seg full">
                            {PATH_SURFACES.map((f) => <button key={f.id} className={(selItem.surface || 'paving') === f.id ? 'active' : ''} onClick={() => updateItem((x) => { const y = { ...x, surface: f.id }; return f.width && (x.pw || 0) < 4 * ppm ? setPathWidth(y, f.width * ppm) : y; })}>{f.name}</button>)}
                          </div>
                        </div>
                        <NumField label="Width (m)" value={+((selItem.pw || 0) / ppm).toFixed(3)} step={0.1} min={0.3} onCommit={(m) => updateItem((x) => setPathWidth(x, m * ppm))} />
                        <p className="muted small">{(lineLength(selItem.pts || []) / ppm).toFixed(1)} m long. To change its line, delete it and draw it again.</p>
                      </>
                    ) : selItem.type === 'model' ? (
                      <>
                        {/* Your own model keeps its proportions: any one size sets the others. */}
                        <NumField label="Width (m)" value={+(selItem.w / ppm).toFixed(3)} step={0.05} min={0.05} onCommit={(m) => updateItem((x) => scaleItem(x, (m * ppm) / x.w))} />
                        <NumField label="Depth (m)" value={+(selItem.d / ppm).toFixed(3)} step={0.05} min={0.05} onCommit={(m) => updateItem((x) => scaleItem(x, (m * ppm) / x.d))} />
                        {selModel && <NumField label="Height (m)" value={+modelHeight(selItem, ppm).toFixed(3)} step={0.05} min={0.05} onCommit={(m) => updateItem((x) => scaleItem(x, m / modelHeight(x, ppm)))} />}
                        {selModel && <button className="wide" onClick={() => updateItem((x) => ({ ...x, w: selModel.w * ppm, d: selModel.d * ppm }))}>Size as in the file ({selModel.w} × {selModel.d} m)</button>}
                        <p className="muted small">{selModel ? 'Your own 3D model. Changing one size scales the whole model.' : 'This 3D model is no longer in the project, so it shows as a grey box. Delete it and place the model again.'}</p>
                      </>
                    ) : (
                      <>
                        <NumField label="Width (m)" value={+(selItem.w / ppm).toFixed(3)} step={0.05} min={0.1} onCommit={(m) => updateItem((x) => ({ ...x, w: m * ppm }))} />
                        <NumField label="Depth (m)" value={+(selItem.d / ppm).toFixed(3)} step={0.05} min={0.1} onCommit={(m) => updateItem((x) => ({ ...x, d: m * ppm }))} />
                      </>
                    )}
                    {selItem.type !== 'spot' && <button className="wide" onClick={() => updateItem((x) => rotateItem(x, 90))} title="Rotate a quarter turn clockwise">⟳ Rotate 90°</button>}
                    <p className="muted small">Drag it to move it. It snaps to the grid and flat against walls; hold Shift to move it freely.</p>
                    <button className="wide danger" onClick={() => deleteSelection()}>Delete</button>
                  </>
                )}
              </Section>

              {tool === 'furniture' && (
                <Section title="Furniture">
                  {[['Inside and structure', FURNITURE_TYPES.filter((t) => !FURNITURE[t].site && !FURNITURE[t].note)], ['Outside', FURNITURE_TYPES.filter((t) => FURNITURE[t].site)], ['Notes and dimensions', FURNITURE_TYPES.filter((t) => FURNITURE[t].note && !FURNITURE[t].site)]].map(([title, types]) => (
                    <div key={title}>
                      <div className="sub-title">{title}</div>
                      <div className="item-grid">
                        {types.map((t) => (
                          <button key={t} className={itemType === t ? 'active' : ''} onClick={() => setItemType(t)}
                            title={`${FURNITURE[t].name}, ${FURNITURE[t].w} × ${FURNITURE[t].d} m`}>
                            <span className="ic">{FURNITURE[t].icon}</span><span className="nm">{FURNITURE[t].name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                  <div className="sub-title">Your 3D models</div>
                  {userModels.length > 0 && (
                    <div className="item-grid">
                      {userModels.map((m) => (
                        <button key={m.id} className={itemType === 'model' && itemModelId === m.id ? 'active' : ''} onClick={() => { setItemType('model'); setItemModelId(m.id); }}
                          title={`${m.name}, ${m.w} × ${m.d} m, ${m.h} m tall`}>
                          <span className="ic">📦</span><span className="nm">{m.name}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  <button className="wide" onClick={() => modelFileRef.current?.click()}>＋ Add a GLB model…</button>
                  <input ref={modelFileRef} type="file" accept=".glb,.gltf" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; importModelFile(f); }} />
                  {itemType === 'model' && itemModelId ? (
                    <>
                      <p className="muted small">Click on the plan to place it. Its front (+Z in the file) faces the same way as the front of other furniture; rotate it if it does not.</p>
                      <button className="wide danger" onClick={() => removeModel(itemModelId)}>Remove this model from the project</button>
                    </>
                  ) : !userModels.length && (
                    <p className="muted small">Trees, cars, people or furniture as .glb files, for example from Blender, SketchUp, Sketchfab or Poly Haven. They are kept inside the project file.</p>
                  )}
                  {itemType === 'spot' && <p className="muted small">Click where you know the height of the ground, then type it on the left. With three or more the ground slopes in 3D, and contour lines show on the ground floor plan.{li > 0 ? ' Spot heights belong on the ground floor.' : ''}</p>}
                  {FURNITURE[itemType]?.site && itemType !== 'spot' && <p className="muted small">Outside items go on the ground floor round the building. Each tree, car and person looks a little different. Set the size after placing: a tree's width is its crown.</p>}
                  {itemType === 'dim' && <p className="muted small">Click the two ends. They catch the ends of walls, doors and windows, otherwise the grid (hold Shift for neither). Dimensions and notes show on the plan and the printed sheets, not in 3D.</p>}
                  {itemType === 'note' && <p className="muted small">Click to place a note, then type its text on the left. Notes and dimensions show on the plan and the printed sheets, not in 3D.</p>}
                  {itemType === 'dim' || itemType === 'spot' ? null : itemType === 'path' ? (
                    <>
                      <div className="field"><span>Surface</span>
                        <div className="seg full">
                          {PATH_SURFACES.map((f) => <button key={f.id} className={pathOpts.surface === f.id ? 'active' : ''} onClick={() => setPathOpts((o) => ({ ...o, surface: f.id, ...(f.width && o.w < 4 ? { w: f.width } : {}) }))}>{f.name}</button>)}
                        </div>
                      </div>
                      <NumField label="Width (m)" value={pathOpts.w} step={0.1} min={0.3} onCommit={(m) => setPathOpts((o) => ({ ...o, w: m }))} />
                      <p className="muted small">Click point by point along the path; double-click or press Enter to finish. Backspace takes back the last point, Esc cancels. Points snap to the grid; hold Shift to place them freely. A wide asphalt path makes a driveway; Street adds kerbs and a dashed centre line (from 4 m wide).</p>
                    </>
                  ) : <button className="wide" onClick={() => setItemRot((r) => (r + 90) % 360)}>⟳ Rotate before placing ({itemRot}°)</button>}
                </Section>
              )}

              <Section title="New items">
                <div className="field"><span>New walls are</span>
                  <div className="seg full">
                    {['exterior', 'interior'].map((k) => (
                      <button key={k} className={wallKind === k ? 'active' : ''} onClick={() => setWallKind(k)}>{cap(k)}</button>
                    ))}
                  </div>
                </div>
                <NumField label={`${cap(wallKind)} wall thickness (m)`} value={wallThicknessM} step={0.01} min={0.02}
                  onCommit={(v) => setThickM((t) => ({ ...t, [wallKind]: v }))} />
                <NumField label="Door width (m)" value={doorWidthM} step={0.05} min={0.4} onCommit={setDoorWidthM} />
                <NumField label="Window width (m)" value={windowWidthM} step={0.05} min={0.3} onCommit={setWindowWidthM} />
              </Section>

              <Section title="3D model">
                <div className="field"><span>Look</span>
                  <div className="seg full">
                    {[['simple', 'Simple'], ['realistic', 'Realistic']].map(([v, t]) => (
                      <button key={v} className={(settings.look || 'simple') === v ? 'active' : ''} onClick={() => setSettings((st) => ({ ...st, look: v }))}
                        title={v === 'realistic' ? 'Sky, grass, soft shadows and shading where surfaces meet. Slower on older computers.' : 'Plain and fast'}>{t}</button>
                    ))}
                  </div>
                </div>
                <SunPanel sun={settings.sun} onChange={(patch) => setSettings((st) => ({ ...st, sun: { lat: 64.1, month: 6, day: 21, hour: 14, north: 0, ...st.sun, ...patch } }))} />
                <FacadePicker label="Outside walls" value={settings.facade || DEFAULT_FACADE} onPick={(id) => setSettings((st) => ({ ...st, facade: id || DEFAULT_FACADE }))}
                  help="Select outer walls to give them a finish of their own." />
                <div className="field"><span>Window and door frames</span>
                  <div className="paints">
                    {FRAME_COLORS.map((c) => (
                      <button key={c.color} className={`paint ${settings.frameColor === c.color ? 'active' : ''}`} style={{ background: c.color }} title={c.name}
                        aria-label={`${c.name} frames`} onClick={() => setSettings((st) => ({ ...st, frameColor: c.color }))} />
                    ))}
                  </div>
                </div>
                <Slider label="Wall height" value={settings.wallHeight} min={0.3} max={5} step={0.05} fmt={(v) => `${v.toFixed(2)} m`} onChange={(v) => setSettings((s) => ({ ...s, wallHeight: v }))} help="Lower it for a cut-away dollhouse view." />
                <Slider label="Door height" value={settings.doorHeight} min={1.6} max={3} step={0.05} fmt={(v) => `${v.toFixed(2)} m`} onChange={(v) => setSettings((s) => ({ ...s, doorHeight: v }))} />
                <Slider label="Window sill" value={settings.sillHeight} min={0} max={2} step={0.05} fmt={(v) => `${v.toFixed(2)} m`} onChange={(v) => setSettings((s) => ({ ...s, sillHeight: v }))} />
                <Slider label="Window top" value={settings.windowTop} min={1} max={3} step={0.05} fmt={(v) => `${v.toFixed(2)} m`} onChange={(v) => setSettings((s) => ({ ...s, windowTop: v }))} />
                <label className="field"><span>Floor</span>
                  <select value={settings.floorStyle} onChange={set('floorStyle')}>
                    <option value="rooms">Coloured rooms</option>
                    <option value="wood">Wooden floor</option>
                    {!drawing && <option value="plan">Original plan</option>}
                  </select>
                </label>
                <label className="field"><span>Roof</span>
                  <select value={settings.roof} onChange={set('roof')}>
                    {ROOF_KINDS.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
                  </select>
                </label>
                <p className="muted small">To give one building (a shed, a garage) a different roof, select one of its walls.</p>
                {settings.roof !== 'none' && (<>
                  {settings.roof !== 'flat' && <Slider label="Roof pitch" value={settings.roofPitch} min={settings.roof === 'shed' ? 2 : 10} max={50} step={1} fmt={(v) => `${v}°`} onChange={(v) => setSettings((st) => ({ ...st, roofPitch: v }))} />}
                  {!(settings.roof === 'flat' && settings.roofEdge === 'parapet') && <Slider label="Overhang" value={settings.roofOverhang} min={0} max={1.2} step={0.05} fmt={(v) => `${v.toFixed(2)} m`} onChange={(v) => setSettings((st) => ({ ...st, roofOverhang: v }))} />}
                  <label className="field"><span>Roof edge</span>
                    <select value={settings.roof !== 'flat' && settings.roofEdge === 'parapet' ? 'fascia' : settings.roofEdge || 'none'} onChange={set('roofEdge')}>
                      <option value="none">Plain</option>
                      <option value="fascia">Fascia board</option>
                      {settings.roof === 'flat' && <option value="parapet">Parapet (low wall round the roof)</option>}
                    </select>
                  </label>
                  <div className="field"><span>Roof colour</span>
                    <div className="paints">
                      {ROOF_COLORS.map((c) => (
                        <button key={c.color} className={`paint ${settings.roofColor === c.color ? 'active' : ''}`} style={{ background: c.color }} title={c.name}
                          aria-label={`${c.name} roof`} onClick={() => setSettings((st) => ({ ...st, roofColor: c.color }))} />
                      ))}
                    </div>
                  </div>
                  <p className="muted small">Each separate building gets its own roof on its top floor{levels.length > 1 ? '; roofs show when all floors are in view' : ''}. Room labels are hidden under them. {settings.roof !== 'flat' && 'A sloped roof spans the outer rectangle of its building; use Flat for L- and U-shaped plans.'}</p>
                </>)}
                <label className="field"><span>Room labels in 3D</span>
                  <select value={settings.showLabels ? settings.labelMode : 'off'}
                    onChange={(e) => { const v = e.target.value; setSettings((st) => (v === 'off' ? { ...st, showLabels: false } : { ...st, showLabels: true, labelMode: v })); }}>
                    <option value="all">Name and area, all rooms</option>
                    <option value="named">Named rooms only</option>
                    <option value="off">Off</option>
                  </select>
                </label>
                {settings.showLabels && <Slider label="Skip rooms smaller than" value={settings.labelMinArea} min={0} max={20} step={0.5}
                  fmt={(v) => (v ? `${v} m²` : 'show all')} onChange={(v) => setSettings((st) => ({ ...st, labelMinArea: v }))}
                  help="Small rooms such as closets and halls get no label in 3D." />}
                {levels.length > 1 && <p className="muted small">Which floors 3D shows: the floor buttons in the top-left corner of the 3D view.</p>}
              </Section>

              <Section title="2D display">
                {(!drawing || doc.underlay) && <Slider label="Plan visibility" value={planOpacity} min={0} max={1} step={0.05} fmt={(v) => `${Math.round(v * 100)}%`} onChange={setPlanOpacity} />}
                {drawing && <label className="check"><input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} /> Show grid</label>}
                <label className="check"><input type="checkbox" checked={showRooms} onChange={(e) => setShowRooms(e.target.checked)} /> Show rooms</label>
                <label className="check"><input type="checkbox" checked={showLengths} onChange={(e) => setShowLengths(e.target.checked)} /> Show wall lengths</label>
              </Section>
            </>
          ) : (
            <p className="muted small pad">Open a floor plan to begin.</p>
          )}
        </aside>

        <main className={`stage view-${view}`}>
          {!plan && (
            <div className={`welcome ${dragOver ? 'drag' : ''}`}>
              <div className="welcome-card">
                <div className="big-logo">◧</div>
                <h1>Turn a floor plan into 3D</h1>
                <p>Open a scanned plan, photo or PDF, or draw one from scratch. Plan3D finds the walls, doors, windows and rooms and builds a 3D model you can walk through and export.</p>
                <div className="welcome-actions">
                  <button className="primary big" onClick={() => openPlan()}>Open floor plan…</button>
                  <button className="big" onClick={() => setAskNewDrawing(true)}>Draw a new plan…</button>
                  <button className="big" onClick={openSample}>Try the sample plan</button>
                  <button className="big" onClick={() => openIfcModel()} title="A BIM model from Revit, ArchiCAD, BricsCAD or Plan3D: its floors, walls, doors, windows and room names">Open an IFC model…</button>
                </div>
                <p className="muted small">PNG · JPG · BMP · WEBP · PDF (first page) · IFC. You can also drop a file here.</p>
                <ol className="steps">
                  <li><b>Open</b> a plan. Detection runs automatically.</li>
                  <li><b>Fix</b> anything it missed with the Wall, Door and Window tools.</li>
                  <li><b>Measure</b> a known length to set the real scale.</li>
                  <li><b>Explore</b> in 3D, walk through, and export to GLB.</li>
                </ol>
              </div>
            </div>
          )}
          <div className="pane pane-2d" style={{ display: plan && view !== '3d' ? undefined : 'none' }}>
            <PlanEditor
              plan={plan} walls={doc.walls} openings={doc.openings} rooms={roomsData.rooms} labels={roomsData.labels} ppm={ppm}
              tool={tool} selection={selection} onSelect={selectSome} onCommit={commit} onMove={moveSel} onRoomPick={pickRoom} cursorRef={cursorRef}
              onMeasure={(px) => (drawing ? notify(`Distance: ${(px / ppm).toFixed(2)} m`) : setMeasure({ px, meters: +(px / ppm).toFixed(2) }))}
              roomNames={roomNames} planOpacity={planOpacity} showRooms={showRooms} underlay={underlay}
              wallThicknessPx={Math.max(1, wallThicknessM * ppm)} doorWidthM={doorWidthM} windowWidthM={windowWidthM} fitKey={fitKey + view}
              gridPx={drawing && showGrid ? ppm : 0} snapPx={drawing ? snapM * ppm : 0} showLengths={showLengths}
              items={doc.items} wallKind={wallKind} itemType={itemType} itemModel={itemType === 'model' ? userModels.find((m) => m.id === itemModelId) || null : null} itemRot={itemRot} pathOpts={{ surface: pathOpts.surface, pw: pathOpts.w * ppm }} below={li > 0 ? levels[li - 1] : null} gaps={gaps} ground={li === 0 ? groundPlan : null}
            />
            {plan && <div className="hint">{(drawing && toolInfo?.drawHint) || toolInfo?.hint}</div>}
            {plan && (
              <div className="floor-tabs">
                {[...levels.keys()].reverse().map((i) => (
                  <button key={levels[i].id} className={i === li ? 'active' : ''} onClick={() => goFloor(i)}>{levels[i].name}</button>
                ))}
                <button onClick={addFloor} title="Add a floor above">＋</button>
              </div>
            )}
          </div>
          <div className="pane pane-3d" style={{ display: plan && view !== '2d' ? undefined : 'none' }}>
            <Viewer3DView ref={viewerRef} model={model3d} />
            {plan && levels.length > 1 && (
              <div className="floors3d" role="group" aria-label="Floors shown in 3D">
                <span>Show</span>
                {[...levels.keys()].reverse().map((i) => {
                  const on = shownIds.includes(levels[i].id);
                  return <button key={levels[i].id} className={on ? 'active' : ''} aria-pressed={on} onClick={() => toggle3d(levels[i].id)}
                    title={on ? `Hide ${levels[i].name} in 3D` : `Show ${levels[i].name} in 3D`}>{on ? '👁' : '◌'} {levels[i].name}</button>;
                })}
                <button className={shown3d ? '' : 'active'} onClick={() => setShown3d(null)}
                  title="Show the floor you are editing and the floors below it (changes as you switch floors)">Auto</button>
              </div>
            )}
          </div>
        </main>

        <aside className="sidebar right">
          <Section title={`Rooms (${roomsData.rooms.length})`}>
            {plan && !roomsData.rooms.length && <p className="muted small">No closed rooms found. Make sure walls and openings close each room.</p>}
            <ul className="rooms">
              {roomsData.rooms.map((r) => {
                const info = roomInfo[r.id] || {};
                const open = openRoomId === r.id;
                const fl = floorFinish(info.floor);
                return (
                  <li key={r.id} className={open ? 'open' : ''}>
                    <div className="room-row">
                      <button className="swatch" style={{ background: roomColor(r.id) }} aria-expanded={open}
                        title="Floor and wall finish" aria-label={`Floor and wall finish of ${roomNames[r.id] || `room ${r.id}`}`}
                        onClick={() => setOpenRoom(open ? null : { level: li, x: r.label[0], y: r.label[1] })}>
                        {(fl || info.wall) && <i style={{ background: fl?.color || 'transparent', borderColor: info.wall || DEFAULT_WALL }} />}
                      </button>
                      <input placeholder={`Room ${r.id}`} defaultValue={roomNames[r.id] || ''} key={`${li}-${r.id}-${roomNames[r.id] || ''}`}
                        onBlur={(e) => setRoomName(r, e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
                      <span className="area">{fmtArea(r.areaPx, ppm)}</span>
                    </div>
                    {open && <RoomFinish info={info} floorStyle={settings.floorStyle} onChange={(patch) => setRoomInfo(r, patch)}
                      onAll={() => { setRoomInfo(r, { floor: info.floor || '', wall: info.wall || '' }, roomsData.rooms); notify(`Finishes copied to all ${roomsData.rooms.length} rooms on ${doc.name}.`); }} />}
                  </li>
                );
              })}
            </ul>
            {roomsData.rooms.length > 0 && !openRoomId && <p className="muted small">Click a colour square (or double-click a room in the plan) to choose its floor and wall finish for 3D.</p>}
            {roomsData.rooms.length > 0 && <div className="row total"><span>Total floor area</span><b>{fmtArea(totalArea, ppm)}</b></div>}
          </Section>
          {plan && (
            <Section title={levels.length > 1 ? `Model · ${doc.name}` : 'Model'}>
              <div className="row"><span>Walls</span><b>{doc.walls.length}</b></div>
              <div className="row"><span>Doors</span><b>{doc.openings.filter((o) => o.type === 'door').length}</b></div>
              <div className="row"><span>Windows</span><b>{doc.openings.filter((o) => o.type === 'window').length}</b></div>
              <div className="row"><span>Furniture</span><b>{doc.items.length}</b></div>
            </Section>
          )}
          <Section title="Shortcuts">
            <ul className="keys">
              <li><kbd>V</kbd> Select <kbd>W</kbd> Wall <kbd>R</kbd> Room</li>
              <li><kbd>D</kbd> Door <kbd>N</kbd> Window</li>
              <li><kbd>F</kbd> Furniture <kbd>M</kbd> Measure</li>
              <li><kbd>Del</kbd> Delete <kbd>Ctrl A</kbd> Select all</li>
              <li><kbd>Ctrl C</kbd> Copy <kbd>Ctrl V</kbd> Paste</li>
              <li><kbd>Ctrl D</kbd> Duplicate <kbd>←↑→↓</kbd> Nudge</li>
              <li><kbd>Shift</kbd> click or drag: select more</li>
              <li><kbd>Ctrl Z</kbd> Undo <kbd>Ctrl Y</kbd> Redo</li>
              <li><kbd>Shift</kbd> Free angle while drawing</li>
            </ul>
            {!isElectron && <p className="muted small">Running in a browser. Files download instead of opening a save dialog.</p>}
          </Section>
        </aside>
      </div>

      {measure && (
        <MeasureModal measure={measure} ppm={ppm} onClose={() => setMeasure(null)}
          onApply={(m) => {
            setPpm(measure.px / m);
            setCalibrated(true);
            setMeasure(null);
            setTool('select');
            notify(`Scale set: 1 m = ${(measure.px / m).toFixed(1)} px`);
          }} />
      )}
      {pdfPick && <PdfPicker doc={pdfPick.doc} name={pdfPick.name} multi={pdfPick.multi} onDone={pdfPick.resolve} />}
      {askNewDrawing && (
        <NewDrawingModal
          userTemplates={userTemplates} onDeleteTemplate={deleteTemplate}
          replacing={!!plan && levels.some((l) => l.walls.length > 0 || l.openings.length > 0)}
          onClose={() => setAskNewDrawing(false)}
          onCreate={(pg, t) => { setAskNewDrawing(false); startDrawing(pg, t ? t.name : 'New drawing', t?.ppm, t); }} />
      )}
      {askTemplateName && (
        <NameModal title="Save as template" label="Template name" initial={planName === 'New drawing' ? '' : planName}
          help="It will be listed under New, with all floors, furniture and room names. Templates are kept on this computer."
          onClose={() => setAskTemplateName(false)} onSave={(n) => { setAskTemplateName(false); saveAsTemplate(n); }} />
      )}
      {schedule && (
        <ScheduleModal schedule={schedule} onClose={() => setSchedule(null)}
          onPdf={async () => { const p = await savePdf(schedule.html, `${baseName} - areas.pdf`, 'A4'); if (p) notify(isElectron ? 'Room schedule saved as PDF.' : 'Room schedule opened for printing.'); }}
          onExcel={async () => { const p = await saveFile(`${baseName} - areas.xlsx`, [{ name: 'Excel workbook', extensions: ['xlsx'] }], scheduleXlsx(schedule.sc)); if (p) notify('Room schedule saved for Excel: four sheets (areas, rooms, doors and windows, walls).'); }} />
      )}
      {askPrint && plan && (
        <PrintModal title={baseName} ppm={ppm} current={li}
          floors={levels.map((l, i) => ({ ...l, rooms: roomsAll[i]?.rooms || [], roomNames: roomNamesAll[i] || {}, below: levels[i - 1] || null, labels: roomsAll[i]?.labels || null, W: plan.width, H: plan.height, contours: i === 0 ? groundPlan?.contours : null }))}
          onClose={() => setAskPrint(false)}
          onSave={async (sheet, name) => {
            const p = await savePdf(sheet.html, name, sheet.paper);
            if (p) { setAskPrint(false); notify(isElectron ? `Plan saved as PDF (1:${sheet.scale} on ${sheet.paper}).` : 'Plan opened for printing.'); }
          }} />
      )}
      {busy && <div className="busy"><div className="spinner" />{busy}</div>}
      {hqProgress && (
        <div className="busy"><div className="spinner" />
          {hqProgress.stage === 'rendering' && hqProgress.done != null ? `High-quality render: ${Math.round(hqProgress.done * 100)}%`
            : hqProgress.stage === 'compiling' ? 'High-quality render: preparing the graphics card…' : 'High-quality render: preparing the scene…'}
          <button onClick={() => hqAbort.current?.abort()} title="Stop now and keep the picture as far as it got">Stop and save</button>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** An item made f times bigger across and front to back (your own models keep their proportions). */
const scaleItem = (it, f) => (f > 0 && Number.isFinite(f) ? { ...it, w: it.w * f, d: it.d * f } : it);
const fileName = (p) => String(p).split(/[\\/]/).pop();

/** "3 walls, 1 door and 2 pieces of furniture" */
function describeSel(sel) {
  const n = (k) => sel.filter((s) => s.kind === k).length;
  const parts = [[n('wall'), 'wall', 'walls'], [n('opening'), 'door or window', 'doors and windows'], [n('item'), 'piece of furniture', 'pieces of furniture']]
    .filter(([c]) => c).map(([c, a, b]) => `${c} ${c === 1 ? a : b}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] || 'nothing';
}

/** Colour picker that reports only when the picker closes (not on every move inside it). */
function ColorInput({ value, onPick, ...rest }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    const h = () => onPick(el.value);
    el.addEventListener('change', h);
    return () => el.removeEventListener('change', h);
  }, [onPick]);
  useEffect(() => { if (ref.current) ref.current.value = value; }, [value]);
  return <input ref={ref} type="color" defaultValue={value} {...rest} />;
}

/** Floor and wall finish of one room. */
function RoomFinish({ info, floorStyle, onChange, onAll }) {
  const dflt = { rooms: 'room colour', wood: 'wooden floor', plan: 'original plan' }[floorStyle] || 'model setting';
  return (
    <div className="room-finish">
      <label className="field"><span>Floor</span>
        <select value={info.floor || ''} onChange={(e) => onChange({ floor: e.target.value })}>
          <option value="">Model default ({dflt})</option>
          {FLOOR_FINISHES.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      </label>
      <div className="field"><span>Walls</span>
        <div className="paints">
          {WALL_PAINTS.map((p) => (
            <button key={p.color} className={`paint ${(info.wall || '') === p.color ? 'active' : ''}`} style={{ background: p.color }}
              title={p.name} aria-label={`Paint the walls ${p.name.toLowerCase()}`} onClick={() => onChange({ wall: p.color === DEFAULT_WALL ? '' : p.color })} />
          ))}
          <ColorInput className="paint-custom" value={info.wall || DEFAULT_WALL} onPick={(c) => onChange({ wall: c })} title="Any colour" aria-label="Pick any wall colour" />
        </div>
      </div>
      <button className="link" onClick={onAll}>Use these finishes in every room on this floor</button>
    </div>
  );
}

// Small previews of the outside finishes, drawn once.
let facadeSwatches = null;
const facadeSwatch = (id) => {
  facadeSwatches ||= Object.fromEntries(FACADES.map((f) => [f.id, drawFinish({ ...f, tile: f.tile / 2 }, 48).toDataURL()]));
  return facadeSwatches[id];
};

/** Choose an outside finish. value '' = the building's finish (when `building` is given); null = mixed. */
function FacadePicker({ label, value, building, onPick, help }) {
  const opts = building !== undefined ? [{ id: '', name: `Same as the building (${facadeFinish(building).name.toLowerCase()})` }, ...FACADES] : FACADES;
  return (
    <div className="field"><span>{label}</span>
      <div className="facades">
        {opts.map((f) => (
          <button key={f.id || 'building'} className={`facade ${value === f.id ? 'active' : ''}`} title={f.name} aria-label={f.name}
            style={{ backgroundImage: `url(${facadeSwatch(f.id || building)})` }} onClick={() => onPick(f.id)}>{f.id ? '' : '⌂'}</button>
        ))}
      </div>
      {help && <p className="muted small">{help}</p>}
    </div>
  );
}

function Section({ title, children }) {
  return (
    <section className="section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Slider({ label, value, min, max, step, onChange, fmt = (v) => v, auto, onAuto, help }) {
  return (
    <label className="field slider" title={help}>
      <span className="lbl">{label}
        <span className="val">{fmt(value)}{onAuto && (auto ? <em className="auto">auto</em> : <button className="link" onClick={(e) => { e.preventDefault(); onAuto(); }}>auto</button>)}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} />
    </label>
  );
}

/** Change the drawing page's size, and choose where the new (or removed) space goes. */
/**
 * Choosing what to read from a PDF: its page (when it has several), then a box round each plan wanted.
 * multi: a sheet with several floors: each box is a floor (bottom first), with a name and how many floors it
 * serves (a "2.–3. hæð" plan: 2). onDone({ page, plans: [{ region, name, count }] }) with regions in page
 * points (null: the whole page), or onDone(null) to cancel.
 */
function PdfPicker({ doc, name, multi = false, onDone }) {
  const n = doc.numPages;
  const [page, setPage] = useState(n === 1 ? 1 : null);
  const [thumbs, setThumbs] = useState([]);
  const [view, setView] = useState(null); // { url, scale, cw, ch }: the chosen page, drawn
  const [boxes, setBoxes] = useState([]); // [{ r: [x0, y0, x1, y1] in the drawn page's pixels, name, count }]
  const [dragBox, setDragBox] = useState(null);
  const drag = useRef(null);
  const imgRef = useRef(null);
  useEffect(() => {
    if (n === 1) return undefined;
    let live = true;
    (async () => {
      const list = [];
      for (let i = 1; i <= Math.min(n, 40) && live; i++) {
        const r = await pdfPageCanvas(doc, i, 260);
        list.push({ i, url: r.canvas.toDataURL() });
        if (live) setThumbs([...list]);
      }
    })();
    return () => { live = false; };
  }, [doc, n]);
  useEffect(() => {
    if (!page) return undefined;
    let live = true;
    setView(null); setBoxes([]);
    pdfPageCanvas(doc, page, 1800).then((r) => { if (live) setView({ url: r.canvas.toDataURL(), scale: r.scale, cw: r.canvas.width, ch: r.canvas.height }); });
    return () => { live = false; };
  }, [doc, page]);
  const at = (e) => {
    const r = imgRef.current.getBoundingClientRect();
    return [Math.max(0, Math.min(view.cw, ((e.clientX - r.left) / r.width) * view.cw)), Math.max(0, Math.min(view.ch, ((e.clientY - r.top) / r.height) * view.ch))];
  };
  const down = (e) => { e.preventDefault(); const p = at(e); drag.current = p; setDragBox([...p, ...p]); };
  const move = (e) => { if (drag.current) { const p = at(e); setDragBox([drag.current[0], drag.current[1], p[0], p[1]]); } };
  const up = () => {
    if (!drag.current) return;
    drag.current = null;
    const b = dragBox;
    setDragBox(null);
    if (!b || Math.abs(b[2] - b[0]) < 20 || Math.abs(b[3] - b[1]) < 20) return;
    const r = [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])];
    setBoxes((list) => (multi ? [...list, { r, name: '', count: 1 }] : [{ r, name: '', count: 1 }]));
  };
  const setBox = (i, patch) => setBoxes((list) => list.map((b, k) => (k === i ? { ...b, ...patch } : b)));
  const moveBox = (i, by) => setBoxes((list) => { const l = [...list], j = i + by; if (j < 0 || j >= l.length) return l; [l[i], l[j]] = [l[j], l[i]]; return l; });
  // Default names, counting floors from the ground floor up.
  const names = [];
  let floor = 0;
  for (const b of boxes) { names.push(b.name || (b.count > 1 ? `${levelName(floor)} – ${levelName(floor + b.count - 1)}` : levelName(floor))); floor += b.count; }
  const done = (whole) => onDone({ page, plans: whole ? [{ region: null, name: null, count: 1 }] : boxes.map((b, i) => ({ region: b.r.map((v) => v / view.scale), name: b.name || (boxes.length > 1 ? names[i] : null), count: b.count })) });
  const pct = (v, of) => `${(v / of) * 100}%`;
  const boxStyle = (r) => ({ left: pct(r[0], view.cw), top: pct(r[1], view.ch), width: pct(r[2] - r[0], view.cw), height: pct(r[3] - r[1], view.ch) });
  const floors = boxes.reduce((t, b) => t + b.count, 0);
  return (
    <div className="modal-bg" onMouseDown={() => onDone(null)}>
      <div className="modal pdf-modal" onMouseDown={(e) => e.stopPropagation()} onMouseMove={move} onMouseUp={up}>
        {!page ? (<>
          <h2>Which page has the plan?</h2>
          <p>{name} has {n} pages. Click the one with the floor plan.</p>
          <div className="pdf-pages">
            {thumbs.map((t) => <button key={t.i} className="pdf-page" onClick={() => setPage(t.i)}><img src={t.url} alt={`Page ${t.i}`} /><span>Page {t.i}</span></button>)}
            {thumbs.length < Math.min(n, 40) && <p className="muted small">Drawing the pages…</p>}
          </div>
          <div className="modal-actions"><button onClick={() => onDone(null)}>Cancel</button></div>
        </>) : (<>
          <h2>{multi ? `Which plans on page ${page}?` : `Which plan on page ${page}?`}</h2>
          <p>{multi
            ? <>Drag a box round each plan you want, with a little space round it, <b>from the bottom floor up</b>. Each box becomes a floor; below, name it and say how many floors it is the plan for (2 for a "2.–3. hæð" plan). The floors are lined up on one another by their walls.</>
            : 'Drag a box round the plan you want, with a little space round it.'} Walls are read from the drawing's own lines when it was made in a CAD program.</p>
          <div className="pdf-sheet">
            {view ? (
              <div className="pdf-sheet-inner" onMouseDown={down}>
                <img ref={imgRef} src={view.url} alt={`Page ${page}`} draggable={false} />
                {boxes.map((b, i) => <div key={i} className="pdf-box" style={boxStyle(b.r)}><span className="pdf-box-n">{multi ? `${i + 1}. ${names[i]}` : ''}</span></div>)}
                {dragBox && <div className="pdf-box" style={boxStyle([Math.min(dragBox[0], dragBox[2]), Math.min(dragBox[1], dragBox[3]), Math.max(dragBox[0], dragBox[2]), Math.max(dragBox[1], dragBox[3])])} />}
              </div>
            ) : <p className="muted small">Drawing page {page}…</p>}
          </div>
          {multi && boxes.length > 0 && (
            <table className="pdf-floors">
              <thead><tr><th>#</th><th>Floor name</th><th>Floors it is the plan for</th><th /></tr></thead>
              <tbody>
                {boxes.map((b, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    <td><input type="text" value={b.name} placeholder={names[i]} onChange={(e) => setBox(i, { name: e.target.value })} /></td>
                    <td><input type="number" min={1} max={20} value={b.count} onChange={(e) => setBox(i, { count: Math.max(1, Math.min(20, Math.round(+e.target.value) || 1)) })} /></td>
                    <td className="pdf-row-btns">
                      <button title="Make it a lower floor" onClick={() => moveBox(i, -1)} disabled={i === 0}>↑</button>
                      <button title="Make it a higher floor" onClick={() => moveBox(i, 1)} disabled={i === boxes.length - 1}>↓</button>
                      <button title="Remove this box" onClick={() => setBoxes((l) => l.filter((_, k) => k !== i))}>✕</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="modal-actions">
            {n > 1 && <button onClick={() => setPage(null)}>← Other page</button>}
            <button onClick={() => onDone(null)}>Cancel</button>
            <button onClick={() => done(true)} disabled={!view}>Whole page</button>
            <button className="primary" onClick={() => done(false)} disabled={!boxes.length}>
              {floors > 1 ? `Make ${floors} floors` : 'Use the plan in the box'}
            </button>
          </div>
        </>)}
      </div>
    </div>
  );
}

function PageSizer({ page, onApply }) {
  const [open, setOpen] = useState(false);
  const [w, setW] = useState(page.w), [h, setH] = useState(page.h), [where, setWhere] = useState('around');
  useEffect(() => { setW(page.w); setH(page.h); }, [page.w, page.h]);
  if (!open) return <button className="wide" onClick={() => setOpen(true)} title="Make the page larger (or smaller) to draw more round the building">⤢ Change page size…</button>;
  return (
    <>
      <NumField label="Page width (m)" value={w} step={1} min={4} onCommit={(v) => setW(Math.min(1000, Math.max(4, v)))} />
      <NumField label="Page height (m)" value={h} step={1} min={4} onCommit={(v) => setH(Math.min(1000, Math.max(4, v)))} />
      <label className="field"><span>New space goes</span>
        <select value={where} onChange={(e) => setWhere(e.target.value)}>
          <option value="around">Evenly round the drawing</option>
          <option value="after">On the right and below</option>
          <option value="before">On the left and above</option>
        </select>
      </label>
      <div className="row gap">
        <button className="primary" onClick={() => { onApply(w, h, where); setOpen(false); }} disabled={w === page.w && h === page.h}>Apply</button>
        <button onClick={() => { setW(page.w); setH(page.h); setOpen(false); }}>Cancel</button>
      </div>
    </>
  );
}

const ROOF_KINDS = [['none', 'No roof'], ['flat', 'Flat'], ['shed', 'Mono-pitch (one slope)'], ['gable', 'Gable (two slopes)'], ['hip', 'Hip (four slopes)']];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** Sun for shadow studies: place, date, time and where north is on the plan. */
function SunPanel({ sun, onChange }) {
  const on = !!sun?.on;
  const s = { lat: 64.1, month: 6, day: 21, hour: 14, north: 0, ...sun };
  const d = on ? sunDirection(s) : null;
  const hh = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
  return (
    <>
      <label className="check"><input type="checkbox" checked={on} onChange={(e) => onChange({ on: e.target.checked })} /> Sun at a date and time (shadow study)</label>
      {on && (
        <>
          <NumField label="Latitude (° north; south is negative)" value={s.lat} step={0.5} min={-90} onCommit={(v) => onChange({ lat: Math.max(-89, Math.min(89, v)) })} />
          <div className="field"><span>Date</span>
            <div className="seg full">
              <select value={s.month} onChange={(e) => onChange({ month: +e.target.value, day: Math.min(s.day, [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][+e.target.value - 1]) })}>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
              <input type="number" min={1} max={31} value={s.day} style={{ width: '4em' }} onChange={(e) => onChange({ day: Math.max(1, Math.min(31, parseInt(e.target.value, 10) || 1)) })} />
            </div>
          </div>
          <Slider label="Time (sun time)" value={s.hour} min={0} max={24} step={0.25} fmt={hh} onChange={(v) => onChange({ hour: v })} />
          <NumField label="North on the plan (° clockwise from up)" value={s.north} step={5} min={-360} onCommit={(v) => onChange({ north: ((v % 360) + 360) % 360 })} />
          <p className="muted small">Sun {describeSun(d.altitude, d.azimuth)}. Sun time: noon is when the sun is highest.</p>
        </>
      )}
    </>
  );
}

/** Bend a wall into an arc: how far its middle moves out, to one side or the other. */
function BendField({ length, onBend }) {
  const [m, setM] = useState(Math.min(1, +(length / 4).toFixed(2)));
  return (
    <div className="field"><span>Curve it (bulge in m)</span>
      <div className="seg full">
        <input type="number" step={0.1} min={0.05} value={m} onChange={(e) => setM(parseFloat(e.target.value) || 0)} style={{ width: '4.5em' }} />
        <button onClick={() => onBend(m)} title="Bend to the left of the wall's direction">◜ One side</button>
        <button onClick={() => onBend(-m)} title="Bend to the other side">◟ Other side</button>
      </div>
    </div>
  );
}

function NumField({ label, value, onCommit, step = 0.01, min = 0 }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const done = () => {
    const n = parseFloat(String(v).replace(',', '.'));
    if (Number.isFinite(n) && n >= min) onCommit(n); else setV(String(value));
  };
  return (
    <label className="field num">
      <span>{label}</span>
      <input type="number" value={v} step={step} min={min} onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
    </label>
  );
}

function MeasureModal({ measure, ppm, onClose, onApply }) {
  const [m, setM] = useState(String(measure.meters));
  const ref = useRef(null);
  useEffect(() => { ref.current?.select(); }, []);
  const apply = () => {
    const n = parseFloat(m.replace(',', '.'));
    if (Number.isFinite(n) && n > 0) onApply(n);
  };
  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h2>Measured length</h2>
        <p>With the current scale this line is <b>{(measure.px / ppm).toFixed(2)} m</b> ({measure.px.toFixed(0)} px).</p>
        <p>If you know its real length, enter it to set the scale for the whole plan:</p>
        <div className="modal-input">
          <input ref={ref} type="text" inputMode="decimal" value={m} onChange={(e) => setM(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') apply(); if (e.key === 'Escape') onClose(); }} autoFocus />
          <span>meters</span>
        </div>
        <div className="modal-actions">
          <button onClick={onClose}>Just measuring</button>
          <button className="primary" onClick={apply}>Set scale</button>
        </div>
      </div>
    </div>
  );
}

function ScheduleModal({ schedule, onClose, onPdf, onExcel }) {
  const t = schedule.sc.totals;
  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className="modal print-modal" onMouseDown={(e) => e.stopPropagation()}>
        <h2>Room schedule and areas</h2>
        <p className="muted small">{t.rooms} rooms · net floor area {t.net.toFixed(1)} m² · gross {t.gross.toFixed(1)} m² · {t.doors} doors · {t.windows} windows. Name the rooms and choose their finishes (double-click a room) to have them in the list.</p>
        <div className="print-preview schedule-preview">
          <iframe title="Room schedule" srcDoc={schedule.html} sandbox="" />
        </div>
        <div className="modal-actions">
          <button onClick={onClose}>Close</button>
          <button onClick={onExcel}>Save for Excel…</button>
          <button className="primary" onClick={onPdf}>{isElectron ? 'Save PDF…' : 'Print…'}</button>
        </div>
      </div>
    </div>
  );
}

function PrintModal({ title, floors, ppm, current, onClose, onSave }) {
  const [which, setWhich] = useState(floors.length > 1 ? 'all' : 'this');
  const [paper, setPaper] = useState('auto');
  const [scale, setScale] = useState('auto');
  const [furniture, setFurniture] = useState(true);
  const [lengths, setLengths] = useState(true);
  const [chains, setChains] = useState(true);
  const chosen = which === 'all' ? floors : [floors[current]];
  const sheet = useMemo(() => buildSheets({ floors: chosen, ppm, title, paper, scale, furniture, lengths, chains }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [floors, which, current, ppm, title, paper, scale, furniture, lengths, chains]);
  const [pw, ph] = sheet ? PAPERS[sheet.paper] : [297, 210];
  const boxW = 560, zoom = boxW / (pw * 96 / 25.4);
  const name = `${title}${which === 'this' && floors.length > 1 ? ` - ${floors[current].name}` : ''}.pdf`;
  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className="modal print-modal" onMouseDown={(e) => e.stopPropagation()}>
        <h2>Print plan / save as PDF</h2>
        <div className="print-opts">
          {floors.length > 1 && (
            <label className="field"><span>Floors</span>
              <select value={which} onChange={(e) => setWhich(e.target.value)}>
                <option value="all">All floors, one page each</option>
                <option value="this">Only {floors[current].name}</option>
              </select>
            </label>
          )}
          <label className="field"><span>Paper (landscape)</span>
            <select value={paper} onChange={(e) => setPaper(e.target.value)}>
              <option value="auto">Automatic</option>
              {Object.keys(PAPERS).map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label className="field"><span>Scale</span>
            <select value={scale} onChange={(e) => setScale(e.target.value === 'auto' ? 'auto' : +e.target.value)}>
              <option value="auto">Automatic</option>
              {SCALES.map((v) => <option key={v} value={v}>1:{v}</option>)}
            </select>
          </label>
          <label className="check"><input type="checkbox" checked={lengths} onChange={(e) => setLengths(e.target.checked)} /> Wall lengths</label>
          <label className="check"><input type="checkbox" checked={chains} onChange={(e) => setChains(e.target.checked)} /> Dimension chains</label>
          <label className="check"><input type="checkbox" checked={furniture} onChange={(e) => setFurniture(e.target.checked)} /> Furniture</label>
        </div>
        {sheet ? (<>
          <p className={sheet.fit ? 'muted small' : 'warn-text small'}>
            {sheet.fit ? `1:${sheet.scale} on ${sheet.paper}` : `The plan does not fit on ${sheet.paper} at 1:${sheet.scale}. Choose a smaller scale (a larger number) or bigger paper.`}
            {sheet.pages > 1 ? ` · ${sheet.pages} pages` : ''}. Print at 100% (actual size) to keep the scale.
          </p>
          <div className="print-preview" style={{ width: boxW, height: Math.round(boxW * ph / pw) }}>
            <iframe title="Preview" srcDoc={sheet.html} sandbox=""
              style={{ width: `${pw}mm`, height: `${ph * sheet.pages}mm`, transform: `scale(${zoom})` }} />
          </div>
        </>) : <p className="muted small">There is nothing to print on {which === 'all' ? 'these floors' : 'this floor'} yet.</p>}
        <div className="modal-actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!sheet} onClick={() => onSave(sheet, name)}>{isElectron ? 'Save PDF…' : 'Print…'}</button>
        </div>
      </div>
    </div>
  );
}

function NameModal({ title, label, help, initial = '', onClose, onSave }) {
  const [v, setV] = useState(initial);
  const save = () => { if (v.trim()) onSave(v.trim()); };
  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {help && <p>{help}</p>}
        <div className="modal-input">
          <input type="text" value={v} onChange={(e) => setV(e.target.value)} aria-label={label} placeholder={label} autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') onClose(); }} />
        </div>
        <div className="modal-actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={save} disabled={!v.trim()}>Save</button>
        </div>
      </div>
    </div>
  );
}

function NewDrawingModal({ replacing, onClose, onCreate, userTemplates = [], onDeleteTemplate }) {
  const [tid, setTid] = useState('blank');
  const [w, setW] = useState(String(DEFAULT_PAGE.w));
  const [h, setH] = useState(String(DEFAULT_PAGE.h));
  const all = [...TEMPLATES, ...userTemplates];
  const t = all.find((x) => x.id === tid) || TEMPLATES[0];
  const blank = !t.size && !t.levels;
  const num = (s) => parseFloat(String(s).replace(',', '.'));
  const ok = (n) => Number.isFinite(n) && n >= PAGE_MIN && n <= PAGE_MAX;
  const valid = !blank || (ok(num(w)) && ok(num(h)));
  const create = () => {
    if (!valid) return;
    if (blank) onCreate({ w: num(w), h: num(h) });
    else onCreate(t.levels ? t.page : templatePage(t), t);
  };
  const keys = (e) => { if (e.key === 'Enter') create(); if (e.key === 'Escape') onClose(); };
  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h2>New drawing</h2>
        <div className="templates" role="radiogroup" aria-label="Start from">
          {all.map((x) => (
            <div key={x.id} className="template-row">
              <button role="radio" aria-checked={tid === x.id} className={tid === x.id ? 'active' : ''} onClick={() => setTid(x.id)}>
                <b>{x.name}</b><span className="muted">{x.desc}</span>
              </button>
              {x.levels && <button className="del" title={`Delete the template “${x.name}”`} aria-label={`Delete template ${x.name}`}
                onClick={() => { if (tid === x.id) setTid('blank'); onDeleteTemplate(x.id); }}>✕</button>}
            </div>
          ))}
        </div>
        {!blank && <p className="muted small">Everything in the template can be changed: walls, doors, windows, furniture and room names.</p>}
        {blank && <p>How big is the area you want to draw? Leave some room around the building. You can draw up to the edge of the page.</p>}
        {blank && <div className="modal-input">
          <input type="text" inputMode="decimal" value={w} onChange={(e) => setW(e.target.value)} onKeyDown={keys} autoFocus aria-label="Width in metres" />
          <span>×</span>
          <input type="text" inputMode="decimal" value={h} onChange={(e) => setH(e.target.value)} onKeyDown={keys} aria-label="Depth in metres" />
          <span>m</span>
        </div>}
        {!valid &&<p className="muted small">Width and depth must each be between {PAGE_MIN} and {PAGE_MAX} m.</p>}
        {replacing && <p className="muted small">This closes the current plan. Save it first if you want to keep your changes.</p>}
        <div className="modal-actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={create} disabled={!valid}>Start drawing</button>
        </div>
      </div>
    </div>
  );
}

/** The room list after an action: unchanged, replaced, or a function of the old list. */
const nextRooms = (state, a) => (a.rooms === undefined ? state.doc.rooms || [] : typeof a.rooms === 'function' ? a.rooms(state.doc.rooms || []) : a.rooms);

function editReducer(state, action) {
  const push = (doc) => ({ doc, past: [...state.past.slice(-99), state.doc], future: [] });
  switch (action.type) {
    case 'commit': case 'patch': {
      const levels = state.doc.levels.map((l, i) => (i === action.level ? { ...l, ...action.doc } : l));
      const doc = { levels, rooms: nextRooms(state, action) };
      // 'patch' changes the document without adding an undo step (automatic fixes after detection).
      if (action.type === 'patch') return { ...state, doc };
      return push(doc);
    }
    case 'levels': return push({ levels: action.levels, rooms: nextRooms(state, action) });
    case 'rooms': {
      const doc = { ...state.doc, rooms: nextRooms(state, action) };
      return action.quiet ? { ...state, doc } : push(doc);
    }
    case 'reset': return { doc: { levels: action.levels, rooms: action.rooms || [] }, past: [], future: [] };
    case 'undo':
      if (!state.past.length) return state;
      return { doc: state.past[state.past.length - 1], past: state.past.slice(0, -1), future: [state.doc, ...state.future] };
    case 'redo':
      if (!state.future.length) return state;
      return { doc: state.future[0], past: [...state.past, state.doc], future: state.future.slice(1) };
    default: return state;
  }
}
