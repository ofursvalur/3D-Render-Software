# Plan3D: floor plan → 3D

> **Early development version.** Plan3D is still being developed. Features are still changing, and some things may not work yet.

Plan3D is a desktop app (Electron + React + Three.js). It reads a scanned floor plan (image or PDF), finds the walls, doors, windows and rooms, and builds a 3D model you can orbit, walk through and export.

## Installing

Download the latest **Plan3D-Setup-….exe** from [Releases](https://github.com/ofursvalur/3D-Render-Software/releases/latest) and run it. The installer isn't code-signed yet, so Windows may say "Windows protected your PC". Click **More info → Run anyway**.

From version 1.1.0, Plan3D updates itself. A few seconds after it starts (and every few hours), it checks the Releases page for a newer version and downloads it in the background. When the download is ready, it asks you to restart. If you choose Later, the update is installed when you close Plan3D. You can also check by hand with **Help → Check for updates…**. If an update doesn't arrive, look in `%APPDATA%\Plan3D\update.log`.

If the graphics card resets while Plan3D is open, the 3D view starts itself again after a moment. Crashes of the graphics or page process are written to `%APPDATA%\Plan3D\plan3d.log`.

## Publishing a new version

GitHub builds and publishes releases itself (see [.github/workflows/build.yml](.github/workflows/build.yml)):

```bash
npm version minor        # 1.1.0 → 1.2.0: raises the version in package.json, commits and tags v1.2.0
git push --follow-tags   # GitHub runs the tests, builds the installer and publishes the release
```

Use `npm version patch` for a small fix (1.2.0 → 1.2.1). Follow the build under the repository's **Actions** tab. A few minutes after it finishes, installed apps find the update. The release gets three files: `Plan3D-Setup-<version>.exe`, its `.blockmap` and `latest.yml`. Installed apps read `latest.yml` to find the new version. Each push to main also runs the tests.

To try a build without publishing it: **Actions → Build → Run workflow**. The installer is then under the run's **Artifacts**.

`npm run dist` builds the same installer locally into ./release and never uploads anything.

## Getting started (development)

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
6. **Roof:** under *3D model*, choose *Flat*, *Gable* (two slopes) or *Hip* (four slopes), then set the pitch and the overhang. Each separate building (a house, a shed or garage standing beside it) gets its own roof, on its own top floor, and roofs show when every floor is in view. A flat roof follows the outline of its building, L-shapes included. A sloped roof spans its building's outer rectangle. To give one building a different roof, select one of its walls and set **Roof of this building** (under *Selection*): no roof, or its own type, pitch and overhang. A shed or garage **built onto** the house counts as part of it until you mark it: select all its walls (Shift-click, or Shift-drag a box) and click **Make these walls a building of their own** (under *Selection*). It then gets its own roof, and a mono-pitch roof on it rises towards the house, like a lean-to. *Join to the building it is built onto* undoes it. The settings stay with the building's walls when you move, copy or save them. Room labels are hidden under a roof. The roof is included in the GLB export.
7. **Print / PDF:** the 🖨 button (Ctrl+Shift+P) prints the 2D plan to scale. Each floor gets its own landscape page. A page shows walls, doors with their swing, windows, furniture, the length of each wall, overall dimensions, *dimension chains* (along each side, the outer corners and the edges of every door and window in the outside walls), your notes and dimension lines, room names and areas, a scale bar and a title block. Paper (A4, A3, A2) and scale (1:20 to 1:500) can be set, or left on *Automatic*, which picks the most detailed scale that fits on A4 or A3. Print at 100% (actual size) to keep the scale. The desktop app saves a PDF. The web version opens the browser's print dialog.
8. **Room schedule and areas:** **📋 Areas** shows a report of the whole building: net floor area (the rooms) and gross floor area (to the outside of the outside walls) per floor; every room with its number, name, area, perimeter, height, volume and finishes; a door and window schedule (D1, W1… grouped by size, with how many on each floor); and outside and inside wall lengths and facade areas. *Save PDF…* prints it on A4; *Save for Excel…* saves an `.xlsx` workbook with one sheet each for areas, rooms, doors and windows, and walls. Name the rooms first to have their names in it.
9. **Export:** **⬇ IFC** (Ctrl+Shift+E, File › Export BIM model) saves a BIM model; see *BIM export (IFC)* below. *Export 3D (GLB)* opens in Blender, SketchUp, Windows 3D Viewer, Unity, Unreal and web viewers. **📷** renders the 3D view as a 2560 px PNG. **Save** (Ctrl+S) writes a `.plan3d` project with the plan, your edits, scale, room names and finishes. The first save asks where to put it; after that Ctrl+S saves straight to the same file, and so does Ctrl+S on a project you opened. **Save project as…** (Ctrl+Shift+S, File menu) saves a copy somewhere else, and Ctrl+S then saves to the copy. The window title shows the file name, with • while there are unsaved changes. Closing the window (or File › Quit) with unsaved changes asks whether to save them first: *Save* saves (to the same file, or asks where for a new project) and then closes, *Don’t save* closes, *Cancel* keeps the app open. If you cancel the save dialog, the app stays open. (In the web version every save is a download.) Projects store the building in metres, so they do not depend on the size of the plan image; projects saved by earlier versions (in plan pixels) still open.

**Gaps in walls.** A wall that stops just short of another wall leaves its room open, so the room gets no floor colour or area. These spots get a red ring in 2D, and the *Gaps in walls* panel counts them. **Close all gaps** extends the walls until they meet, or bridges the gap with a short wall when extending would not reach. Ctrl+Z undoes it. By default it looks for gaps up to 0.3 m; change *Largest gap to look for* to widen or narrow the search. Doorways are not counted as gaps, because doors and windows close their gap.

If detection misses walls on a faint scan, raise **Ink darkness**. If text or furniture gets picked up as walls, raise **Min. wall thickness**. A window found between two inside spaces (such as the thin side of a lift shaft) is turned into a wall, since windows look out. Then click **Detect again**. This replaces your manual edits.

**PDF plans from a CAD program** (Revit, ArchiCAD, AutoCAD) are read from their own lines, not from a picture of the page. When the PDF has several pages, Plan3D shows them and you click the one with the plan. Then drag a box round the plan you want, since a sheet often holds several floors side by side, or click *Whole page*. Plan3D draws just the walls from the drawing: solid walls (dark filled shapes) and light walls (two parallel lines close together, filled in between). Room colours, grey furniture, hatching and lettering are left out, and the original drawing shows underneath as usual. The scale is guessed from the solid walls being 0.2 m thick, which is usually close; check it with *Set scale* on a dimension line. Then use *Close all gaps* if walls stop just short of one another.

**A sheet with several floors** (basement, 1. hæð, 2.–3. hæð, 4. hæð side by side): with *Open plan*, drag a box round each plan in turn, **from the bottom floor up**. A list under the sheet names each box and says how many floors it is the plan for (2 for a 2.–3. hæð plan); the arrows change the order. *Make N floors* reads them all at once. Each becomes a floor of its own, moved so that its walls stand on those of the floor below (the stair core, the walls between flats and the outer walls). Plans on one sheet share their scale, so nothing is stretched, and a basement or a set-back top floor still lines up. Gaps between walls are closed on every floor, and each floor shows its own plan underneath. A PDF that is only a scan is read as a picture, as before.

Plans with rooms or flats filled in colour (sales plans, area plans) work too: Plan3D notices the colour and looks only for the dark lines on top of it, so the fills, grey furniture and text are not taken for walls. Thin inner walls only come through when the image is sharp enough for them to be thicker than the furniture lines. Use the original PDF or a large export rather than a screenshot, or draw the missing walls in.

### Drawing a plan from scratch

**New drawing** (Ctrl+N) starts a page instead of a scan. Choose a **Blank page** and enter the size of the area in metres (default 20 × 15 m), or start from a template: **Studio apartment** (7 × 6 m) or **Two-bedroom house** (12 × 9 m). Templates come with walls, doors, windows, furniture and room names, and everything in them can be changed. The page has a 1 m grid and an exact scale, so there is nothing to detect or measure.

- Draw walls with **Wall (W)**. Points snap to the grid (10 cm by default; change it under *Snap to grid*, or turn it off) and to other wall ends.
- Draw a whole room with **Room (R)**: drag from one corner to the other. Sides that already have a wall are not drawn twice, so rooms can share walls.
- Every wall shows its length. Turn this off with *Show wall lengths*.
- Doors and windows are centred on the grid where you click.
- Rooms, 3D, export and **Save** work as for a scan. A saved drawing stores the page size, not an image.
- **⤢ Change page size…** (Drawing panel) makes the page larger or smaller afterwards. Choose where the new space goes: evenly round the drawing, on the right and below, or on the left and above. Everything on every floor keeps its place; a page too small for the drawing is refused. Very large pages are shown at a smaller scale on screen, sizes in metres stay exact. Undo starts again from the new size.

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
- **Repeat on every floor:** select stairs, a lift or columns (Shift-click for several) and click *Repeat on every floor* (under *Selection*). They are copied to the same place on all the other floors, for a stair core (stigahús) or a lift shaft through the building. Stairs go on every floor but the top one, since each flight rises to the floor above; floors that already have the item there are left as they are. Ctrl+Z undoes it.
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

### Stairs

Select a *Stairs* item to set:

- **Shape:** *Straight*, *L* (a quarter turn on a landing in the back corner) or *U* (a half turn on a landing across the back; the second flight comes back towards the front).
- **Turns:** left or right (L and U).
- **Style:** *Closed (solid)*, with a sloping underside, or *Open treads*: stringers and treads only, landings on posts.
- **Flight width** (L and U): the width of each flight; the rest of the footprint is the landing or the well between the flights.

The number of steps follows from the storey height (no step over 18 cm). Plan, print and 3D draw the flights, the treads, the landings and the walking line with its arrow. The railing round the opening on the floor above leaves out the edge where you arrive, wherever the stairs end. In IFC the stairs are a straight, quarter-turn or half-turn stair made of their flights and landing.

### Doors and windows

Select a door or window to choose its kind:

- **Doors:** *Single* (hinged, choose the hinge side and which way it swings), *Double* (two leaves), *Sliding* (two glazed panels) or *No door* (a doorway).
- **Windows:** *Window* (an ordinary casement: frame and mullions), *Fixed* (one pane) or *To the floor* (a French window: no sill, glass to the floor).
- **Heights:** each door can have its own height, and each window its own sill and top; *Use the building's door height* (or *window heights*) goes back to the heights in the *3D model* panel.

The plan and printed plan draw sliding doors as two offset panels, double doors with two swings, and an opening without a leaf. IFC gets the right operation type (single swing, double swing, sliding).

### Wall heights per floor and curved walls

- **Wall height per floor:** in the *Floors* panel, *Wall height of this floor* gives that floor its own height (a tall ground floor, a low attic floor). The floors above move up with it, stairs rise to the next floor, and IFC storeys get the right elevations. *Use the building's wall height* goes back to the height for the whole building.
- **Curved walls:** select a straight wall and, under *Curve it*, enter how far its middle should bulge out (in metres) and click *One side* or *Other side*; *Curve it* is under *Selection*. It becomes a run of short straight pieces along an arc, so rooms, floors, roofs, IFC and print all follow it. Doors and windows go in like on any wall.

### Balconies, galleries and columns

- **Balcony / gallery** (Furniture): a 3 × 1.5 m floor slab outside the building. On an upper floor it sits level with the floor, with a 1 m railing on every open side: not along a wall, not where two balconies meet (place several side by side for a long access gallery), and not where outside stairs from the floor below arrive. On the ground floor it is a low terrace without a railing. On the top floor the roof reaches out over it.
- **Parking spaces** (Furniture, outside): a row of standard spaces, 2.5 x 5 m each (five to start), on asphalt with a white line between the spaces and along the back; the front is open for driving in. Select it to set the number of *Spaces* and the *Width of a space* (3.6 m or more for wheelchair users). For a car park, put two rows facing each other with a *Street* (6 m) between them as the aisle, and add cars if you like. It follows sloped ground, prints with its lines, and goes to IFC as an asphalt slab named with its number of spaces.
- **Lift** (Furniture): place it in the lift shaft and make it the size of the shaft's inside (1.6 × 1.8 m to start); the doors are on the side with the bar. It shows as a cross with the doors in the plan, and in 3D as a steel car with closed doors. Put one on every floor the lift stops at. In IFC it is an elevator (IfcTransportElement), floor to floor.
- **Column / pier** (Furniture): 0.3 × 0.3 m, floor to floor, and up to the roof on the top floor. Put one on every floor for a column that runs the full height. Select it to choose its finish.
- Both show in 2D (filled), on the printed plan, in 3D and in the IFC file.

### Outside: trees, cars and people

Under *Furniture › Outside* (F) are things to put round the building on the ground floor: **tree**, **conifer**, **shrub**, **hedge**, **paving** (40 cm slabs), **car**, **person**, **bench** and **street lamp**. They are placed and moved like furniture but do not snap to walls. The models are generated in the app (no model files to download): trees grow a trunk and limbs and carry hundreds of see-through leaf clusters that cast dappled shadows; conifers have whorls of drooping branches; hedges and shrubs are leafy all over; cars are shaped from a side profile with wheel arches, glass, lights and spoked wheels (saloons and hatchbacks); people have jointed arms and legs, some walking, in trousers or a skirt. Each tree, car and person gets its own colour, shape, height and pose from its id, so a row of them does not look copied, and looks the same every time the project opens. A tree's width and depth set its crown; it is about 1.4 times as tall as it is wide (a conifer about 2.5 times).

They show in 2D (crowns, car outlines), on the printed plan and in 3D, and are what makes a **📷 render** look like a site rather than a model on a lawn. In the IFC file, trees, shrubs and hedges become geographic elements, paving a slab, benches furniture and lamps light fixtures, all on the site rather than on a floor of the building. Cars and people are only for pictures and are left out of the IFC file. The 3D camera frames the building, not the car park.

### Paths and driveways

Under *Furniture › Outside*, pick **Path** and choose its surface (*Paving*, *Gravel*, *Asphalt* or *Street*) and width. Click point by point along the path; double-click or press Enter to finish. Backspace takes back the last point and Esc cancels. Points snap to the grid; hold Shift to place them freely. Corners are mitred. A wide asphalt path makes a driveway. *Street* is asphalt with a kerb along each edge and, from 4 m wide, a dashed centre line; choosing it makes a narrow path 6 m wide. Put a **Car** or **Street lamp** (also under *Outside*) on or beside it. Select a path to change its surface or width, move it or rotate it. Paths show in 2D, on the printed plan, in 3D (with their own texture) and in IFC (as a slab on the site, with the surface as its material).

### Sloped ground

Under *Furniture › Outside*, pick **Ground height** and click on the ground floor plan where you know the height of the ground. Then type it under *Ground height here*. It starts at the height the ground already has there, so placing one changes nothing until you type a value.

- **One** spot height makes the ground level at that height, **two** make it slope along the line between them, and **three or more** shape it freely. The ground is the smoothest surface through all of them. A little way past the outermost spot heights it levels off.
- **Heights are levels.** *Ground floor level* uses the same system. Leave it at 0 to measure from the floor (−0.50 is half a metre below it). Or type the levels from a survey and set the ground floor level to match, for example 24.50. Raising the ground floor level lifts the house out of the ground.
- **The house sits into the slope.** Next to the house and under it, the ground is never higher than the floor. Uphill it is dug out, with a bank rising away from the house (1 : 2). Downhill the ground stays as measured and a concrete foundation shows.
- **Outside items follow the ground:** paths drape over it, cars and benches tilt with it, and trees, people and lamps stand upright on it. Items inside the house stay on the floor.
- **On the plan,** spot heights show their level (+0.50, −1.20), and contour lines show the slope on the ground floor, every fifth one stronger. Both appear on the printed plan, where the contours go around the building, not through it.
- **Moving around in 3D:** *Walk* and *Street* follow the ground outside, and the camera never dips into a hillside.

Delete the spot heights to make the ground flat again. The ground is not part of the GLB or IFC export.

### Notes and dimensions

Under *Furniture › Notes and dimensions*:

- **Text:** click to place a note, then type its text in the *Selection* panel. *Text height* is in metres on the plan (0.3 m prints 3 mm high at 1:100). Rotate it like furniture; it never reads upside down.
- **Dimension:** click its two ends. They catch the ends of walls, doors and windows, otherwise the grid (hold Shift for neither). It shows its length in metres.

Both show on the plan and on the printed sheets (also when furniture is left out), not in 3D or IFC.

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
- **Sun:** tick *Sun at a date and time (shadow study)* to light the model as at a real place and time: latitude (Reykjavík, 64.1° N, to start with), month and day, time of day (solar time) and which way north is on the plan (degrees clockwise from the top). The panel says where the sun is (for example "35° up, from the south-west"); shadows follow it, long in the evening and in winter. Saved with the project.

### High-quality render (📷✨)

**📷✨** renders the current 3D view by *path tracing*: light bounces between surfaces, glass and floors reflect, and daylight comes from the whole sky, so it looks like a photograph rather than a game. It takes one to a few minutes (it stops after 128 passes or 4 minutes, whichever comes first); a progress bar shows how far it has got, and *Stop and save* keeps what it has. It saves a 1600 px PNG. It needs a graphics card with WebGPU (any recent one on Windows); without it the button says so. A slight grain can remain in dark corners; letting it run longer reduces it.

### BIM export (IFC)

**⬇ IFC** saves the project as an IFC4 file. IFC is the open BIM format that Revit, ArchiCAD, BricsCAD, Vectorworks, Solibri, BIMcollab and free viewers (such as BIMvision or the online IFC viewers) open. The file contains:

- **Floors** as building storeys, each its wall height plus a 0.25 m floor slab above the last.
- **Walls** with their thickness and height, marked exterior or interior (`IsExternal`). Wall pieces either side of a door or window become one wall with an opening cut in it, as in BIM software, even where a scan left the pieces slightly out of line.
- **Doors and windows** filling those openings, with width, height, sill and hinge side.
- **Rooms** as spaces with their name, number (`0.01`, `1.02`…), exact outline and floor area, and their floor and wall finish (`Pset_SpaceCoveringRequirements`).
- **Floor slabs** under each floor following the outside of the building, with an opening where stairs come up.
- **Stairs**, **furniture**, bathroom fittings (bath, shower, toilet, basin) and the fridge, each as its own kind of element.
- **The roofs**, one for each separate building (flat, gable with its gable walls, hip or mono-pitch), with their fascia or parapet.
- **Balconies** as slabs, **columns**, **railings** (round stair openings and balconies), and each exterior wall's outside finish as its material.
- **Your own 3D models** as furniture: their outline from above, as tall as the model.

Every element keeps the same id each time you export the same project, so BIM software can tell what changed. Sizes are only as right as the scale: set it with **Measure** before exporting a scanned plan.

### Opening an IFC model

**Open an IFC model…** (welcome screen, File menu, or drop an `.ifc` file on the window) turns a BIM model from Revit, ArchiCAD, BricsCAD, Vectorworks or Plan3D into a new drawing:

- each **storey** becomes a floor, with its wall height; levels less than a metre apart (a step up, a split level) are one floor, and levels with nothing on them (foundation, roof slab) are left out;
- **walls** come in as straight pieces along the middle of their footprint, with their thickness, marked outside or inside (from `IsExternal`, or from which side the outside is on), and joined up at corners; a wall modelled through several storeys (as Revit often does with outside walls) is on each floor it reaches;
- **doors and windows** are cut into the walls they sit in, with their width, height and sill (French windows when they reach the floor; double and sliding doors when the file says so);
- **rooms** (spaces) give their names to the rooms Plan3D finds;
- **stairs** and **columns** come in as items.

Floor slabs and roofs are left out (Plan3D makes them from the walls), and so are furniture and walls that do not start at a floor, such as gables and parapets. Curved walls come in straight. Files in millimetres, centimetres, feet or inches are scaled to metres. A building placed at its real angle on the site is turned square to the page, and **North on the plan** (Sun panel) is set to match, so shadow studies stay right. The message afterwards says how much it read. Save it as a project to keep it.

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
                 your own GLB models (usermodels.js, usermodels3d.js), stairs layout (stairs.js),
                 door and window kinds (openings.js), sun position (sun.js), paths (paths.js),
                 notes and dimension lines (notes.js), dimension chains (dimchain.js),
                 room schedule and area report (schedule.js), Excel writer (xlsx.js), IFC reader (ifcimport.js),
                 sloped ground from spot heights and contour lines (terrain.js), ground and foundation in 3D (terrain3d.js)
src/components/  2D plan editor, 3D viewer
src/App.jsx      app state, panels, undo/redo
samples/         sample plans (clean and scanned)
tests/           node:test suites (detection at several resolutions, editing, outlines and IFC)
```

`npm run build` also produces a plain web version in `dist/` (`npx vite preview`). In that version files download instead of opening save dialogs.
