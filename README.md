# Plan3D: floor plan → 3D

Plan3D is a desktop app (Electron + React + Three.js). It reads a scanned floor plan (image or PDF), finds the walls, doors, windows and rooms, and builds a 3D model you can orbit, walk through and export.

## Getting started

Requires **Node.js 20+**.

```bash
npm install
npm run dev        # development: hot reload + Electron window
npm start          # build and run the production version
npm run dist       # build a Windows installer (.exe) into ./release
npm test           # detection and editing tests
```

Use `--mac` or `--linux` in the `dist` script to build for those platforms instead.

## How to use it

1. **Open plan** (Ctrl+O): PNG, JPG, BMP, WEBP or PDF (page 1). You can also drag a file onto the window. Detection runs automatically.
2. **Check the result.** Orange shows walls, green shows doors, blue shows windows. Rooms are tinted and labelled with their area.
3. **Fix mistakes:**
   - **Select (V):** click a wall or opening. Drag the white handles to move wall ends. Press Delete to remove it. See *Selecting, moving and copying* below for working on several things at once.
   - **Wall (W):** drag to draw. It locks to horizontal or vertical and snaps to wall ends. Hold Shift for any angle.
   - **Door (D) / Window (N):** click on a wall to cut an opening into it.
   - If a selected opening is the wrong type, switch it between door and window in the side panel.
   - Ctrl+Z / Ctrl+Y undo and redo.
4. **Set the scale:** **Measure (M)**, drag along a dimension line (or a wall of known length), enter the real length in meters. Until you do this, sizes are a guess (it assumes the thickest walls are 0.3 m).
5. **3D:** switch between 2D, 2D|3D and 3D. Use *Overview*, *Top*, and *Walk* (WASD + mouse, Shift to run, Esc to stop). Wall, door and window heights and the floor style are in the left panel. Lower the wall height for a dollhouse view. *Room labels in 3D* shows every room, only rooms you have named, or none. *Skip rooms smaller than* hides labels on small rooms such as closets.
6. **Roof:** under *3D model*, choose *Flat*, *Gable* (two slopes) or *Hip* (four slopes), then set the pitch and the overhang. The roof goes on the top floor and shows when the top floor is in view. A flat roof follows the outline of the building, L-shapes included. A sloped roof spans the building's outer rectangle. Room labels are hidden under a roof. The roof is included in the GLB export.
7. **Print / PDF:** the 🖨 button (Ctrl+Shift+P) prints the 2D plan to scale. Each floor gets its own landscape page. A page shows walls, doors with their swing, windows, furniture, the length of each wall, overall dimensions, room names and areas, a scale bar and a title block. Paper (A4, A3, A2) and scale (1:20 to 1:500) can be set, or left on *Automatic*, which picks the most detailed scale that fits on A4 or A3. Print at 100% (actual size) to keep the scale. The desktop app saves a PDF. The web version opens the browser's print dialog.
8. **Export:** **⬇ IFC** (Ctrl+Shift+E, File › Export BIM model) saves a BIM model; see *BIM export (IFC)* below. *Export 3D (GLB)* opens in Blender, SketchUp, Windows 3D Viewer, Unity, Unreal and web viewers. **📷** renders the 3D view as a 2560 px PNG. **Save** (Ctrl+S) writes a `.plan3d` project with the plan, your edits, scale, room names and finishes. The first save asks where to put it; after that Ctrl+S saves straight to the same file, and so does Ctrl+S on a project you opened. **Save project as…** (Ctrl+Shift+S, File menu) saves a copy somewhere else, and Ctrl+S then saves to the copy. The window title shows the file name, with • while there are unsaved changes. Closing the window (or File › Quit) with unsaved changes asks whether to save them first: *Save* saves (to the same file, or asks where for a new project) and then closes, *Don’t save* closes, *Cancel* keeps the app open. If you cancel the save dialog, the app stays open. (In the web version every save is a download.) Projects store the building in metres, so they do not depend on the size of the plan image; projects saved by earlier versions (in plan pixels) still open.

**Gaps in walls.** A wall that stops just short of another wall leaves its room open, so the room gets no floor colour or area. These spots get a red ring in 2D, and the *Gaps in walls* panel counts them. **Close all gaps** extends the walls until they meet, or bridges the gap with a short wall when extending would not reach. Ctrl+Z undoes it. By default it looks for gaps up to 0.3 m; change *Largest gap to look for* to widen or narrow the search. Doorways are not counted as gaps, because doors and windows close their gap.

If detection misses walls on a faint scan, raise **Ink darkness**. If text or furniture gets picked up as walls, raise **Min. wall thickness**. Then click **Detect again**. This replaces your manual edits.

### Drawing a plan from scratch

**New drawing** (Ctrl+N) starts a page instead of a scan. Choose a **Blank page** and enter the size of the area in metres (default 20 × 15 m), or start from a template: **Studio apartment** (7 × 6 m) or **Two-bedroom house** (12 × 9 m). Templates come with walls, doors, windows, furniture and room names, and everything in them can be changed. The page has a 1 m grid and an exact scale, so there is nothing to detect or measure.

- Draw walls with **Wall (W)**. Points snap to the grid (10 cm by default; change it under *Snap to grid*, or turn it off) and to other wall ends.
- Draw a whole room with **Room (R)**: drag from one corner to the other. Sides that already have a wall are not drawn twice, so rooms can share walls.
- Every wall shows its length. Turn this off with *Show wall lengths*.
- Doors and windows are centred on the grid where you click.
- Rooms, 3D, export and **Save** work as for a scan. A saved drawing stores the page size, not an image.

### Wall types and furniture

These work on scans too.

- **Exterior and interior walls.** Under *New items*, choose what new walls are. Each type has its own thickness (0.30 m and 0.12 m by default). To change a wall's type, select it and click *Exterior* or *Interior*; it takes that type's thickness. Exterior walls are darker in 2D and a warmer colour in 3D. Walls found by detection have no type until you give them one.
- **Furniture (F).** Pick an item in the left panel and click to place it: beds, sofa, tables, desk, wardrobe, kitchen counter, fridge, bathtub, shower, toilet, washbasin and **stairs**. Its corner snaps to the grid (hold Shift to place freely). *Rotate before placing* turns the next one. Select a placed item to drag it, rotate it 90°, set its width and depth, or delete it. Stairs rise to the wall height in 3D, with the arrow pointing up.
- Furniture shows in 3D and in the GLB export, and is saved in the project. It does not affect rooms or areas.
- Furniture snaps flat against a wall when you place or drag it close to one (hold Shift to place it freely).
- **Doors** show their swing in 2D (leaf and arc) and stand open in 3D. Select a door to *Flip hinge* or *Flip swing*.
- **Detected walls get a type.** After detection, walls with the outside on one side become exterior and walls between rooms become interior, so scans get the same 3D look as drawings. *Find wall types again* (Detection panel) redoes this after you have edited the plan.

### Floors and stairs

- The tabs at the top of the 2D view switch between floors. **＋** (or *Add floor above* in the *Floors* panel) adds a floor straight above the one you are editing (floors further up move up one). It starts with the outer walls of the floor below, the ones with the outside on one side, and their windows; doors in them become windows. Rename or delete a floor in the *Floors* panel.
- The floor below shows faintly in grey, so walls and stairs line up.
- **Inside stairs:** put *Stairs* on the lower floor. They rise one storey (wall height + 0.25 m floor slab), with a handrail on both sides. The floor above gets an opening where they arrive. A 1 m railing goes round the opening on every side except the top of the stairs, where you step off; sides that run along a wall get none. The railing shows in 3D, on the 2D plan of the upper floor and on the printed plan.
- **Outside stairs:** put *Stairs* outside the building on the lower floor. On the floor above, put a *Balcony / gallery* at the top of the stairs (its back against the wall) and a door in that wall. The railing round the balcony leaves a gap where the stairs arrive.
- **Which floors 3D shows:** with more than one floor, the 3D view has a button for each floor in its top-left corner. Click one to show or hide that floor, whichever floor you are editing; for example, show only the ground floor while you work on Floor 1. *Auto* (the default) shows the floor you are editing and the floors below it. The roof only shows when every floor is shown. Walk mode starts on the floor you are editing.
- **An upper floor from its own plan.** If you have a separate drawing or scan of an upper floor, go to that floor (add it first) and click *Plan for Floor 1 from a file…* in the *Floors* panel. Plan3D finds its walls, doors and windows, scales and moves them so its outer walls sit on those of the floor below, and shows that plan under the floor while you edit it. This replaces what was drawn on that floor (Ctrl+Z undoes it). If the outline is a different shape from the floor below, the plan is placed at its own scale instead. The arrows and *Smaller* / *Larger* move and resize the floor in 5 cm and 0.5% steps, with its walls, furniture and room names. *Fit to Ground floor* lines the outer walls up again, and *Hide plan image* stops showing the plan. The plan image is saved in the project.
- **Detect again** (scans) redoes only the ground floor's walls, doors and windows; furniture and other floors stay.
- Projects save every floor. Older single-floor projects still open.

### Selecting, moving and copying

These work on scans too.

- **Several at once.** Shift+click (or Ctrl+click) adds a wall, door, window or piece of furniture to the selection, or takes it out again. Shift+drag on empty space draws a box and selects everything wholly inside it. Ctrl+A selects everything on the floor.
- **A whole room.** Double-click inside a room to select its walls, doors, windows and furniture.
- **Move.** Drag any selected item to move the whole selection. In drawings it moves in grid steps; hold Shift to move it freely. Doors and windows in a moved wall come along with it. Walls joined to a moved wall stretch so they stay joined. The arrow keys nudge the selection one grid step (5 cm on scans); hold Shift to move ten steps. Room names and finishes move with a room when all its walls are selected.
- **Copy and paste.** Ctrl+C copies the selection and Ctrl+V pastes it where the mouse is. Ctrl+Shift+V pastes it where it was, and Ctrl+D duplicates it 1 m to the side. A room copied after a double-click takes only its own stretch of any long outer wall. Doors and windows are only copied with their walls.
- **Copy to another floor.** With more than one floor, *Copy to another floor, same place* (Selection panel) puts a copy on the chosen floor and switches to it. Walls that floor already has, such as its outer walls, are not doubled. A door or window that lands in an existing wall is cut into it.
- *Rotate* turns the selection a quarter turn clockwise. *Delete* removes all of it, and a door or window deleted without its wall is filled in with wall.

### Room finishes

In the *Rooms* list, click a room's colour square, or double-click the room in the plan, to set:

- its **floor**: light oak, dark wood, white or grey tiles, stone, beige or grey carpet, or concrete. *Model default* follows the *Floor* setting under *3D model*.
- its **wall colour**: one of eight paints or any colour. The paint goes on the side of each wall that faces the room. It also covers the wall above doors, and above and below windows.

*Use these finishes in every room on this floor* copies the room's finishes to all the other rooms on that floor. Finishes show in 3D and in the GLB export, are saved in the project and in templates, and can be undone. In 2D, rooms keep their tint colours.

### Your own templates

In a drawing, *Save as template…* (Drawing panel) keeps the current drawing, all floors included, as a starting point. It is listed under **New** with the built-in templates; ✕ deletes it. Templates are stored on this computer, in the app's own storage.

### Exact sizes

These work on scans too.

- **Type while dragging.** With the mouse button still down, type a length (`4.2`) for a wall, or width and depth (`4x3`) for a room, then let go. The mouse only sets the direction. Backspace corrects, Esc cancels.
- **Wall length.** Select a wall and type its length in the side panel. Choose which end moves. Walls joined at that end come along, so a rectangle stays a rectangle and the walls beyond it are shortened or lengthened to match. Doors and windows in walls that move go with them.
- **Doors and windows.** Select one to set its width (it stays centred) and its distance from either end of the wall it sits in.

### Balconies, galleries and columns

- **Balcony / gallery** (Furniture): a 3 × 1.5 m floor slab outside the building. On an upper floor it sits level with the floor, with a 1 m railing on every open side: not along a wall, not where two balconies meet (place several side by side for a long access gallery), and not where outside stairs from the floor below arrive. On the ground floor it is a low terrace without a railing. On the top floor the roof reaches out over it.
- **Column / pier** (Furniture): 0.3 × 0.3 m, floor to floor, and up to the roof on the top floor. Put one on every floor for a column that runs the full height. Select it to choose its finish.
- Both show in 2D (filled), on the printed plan, in 3D and in the IFC file.

### Outside: trees, cars and people

Under *Furniture › Outside* (F) are things to put round the building on the ground floor: **tree**, **conifer**, **shrub**, **hedge**, **paving** (40 cm slabs), **car**, **person**, **bench** and **street lamp**. They are placed and moved like furniture but do not snap to walls. The models are generated in the app (no model files to download): trees grow a trunk and limbs and carry hundreds of see-through leaf clusters that cast dappled shadows; conifers have whorls of drooping branches; hedges and shrubs are leafy all over; cars are shaped from a side profile with wheel arches, glass, lights and spoked wheels (saloons and hatchbacks); people have jointed arms and legs, some walking, in trousers or a skirt. Each tree, car and person gets its own colour, shape, height and pose from its id, so a row of them does not look copied, and looks the same every time the project opens. A tree's width and depth set its crown; it is about 1.4 times as tall as it is wide (a conifer about 2.5 times).

They show in 2D (crowns, car outlines), on the printed plan and in 3D, and are what makes a **📷 render** look like a site rather than a model on a lawn. In the IFC file, trees, shrubs and hedges become geographic elements, paving a slab, benches furniture and lamps light fixtures, all on the site rather than on a floor of the building. Cars and people are only for pictures and are left out of the IFC file. The 3D camera frames the building, not the car park.

### Your own 3D models (GLB)

For entourage that looks real, or furniture of your own, add 3D models made elsewhere: under *Furniture › Your 3D models*, click **＋ Add a GLB model…** and pick a `.glb` file (or a `.gltf` with everything in one file). Free models come from Poly Haven, Sketchfab, Quaternius and similar sites, or export your own from Blender or SketchUp. Compressed models (Draco or meshopt) are read too. The model is added to the project and selected; click on the plan to place it, as often as you like.

- **Kept in the project:** the GLB file is stored inside the `.plan3d` file, so the project opens anywhere without it. Models make the project file bigger (by about a third more than the GLB). Up to 80 MB per model.
- **Size:** glTF models are in metres. A model that comes in larger than 100 m across is taken to be in centimetres (or millimetres when that still gives over 30 m), and the message after adding it says so. Select a placed model to set its width, depth or height: changing one scales the whole model. *Size as in the file* goes back to its imported size.
- **Which way it faces:** the model's front (+Z in the glTF file; in Blender, the side you see in Front view) faces the front of the item, like other furniture. Rotate it if it faces the wrong way.
- **In 2D and on the printed plan** it is drawn as its outline seen from above, with its name.
- **In 3D, renders and the GLB export** it shows with its own materials and textures, and casts shadows.
- **In the IFC file** it is a piece of furniture named after the model, shaped as its outline from above raised to its height (not the full mesh).
- To remove a model from the project, pick it under *Your 3D models* and click *Remove this model from the project*. This works once none are placed. A placed model whose file is missing shows as a grey box.

### Render mode and outside finishes

The *3D model* panel sets how the outside looks:

- **Look:** *Simple* is the plain, fast view. *Realistic* adds a sky, soft shadows, ambient occlusion (darker corners and creases) and grass.
- **Outside walls:** the finish of every exterior wall's outside face: render (several colours), light or dark horizontal boards, dark vertical boards, dark ribbed metal, timber, brick or concrete. To give one wall (or several selected walls) a different finish, select it and pick one under *Selection*. The inside face keeps the room's wall colour.
- **Window frames:** anthracite, white or wood. Windows get a frame, mullions when wide, a transom when tall, and a sill outside. Doors in exterior walls show closed.
- **Roof:** flat, gable, hip or **mono-pitch** (one slope). *Roof edge*: plain, a fascia board, or (flat roofs) a parapet. The roof has its own colour.
- **🧍 Street** (3D view) stands at eye level in front of the building; click again for the next corner. **📷 Render image** saves the current 3D view as a 2560 px PNG.

### BIM export (IFC)

**⬇ IFC** saves the project as an IFC4 file. IFC is the open BIM format that Revit, ArchiCAD, BricsCAD, Vectorworks, Solibri, BIMcollab and free viewers (such as BIMvision or the online IFC viewers) open. The file contains:

- **Floors** as building storeys, each 2.85 m above the last (wall height plus a 0.25 m floor slab).
- **Walls** with their thickness and height, marked exterior or interior (`IsExternal`). Wall pieces either side of a door or window become one wall with an opening cut in it, as in BIM software, even where a scan left the pieces slightly out of line.
- **Doors and windows** filling those openings, with width, height, sill and hinge side.
- **Rooms** as spaces with their name, number (`0.01`, `1.02`…), exact outline and floor area, and their floor and wall finish (`Pset_SpaceCoveringRequirements`).
- **Floor slabs** under each floor following the outside of the building, with an opening where stairs come up.
- **Stairs**, **furniture**, bathroom fittings (bath, shower, toilet, basin) and the fridge, each as its own kind of element.
- **The roof** (flat, gable with its gable walls, hip or mono-pitch), with its fascia or parapet.
- **Balconies** as slabs, **columns**, **railings** (round stair openings and balconies), and each exterior wall's outside finish as its material.
- **Your own 3D models** as furniture: their outline from above, as tall as the model.

Every element keeps the same id each time you export the same project, so BIM software can tell what changed. Sizes are only as right as the scale: set it with **Measure** before exporting a scanned plan.

### Exact room areas

Rooms are found on the plan's pixel grid, then their outlines are traced and moved onto the exact faces of the walls around them, so a room's area is measured to its walls, as in a drawing, not counted in pixels (which came out 1–2% small). Diagonal walls, wall ends and free-standing walls or columns in a room (which become holes in it) are followed too. The areas in the room list, the labels, the printed plan and the IFC file all use these outlines.

## How detection works

All of it runs offline in a Web Worker (`src/detection/core.js`). No AI or cloud service is involved.

1. Grayscale, then Otsu threshold to separate ink from paper.
2. Measure the stroke thickness of every ink pixel. Thin strokes (text, dimension lines, furniture, door swings) are dropped. Walls are the thick strokes. The thickness cut-off is picked automatically from the histogram.
3. Rows of letter-sized blobs are removed as text.
4. Wall pixels are split into horizontal and vertical runs and fitted with straight segments.
5. Gaps between wall ends are openings. If thin lines run across the whole gap, it's a **window**. Otherwise it's a **door**.
6. Walls plus openings are rasterized, and the enclosed free space is flood-filled into **rooms**. Each room's outline is traced and snapped onto the wall faces (`src/lib/outline.js`) for its exact area.

Small images are upscaled to at least 1400 px and large ones capped at 1800 px before detection.

**Limitations:** diagonal and curved walls aren't auto-detected (draw them with Shift + Wall). Very faint or photographed-at-an-angle plans need the sliders or manual fixes. Only the first page of a PDF is used.

## Project layout

```
electron/        main process (window, menus, file dialogs) + preload bridge
src/detection/   detection engine (pure JS) + worker
src/lib/         3D scene, geometry helpers, furniture catalog, templates, file loading/saving,
                 room outlines (outline.js), building model in metres (bim.js), IFC writer (ifc.js),
                 roof shapes (roof.js), facade textures (textures.js), trees, cars and people in 3D (site3d.js),
                 your own GLB models (usermodels.js, usermodels3d.js)
src/components/  2D plan editor, 3D viewer
src/App.jsx      app state, panels, undo/redo
samples/         sample plans (clean and scanned)
tests/           node:test suites (detection at several resolutions, editing, outlines and IFC)
```

`npm run build` also produces a plain web version in `dist/` (`npx vite preview`). In that version files download instead of opening save dialogs.
