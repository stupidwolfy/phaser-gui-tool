# phaser-gui-tool

A visual editor for the [Phaser](https://phaser.io) game framework that runs entirely in your browser.

**→ [Open the editor](https://stupidwolfy.github.io/phaser-gui-tool/)**

No install, no account, no server. Projects are saved as a `.phaser.zip` archive on your
own device, and nothing you make is ever uploaded anywhere. It works on a phone as well as
on a desktop.

On a first visit, press **Play** to try **Pad Run**. Move the yellow circle with the
arrow keys or the on-screen pad. Collect three mint boosts and dodge the coral hazards.
Each pad works once per run. Choose **Restart** to try again. Stop Play to edit the
player, walls, HUD or rules. A recovered draft takes priority over the example.

Choose **New** (File → **New project** on a phone) or **+ Scene** in the scene tree.
**Blank** starts empty. **Top-down · Pad Run** and **Platformer · Step Up** include
editable examples. In Step Up, move with Left and Right and jump with Up, or use the
touch buttons. Climb both steps to collect all three boosts.

Adding a scene keeps your project settings and gives each example its own variables.
Restart only resets that example's values. Undo removes the scene and its variables
together. If you selected a specific Start scene, Play still starts there.

**New → Generate 2D game from prompt** can build an editable top-down game in a
desktop browser with WebGPU and shader-f16. The first run asks before downloading
about 291 MB. Review the blueprint, then apply it as a new project. See the
[local prompt generator guide](docs/PROMPT_GAME.md) for scope and hardware checks.

## Experimental mixed scenes

Choose **New → Open or resume mixed scenes** (on a phone, open **File** first).
**Dimension Relay** starts in 2D Pad Run. Move right to the east boost, then up
to the first pickup in 3D. The game returns to a 2D scene whose labels show the
shared Score and HP. **Restart game** resets both values and returns to the
first scene. **Export mixed HTML** downloads the same game for offline play.

Edit the route, goals and HP change in the mixed workspace. **Edit 2D scenes**
and **Edit 3D scene** use the existing editors for the contents of each stage.
Use **Back to route** to access mixed Undo and Redo, and **Save mixed project**
to download both dimensions in one `.mixed.json` file. The mixed browser draft
has a separate storage slot and file format.

Build a route of up to eight stages with **Add 2D stage**, **Add 3D visit**
and **Move up** or **Move down**. Select the entry scene for each 2D stage.
Select existing numeric Phaser variables under **Additional shared variables**.
After a shared value changes, the session checks whether the variable selected
for the current 2D stage has reached its minimum. A scene-start rule can advance
the route immediately.

**Load branching example** opens Forked Relay after confirmation. Use **Undo
mixed edit** to restore your previous project. Go right for Sunrise or left
for Twilight, then up to collect the first 3D pickup. Going right earns 10
points, then 2 for the pickup and 3 on completion, just enough to reach the
Summit ending. Going left returns Home with its scene-start bonus.

Use the route overview to jump to a stage. **Exit** controls what happens
when its normal goal is met.

- **Next in order** follows the list. A last 2D scene stays playable.
- **Choose destination** lets you add up to six ordered checks on shared
  numbers. The first true check wins. **Otherwise** is the required fallback.
  Select any later 2D or 3D stage. The decision uses the committed values
  after the final pickup and completion change.
- **End here** keeps a 2D ending playable or closes a finished 3D world and
  shows its final result. Set this explicitly for a final 3D visit.

Explicit links follow stage IDs through reordering. A missing or backward
link blocks Play and export until repaired. Every stage needs a path from
stage 1. The editor checks connections, but cannot prove a game can earn
enough points or that an earlier condition never masks a later one.

During **Play mixed game**, open **Route debugger** to see the current stage
and recent decisions. Each decision shows the committed shared values, the
ordered checks that ran, any later checks skipped after the first match, and
the selected destination or ending. **Restart game** clears the history.
The panel is available in the editor during Play.

Under **3D worlds**, add or duplicate a world, choose one to edit, and rename
it in the 3D editor's **Project name** field. Each world owns its scene and
asset library. Select a world, pickup goal, and one shared variable to change
on each 3D visit's completion. Enter a positive or negative change, or zero.

Choose **Add pickup rule** on a 3D visit to Add to or Set a shared number
each time a collectible disappears. **Apply when** can require another shared
number (or the same one) to meet a minimum. The header shows the live values.
The last pickup runs before the completion change. The world's **Restart**
restores its collectibles and keeps shared values, so collecting again can
earn the reward again. **Restart game** resets the whole route.

Removing a world leaves its visits marked for repair. Use Undo to restore it,
or select another world for those visits.

Each visit starts with fresh pickups, even when it returns to a previously
visited world. Offline HTML includes each visited world once. Shared numeric
values travel between stages, and restarting resets all of them to their
authored defaults. Version 1–3 files and browser drafts retain their route
thresholds and HP changes when opened, and save as version 4. Linear v4
projects keep their format until an explicit exit is authored. Branches
and explicit endings use version 5, which requires the updated editor.
Projects support up to eight worlds and the existing 40 MiB mixed file
limit. There are no cycles or shared saves across runs.

## Experimental Three.js editor

Run `npm ci` and `npm run dev -- --host 127.0.0.1`, then open
<http://127.0.0.1:5173/phaser-gui-tool/> in a browser with WebGL 2. Choose **New → 3D · Pad Run (Three.js)**.
Select an object in **Scene** or in the viewport. Use **Inspector** or the **Move**, **Rotate**
and **Scale** handles to edit it. Drag in **Orbit** to look around. Scroll or pinch to zoom.

Use **Play** to collect the five pickups with WASD, the arrow keys, or the on-screen pad.
Use **Restart** to retry and **Stop** to edit again. Set a mesh's **Gameplay role** to
**Player**, **Wall** or **Collectible** to change the game. The player moves along the
ground plane and walls block it using axis-aligned bounds.

**Save project** downloads a `.scene3d.json` file that **Open project** can reopen.
**Export offline HTML** downloads a game you can open directly from disk.
Use **Back to 2D** to return to Phaser and **New → Open or resume 3D editor** to come back.
Each editor has its own browser draft and undo history. This prototype covers a single
scene with one game camera.

In the 3D **Scene** panel, choose **New physics demo** to try the Physics Lab.
Watch the falling box and bouncing ball, then drive the runner into the orange
box to push it. **Enable 3D physics** opts a scene into Rapier. Set gravity in
the Scene panel, and assign fixed or dynamic bodies, density, friction, and
restitution to primitives in the inspector. Ground and cube colliders use box
dimensions. Sphere colliders use the largest scale axis. The player has a
controlled dynamic body, walls default to fixed, and collectibles remain
score triggers. Imported GLBs can decorate physics scenes.

Play simulates a copy of the authored scene. Restart rebuilds the physics
world, and Stop returns to the authored poses. Existing Pad Run projects use
their original movement and collision until physics is enabled. Physics
exports embed Rapier and its WebAssembly in the offline HTML.

In **Assets**, choose **Import GLB**, then **Place** to add a model to the scene.
Each placed model is one editable object with its original internal transforms.
Use **Duplicate model** in the inspector or place the same asset again to reuse its
geometry and materials. An asset can be removed after its last instance is deleted.
The project keeps the original GLB bytes once per asset, including unused library
entries. Offline HTML carries the models placed in the scene. Version 1 projects
open with an empty library and save as version 2.

Import static glTF 2.0 triangle meshes with embedded PNG or JPEG textures. The library
holds up to 32 models, 8 MiB per GLB and 16 MiB of source bytes in total. External
resources, skins, animation and formats requiring separate decoders such as Draco,
Meshopt and KTX2 are unsupported. Save large projects to a file. When browser storage
fills, the current edits stay in memory and the last successful draft stays available.

**Assets → Generate 3D Asset** can reconstruct a colored mesh from a transparent
PNG cutout on a hardware WebGPU adapter. The first run asks before downloading
484.8 MB of model files. Generation runs locally in a worker and the browser
caches the files for later runs. Review the preview, choose **Add to Asset
Library**, then use **Place**. [Model sources and verification](docs/TRIPOSR.md).

## What it does

- Place rectangles, ellipses, text, images, stretchable panels and tiled backgrounds in a
  scene
- Style that text properly: bold and italic, a wrap width and an alignment, line and
  letter spacing, a stroke and a drop shadow — with room for the last two worked out for
  you so neither is clipped
- Give that text a font of your own: import a TTF, OTF, WOFF or WOFF2 under the text
  object's Font family and pick it from the list. The font travels inside the project file
  and inside the export, so the words come out in the face you chose on a machine that has
  never heard of it — where naming a font the browser has to already have is a coin toss
- Select and drag objects on the canvas; pan and pinch-zoom the camera
- Zoom from the bar in the corner of the canvas: − and +, the current percentage (press it
  for 100%) and ⤢ to fit the scene. On a keyboard, `+`/`=` and `-` step in and out, `0` is
  100% and `Shift+1` fits. Zooming changes only your view, never the game's camera
- Select several objects at once — turn on **Multi** in the scene tree and tap them, or
  Shift/Ctrl-click on a desktop — then move, group, duplicate, hide or delete all of them
  in one go
- Find an object in a long scene: type part of its name or type in the scene tree's filter
  (or press `/`) and only the matches are listed, each with the groups above it. Expand or
  collapse every group at once, and selecting an object on the canvas opens the groups
  above its row so the tree always shows what is selected
- Line several objects up: align their left, right, top or bottom edges or their
  centres, or spread three or more evenly across or down — or centre one object, or all
  of them, in the scene
- Snap while you drag: an object pulled near another's edge or centre — or the scene's —
  lands exactly on it, with a guide showing what it caught. The magnet button in the
  toolbar turns it off for the drag that has to sit one pixel out
- Match the spacing of a row you drop into: drag an object onto the end of an evenly
  spaced run, or into the middle of a gap, and it takes the spacing that is already
  there — with a labelled bar across every gap that agrees
- Snap to a grid: the **#** button beside the magnet draws a grid and lands drags on
  it. Set its pitch under Snapping in the Scene panel; the two toggles are independent,
  and lining up with an object wins wherever they disagree
- Place your own guides: add a vertical or horizontal one under Guides in the Scene
  panel, drag it on the canvas to move it or off the edge of the scene to remove it, or
  type an exact number. Objects line up with a guide before anything else, and the guide
  lights up while it is holding a drag. Guides are saved with the project — unlike the
  snapping settings — and **Show guides** hides them and stops objects agreeing with them
  without deleting them
- Resize by dragging the corner handle, keeping the aspect ratio unless you unlink it
- Turn an object with the knob above it, on the canvas rather than in a panel. The angle
  snaps the same way a drag does: the magnet catches another object's angle, the **#**
  button lands it on a fixed step (15° unless you change it under Snapping), and the
  degrees are shown while either is holding it
- Import your own images and use them as sprites, with tint, flip and alpha
- Slice an image into a sprite sheet — frame size, margin and spacing — and pick
  which frame a sprite shows
- Animate it: build a clip from the frames (`0-3, 7` picks and orders them), set the
  frame rate and whether it loops, and choose **Preview motion** in the toolbar to watch it play on the
  canvas — the same button starts and stops every particle emitter and every tween, since
  all three are the canvas moving by itself. Animations are saved with the project and exported as real
  `this.anims.create(...)` calls, so the sheet and the clip come out the other side
- Edit name, position, rotation, scale, size, colour and alpha in the inspector
- Group objects: a group moves, rotates, scales and fades everything inside it as one,
  and groups can hold groups. Drag a row onto a group in the scene tree, or set an
  object's Parent in the inspector — either way it stays exactly where it was on screen
- Reuse a piece of layout as a **prefab**: select some objects, **Save as prefab** in the
  inspector, and place it again from the Prefabs list in the scene panel. Every placement
  is linked to the one definition, so editing it changes all of them at once — detach an
  instance into an ordinary group, edit it with the usual tools, then **Replace** the
  prefab from it. **Manage prefabs** under the Prefabs list renames or deletes any
  prefab, including one no scene places and only a rule builds, and says where each is
  used. Deleting a prefab detaches its instances rather than deleting the
  objects, and exported code gets one factory function per prefab, called once per
  placement
- Paint a level out of **tiles**: `+ Tiles` adds a map, an imported image sliced into
  frames is its tileset, and **Edit tiles** turns the canvas into a paint surface — tap or
  drag to lay the tile you picked, ⌫ to rub tiles out, ✓ when you are done. Set the map's
  size in columns and rows, fill the whole thing with one tile, and export it as a real
  `make.tilemap` / `addTilesetImage` / `createLayer`, tile data and all. A map holds as
  many **layers** as you like over the one tileset — a floor, the walls that stand on it,
  the leaves in front — each with its own tiles, its own solid frames and its own show/hide,
  reorderable back to front, and switchable from the paint bar without leaving the canvas
- Throw **particles**: `+ Particles` adds an emitter, an imported image is what it
  throws, and the inspector shapes it — lifespan, how fast and in which directions, how it
  grows and fades, how many and how often, gravity, tint and blend mode. It sits still
  until you choose **Preview motion** in the toolbar, so an emitter stays where you put it while you place
  the rest of the scene, and exports as a real `this.add.particles(...)` with every
  setting in one object. In the game it runs from the start unless a rule says
  otherwise — see **Throw something at a moment** below
- Leave a **particle trail**: the emitter's *Follow* section picks an object for it to
  follow — smoke behind a player, sparks on a coin. The emitter stays where it is drawn
  and its X and Y become an offset from what it follows; move the object and the emitter
  goes with it, and under **Preview motion** a tweened object leaves its particles behind as a trail. It
  exports as a real `emitter.startFollow(player)`. A following emitter can't be turned or
  scaled (Phaser would turn and scale the followed object's position with it — the panel
  says so), and only objects placed directly in the scene can follow or be followed
- Make an object **move by itself**: switch on Tween in the inspector and say where its
  X, Y, rotation, scale or alpha should end up, over how long, with which easing, and
  whether it goes back again and repeats. The destination is drawn on the canvas as a
  dashed outline, so you can place it by eye; choose **Preview motion** and it runs, choose **Preview motion** again and
  everything snaps back exactly where you left it — a preview never changes a single
  number in your project. It works on anything at any depth, groups and prefabs included,
  and exports as a real `this.tweens.add({ ... })` beside the object it belongs to
- Stretch a **panel** without stretching its corners: `+ Panel` adds a nine-slice, and the
  four Slice fields say how wide its border is. Make it any size you like — the corners
  keep the size you drew them at, and only the edges and the middle stretch, which is what
  a dialog frame or a button needs. Leave Slice top and bottom at 0 for a bar that
  stretches sideways only
- Repeat one image across a box with `+ Tiled`: a wall, water or a background layer. Tile
  offset scrolls the pattern inside the box and tile scale changes how big one repeat is,
  neither of which moves or resizes the object itself — and giving it a scroll factor
  under Scroll is what makes it parallax as the camera travels
- Put a **visual effect** on anything: under Effects in the inspector, give an object a
  glow, a blur, a drop shadow, a pixelate or a mask — as many as four, run in the order you
  list them, so a glow under a drop shadow and a shadow under a glow are two different
  pictures. They are real Phaser filters and the canvas draws them exactly as the exported
  game does, which makes this the one thing in the editor you can tune by eye and trust.
  They work on every kind of object, groups and prefabs included, and export as
  `object.enableFilters()` plus a real `addGlow(...)`. Effects need WebGL; a browser
  without it draws the object plain, here and in the game alike
- **Mask** an object with a picture: choose an image on a Mask effect and the object is
  painted only where that image is opaque — a porthole, a torn edge, a health bar that
  empties into a shape. The image is stretched over whatever it is masking, so one mask
  works on objects of any size, and Invert swaps what is kept for what is cut. A mask with
  no image chosen simply does nothing, and deleting the image leaves the effect in place
  ready for another one
- Give a scene **sound**: import an MP3, OGG, WAV, M4A or WebM under Audio in the scene
  panel, press ▶ on its row to hear it, and add it to the scene to set its volume, whether
  it loops and whether it starts with the scene. Exported code preloads exactly the sounds
  a scene uses and gives each one a named handle, so `jumpSound.play()` is the one line you
  write — the editor itself stays silent while you work
- Point the **camera**: under Camera in the scene panel, set where the game opens, how far
  in it is zoomed, whether scrolling stays inside the scene, and which object it follows.
  The violet frame on the canvas is the shot the scene starts on, and it exports as real
  `this.cameras.main.setScroll(...)` / `setZoom(...)` / `startFollow(...)`. Nothing here
  moves your own view of the scene — pan and pinch as usual, and press ⤢ to see all of it
  again
- To show health or progress, add a numeric game variable, select a **Rectangle** and
  choose its **Progress variable** in the inspector. Set **Bar minimum** and **Bar maximum**
  for empty and full. The fill grows from the left over a faint track. Out-of-range
  values stop at either end without changing the variable. A missing or nonnumeric
  variable or an invalid range leaves a plain rectangle and a warning. Choose **None**
  to unbind it. For a fresh health bar on retry, use **Reset unsaved variables** before
  **Restart this scene** and leave health unsaved. Saved variables keep their values.
- Decide what the camera carries with it: under **Scroll** in the inspector, a scroll
  factor of 1 means the object sits in the world and the camera moves past it, 0 pins it
  to the camera — a score, a health bar or a pause button that stays in its corner while
  the level scrolls — and anything between is parallax, so a distant background at 0.3
  drifts slower than the ground in front of it. Set it on a group to pin everything inside
  at once. It exports as a real `.setScrollFactor(...)`
- Build a game out of several **scenes**: `+ Scene` in the scene panel adds one, the
  chips beside it switch between them, and the inspector duplicates or deletes the one
  you are in. Images, sounds, animations and prefabs are shared by all of them; the project
  reopens on the scene you left it on
- Make the game actually **play**: under Rules in the scene panel — or on any object's own
  panel — say when something happens and what it does. *When* is the scene starting, two
  objects touching, an object being tapped, a key being pressed, a timer firing or a variable
  changing; *what* is
  building a prefab, removing an object, showing or hiding one, setting an object's text,
  playing a sound or an animation, starting a movement, pushing an object with physics,
  starting, stopping or bursting a particle emitter, going
  to another scene, changing a number — or moving the
  camera: shake it when something is hit, flash or fade it in a colour of your choosing, pan
  it somewhere, zoom it in or out, each over a time and an easing you set. Declare
  those numbers under Variables — a score, a lives count — and a rule can check one before
  it runs (`only if Score is at least 3`). Variables survive a change of scene, so a score
  carries from level to level. For a Try Again button, add **Reset unsaved variables**
  before **Restart this scene** or **Go to a scene**. This restores starting numbers and
  text while keeping remembered values such as a best score. The editor never runs a rule, because a rule deletes things:
  choose **Play game** and the game does
- Under **Rules → Add to a variable**, choose a numeric target and pick a **source**
  when a second number exists. Use **Fixed value** for a constant or choose another
  number to read its current value on each hit. For increasing damage, start Health
  at 4 and Damage at −1. Add Damage to Health, then add a fixed −1 to Damage.
  The first hit costs one point, the second costs two. Reset unsaved variables on retry.
- **Build things while the game runs**: pick *Build a prefab* as a rule's action and say
  where. A ring on the canvas shows the spot — the editor never builds anything there, so what
  you are placing is the instruction, not the object — and the running game makes one every
  time the rule fires. With *a timer fires* as the moment, that is a wave of enemies from one
  row of settings. Two things worth knowing: what appears lands on top of everything already
  in the scene, and nothing takes it away again, so a rule that builds on a fast loop builds
  for ever
- **Push something**: pick *Push an object* as a rule's action and give it a speed across and
  a speed down, in pixels a second — negative is up and left. That is a jump pad, a launch, a
  serve, a knockback: `when the ball is tapped, push it 0 across and 450 up`. It needs an
  object whose Physics body is set to *Dynamic — moves*, and the action is only offered once
  something in the scene has one, because a static body has no speed to set. It **replaces**
  whatever the object was doing rather than adding to it, so 0 and 0 stops it dead. From
  there gravity, drag and anything it collides with take over. The editor never runs it —
  nothing here simulates a body, and nothing is drawn for a speed the way a ring is drawn for
  a spawn, because a speed has no place on the canvas to be — so choose **Play game** to watch it go
- **Move something**: pick *Move an object to* as a rule's action to put an object at a
  point, or pick an object under *at* to put it where that object is when the rule fires, plus
  an offset. That is a checkpoint respawn, a ball back on the centre spot, a portal. Any object
  can be moved, with or without physics, except one whose body is *Static*: that would move the
  picture and leave the wall behind. A dynamic body stops when it arrives, and a push after it
  in the same rule sends it on. The canvas draws a ring where the object will land, joined to
  the object, and moves nothing. Choose **Play game** to watch it happen.
- **Throw something at a moment**: a rule can *Start particles*, *Stop particles* or *Burst
  particles* — so smoke puffs when something is hit, a thruster runs only while it should,
  and a shower of sparks is one row of settings. A burst throws a count you set, all at once,
  at the emitter's own position, and the flow stops there. The three are offered as soon as
  the scene holds an emitter. **An emitter a rule starts or bursts waits for it** — it stays
  quiet from the boot instead of running the moment the game opens, which is the difference
  between a puff of smoke and a smoke machine, and you do not set it anywhere: the export
  works it out from the rule. One a rule only *stops* was running all along. The editor still
  fires no rule, so the canvas shows what it always did — the emitter's marker until you
  choose **Preview motion**, and everything it throws once you start Preview motion
- **Act on a number reaching something**: pick *a variable changes* as a rule's moment and
  add a check, and you have `when Score changes, only if Score is at least 10, go to the Win
  scene`. The rule runs on every change from 10 upwards rather than only the first time, so
  a one-shot ending is a rule that also switches scene. Nothing is checked frame by frame —
  the game is told when the number moves
- **Keep a best score**: create two number variables, Score and Best. Tick *remembered
  between plays* for Best only. On a finish rule add a check, choose Score, *is over*,
  and Best as the source. Choose *Set a variable*, target Best and pick Score as its
  source. A retry can now *Reset unsaved variables* without losing the record. The source
  picker also supports text variables of the same type and keeps *Fixed value* for literals.
- **Show what the game counts**: a variable can hold a line of text as well as a number, and
  a rule that sets an object's text can put a variable's value on the end of it — so a text
  object reading `Score: 0` in the editor reads `Score: 7` in the game. The editor leaves the
  text the document says, since only a running game can change it
- **Keep the label up to date**: a text object can name a variable under *Shows variable* on
  its own panel, and then follows it — the value goes on the end of what the object says, and
  changes in the game whenever the number does, with no rule needed to rewrite it. *Decimal
  places* and *Pad to width* say how the number reads, so a score shows `0007` rather than
  `7`. The editor draws the value the variable starts at, which is the frame the game opens on
- **Remember something between plays**: tick *remembered between plays* on a variable and the
  exported game keeps it in the player's browser, so a best score, the levels unlocked or a
  tutorial already seen is still there after a reload. The rule action *Reset remembered
  variables* puts every remembered one back to what it starts at, which is a "reset progress"
  button. **Play game always starts fresh**: it runs sandboxed, with nowhere to store anything,
  so try this in a downloaded `.html` instead. Games served from one site keep their saves
  apart, and renaming a variable keeps players' saves
- Duplicate, copy and paste objects, keeping their styling
- Change draw order with the inspector's Arrange buttons, or by dragging rows in the
  scene tree (the first row is the object furthest back; inside a group, the same applies
  to the group's own contents)
- Undo/redo, grouped by gesture — one drag, one field edit or one held arrow key is one
  step
- Save and open `.phaser.zip` project archives from your device, with an autosaved draft in
  the browser. Check the draft status before closing the tab
- **Play game, without leaving the editor.** The **Play game** button in the toolbar runs your
  project — the real exported game, the same one the `.html` export gives you, in a frame
  over the editor. Physics falls, rules fire, tweens run, keys and on-screen buttons drive
  things: everything the canvas deliberately refuses to do while you are placing objects.
  Nothing it does touches your project — Stop throws the running game away and the scene is
  exactly as you left it, down to the last number. Restart plays it again from the top.
  Phaser comes from the editor's own copy, so Play game works with no connection at all
- **Debug a running game.** In **Play game**, toggle **Debug** to restart with a
  read-only panel above the game. Pick a rule in the current scene. **Not triggered**
  means no recorded attempt this run. **Condition not met** means a check failed.
  **Cooldown active** means the cooldown blocked the attempt before any checks.
  **Actions started** means the gate passed. An action can still have no visible effect.
  For example, if a guard overlaps the player, watch Health and the contact rule
  together to see which check or cooldown stopped the damage.
  The panel samples locally every 160 ms, shows the last three distinct consecutive
  outcomes per rule, and resets history on a scene change or restart. It shows up
  to 128 rules and 64 variables, with text clipped to 256 characters. Toggling
  Debug restarts Play. Stop discards the session. Downloads contain no debugger.
- Export the project as real Phaser code: a Scene class per scene in TypeScript or
  JavaScript, or a playable HTML page. Choose **Offline** (**Offline game** on mobile)
  to include Play’s copy of Phaser and the game assets in one file you can open without
  internet access. The smaller **.html** option loads Phaser from a CDN. The start scene (or, if you have not chosen one, the scene you are
  editing) is the module's default export and the one the page starts; the rest are
  registered alongside it, ready for `scene.start`
- **Project settings** for the game as a whole, at the top of the Properties panel when
  nothing is selected: the game's title, the scene it starts on, a fixed game size, how the
  canvas scales to a screen (fit with bars, fill and crop, or none), pixel art (no smoothing
  on images, shown on the editor canvas too) and the renderer. Play game and every export
  use the same settings. A project that changes nothing exports exactly as before
- **Let players pause**: enable **Pause button** in Project settings. In Play and browser
  exports, tap the top-right button or press **P** with the game focused. The button changes
  to **Resume**. This reserves P for pausing in every scene. The current scene stops updating,
  including physics and gameplay timers. Audio and independent browser timers continue.
  Release and press movement controls again after resuming.
- Export a project bundle: a ready-to-build Vite project in a `.zip`, with the scenes as
  TypeScript or JavaScript source, every image, sound and font the scenes use as a real
  file under `public/assets/`, an entry point that boots the game exactly as Play game does,
  and a README. `npm install`, then `npm run dev` or `npm run build` — the build is a static
  site that runs from any path on any web host. Before it downloads, a preflight lists every
  file, the exact size and any warnings
- Three panels on desktop, canvas plus bottom sheets on a phone
- The properties panel is a stack of collapsible sections, closed until you open
  them. What you open stays open — across objects, and the next time you visit
- One button in the panel header opens or closes them all
- A closed section says what it holds on its heading (`Physics · Dynamic · box`,
  `Effects · Glow, Blur`, `Tween · x, alpha · 1000ms`), so you can read an object's setup
  without opening anything. A heading marked ▲ or ● in red has a problem; opening it shows
  the field to fix. Pressing a problem in the validation list takes you to that section

### Keyboard

| Keys | Does |
| --- | --- |
| ? | Open Help |
| / | Filter the scene tree |
| Arrow keys | Nudge 1px — hold Shift for 10px |
| Delete / Backspace | Delete the selection |
| Escape | Leave paint mode, otherwise deselect |
| Ctrl/Cmd + A | Select every top-level object |
| Ctrl/Cmd + G | Wrap the selection in a group |
| Ctrl/Cmd + D, C, V | Duplicate, copy, paste |
| Ctrl/Cmd + Z, Shift+Z | Undo, redo |
| Ctrl/Cmd + S, O | Save, open |
| = or +, - | Zoom the view in, out |
| 0 | Zoom the view to 100% |
| Shift + 1 | Fit the scene to the view |

The **?** button beside the project name opens Help: searchable task topics, this table,
where files go, and the version. Sections of the Properties panel that need explaining
have a **?** of their own, and so does every row of the validation list.

While the game is playing, none of these do anything: the game has the keyboard, which is
how a driven object reads the arrow keys. Stop is the way back, and it is a button rather
than a shortcut for exactly that reason.

On a phone, tapping an object selects it and only a second drag moves it — a fingertip
covers enough of the screen that honouring the first touch as a drag moved whichever
object it happened to graze.

While **Multi** is on, a press adds an object to the selection or takes it out again, and
never moves anything; turn it off to drag what you have picked. Dragging any one of
several selected objects moves all of them together, wherever in the tree they sit.

Groups are selected from the scene tree: on the canvas a press picks the object you
actually touched. Once a group *is* selected, dragging anywhere on its contents moves the
whole group, which is otherwise impossible — the children cover the only box the group
has.

### Images

Imported images are stored **inside the project archive**, as native binary files. One `.phaser.zip`
is the whole project: nothing breaks when you move it, rename a folder or send it to
someone else, and there is no server here to hold the files instead.

The cost is size, so import scales anything over 2048px down and refuses an image that
would still be over 4 MB encoded. A project with several images can also outgrow the
browser's autosave quota — the editor says so when that happens, and saving to a file
keeps working either way.

Exported code carries the same bytes in an `ASSETS` object at the top of the file. To
serve real image files in your own project instead, replace each value in it with a path.

An image sliced into frames is loaded with `this.load.spritesheet(...)` and the same four
numbers you set in the editor, so the frames your game cuts are the frames you drew with.

An image can instead be cut by a **texture atlas** — the `.json` a packer such as
TexturePacker writes, holding named frames of any size and position. Attach it in the same
place you slice a grid, because an image is cut one way: attaching an atlas clears the
grid, and slicing a grid clears the atlas. A sprite, a panel, a tiled image or an emitter
then *names* the frame it draws, and an animation is a list of names — so re-packing your
art and re-importing keeps every frame that kept its name, where indices would all have
shifted. Exported code carries the frames inline in an `ATLASES` object and loads them
with `this.load.atlas(...)`; replace a value with a path to serve the real `.json`
instead.

A tileset is just such an image, sliced on a grid: the frames you slice it into are the
tiles you paint with, and a tilemap's tile size is its frame size — so one image can be a
sprite sheet and a tileset at once, and there is nothing extra to set up. An atlas cannot
be a tileset, because a tile size has to be uniform and an atlas is the absence of one.

### Physics

Any rectangle, ellipse, text or sprite at the top level of a scene can be given an **Arcade
Physics body** — Dynamic for something that moves, Static for a floor or a wall — plus
velocity, bounce, drag, spin, mass and whether it feels the scene's gravity. Gravity itself
is a scene setting, and the world's edges are the scene rectangle you can already see.

The editor **draws** the body and never runs it. Its green box is where the body sits, and
because an Arcade body is axis-aligned it stays square to the screen however the object is
turned — which is the one thing about physics the canvas can tell you and the docs cannot.
Nothing moves while you are placing it: the document is what you are editing, so the
simulation belongs to the game you export. Choose **Play game** to watch it go.

**Body shape** makes a body **round** instead of a box: the circle that fits inside the
object, drawn as a green ring. A round ball rolls off another round body rather than
resting on its flat top. There is no radius to set — resize the object and the circle
follows. It is the same shape at every angle and under either engine, and it exports as
`setCircle(...)` under Arcade and a `{ type: 'circle' }` body under Matter. One Arcade
quirk: a round body that lands on the corner of a *box* tends to stay there rather than
rolling off, because Arcade separates that case as boxes. Round against round, or Matter,
rolls properly.

The export is the real thing — `this.physics.add.existing(...)` with every setter written
out, `this.physics.world.gravity.set(...)` and `setBounds(...)` per scene. The runnable
page enables Arcade in its own game config; a `.ts` or `.js` module cannot, so it says at
the top what to add to yours.

A body is only half of a floor. Two bodies pass straight through each other until you say
they collide — see **Collisions** below, which is on each object's own panel as well as on
the scene's, and which an object with a body and no pairing will tell you about.

### Making it play

Three things turn a scene into something you can actually play, and all three are settings
rather than code.

**Solid tiles.** Under Collision in a tilemap's inspector, pick the frames of its tileset
that should stop things — walls, floors. They outline green on the map while you paint, and
export as `layer.setCollision([...])`. Solidity belongs to the *layer*, so one tileset can
be a wall on the layer you are painting and scenery on the layer behind it.

**Collisions.** A body on its own stops nothing — Arcade only separates two things that
have been told to meet, so a box with a body falls straight through a floor with a body
until you say the two collide. Say it on either object's own panel, under **Collides with**,
or scene-wide under Collisions in the scene panel; both are the same list, and an object
that nothing collides with says so on its panel rather than leaving you to find out in the
exported game. Solid stops them, Overlap only reports the touch. A tilemap is a valid side,
so "the player stands on the ground" is one row — and a multi-layer map contributes one
collider per layer, so walls painted above the floor still stop things. It exports as a
real `this.physics.add.collider(...)` or `overlap(...)`, written after the objects it names.

**Touch rules.** In Rules, choose **two objects touch**. With exactly two
compatible Arcade objects the editor uses their existing pair or creates a
Solid pair. Otherwise choose both objects and apply the pair. Pending choices
do not change the game. To use Overlap, set the pair under Collisions.

Turning off a body or removing a collision keeps its rules in the scene and
object inspectors. An **Inactive** rule is excluded from Play, Debug and
export. Restore the body or select a working pair. Changing or deleting a rule
keeps the old collision, which may serve other rules. Remove it separately
under Collisions if you no longer want those objects to interact.

**Top-down enemies.** Give a top-level object a dynamic Arcade body. In the inspector,
enable **Enemy patrol** and set **Patrol end X** and **Patrol end Y** in world pixels.
The enemy walks from its placed position to that point and back. Select it to see
the route. Choose a second dynamic body under **Chase target** to pursue it inside
the orange **Detection radius**. Speeds are in pixels per second. When the target
escapes or disappears, the enemy returns to where it left the route and continues
in its previous direction. Leave **Patrol only** selected for a moving hazard.

For a simple lose condition, add an **Overlap** between player and guard and a
**two objects touch** rule that removes the player. Use a tappable Retry label
with **Restart this scene** to reset the patrol. Enemy movement controls velocity
and ignores gravity. Turn off player controls and remove position tween tracks on
the guard first. Use clear routes inside the world bounds. Solid walls can block
movement, and enemies have no pathfinding or line-of-sight checks.

**Place actor copies.** Make a moving collectible once. Give it a dynamic Arcade
body, a patrol route and an overlap with the player. Add a **two objects touch**
rule that adds to Score and removes the collectible. Select it and open **Arrange →
Place actor copies**. For a row of five including the original, enter 4 copies,
Step X 120 and Step Y 0. Each step is in world pixels from the preceding actor.
One undo removes the entire batch.

Each copy is a separate scene object. Its patrol endpoints move together, and it
gets its own collision pairs, tap and contact rules, and cooldowns. Actions that
refer to the original actor now refer to the copy, including position anchors.
Other objects, fixed action coordinates and project variables stay shared.
Scene-wide triggers such as timers run as before. Later edits affect only the
actor you edit. This works for top-level dynamic Arcade actors without player
controls or position tweens, up to 32 new actors per placement. Prefab factories
and runtime spawning are unchanged.

**Copy actor to another scene.** For the same eligible actors, open **Arrange →
Copy actor to another scene**, choose an Arcade scene and enter the new position.
Map each listed object to a distinct top-level object in the destination. For
example, if the guard chases Player and damages Player on overlap, choose the
new hall's Player once for both roles. Names never select a match automatically.
The preview shows the translated patrol endpoint. Cancel discards the form.

**Copy actor** opens the destination with the independent copy selected. Undo
returns to the source in one step. Collision pairs, tap and contact rules,
including cooldowns, travel with the actor. Project variables stay shared and
fixed action coordinates stay absolute. Global triggers remain in the source.
Rules using scene-local sounds cannot be transferred. No linked updates occur.

**Controls.** Any object with a dynamic body can be given **Player controls** — Platformer
(walk and jump) or Top-down (walk any way), on the arrow keys or WASD, with a walk speed and
a jump speed. Green arrows on the body outline say which object the keys drive. It exports as an
`update()` method that reads the keys and sets a velocity, with the jump gated on there being
something underneath — which is what the solid tiles and the collisions are for.

**Touch controls.** Tick **On-screen buttons** under Player controls to add a D-pad
and, for a platformer, a jump button. Orange rings in the editor show where the buttons
start inside the camera frame. In Play and in the exported game, the buttons stay the
same size and in the same place on screen as the camera follows the player or zooms.
The keyboard still works alongside them.

None of it runs in the editor. Nothing moves, nothing collides and no key does anything
while you are placing objects: the document is what you are editing. Choose **Play game** to
play it — that runs the game rather than the canvas, so your scene is untouched by it.

For damage over time, choose **Rules → two objects touch**, set the pair to **Overlap**
under **Collisions**, and add −1 to Health. Set **cooldown (ms)** to 1000 for one
immediate hit and at most one hit per second of game time after that. Arcade reports
continuous overlap each physics step. Matter reports contact starts, so another hit
requires a new contact. A failed check never starts the cooldown. Each rule has its
own timer, which pauses with the game and resets on scene restart. Leave it at 0
to handle every event.

### Saving

Where the File System Access API exists (desktop Chrome and Edge), **Save** writes back to
the same file. Everywhere else — including Chrome on Android and Safari on iOS — it
downloads the file, and **Open** uses a normal file picker. That fallback is the path most
phone users take, not a degraded mode.

**New** forgets the previous save destination. Where the browser supports writing
back to a file, the first Save in a new project asks for a destination. **Save As**
chooses a new one. New and Open ask before replacing unsaved work. Cancelling or
opening an invalid archive leaves your edits, undo history and save destination
intact. A restored browser draft is treated as unsaved and has no file attached.

The strip under the toolbar shows the browser draft separately from file saves.
A pending edit has not reached the draft yet. If browser storage fills up or a
write fails, the last successful checkpoint of this project stays in place.
Reloading restores that checkpoint, so newer edits may be missing. If no write
succeeded, there is no draft to restore. Confirming New or opening another file
retires the previous draft. This is one recovery slot shared by the editor's tabs.

Save a file before closing the tab. A download request cannot confirm that a
file reached your device. Check your downloads before discarding edits. Only a
completed direct file write marks edited work saved.

The archive contains a `project.json` manifest plus binary assets at deterministic paths:
`assets/images/<id>.png` (or `.jpg`), `assets/audio/<id>.<format>`, and
`assets/fonts/<id>.<format>`. The manifest references those paths and never embeds asset
data URLs. Supported images are PNG and JPEG; audio is MP3, OGG, WAV, MP4/M4A or WebM;
fonts are TTF, OTF, WOFF or WOFF2. Names cannot influence archive paths, and unsafe,
missing, duplicate, corrupt or excessively large entries are rejected when opening.

Existing `.phaser.json` files still open, including their embedded data URLs, so older
work can be migrated simply by opening it and saving. Legacy JSON is **import-only**:
every explicit save uses `.phaser.zip`. Archive creation and extraction happen in your browser.

### Recovering a 2D browser draft

The ordinary 2D editor reads existing JSON drafts in `localStorage`. When a draft
exceeds that quota, it writes the complete project to IndexedDB on the same device.
Only after the transaction commits does it replace the draft slot with a small
reference. A later smaller edit can return to inline JSON. 3D and mixed editors
keep their separate storage limits.

Wait for **Browser draft saved**. Pending or failed edits may be missing on reload.
If either storage operation fails, the previous checkpoint stays current. If the
referenced snapshot cannot be read, retry recovery before deciding to discard it.
Confirmed New, Open and generator replacement retire the previous draft. Retired
records are deleted on a best-effort basis and are never selected for recovery.

Keep one editing tab per browser profile. Storage can be blocked, cleared or evicted,
and private sessions are temporary. Keep a separate saved ZIP and verify downloads.
The browser draft is local to this site and does not travel with your file.

## Status

The goal is to eventually cover the whole Phaser surface; thirty-nine iterations in, it is
a working editor but a small one.

**Not built yet** — text has typography and its own imported fonts, with four limits: a
family is one face, so bold and italic are the browser's synthesis rather than a real bold
file; there are no bitmap fonts; there is no gradient fill or background colour behind the
text (a coloured box behind something is a rectangle, which this editor has had since the
first iteration); and there is no per-word styling. Texture atlases are in, with five
limits: one image per atlas (no multi-page packs), rotated frames are refused rather than
drawn on trust, an atlas cannot be a tileset, frames are named by the file rather than
renameable here, and there is no packing or rect-editing in the editor — bring a `.json`. Panels and tiled images are in, with three limits: a
panel's scalable regions stretch rather than repeating, a tiled image has an offset but no
scroll speed of its own (a background that *drifts* under its own steam is still one line in
your own `update()` — a background that moves at a different rate to the camera is a scroll
factor, and that is built), and neither can play an animation, which is Phaser's limit rather
than this editor's. Scroll factors are in, with three limits: only an object the scene holds
directly can have one, so a parallax stack is several objects rather than several layers of
one map; nothing animates a factor; and an object pinned to the camera still collides on its
world position, which is Phaser's rule rather than this editor's. Cameras are in, with
four limits: one camera per scene, no follow
offset or dead zone, no way to grab the camera frame on the canvas, and no button that
points your own view through it. Audio is in, with four limits: no audio
sprites, no per-play settings like rate or pan (those belong on the handle, in the line you
write), no positional sound, and nothing stops a sound when a scene ends. Physics is in,
with three limits:
nothing is simulated in the editor, bodies are rectangles rather than circles, and only an
object at the top level of a scene can have one — a body is positioned in world coordinates,
and an object inside a group is not.
Tiles support solidity, with no additional per-tile properties. On-screen controls are in, with
three: the layout is fixed rather than placeable, there is no analogue stick or swipe (every
direction here is on or off, as a key is), and the buttons' look belongs to the exported
code rather than to a setting in the editor.
Tweens are in, with five limits: one tween per object (a second one is a different
duration, which is a list this does not have), nothing chains or sequences them, nothing
*starts* one but the scene starting, only the six transform-and-alpha properties can be
driven, and there are no callbacks — what happens when a tween finishes is a line in your
own code.
Scenes are in, with one limit: nothing in the editor starts one scene from another, since
that is a line of game logic rather than a piece of layout — the export registers them all
and leaves `this.scene.start('Level 2')` to you. Prefabs are in, with two limits: a prefab cannot contain another prefab,
and an instance cannot override part of what it draws — detach it and edit the copy.

Particles are in, and a rule can start, stop or burst one, with five limits: there is no
pause or resume (start and stop are the pair); a burst happens at the emitter's own position
rather than at a point you name; there are no emit or death zones and no `stopAfter`, and a
trail cannot follow another emitter or hide when its object does; nothing can read back
whether an emitter is running; and an emitter still has
no *setting* for whether it waits — that is worked out from the rule, so an emitter no rule
starts runs from the boot as it always did.

Play is in, with four limits: it plays a
snapshot, so an edit reaches the game on the next Restart rather than live; errors go to
the browser console rather than to the editor, because what runs is the exported page
unchanged; there is no pause, step or inspect, which is a debugger and a different tool;
and it always starts the scene you are editing, which is the scene the export starts too.

**Verified by** a Playwright suite that drives the production build in Chromium at both
1440×900 and 390×844, and by CI on every pull request. It checks the editing round trip
against the pixels on the canvas — not just the document — and checks the three exports by
running them: the page in a browser, the `.ts` under `tsc --strict`, and the `.js` through
a real Vite bundle.

## Development

```sh
npm install
npm run dev        # http://localhost:5173/phaser-gui-tool/  (note the base path)
npm run build      # typecheck + production build to dist/
npm run preview    # serve the production build
npm test           # the Playwright suite (builds first, then drives dist/)
```

Requires Node 20+. Built with Vite, React and Phaser 4.

The first `npm test` on a machine needs the browser: `npx playwright install chromium`.
`npm run test:ui` opens the interactive runner, and `npm run test:report` shows the report
from the last run.

```
src/
  core/schema.ts      the project document types (the file format)
  core/store.ts       zustand store: document, selection, undo/redo
  core/bounds.ts      the boxes the renderer last drew, and the align maths
  core/snapping.ts    pulling a dragged box onto the guides, lines, gaps and grid around
                      it, and a turned object onto the angles around it
  io/fileIO.ts        save/open, File System Access API + download fallback
  io/exportPhaser.ts  the document turned into runnable Phaser code
  editor/phaser/      the Phaser scene that renders the document
  ui/                 toolbar, scene tree, inspector, responsive shell
tests/
  editing.spec.ts     add, drag, inspect, group, undo, save, reopen — on both viewports
  multi-select.spec.ts  building a selection, and moving/grouping it as one
  align.spec.ts       aligning and distributing a selection by its drawn edges
  snapping.spec.ts    a drag landing on a neighbour's edge, an equal gap or the grid
  rotation.spec.ts    the rotate knob, and an angle landing on a neighbour or a step
  guides.spec.ts      placing a guide, dragging it, and a drag agreeing with it
  animation.spec.ts   slicing a sheet, drawing one frame of it, and playing a clip
  nineslice.spec.ts   a panel whose corners hold, and a texture that repeats
  typography.spec.ts  a stroke, a wrap, an alignment, and a style that round-trips
  assets.spec.ts      image import, drawing, save/reopen, removal
  play.spec.ts        the game run in the editor: it falls, and the document does not
  export.spec.ts      the runnable page, run in a browser
  export-toolchain.spec.ts  the .ts through tsc --strict, the .js through Vite
  helpers/            the page object, pixel readback, fixtures
```

One rule shapes all of it: **the project document is the single source of truth, and
Phaser is only a renderer.** `CLAUDE.md` has the architecture notes and the traps worth
knowing before changing the canvas or the file format.

## Deployment

Pushing to `main` publishes to GitHub Pages via
[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml); it can also be run by hand
from a branch under **Actions**. Forking under a different repository name means setting
`VITE_BASE` to `/<your-repo>/` when building, or the deployed page loads with 404ing
assets.

## License

MIT
