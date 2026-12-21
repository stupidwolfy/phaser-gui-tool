import Phaser from 'phaser';
import { MAX_ZOOM, MIN_ZOOM, nextZoomStep, publishViewZoom } from '../zoom';
import {
  activeScene,
  primaryId,
  selectionRoots,
  useEditorStore,
  type EditorState,
} from '../../core/store';
import {
  atlasDataOf,
  atlasOf,
  cameraOf,
  cameraViewOf,
  containsNode,
  drivenIn,
  enemyOf,
  findAnimation,
  findAsset,
  findNode,
  findParent,
  EMPTY_TILE,
  bodyShapeOf,
  formatVariable,
  frameGridOf,
  guidesOf,
  findVariable,
  progressFraction,
  labelOf,
  resolveFrame,
  isDefaultCamera,
  physicsOf,
  scenePhysicsOf,
  prefabChildrenOf,
  sliceInsetsOf,
  rulePointsOf,
  scrollFactorOf,
  scrollOffsetOf,
  gameViewportOf,
  projectSettingsOf,
  particleFollowOf,
  textStyleOf,
  tileLayerOf,
  tileMapOf,
  touchZonesOf,
  blendModeOf,
  effectsOf,
  tweenOf,
  TWEEN_PROPERTIES,
  TWEEN_PHASER_KEY,
  type BlendMode,
  type NodeTween,
  type Transform,
  type TweenProperty,
  worldTransformOf,
  type AnimationClip,
  type GameObjectNode,
  type ImageAsset,
  type ParticlesProps,
  type Project,
  type SceneDoc,
  type SpawnPoint,
  type TextProps,
  type TileCell,
  type TileLayer,
  type TileMap,
  type TilemapProps,
} from '../../core/schema';
import { decodeImage, decodedImage } from '../../core/assets';
import { decodeFont, decodedFont, fontFaceKey } from '../../core/fonts';
import { publishBounds, unionRect, type Rect } from '../../core/bounds';
import {
  snapMove,
  snapRotation,
  type AngleMark,
  type AngleTarget,
  type Guide,
  type Spacing,
} from '../../core/snapping';

/**
 * The editing surface.
 *
 * This scene renders the project document and reports pointer edits back to it.
 * It deliberately owns no state beyond the display objects it has built: the
 * store is the truth and every frame here is derived from it. That is what keeps
 * "save the project" honest — there is nothing in this scene that a
 * `JSON.stringify` of the document would miss.
 */

// Cyan rather than the UI accent blue: the accent is also the default
// rectangle fill, which made the outline invisible on the object you had
// just selected.
const SELECTION_COLOR = 0x00e5ff;
const FRAME_COLOR = 0x5a6478;
/**
 * Snap guides are magenta so that all three canvas overlays stay tellable
 * apart: the accent blue is the default rectangle fill, cyan is the selection
 * outline, and a guide has to be readable while lying across both.
 */
const GUIDE_COLOR = 0xff3ea5;

/**
 * A guide the user placed, as against the magenta one a snap draws for itself.
 *
 * A different colour on purpose, and for the reason the selection outline is
 * not the accent blue: drawn in the snap guide's magenta, "these two objects
 * agree right now" and "there is a line here always" would be the same mark,
 * and the transient one would vanish the moment it landed on the permanent one.
 * Amber is far enough from the accent, the selection cyan and the default
 * rectangle fill to stay tellable apart on top of any of them.
 *
 * Two screen pixels wide like the selection outline and the snap guides: a
 * hairline is the desktop convention and is invisible under a thumb, and this
 * one has to be *grabbable*, not merely visible.
 */
const PLACED_GUIDE_COLOR = 0xffa723;
const PLACED_GUIDE_WIDTH = 2;

/**
 * The outline drawn round an object that carries a physics body.
 *
 * Green because it is the colour Phaser's own Arcade debug draw uses, so the
 * editor and a game running with `debug: true` say the same thing the same way
 * — and because it is clear of every other mark on this canvas: the selection
 * cyan, the two guide colours, the scene frame, the emitter marker and the
 * default fills of all three shapes.
 *
 * There is no toggle for it, unlike the grid and the guides. Those are drawn
 * everywhere whether or not anyone asked, so switching them off is switching
 * off something the user did not put there; a body outline exists only where
 * one was deliberately attached, and it is the only thing on the canvas that
 * says a body is there at all. A control that could only ever hide the answer
 * to "which of these has physics" is worth less than the toolbar width it would
 * cost.
 */
const BODY_COLOR = 0x00ff00;
const BODY_WIDTH = 2;

/**
 * The scene camera's opening view, drawn and never applied.
 *
 * Violet because a colour on this canvas has to clear the editor's own chrome
 * as well as the objects: the selection outline is cyan, the snap guides are
 * magenta, the user guides amber, the scene frame slate, a physics body green
 * and an emitter's marker pink. The suite matches it by name, so a shade that
 * blended into any of those would be a wrong answer rather than a flaky one.
 */
const CAMERA_COLOR = 0x9b7bff;
const CAMERA_WIDTH = 2;

/**
 * Where the exported game will draw its on-screen buttons.
 *
 * The one place this feature declines the static-body rule — "one colour and
 * more marks rather than a second palette entry". That rule is for telling two
 * kinds of *the same thing* apart, and a touch zone is not a body: it is chrome
 * saying where the game's own HUD will be, which is the camera frame's case,
 * and the camera got a colour of its own for it.
 *
 * The practical half decides it either way. Drawn in `BODY_COLOR` the rings
 * would share a colour with the body outlines and the control arrows, and a
 * colour centroid over that mixture measures nothing — so the suite could see
 * the buttons only by not being able to see anything else.
 *
 * Orange-red, and the first azure tried was wrong in the way this comment
 * exists to prevent: `findColor` matches when *every* channel is within its
 * tolerance, and `#4d9fff` is within 24 of the default rectangle fill
 * `#4f8cff` on all three. So the test to apply is not "does this look
 * different" but "does it differ by more than 24 on at least one channel from
 * every fixture and chrome colour" — the rectangle and ellipse fills, the
 * nested and prefab fixture colours, the cyan outline, the violet camera, the
 * green bodies, both guide colours, the slate frame, the pink emitter marker,
 * the scene background and white.
 */
const TOUCH_COLOR = 0xff5c33;
const TOUCH_WIDTH = 2;

/**
 * Where a tween ends up, drawn only while the tween is not running.
 *
 * Shown exactly when the motion is not, which is the emitter marker's rule one
 * feature over: one field, two appearances, never two notions of the same
 * state. A tween that is not running is otherwise completely invisible — the
 * object just sits where the document says — so without this the whole feature
 * has nothing on the canvas until ▶ is pressed.
 *
 * Chartreuse, and picked by the arithmetic `TOUCH_COLOR`'s comment sets out
 * rather than by eye. The palette this has to clear is far more crowded than
 * that one's: every colour any spec asks `findColor` for counts, and the warm
 * band in particular is full — `#ffcc00`, `#ffd60a`, `#ffe066` and `#cccc22`
 * are all fixtures somewhere in `tests/`. The obvious yellow `#ffe600` is
 * within 24 of `#ffd60a` on *all three* channels, which is exactly the trap
 * `TOUCH_COLOR` records: it looks clearly different and would have counted
 * another test's rectangle. Run the check rather than trusting an eye — against
 * all forty-four fixture and chrome colours this one's worst case is a margin
 * of 84, its nearest neighbours being the body green `0x00ff00` (120 on red)
 * and `#7ee787` (135 on blue).
 *
 * Stroked, not filled — the opposite of the emitter marker and the control
 * arrows, and right for the opposite reason. Those are small marks that have to
 * survive antialiasing to be seen at all; this is a full-size copy of an
 * object's own box sitting over the layout being built, and a filled one would
 * hide whatever the object is about to travel across.
 */
const TWEEN_COLOR = 0x78f000;
const TWEEN_WIDTH = 2;
/** Screen pixels of ink and gap in the ghost's dashed outline. */
const TWEEN_DASH = 8;

/**
 * Where a rule will build a prefab.
 *
 * The first thing a rule says that has a **where**, and a where is the one
 * thing this canvas has always drawn — the camera frame, the touch rings, the
 * tween ghost. It is *drawn, never run*: nothing is built here, so the mark
 * says where something will appear rather than showing it appearing. Without
 * it a spawn's two coordinates are two numbers typed blind, which is the
 * failure this codebase warns about more than any other.
 *
 * Teal, and picked by the arithmetic `TOUCH_COLOR` and `TWEEN_COLOR` both set
 * out and both nearly got wrong — run the check rather than trusting an eye.
 * Against every colour any spec asks `findColor` for, plus every chrome colour
 * in this file, its worst case is a margin of **61** on its worst channel, the
 * nearest neighbour being the mint `#00ff6a` (61 on green) and then the cyan
 * selection outline `0x00e5ff` (95 on blue). Tolerance is 24, so that is two
 * and a half times clear. Re-run it when a fixture colour is added.
 *
 * A ring rather than a ghost of the prefab, and the reason is structural: a
 * definition's children are drawn nowhere until an instance places them, so
 * there is no measured box to copy — `containerBounds` is keyed by display key
 * and a definition has none. A ring says where, which is what the two numbers
 * mean; what appears there is the prefab's own business, and the label names it.
 *
 * Stroked, the touch rings' and the tween ghost's call: it sits over the layout
 * the thing will land on. The cross is what makes the exact point readable,
 * since a ring alone states a region.
 */
const SPAWN_COLOR = 0x00c2a0;
const SPAWN_WIDTH = 2;
/**
 * The ring's radius in *screen* pixels.
 *
 * Screen-constant rather than derived from the scene, which is the rotate
 * knob's rule and the opposite of the touch rings': those are sized from the
 * scene because a thumb has a real size, and this marks a **place**, which has
 * none.
 */
const SPAWN_RADIUS = 14;
/** Shared, because "this tween holds nothing" is answered on most nodes. */
const EMPTY_HELD: ReadonlySet<TweenProperty> = new Set<TweenProperty>();

/**
 * The grab band around a guide, in screen pixels.
 *
 * Narrower than the handles' 44 on purpose, and it is not a compromise. Those
 * are *point* targets, where a thumb has to land inside a square; a guide is a
 * line, unbounded along its own axis, so only one coordinate has to be right —
 * a far easier target for the same width. And a guide's band steals every press
 * within it from the objects underneath, across the whole height of the scene:
 * at the mobile project's zoom, 44px is about 119 scene units of canvas that
 * cannot be pressed, per guide. 24 is wide enough for a thumb on a line and
 * halves the strip.
 */
const PLACED_GUIDE_TOUCH = 24;

/**
 * How close a dragged edge has to come before it is pulled into line, in
 * *screen* pixels — divided by the camera zoom at use, so the pull is the same
 * distance to the finger at every zoom. In world units instead it would be
 * unusably sticky zoomed out and unreachable zoomed in.
 */
const SNAP_THRESHOLD = 8;

/**
 * How close a turned object has to come to another's angle, or to the step,
 * before it is pulled onto it — in **degrees**, and deliberately *not* divided
 * by the camera zoom the way the constant above is.
 *
 * That division exists because a translation's size on screen is its size in
 * the world times the zoom, so the quantity being snapped changes size as the
 * camera moves. An angle does not: five degrees is five degrees at every zoom,
 * and dividing would correct for a distortion that is not there — making the
 * snap unreachable zoomed in on a gesture that has become no more precise in
 * the quantity it controls.
 *
 * The real sensitivity question is the grip: at radius r from the pivot, a
 * pixel of finger travel is 1/r radians. But the knob is parked a fixed
 * *screen* distance beyond the object's edge, so that radius barely varies with
 * the camera either, and a user who has gripped close in has chosen a coarse
 * gesture rather than earned a wider capture.
 */
const SNAP_ANGLE = 5;

/**
 * The tick drawn through each pivot that agrees on an angle, in screen pixels.
 *
 * Short on purpose. It is the junior half of the feedback — it says *which*
 * objects agreed, the way a guide lights a whole column, while the readout
 * carries the claim itself. A long one would read as a guide, which is a
 * stronger statement than a shared direction can support.
 */
const ANGLE_MARK_LENGTH = 34;

/**
 * Guide thickness, in screen pixels — the same weight as the selection
 * outline, and for the same reason. A hairline is the desktop convention, but
 * on a phone held at arm's length with a thumb over the object it is feedback
 * you cannot see, which makes the snap look like the editor moving things on
 * its own.
 */
const GUIDE_WIDTH = 2;

/**
 * The end caps on a spacing bar, and the gap the shortest bar still needs to
 * be drawn at all — both in screen pixels.
 *
 * A bar without caps is indistinguishable from a guide lying across the gap,
 * which is the one reading it must not have: a guide says "these agree on a
 * line", a bar says "this space is that space". Below the minimum there is not
 * enough room between two caps for a bar to be anything but a smudge, and two
 * objects that close read as touching anyway.
 */
const SPACING_CAP = 5;
const MIN_SPACING = 6;

/**
 * The grid, in the same slate as the scene frame and at a third of its
 * strength.
 *
 * The frame is the other piece of editor chrome drawn under the user's
 * objects, and it has to survive any background colour they choose, so the
 * grid inherits both the colour and that constraint. A third is where it
 * stopped competing with the objects on top of it: a grid you read before the
 * scene is a grid in the way.
 */
const GRID_COLOR = FRAME_COLOR;
const GRID_ALPHA = 0.33;

/**
 * The smallest a grid square may get on screen before the grid stops being
 * drawn, in screen pixels.
 *
 * Zoomed far enough out, a 32-unit pitch is a solid wash that hides the scene
 * it is meant to help place things in. Snapping still uses the pitch — it is
 * the drawing that has nothing left to say, not the geometry.
 */
const MIN_GRID_PIXELS = 6;

/**
 * Texture keys are namespaced so that `syncTextures` can tell the textures it
 * owns from Phaser's own (`__DEFAULT`, `__MISSING`) and never remove those.
 *
 * The frame grid is folded into the key, not merely into the texture's
 * contents. A Phaser texture's frames are cut once, when it is added, and there
 * is no API to re-cut one in place — so changing the grid has to build a new
 * texture and drop the old one. Making the key depend on the grid means the
 * existing "add what is wanted, remove what is not" diff in `syncTextures`
 * does exactly that on its own, with no special case for a re-cut: the new key
 * is missing, so it is added, and the old key is no longer wanted, so it goes.
 */
const textureKeyForAsset = (asset: ImageAsset): string => {
  const sheet = frameGridOf(asset);
  if (sheet) {
    return `asset:${asset.id}:${sheet.frameWidth}x${sheet.frameHeight}+${sheet.margin}+${sheet.spacing}`;
  }
  // An atlas is folded in for the grid's reason and needs its *frames* in the
  // signature rather than a count: re-exporting an atlas with the same number
  // of frames in different places is the ordinary result of re-packing, and a
  // key that could not see that difference would go on drawing the old cuts.
  const atlas = atlasOf(asset);
  if (atlas) {
    const cuts = atlas
      .map((frame) => `${frame.name}@${frame.x},${frame.y},${frame.width},${frame.height}`)
      .join('|');
    return `asset:${asset.id}:atlas:${cuts}`;
  }
  return `asset:${asset.id}`;
};

/**
 * Animation keys are namespaced for the same reason, and carry a signature of
 * the clip for the same reason again: Phaser's `Animation` is built from its
 * frames at `create` time, so an edited clip is a new animation rather than a
 * changed one.
 */
const animationKeyFor = (clip: AnimationClip, textureKey: string): string =>
  `anim:${clip.id}:${textureKey}:${JSON.stringify(clip.frames)}:${clip.frameRate}:${clip.repeat}`;
// `JSON.stringify` rather than `join(',')`, which is what this used before named
// frames existed: joined, `['a,b']` and `['a', 'b']` are the same string, so an
// edit between the two would keep the old key, find it already registered and go
// on playing the animation it built first. Nothing outside this file reads the
// key, so the change costs nothing and removes the question.
/**
 * What a tilemap's Phaser objects are built *from*, as a string.
 *
 * `textureKeyForAsset`'s argument, one object over: a `Tilemap`'s dimensions,
 * tile size and tileset are fixed when it is parsed and there is no API to
 * re-cut one in place, so any of those changing has to build a new map and drop
 * the old one. Comparing a signature means `syncNodes`' existing "rebuild when
 * the type changed" branch does exactly that with nothing added, and the tile
 * *contents* — which change on every stroke — are deliberately not in it.
 */
const tilemapSignatureOf = (map: TileMap, textureKey: string): string =>
  `${textureKey}:${map.tileWidth}x${map.tileHeight}:${map.columns}x${map.rows}:` +
  // The layer ids in order, because a layer added, removed or moved is a
  // different set of Phaser maps rather than a changed one — the same claim the
  // tile size and the column count make, one level up. Visibility and tile
  // contents stay out: both are in-place setters, and folding either in would
  // rebuild the whole stack on every stroke.
  map.layers.map((layer) => layer.id).join(',');

const PLACEHOLDER_TEXTURE = 'editor:no-image';
/**
 * The stand-in tileset, cut into `FALLBACK_TILE` squares.
 *
 * `PLACEHOLDER_TEXTURE`'s argument one level over: a tilemap with no tileset
 * chosen, or one whose image has not finished decoding, still has to be a real
 * object that can be selected, dragged, resized and painted on. Giving the
 * empty case a texture of its own rather than a branch means there is one code
 * path through `createTilemapLayers`, and "no tileset yet" and "the tileset is
 * gone" are one state rather than two.
 */
const NO_TILESET_TEXTURE = 'editor:no-tiles';
/** Side of one square of that stand-in, matching the fallback tile size. */
const NO_TILESET_TILE = 32;
/** Side of the stand-in square drawn for a sprite with no image yet. */
const PLACEHOLDER_SIZE = 96;

/**
 * The marker drawn for an emitter that is not emitting.
 *
 * `PLACEHOLDER_TEXTURE`'s argument a third time, and here it covers more than
 * "no image yet": an emitter is stopped unless preview is on, so most of the
 * time it draws nothing at all — and an object that draws nothing cannot be
 * seen, selected or dragged. Giving it a texture rather than a branch means
 * "no image chosen", "the image is gone", "the image is still decoding" and
 * "chosen, but not running" are one state and one code path rather than four.
 *
 * Filled discs rather than an outline: a one-pixel line never reaches full
 * strength on screen, so a stroked marker is both hard to see under a thumb
 * and impossible for a colour-centroid assertion to find.
 */
const EMITTER_TEXTURE = 'editor:emitter';
/**
 * The emitter's size, in world units — the marker's and the box's at once.
 *
 * A `ParticleEmitter` mixes in Transform and Visible but *not* ComputedSize or
 * Origin, so it has no width, no height and no `displayOriginX` for
 * `InputManager.pointWithinHitArea` to offset by. It is therefore drawn inside
 * a Container of this size, which has all three — and because the texture is
 * authored at exactly this size, the marker and the box a gesture reads cannot
 * disagree about where the emitter is.
 */
const EMITTER_SIZE = 96;

/**
 * The corner scale handle, in *screen* pixels — it is resized against the
 * camera zoom every frame so it stays the same size to the eye and to the
 * finger, whatever the camera is doing.
 *
 * The touch target is far larger than the square it draws: 14px is the size
 * that reads as a handle without covering the object it belongs to, and 44px is
 * the size a thumb can actually hit.
 */
const HANDLE_SIZE = 14;
const HANDLE_TOUCH_SIZE = 44;
/** A scale below this is indistinguishable from gone, and can't be dragged back. */
const MIN_SCALE = 0.02;

/**
 * The rotate knob: the circle drawn, and how far beyond the object's own top
 * edge it is parked — both in screen pixels.
 *
 * Outside the object rather than on a corner, and that is the load-bearing
 * choice. The scale handle already keeps a 44px touch target that swallows a
 * small object's own centre at the mobile zoom; a second 44px target anywhere
 * *on* the object would leave its middle inside both and make it undraggable
 * rather than merely awkward. Parked a constant screen distance outside the
 * edge, the collision is impossible by construction however small the object
 * gets — and the knob visibly carries the object's tilt, which is what makes
 * the gesture legible with no cursor to change.
 */
const ROTATE_HANDLE_SIZE = 12;
const ROTATE_HANDLE_OFFSET = 28;

/** Pivot-to-point angle in degrees, y down — the sense Phaser's rotation has. */
const degreesBetween = (px: number, py: number, x: number, y: number): number =>
  (Math.atan2(y - py, x - px) * 180) / Math.PI;

/** The shortest signed way round, in (-180, 180]. See snapping.ts. */
const wrapDegrees = (value: number): number =>
  ((((value + 180) % 360) + 360) % 360) - 180;

/**
 * Three decimals and one turn.
 *
 * Unlike a position, which settles on whole pixels unless a snap is holding, a
 * rotation settles on three decimals *always*: `tidyTransform` already does
 * that everywhere else in the store, and whole degrees would destroy exactly
 * the agreements this gesture exists to make — a neighbour match at 37.5° would
 * not survive them. Wrapped, because the document cannot express "the user
 * spun it three times" anyway: the renderer takes it mod 360 and so does the
 * exported `setAngle`.
 */
const roundRotation = (value: number): number =>
  Math.round(wrapDegrees(value) * 1000) / 1000;

/** Three decimals: finer than the eye at any zoom, and readable in a field. */
const roundScale = (value: number): number =>
  Math.max(MIN_SCALE, Math.round(value * 1000) / 1000);

/** The same three decimals, for a position a snap has to keep exact. */
const roundPosition = (value: number): number => Math.round(value * 1000) / 1000;

/** '#rrggbb' -> 0xrrggbb, tolerating a missing '#' or a malformed value. */
function hexToNumber(hex: string, fallback = 0xffffff): number {
  const parsed = Number.parseInt(String(hex).replace('#', ''), 16);
  return Number.isNaN(parsed) ? fallback : parsed;
}

type Renderable =
  | Phaser.GameObjects.Rectangle
  | Phaser.GameObjects.Ellipse
  // Word wrap changes how big a text object is drawn, and `localRectOf`,
  // `hitAreaFor` and `applyHitArea` still need no case for it — they read
  // `object.width`/`height` live and are re-applied every sync, because a text
  // object's size has always followed its content as it was typed. A wrapped
  // paragraph is just a text object that measured differently, so the outline,
  // the handles, the published bounds, snapping and align all follow it with no
  // edit at all. Worth saying, because here "no branch needed" and "forgot a
  // branch" look identical.
  | Phaser.GameObjects.Text
  // A Sprite rather than an Image: only a Sprite carries an AnimationState, and
  // a sprite node has to be able to play whether or not it does today. The two
  // draw identically — Sprite *is* an Image with playback bolted on — so this
  // costs nothing for the still case. The exporter makes the opposite choice
  // and emits `add.image` unless the node animates, because there the extra
  // capability would be a line of generated code that does nothing.
  | Phaser.GameObjects.Sprite
  // Both centred, sized game objects with Origin, ComputedSize, Tint and Alpha
  // on them, so `localRectOf`, `hitAreaFor` and `applyHitArea` need no case for
  // either — the existing centred `width`/`height` box is already the right
  // one. Worth saying, because here "no branch needed" and "forgot a branch"
  // look identical. Since iteration 25 there is no exception left in this union
  // at all: a tilemap's top-left origin is expressed as a published
  // `containerBounds` box rather than as a case here.
  | Phaser.GameObjects.NineSlice
  | Phaser.GameObjects.TileSprite
  | Phaser.GameObjects.Container
  // The real thing, not a stand-in built out of Images: a layer is what the
  // export emits, so drawing one here is what makes the canvas and the
  // generated game agree about how a map is cut, ordered and positioned.
  //
  // Since iteration 25 a layer is never a `displayObjects` entry — a tilemap
  // node draws as a Container of them, the particles wrapper's shape — so it
  // appears here only as a child of one. Its top-left origin is therefore no
  // longer `localRectOf`'s problem: `applyNode` publishes the map's box into
  // `containerBounds`, which that function already reads first.
  | Phaser.Tilemaps.TilemapLayer;

/**
 * The box an empty group gets, in world units.
 *
 * A container's bounds are its children's, so an empty one has none at all —
 * and an object with no bounds cannot be selected on the canvas, dragged, or
 * even seen. A group you have just added and not yet filled is exactly when you
 * most need to be able to grab it.
 */
const EMPTY_GROUP_SIZE = 24;

/**
 * What a node with no scroll factor is offset by, shared rather than built per
 * node per frame — `drawBodies` reads it once for every object in the scene.
 * Frozen because it is handed out by reference.
 */
const ZERO_OFFSET: Readonly<{ x: number; y: number }> = Object.freeze({ x: 0, y: 0 });

/**
 * Hit areas are expressed in the object's local space with (0,0) at its
 * top-left; Phaser applies origin, scale and rotation itself. An ellipse gets a
 * real elliptical test so its corners aren't clickable.
 */
function hitAreaFor(object: Renderable, node: GameObjectNode) {
  const { width, height } = object;
  return node.type === 'ellipse'
    ? new Phaser.Geom.Ellipse(width / 2, height / 2, width, height)
    : new Phaser.Geom.Rectangle(0, 0, width, height);
}

/** The axis-aligned box covering a rectangle transformed by a matrix. */
function transformedBounds(
  rect: Phaser.Geom.Rectangle,
  matrix: Phaser.GameObjects.Components.TransformMatrix,
): Phaser.Geom.Rectangle {
  const corners = [
    matrix.transformPoint(rect.x, rect.y),
    matrix.transformPoint(rect.right, rect.y),
    matrix.transformPoint(rect.x, rect.bottom),
    matrix.transformPoint(rect.right, rect.bottom),
  ].map((point) => ({ x: point.x, y: point.y }));

  const xs = corners.map((point) => point.x);
  const ys = corners.map((point) => point.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return new Phaser.Geom.Rectangle(left, top, Math.max(...xs) - left, Math.max(...ys) - top);
}

function hitTestFor(node: GameObjectNode) {
  return node.type === 'ellipse'
    ? Phaser.Geom.Ellipse.Contains
    : Phaser.Geom.Rectangle.Contains;
}

export class EditorScene extends Phaser.Scene {
  static readonly KEY = 'editor';

  /**
   * Every drawn object, keyed by its *display key* rather than its node id.
   *
   * For a scene node the two are the same string. They differ only for what an
   * instance draws: a prefab's child ids are shared by every placement of it,
   * so the key is the instance's key plus the child's id (`syncNodes`), and two
   * instances of one prefab cannot collide.
   */
  private displayObjects = new Map<string, Renderable>();
  /**
   * Each container's bounds in its own local space, keyed by display key — a
   * container inside a prefab definition is drawn once per instance, and each
   * of those needs its own box.
   *
   * A Phaser Container has no size of its own, and its origin is not the centre
   * of its contents, so nothing downstream — the selection outline, the hit
   * area, the scale handle — can be derived from `width`/`height` the way it is
   * for every other object. Recomputed from the children each sync, which is
   * also why the sync walks depth-first: a group's box is only knowable once
   * everything inside it has been laid out.
   */
  private containerBounds = new Map<string, Phaser.Geom.Rectangle>();

  /**
   * The emitter inside each particles node's container, by display key.
   *
   * The container is what the document's transform, alpha and hit area apply
   * to; this is the thing that actually throws particles, and the only way
   * back to it once the two are built. The `tilemaps` map one object over.
   */
  private emitters = new Map<string, Phaser.GameObjects.Particles.ParticleEmitter>();

  /**
   * The config each emitter was last given, by display key.
   *
   * `setConfig` calls `resetCounters`, which restarts the flow — and the scene
   * syncs on *every* store change, so applying the config unconditionally
   * would have a selection, or a nudge of some unrelated object, reset every
   * emitter before it had emitted anything. This is `play(key, true)`'s
   * ignoreIfPlaying by another route: compare, and only then apply.
   */
  private emitterConfigs = new Map<string, string>();

  /**
   * The style each text object was last given, by display key.
   *
   * `emitterConfigs`' guard, one type over and for a plainer reason: applying a
   * style re-rasterises the text's own canvas, and the scene syncs on *every*
   * store change — so without this, selecting an object or nudging an unrelated
   * one re-renders every piece of text in the scene. That was already true of
   * the three keys this used to set inline; a fresh object from `textStyleOf`
   * per call would have made it unconditional.
   */
  private textStyles = new Map<string, string>();

  /**
   * The effect list each object was last given, by display key.
   *
   * `emitterConfigs`' and `textStyles`' cache guard, third time and for their
   * reason — the scene syncs on *every* store change, so an unguarded apply
   * would tear down and rebuild every filter in the scene on every selection
   * and every nudge of an unrelated object.
   *
   * It guards a **rebuild**, never a patch, and that is not laziness. A glow's
   * `quality` and `distance` are getter-only on Phaser's controller and
   * assigning one *throws*, so a patch-in-place renderer needs a special case
   * for exactly two properties of exactly one filter and a `TypeError` the day
   * it forgets. Folding the whole list into a signature and letting one "it
   * changed, so rebuild" branch do the job is `textureKeyForAsset`'s trick, and
   * it costs nothing because it only runs when the signature moved.
   *
   * Deliberately *not* part of `shapeOf`: that signature rebuilds the display
   * object, and a glow must not destroy and recreate the sprite under it.
   */
  private nodeEffects = new Map<string, string>();

  /**
   * Where each object is drawn relative to where the document says it is,
   * because of its scroll factor or because it is an emitter following
   * something — by display key, and only for the nodes that have one, so the
   * map is empty in every project that uses neither feature.
   *
   * Named for what it is rather than for its first cause. A following
   * emitter's `x`/`y` is an offset from its target, so it is drawn at the
   * target's document position plus that — a constant per sync exactly as the
   * scroll offset is, which is why the two add and nothing downstream has to
   * know which of them it is looking at.
   *
   * Filled by `applyNode`, which is the one place the offset is worked out, and
   * read by `drawBodies` and `drawTweenGhosts`. Three consumers and one
   * computation, which is the point: a body outline or a tween ghost that
   * recomputed it would be a second place for the sign to be wrong, and a wrong
   * sign is a mark drawn at twice the distance in the opposite direction.
   */
  private drawOffsets = new Map<string, { x: number; y: number }>();

  /**
   * The live tween on each display object, by display key.
   *
   * **`nodeTweens`, not `tweens`** — `Phaser.Scene` already owns a `tweens`
   * property, its `TweenManager`, and a field of that name here would shadow
   * the very thing every line below calls to make one.
   *
   * Keyed by *display* key rather than node id, which is the prefab rule: two
   * instances of one definition share their children's node ids and must not
   * share a tween, exactly as they do not share a display object.
   *
   * Every tween is created with `persist: true`, so this map is never left
   * holding one Phaser destroyed on completion. That makes the scene the sole
   * owner of their lifetime, which is what the diff below and `applyNode`'s
   * skip both depend on — and it is why they are removed by hand in
   * `destroyDisplayObject` and on SHUTDOWN.
   */
  private nodeTweens = new Map<
    string,
    { tween: Phaser.Tweens.Tween; held: ReadonlySet<TweenProperty> }
  >();

  /**
   * The tween each live one was built from, by display key.
   *
   * `emitterConfigs`' and `textStyles`' cache guard, third time and for the
   * sharpest version of their reason: the scene syncs on *every* store change,
   * so rebuilding a tween unconditionally would have a selection, or a nudge of
   * some unrelated object, restart every tween from its starting values —
   * nothing would ever visibly travel anywhere. `play(key, true)`'s
   * ignoreIfPlaying, arrived at by a third route.
   */
  private nodeTweenSignatures = new Map<string, string>();

  /**
   * Where each tween ends up, in its object's own parent space, rebuilt every
   * sync by `applyNode`.
   *
   * Recorded there rather than re-derived by the drawer because `applyNode` is
   * the one place that holds a display key and the node it draws at the same
   * time — a derived child inside a prefab is in no array the scene owns, so
   * nothing downstream could look one up. `drawTweenGhosts` then needs only the
   * key and this transform.
   */
  private tweenGhosts = new Map<string, Transform>();

  /**
   * The display keys belonging to real document nodes, rebuilt every sync.
   *
   * A prefab's contents are drawn but are not in the document, so they are the
   * one thing on screen that no node id names. This is how the measured-bounds
   * publish tells the two apart.
   */
  private documentKeys = new Set<string>();
  /** Texture keys this scene created, so shutdown and pruning only touch ours. */
  /**
   * The `Tilemap` behind each drawn layer, keyed the same way.
   *
   * A `Tilemap` is a data container, not a display object, so the sync's
   * `object.destroy()` prune never reaches one — this is the `assetTextures`
   * bookkeeping again, for the same reason and with the same fix.
   */
  /**
   * The paint stroke in flight: which tilemap, and the last cell it reached.
   *
   * The last cell is what makes a stroke a line rather than a row of dots. A
   * finger crossing a 32px map at speed lands one pointer-move every several
   * tiles, so the cells *between* two samples have to be filled in or the
   * stroke comes out dashed — and on a phone that reads as the editor dropping
   * input rather than as the frame rate it is.
   */
  private painting: { nodeId: string; layerId: string; last: TileCell | null } | null = null;
  /** The cell grid drawn over the map being painted, and what it last drew. */
  private paintGraphics!: Phaser.GameObjects.Graphics;
  private paintSignature = '';
  /**
   * The tile data and solid list the paint overlay was last drawn from, held by
   * reference so the signature above can stay a short string. See
   * `drawPaintGrid`.
   */
  private paintData: number[] | null = null;
  private paintCollides: number[] | null = null;

  private tilemaps = new Map<string, Phaser.Tilemaps.Tilemap[]>();
  /**
   * The `TilemapLayer` children of each tilemap container, in document order.
   *
   * The container's own child list would answer the same question, but paint
   * mode has to resolve a *layer id* to the object that draws it, and a parallel
   * array is what keeps that a lookup rather than a search through display
   * objects for one carrying the right data key.
   */
  private tilemapLayers = new Map<string, Phaser.Tilemaps.TilemapLayer[]>();
  /**
   * The tiles each layer was last drawn with, so a sync writes only the cells
   * that actually changed.
   *
   * A stroke fires a store change per pointer-move and the scene syncs on every
   * one of them; re-putting all 65,536 tiles of a full-size map each time would
   * make the gesture unusable. The diff is against what was drawn rather than
   * against the previous document, so a rebuild and a re-open start from a
   * known-empty cache rather than from an assumption.
   */
  private tileData = new Map<string, number[][]>();
  private assetTextures = new Set<string>();
  /**
   * The pixel-art setting the asset textures were last filtered for. A texture
   * is created LINEAR, so false is the state before anything has been applied.
   */
  private pixelArt = false;
  /**
   * Animation keys this scene registered.
   *
   * Animations live on the *game*'s manager, not the scene's — `this.anims` is
   * a singleton shared by every scene — so they outlive a scene teardown
   * exactly as textures do, and have to be removed by the same bookkeeping.
   */
  private animationKeys = new Set<string>();
  /**
   * The animation key each clip currently resolves to, so `applyNode` can find
   * a sprite's animation without recomputing the signature per sprite.
   */
  private animationForClip = new Map<string, string>();
  /**
   * Font faces this scene registered with the document, by `fontFaceKey`.
   *
   * The `assetTextures` / `animationKeys` bookkeeping for the third time, and
   * the widest version of it: a texture belongs to the game and an animation to
   * the game's manager, while `document.fonts` belongs to the *page* and
   * outlives the game entirely. So the same rule — remove exactly what this
   * scene added, never by guesswork — matters more here rather than less.
   *
   * Keyed by family *and* bytes, which is `textureKeyForAsset`'s signature
   * trick: keyed by family alone, opening a second project whose `Chunky` is a
   * different file would find the name already registered and keep the first
   * one's glyphs. Folding the bytes in means the diff below handles a change of
   * face with no special case — the new key is missing so it is added, the old
   * one is unwanted so it goes.
   */
  private fontFaces = new Map<string, FontFace>();
  /** Faces currently loading, so a slow one is only started once. */
  private loadingFonts = new Set<string>();
  /**
   * The document and the preview flag for the sync in progress.
   *
   * Held here rather than threaded down through `syncNodes` because they are
   * the same for every node in a pass, while the arguments that pass does
   * thread — the node, its parent, its index — are the ones that differ per
   * node. A sprite needs both: its texture and its animation are looked up in
   * the project's asset and animation tables, which are not on the node.
   */
  private previewing = false;
  private syncing: Project = useEditorStore.getState().project;
  /** Data URLs currently being decoded, so a slow image is only decoded once. */
  private decoding = new Set<string>();
  /** False after SHUTDOWN, so an in-flight decode can't touch a dead scene. */
  private alive = true;
  private sceneFrame!: Phaser.GameObjects.Rectangle;
  /**
   * One outline per selected object, created on demand and reused.
   *
   * A pool rather than one outline per display object: outlines are drawn every
   * frame against the camera zoom, and a selection is a handful of objects in a
   * scene that may hold hundreds. Unused ones are simply hidden.
   */
  private selectionOutlines: Phaser.GameObjects.Rectangle[] = [];
  private scaleHandle!: Phaser.GameObjects.Rectangle;
  private rotateHandle!: Phaser.GameObjects.Arc;
  private unsubscribe?: () => void;

  /**
   * The state a corner-scale gesture needs to be resolved against its start
   * rather than against the previous frame, so a drag out and back returns the
   * object to the size it began at instead of accumulating rounding drift.
   */
  private scaling: {
    id: string;
    /** The object's unscaled bottom-right corner, in its own local space. */
    halfWidth: number;
    halfHeight: number;
    scaleX: number;
    scaleY: number;
    /** Corner minus pointer at grab time, so the handle doesn't jump to it. */
    grabOffsetX: number;
    grabOffsetY: number;
  } | null = null;

  /**
   * The state a rotate gesture is resolved against — its start, never the
   * previous frame, for the reason `scaling` is: turning out and back returns
   * the object to the angle it began at instead of accumulating the rounding of
   * every frame in between.
   */
  private rotating: {
    id: string;
    /**
     * The object's own origin, in its parent's space.
     *
     * Its `x`/`y` unconverted: that is already the space `transform.rotation`
     * lives in, and it is the point Phaser actually turns about — so a group
     * whose children sit off to one side swings the way the document says
     * rather than about the box that happens to be drawn round it.
     */
    pivotX: number;
    pivotY: number;
    /** `transform.rotation` at grab time, from the document, in degrees. */
    startRotation: number;
    /** Pivot-to-pointer angle at grab time, degrees, in the parent's space. */
    grabAngle: number;
    /** What the parent chain contributes: world angle = this + the local one. */
    parentRotation: number;
    /** Every other node's world angle and pivot, measured once at DRAG_START. */
    targets: AngleTarget[];
  } | null = null;

  /**
   * The move gesture in progress: which nodes it moves, where each of them
   * started, and where the pointer was when it began.
   *
   * Everything a press can move goes through this one shape — the object under
   * the finger, the group it belongs to, or the whole selection — because all
   * three are the same gesture: every node in the set follows the pointer's own
   * displacement from where it started.
   *
   * That displacement is computed here rather than taken from Phaser's
   * `dragX`/`dragY`, which describe only the object actually under the pointer.
   * For a press on a group's child that is the child, not the group — and a
   * group's own box is covered by the very children that give it one, so
   * without this a group could be selected but never moved on the canvas, which
   * on a phone is most of what a group is for. The two agree exactly for a
   * plain single-object drag, priming distance included.
   */
  private dragging: {
    nodes: { id: string; startX: number; startY: number }[];
    pointerX: number;
    pointerY: number;
    /**
     * The moving set's box where the gesture began, and everything it may
     * snap to — both measured once, at DRAG_START.
     *
     * Once, because the set translates rigidly: every node in it takes the
     * same world displacement, so the box after a move is the starting box
     * plus that displacement, and nothing being snapped *to* is moving at all.
     * Re-measuring each frame would instead feed the snapped position back in
     * as the next frame's input, which is how a snap turns into a drift.
     */
    startBounds: Rect | undefined;
    targets: Rect[];
    /** Whether the last move was held by a snap, per axis. See finishDrag. */
    snappedX: boolean;
    snappedY: boolean;
  } | null = null;
  /**
   * The lines the current snap is holding, redrawn each frame and cleared when
   * the gesture ends. Empty whenever nothing is snapped, which is also what
   * hides them.
   */
  private guides: Guide[] = [];
  /**
   * The equal gaps the current snap is claiming, on the same lifecycle as the
   * guides: rebuilt every frame of the gesture, empty the rest of the time.
   */
  private spacings: Spacing[] = [];
  /**
   * The angles the current rotate snap is claiming, on the same lifecycle as
   * the guides: rebuilt every frame of the gesture, empty the rest of the time.
   */
  private angleMarks: AngleMark[] = [];
  /** The degree readout for the current rotate snap, or null when nothing is. */
  private angleLabel: { text: string; x: number; y: number } | null = null;
  private guideGraphics!: Phaser.GameObjects.Graphics;
  /**
   * The physics-body outlines, redrawn whole every sync.
   *
   * A Graphics rather than an object per body, unlike the placed guides: a body
   * outline is never hit-tested — it is an annotation on an object that is
   * already grabbable, where a guide has nothing else to be grabbed by.
   */
  private bodyGraphics!: Phaser.GameObjects.Graphics;
  /**
   * One interactive rectangle per guide the user has placed, pooled the way the
   * selection outlines are.
   *
   * Objects rather than a signature-driven `Graphics` like the grid, because a
   * `Graphics` cannot be hit-tested line by line and grabbing one is the whole
   * point: everything about placing a guide with a thumb depends on being able
   * to press it afterwards.
   */
  private placedGuides: Phaser.GameObjects.Rectangle[] = [];
  /**
   * The guide a drag is moving, if any.
   *
   * `syncPlacedGuides` skips it for the reason the object sync skips
   * `draggingId`: the store rounds on release, and a rounded value arriving
   * mid-gesture fights the finger. Cleared *before* `endTransaction`, or the
   * sync that publishes the final position is skipped too and the guide sits
   * visually stale until something unrelated redraws it.
   */
  private draggingGuide: { id: string; axis: 'x' | 'y' } | null = null;
  /**
   * The ids of the guides holding the current snap, on the same lifecycle as
   * `guides` and `spacings`: rebuilt every frame of the gesture, empty the rest
   * of the time. What `syncPlacedGuides` recolours.
   */
  private heldGuides = new Set<string>();
  /**
   * Pooled overlay labels — the spacing bars' distances and the rotate
   * readout — created on first use. See `labelAt`.
   *
   * One pool, because the two gestures can never be in flight at once and a
   * second would be the same styling written twice. The counter and the hide
   * loop live in `update()` rather than in either drawer: scoped to one of
   * them, whichever ran second would blank the other's label.
   */
  private overlayLabels: Phaser.GameObjects.Text[] = [];
  private usedLabels = 0;
  private gridGraphics!: Phaser.GameObjects.Graphics;
  /**
   * What the grid was last drawn for.
   *
   * The grid depends on the camera zoom as well as on the store — its lines are
   * one screen pixel wide, so it has to be redrawn on a pinch, which is not a
   * store change. Redrawing it unconditionally every frame is a few dozen line
   * segments for nothing; comparing a signature makes it a string compare on
   * the frames where nothing about it moved.
   */
  private gridSignature = '';
  private cameraGraphics!: Phaser.GameObjects.Graphics;
  /**
   * What the camera frame was last drawn for — `gridSignature`'s sibling, for
   * its reason: the frame's stroke is a screen width divided by the editor's
   * zoom, so a pinch has to redraw it, and a pinch is not a store change.
   */
  private cameraSignature = '';
  private touchGraphics!: Phaser.GameObjects.Graphics;
  /** The glyphs in the middle of the rings, pooled — one per drawn button. */
  private touchLabels: Phaser.GameObjects.Text[] = [];
  /**
   * What the touch zones were last drawn for — `cameraSignature`'s sibling and
   * for its reason: the rings' stroke is a screen width divided by the editor's
   * zoom, so a pinch has to redraw them, and a pinch is not a store change.
   */
  private touchSignature = '';
  private spawnGraphics!: Phaser.GameObjects.Graphics;
  /** The prefab names beside the rings, pooled — one per drawn spawn point. */
  private spawnLabels: Phaser.GameObjects.Text[] = [];
  /**
   * Where the scene's rules will build something, as the last sync read them.
   *
   * Held rather than re-read per frame, which is the **`tweenGhosts` pattern**
   * and deliberately not `drawTouchZones`': `rulePointsOf` goes through
   * `rulesOf`, which builds a child map and calls `collidersOf`, `soundsOf` and
   * `scenePhysicsOf`. A spawn point changes only when the document does, so the
   * sync is where it belongs and `update()` only has the zoom to react to.
   */
  private spawnPoints: SpawnPoint[] = [];
  /**
   * What the spawn markers were last drawn for — `touchSignature`'s sibling and
   * for its reason: the ring's stroke and radius are screen widths divided by
   * the editor's zoom, so a pinch has to redraw them, and a pinch is not a store
   * change.
   */
  private spawnSignature = '';
  private ghostGraphics!: Phaser.GameObjects.Graphics;
  /**
   * What the tween ghosts were last drawn for — `touchSignature`'s sibling and
   * for its reason: the outline's stroke and its dash length are screen widths
   * divided by the editor's zoom, so a pinch has to redraw them, and a pinch is
   * not a store change.
   */
  private ghostSignature = '';
  private isPanning = false;
  private pinchDistance = 0;
  /** Once the user has zoomed or panned, stop re-framing the view for them. */
  private cameraTouched = false;

  /**
   * Which scene the last sync drew, so that switching to another one re-frames
   * the camera.
   *
   * A switch is the one store change that replaces every object on screen at
   * once, and the camera it leaves behind belongs to the scene that is gone —
   * a pan over the corner of a 1920-wide level lands somewhere off the edge of
   * a 480-wide menu, on a canvas that is now empty for no visible reason. The
   * diff in `syncFromStore` handles the objects themselves with no help; this
   * is the one thing it cannot see, because both scenes are equally the
   * document's.
   */
  private drawnSceneId: string | null = null;
  /**
   * A drag Phaser started that we are choosing not to honour — a touch landing
   * on an object that wasn't selected yet. See DRAG_START.
   */
  private dragRejected = false;
  /**
   * What was selected when the current press began. DRAG_START has to compare
   * against this, not the live selection: GAMEOBJECT_DOWN has already selected
   * the object by then, so the live value would always match and the two-step
   * touch rule would never trigger.
   */
  private selectionAtPress: readonly string[] = [];
  /**
   * Whether the press that is running was additive, decided once when it
   * landed. DRAG_START cannot ask again: by then the pointer's event is a move,
   * and a Shift released after the press but before the drag would turn a
   * gesture that had just *deselected* an object into a drag of it.
   */
  private additivePress = false;

  constructor() {
    super(EditorScene.KEY);
  }

  create(): void {
    this.alive = true;
    // Before anything can ask for a texture: a sprite with no image yet still
    // has to be drawn, selected and dragged, so it gets a real stand-in rather
    // than nothing at all.
    this.createPlaceholderTexture();
    this.createNoTilesetTexture();
    this.createEmitterTexture();

    // Outline of the scene's own bounds, so the user can see where the game
    // canvas ends even when the camera is zoomed out past it.
    this.sceneFrame = this.add
      .rectangle(0, 0, 100, 100)
      .setOrigin(0)
      .setStrokeStyle(1, FRAME_COLOR)
      .setFillStyle()
      .setDepth(-1000);

    // Below the selection outline and the handle, above everything the user
    // draws: a guide is feedback about a gesture, and must never be mistaken
    // for something in the scene or cover the handle being dragged.
    this.guideGraphics = this.add.graphics().setDepth(999);

    // Above the selection outline (1000) and below the handles (1001), which is
    // a deliberate choice rather than an arbitrary slot. For an *unrotated*
    // object the two outlines are the same rectangle, so one of them is going
    // to be invisible — and it should be the selection: that a thing is
    // selected is already said by the two handles, by the move bar and by the
    // whole inspector panel, while this outline is the only thing anywhere on
    // the canvas that says the object has a body at all. On a rotated object
    // they separate on their own, the cyan turning with the object and the
    // green staying square, which is the difference worth being able to see.
    this.bodyGraphics = this.add.graphics().setDepth(1000.5);

    // Above the objects, so the cells stay visible over what has been painted,
    // and below the snap overlays and the handles — the placed guides' depth,
    // and the two can never be on screen at once.
    this.paintGraphics = this.add.graphics().setDepth(998).setVisible(false);

    // Above the scene frame and below everything the user draws: the grid is
    // the surface objects are placed on, so nothing in the scene may end up
    // behind it.
    this.gridGraphics = this.add.graphics().setDepth(-999);

    // Above every object and below the paint grid, the placed guides and the
    // gesture overlays. Above, because a camera frame hidden under a tilemap is
    // a camera frame that says nothing — the argument that puts the guides over
    // the objects. Below, because unlike a guide this is furniture nobody
    // grabs: it is not interactive at all, so it must never cover something
    // that is.
    // Above every object, because a destination hidden under a tilemap is a
    // destination that says nothing — the argument that puts the guides over the
    // objects. And below every other piece of chrome, which makes this the
    // furthest back of them on purpose: a ghost is a full-size second copy of an
    // object's own outline, so of all the marks on this canvas it is the one
    // most easily mistaken for a real object, and everything that says something
    // about the document belongs on top of it. Furniture nobody grabs, like the
    // camera frame above it.
    this.ghostGraphics = this.add.graphics().setDepth(996);

    // Above every object and below the paint grid, the placed guides and the
    this.cameraGraphics = this.add.graphics().setDepth(997);

    // Just above the camera frame and still below the paint grid and the placed
    // guides, for the camera frame's two reasons at once: a ring hidden under a
    // tilemap says nothing, and like that frame this is furniture nobody grabs
    // — not interactive at all, so it must never cover something that is.
    this.touchGraphics = this.add.graphics().setDepth(997.5);
    // The pool holds display objects, which the scene destroys on shutdown, so
    // a restart has to start from an empty one — and from an empty signature,
    // or the first frame back would decide nothing had changed and skip the
    // redraw onto a Graphics that is no longer the one it drew on.
    this.touchLabels = [];
    this.touchSignature = '';

    // Above the touch rings and their glyphs rather than below them, which is
    // the emitter marker's rule: those labels are filled and sized in *scene*
    // units against the button radius, so on a platformer they are large opaque
    // marks and a screen-constant ring would vanish under one. Still below the
    // paint grid and the placed guides at 998, the drag guides at 999 and the
    // selection outline at 1000, so this stays what the camera frame is —
    // furniture nobody grabs, never covering something that is.
    this.spawnGraphics = this.add.graphics().setDepth(997.7);
    // `touchLabels`' reset and for its reason, which that comment states: an
    // empty pool and an empty signature, or the first frame after a restart
    // decides nothing changed and skips the redraw onto a Graphics that is no
    // longer the one it drew on.
    this.spawnLabels = [];
    this.spawnSignature = '';
    this.spawnPoints = [];

    // Sits above the outline so it is never the outline that takes the press.
    this.scaleHandle = this.add
      .rectangle(0, 0, HANDLE_SIZE, HANDLE_SIZE, SELECTION_COLOR)
      .setDepth(1001)
      .setVisible(false);
    this.scaleHandle.setData('handle', 'scale');
    this.scaleHandle.setInteractive(
      new Phaser.Geom.Rectangle(0, 0, HANDLE_SIZE, HANDLE_SIZE),
      Phaser.Geom.Rectangle.Contains,
    );
    this.input.setDraggable(this.scaleHandle);

    // A circle so that shape, not colour, tells the two handles apart at a
    // glance; both stay selection cyan because both belong to the selection.
    // The hit area is a Rectangle even so: `updateRotateHandle` then re-applies
    // it exactly as `updateScaleHandle` does, and an Arc's own origin
    // convention — the thing that produced the container hit-area bug — never
    // enters into it.
    this.rotateHandle = this.add
      .circle(0, 0, ROTATE_HANDLE_SIZE / 2, SELECTION_COLOR)
      .setDepth(1001)
      .setVisible(false);
    this.rotateHandle.setData('handle', 'rotate');
    this.rotateHandle.setInteractive(
      new Phaser.Geom.Rectangle(0, 0, ROTATE_HANDLE_SIZE, ROTATE_HANDLE_SIZE),
      Phaser.Geom.Rectangle.Contains,
    );
    this.input.setDraggable(this.rotateHandle);

    this.registerInput();

    // Vanilla store subscription: Phaser lives outside React, so it reads the
    // same store directly rather than through props.
    this.unsubscribe = useEditorStore.subscribe((state) => this.syncFromStore(state));
    this.syncFromStore(useEditorStore.getState());
    this.zoomToFit();

    // At create() time the canvas may still be at its default size — the
    // ScaleManager has not measured the parent yet, which on a phone left the
    // scene framed for the wrong viewport and mostly off-screen. Re-fit on
    // resize until the user takes control of the camera themselves; that also
    // makes an orientation change do the right thing.
    this.scale.on(Phaser.Scale.Events.RESIZE, () => {
      if (!this.cameraTouched) this.zoomToFit();
    });

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.alive = false;
      this.scale.off(Phaser.Scale.Events.RESIZE);
      this.unsubscribe?.();
      this.unsubscribe = undefined;
      // Textures outlive scenes — they belong to the game — so an editor that
      // tore down and rebuilt its scene would otherwise leak every image the
      // user had ever imported.
      for (const key of this.assetTextures) this.textures.remove(key);
      this.assetTextures.clear();
      // What they were filtered for goes with them: a rebuilt scene starts
      // from LINEAR textures again.
      this.pixelArt = false;
      // Animations belong to the game's manager, exactly as textures belong to
      // the game's texture manager, so they leak the same way if left behind.
      for (const key of this.animationKeys) this.anims.remove(key);
      this.animationKeys.clear();
      this.animationForClip.clear();
      // A Tilemap is not a display object either, so the scene tearing down
      // does not take one with it. Same bookkeeping, same reason.
      for (const tilemaps of this.tilemaps.values()) {
        for (const tilemap of tilemaps) tilemap.destroy();
      }
      this.tilemaps.clear();
      this.tilemapLayers.clear();
      this.tileData.clear();
      // Font faces belong to the document rather than to the game, so they
      // outlive a teardown by more than a texture does — and a family left
      // registered would go on resolving after the project that carried it was
      // closed. Exactly the ones this scene added, never by guesswork.
      for (const face of this.fontFaces.values()) document.fonts.delete(face);
      this.fontFaces.clear();
      this.loadingFonts.clear();
      // Tweens need no `remove` loop, and that absence is worth a sentence
      // beside four neighbours that all do bookkeeping — here "nothing to do"
      // and "forgot to do it" read identically. A texture belongs to the game,
      // an animation to the game's manager and a `FontFace` to the page, so all
      // three outlive this scene; a Tween belongs to the scene's *own*
      // TweenManager, which the scene destroys with itself. Only the lookups
      // have to be dropped.
      this.nodeTweens.clear();
      this.nodeTweenSignatures.clear();
      this.tweenGhosts.clear();
    });
  }

  // ---------------------------------------------------------------------------
  // Images
  // ---------------------------------------------------------------------------

  /**
   * A visible stand-in for a sprite that has no image yet, drawn once into a
   * canvas texture. Magenta because it should read as "unfinished", not as a
   * design choice — and it is nothing like the selection cyan or the accent.
   */
  private createPlaceholderTexture(): void {
    if (this.textures.exists(PLACEHOLDER_TEXTURE)) return;

    const canvas = document.createElement('canvas');
    canvas.width = PLACEHOLDER_SIZE;
    canvas.height = PLACEHOLDER_SIZE;
    const context = canvas.getContext('2d');
    if (!context) return;

    context.fillStyle = '#2a2f3a';
    context.fillRect(0, 0, PLACEHOLDER_SIZE, PLACEHOLDER_SIZE);
    context.strokeStyle = '#ff6bd6';
    context.lineWidth = 2;
    context.setLineDash([6, 4]);
    context.strokeRect(1, 1, PLACEHOLDER_SIZE - 2, PLACEHOLDER_SIZE - 2);
    context.setLineDash([]);
    context.fillStyle = '#ff6bd6';
    context.font = '600 40px system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText('?', PLACEHOLDER_SIZE / 2, PLACEHOLDER_SIZE / 2 + 2);

    this.textures.addCanvas(PLACEHOLDER_TEXTURE, canvas);
  }

  /**
   * The stand-in tileset: one square, added as a sheet so a Tileset can be
   * built from it exactly as from a real one.
   *
   * A checker rather than the '?' the sprite placeholder draws, because this
   * one is tiled hundreds of times across a map — a field of question marks
   * reads as a bug, while a flat square reads as "nothing here yet", which is
   * what it is.
   */
  private createNoTilesetTexture(): void {
    if (this.textures.exists(NO_TILESET_TEXTURE)) return;

    const canvas = document.createElement('canvas');
    canvas.width = NO_TILESET_TILE;
    canvas.height = NO_TILESET_TILE;
    const context = canvas.getContext('2d');
    if (!context) return;

    context.fillStyle = '#2a2f3a';
    context.fillRect(0, 0, NO_TILESET_TILE, NO_TILESET_TILE);
    context.strokeStyle = '#ff6bd6';
    context.lineWidth = 1;
    context.strokeRect(0.5, 0.5, NO_TILESET_TILE - 1, NO_TILESET_TILE - 1);

    // A plain canvas texture: `addTilesetImage` cuts tiles out of the source
    // image with its own tile size, margin and spacing, and never reads the
    // texture's frames — so a sheet here would be a cut nothing looks at.
    this.textures.addCanvas(NO_TILESET_TEXTURE, canvas);
  }

  /**
   * The marker drawn for an emitter that is not emitting: a spray of filled
   * discs, in the placeholder's colours so the editor's own stand-ins read as
   * one family.
   *
   * Not tracked in `assetTextures`: that set is the keys built *from the
   * document's images*, and removing an editor stand-in along with them would
   * take out a texture every emitter still needs — the same reason Phaser's
   * own `__DEFAULT` is not removed by guesswork.
   */
  private createEmitterTexture(): void {
    if (this.textures.exists(EMITTER_TEXTURE)) return;

    const canvas = document.createElement('canvas');
    canvas.width = EMITTER_SIZE;
    canvas.height = EMITTER_SIZE;
    const context = canvas.getContext('2d');
    if (!context) return;

    context.fillStyle = '#2a2f3a';
    context.fillRect(0, 0, EMITTER_SIZE, EMITTER_SIZE);

    const middle = EMITTER_SIZE / 2;
    context.fillStyle = '#ff6bd6';
    // One large disc at the origin — which is where the emitter actually is —
    // and four smaller ones thrown off it, so the marker says "a source" and
    // not merely "an object".
    const discs: [number, number, number][] = [
      [middle, middle, 13],
      [middle - 24, middle - 20, 7],
      [middle + 22, middle - 26, 5],
      [middle + 27, middle + 21, 8],
      [middle - 27, middle + 25, 6],
    ];
    for (const [x, y, radius] of discs) {
      context.beginPath();
      context.arc(x, y, radius, 0, Math.PI * 2);
      context.fill();
    }

    this.textures.addCanvas(EMITTER_TEXTURE, canvas);
  }

  /**
   * Brings the game's textures in line with the document's asset table.
   *
   * The document holds data URLs; Phaser needs decoded images. Decoding is
   * asynchronous and this sync is not, so an asset whose image is not in the
   * decode cache yet — every asset in a project that was just opened — starts a
   * decode and re-runs the sync when it lands. Until then its sprites draw the
   * placeholder, which is the same thing they show for an image that has been
   * deleted, and is why that placeholder exists at all.
   */
  private syncTextures(project: Project): void {
    const wanted = new Set<string>();
    // The project's pixel-art setting, applied as the exported game's
    // `pixelArt: true` applies it: nearest-neighbour sampling on every image.
    // Only the textures built from the document take it — the placeholders are
    // editor chrome — and a change of setting re-filters every one of them,
    // because nothing about a texture's key says how it is sampled.
    const nearest = projectSettingsOf(project).pixelArt;
    const filter = nearest
      ? Phaser.Textures.FilterMode.NEAREST
      : Phaser.Textures.FilterMode.LINEAR;
    if (nearest !== this.pixelArt) {
      this.pixelArt = nearest;
      for (const key of this.assetTextures) this.textures.get(key).setFilter(filter);
    }

    for (const asset of project.assets) {
      const key = textureKeyForAsset(asset);
      wanted.add(key);
      if (this.textures.exists(key)) continue;

      const image = decodedImage(asset.dataUrl);
      if (image) {
        const sheet = frameGridOf(asset);
        const atlas = atlasOf(asset);
        // The cut is handed to Phaser's own parser rather than performed here,
        // so the frames the editor draws are the very frames the exported code
        // will cut from the same data. For a grid that is `load.spritesheet`
        // and the document's four numbers; for an atlas it is `load.atlas` and
        // `atlasDataOf`, which is the one builder both sides use.
        if (sheet) this.textures.addSpriteSheet(key, image, { ...sheet });
        else if (atlas) this.textures.addAtlas(key, image, atlasDataOf(atlas));
        else this.textures.addImage(key, image);
        if (nearest) this.textures.get(key).setFilter(filter);
        this.assetTextures.add(key);
        // **`syncFonts`' `textStyles.clear()`, one cache over, and leaving it
        // out is a bug nothing else would catch.** `applyEffects` is
        // cache-guarded on the effect list, and a texture arriving between one
        // sync and the next does not change that list by a single character —
        // a node with a mask still says `assetId: 'a1'`, exactly as it did
        // while the image was decoding. So the re-sync this decode triggers
        // would find every signature unchanged, skip every `applyEffects`, and
        // the mask would never be applied at all: the object would stay
        // unmasked until some unrelated edit happened to alter its effects.
        //
        // The guard family arriving inverted for the second time. Those guards
        // exist to stop an apply firing on every store change; this one has to
        // *break* a guard, because what changed is outside the document the
        // signature is computed from. Opening a project always takes this path.
        this.nodeEffects.clear();
      } else if (!this.decoding.has(asset.dataUrl)) {
        this.decoding.add(asset.dataUrl);
        void decodeImage(asset.dataUrl)
          .catch(() => undefined)
          .then(() => {
            this.decoding.delete(asset.dataUrl);
            // A decode that resolves after the scene is gone must not touch it.
            if (this.alive) this.syncFromStore(useEditorStore.getState());
          });
      }
    }

    for (const key of this.assetTextures) {
      if (wanted.has(key)) continue;
      this.textures.remove(key);
      this.assetTextures.delete(key);
      // A texture that has *gone* changes what a mask draws just as much as one
      // that has arrived, and the effect signature is just as unchanged either
      // way — `syncFonts`' own pair of clears, for its reason.
      this.nodeEffects.clear();
    }
  }

  /**
   * Brings the document's fonts in line with the browser's font set.
   *
   * `syncTextures` one table over and with the same three parts — add what is
   * wanted, start a load for what is not ready, drop what is no longer named.
   * A font that has not loaded yet draws in the fallback family, which is the
   * placeholder's role played by a state the browser already has.
   *
   * **The `textStyles.clear()` is the whole reason this is not a copy of
   * `syncTextures`, and leaving it out is a bug nothing else would catch.**
   * `applyTextStyle` is cache-guarded on the style object, and a font landing
   * does not change the style by a single character — the node still says
   * `fontFamily: 'Chunky'`, exactly as it did while the font was loading. So
   * the re-sync would find every signature unchanged and skip every `setStyle`,
   * and Phaser's `Text` does not re-measure itself when `document.fonts` gains
   * a family: it holds a canvas it rasterised in the fallback face and has no
   * reason to think anything has changed. The text would stay wrong until some
   * unrelated edit happened to alter its style.
   *
   * That is the `play(key, true)` and `setConfig` guard family arriving
   * inverted. Those exist to stop an apply firing on every store change; this
   * one has to *break* the guard, because the thing that changed is outside the
   * document the signature is computed from. Opening a project always takes
   * this path, so getting it wrong is not an edge case.
   */
  private syncFonts(project: Project): void {
    const wanted = new Set<string>();

    for (const asset of project.fonts) {
      const key = fontFaceKey(asset);
      wanted.add(key);
      if (this.fontFaces.has(key)) continue;

      const face = decodedFont(asset);
      if (face) {
        document.fonts.add(face);
        this.fontFaces.set(key, face);
        // The face arrived between one sync and the next, so every text object
        // already on screen was measured without it. See above.
        this.textStyles.clear();
      } else if (!this.loadingFonts.has(key)) {
        this.loadingFonts.add(key);
        void decodeFont(asset)
          .catch(() => undefined)
          .then(() => {
            this.loadingFonts.delete(key);
            // A load that resolves after the scene is gone must not touch it.
            if (this.alive) this.syncFromStore(useEditorStore.getState());
          });
      }
    }

    for (const [key, face] of this.fontFaces) {
      if (wanted.has(key)) continue;
      document.fonts.delete(face);
      this.fontFaces.delete(key);
      // A face that has *gone* changes what is drawn just as much as one that
      // has arrived, and the style signature is just as unchanged either way.
      this.textStyles.clear();
    }
  }

  /**
   * The texture a **mask** should sample, or null when there is not one.
   *
   * `textureKeyFor` beside it falls back to `PLACEHOLDER_TEXTURE`, and this one
   * deliberately does not — the single decision in this feature, so it is worth
   * the paragraph rather than looking like a missed fallback.
   *
   * The placeholder is a 96px **opaque** square, and `Phaser.Filters.Mask`
   * multiplies the object by the mask's alpha. Handed the placeholder a mask
   * would therefore do nothing at all, and inverted it would erase the object
   * outright — so "no image chosen yet" would look either like a broken feature
   * or like the editor having deleted something. The placeholder exists so an
   * unfinished *object* stays selectable and draggable; a mask is not an
   * object, it is a pass over one, and the honest empty state for a pass is
   * **not to run it**.
   *
   * So "no image chosen", "the image is gone" and "the image is still decoding"
   * remain one state and one code path, exactly as the placeholder's own rule
   * asks — that state is simply *unmasked* rather than placeholder-masked. It
   * is the state `attachEffects` already produces in an export running without
   * WebGL, so the canvas and the export still agree and nothing downstream is
   * new.
   */
  private maskTextureKeyFor(assetId: string | null): string | null {
    const asset = findAsset(this.syncing, assetId);
    if (!asset) return null;
    const key = textureKeyForAsset(asset);
    return this.textures.exists(key) ? key : null;
  }

  /** The texture a sprite should be drawn with, falling back to the placeholder. */
  private textureKeyFor(project: Project, assetId: string | null): string {
    const asset = findAsset(project, assetId);
    if (!asset) return PLACEHOLDER_TEXTURE;
    const key = textureKeyForAsset(asset);
    return this.textures.exists(key) ? key : PLACEHOLDER_TEXTURE;
  }

  /**
   * A frame that is certainly on the texture actually loaded.
   *
   * `resolveFrame` answers against the *document's* cut, and the two disagree
   * for as long as a decode is in flight: the object is on the single-frame
   * placeholder while its node still says frame 3, or `body_idle`, and Phaser
   * warns and drops to a missing texture for a frame that is not there. The
   * decode re-runs the whole sync when it lands, which is what puts the real
   * frame up.
   *
   * The fallback is `0`, which is the placeholder's only frame and is also the
   * name Phaser gives the single frame of a plain image — so it is right for a
   * name that has not arrived as well as for an index.
   */
  private drawableFrame(textureKey: string, frame: number | string): number | string {
    const texture = this.textures.get(textureKey);
    if (texture.has(String(frame))) return frame;
    // A *number* falls back to 0, which is what this has always done and what
    // every grid and placeholder texture answers to. A *name* cannot: an atlas
    // texture has no frame called "0" unless a frame happens to be named that,
    // so the old fallback would ask for one that is not there and draw the
    // missing-texture square this function exists to avoid. `firstFrame` is
    // Phaser's own answer to "some frame, certainly" — the first one added, or
    // `__BASE` on a texture that has only that.
    return typeof frame === 'string' ? texture.firstFrame : 0;
  }

  /**
   * The texture a tilemap should cut its tiles from.
   *
   * `textureKeyFor` for tilesets, with one extra condition: an image that has
   * not been sliced is not a tileset. Its "one frame" would be the whole
   * picture, which `addTilesetImage` would then cut into tile-sized pieces
   * nobody chose — so it falls back to the stand-in and the inspector says to
   * slice it, rather than drawing a plausible-looking wrong answer.
   */
  private tilesetKeyFor(project: Project, assetId: string | null): string {
    const asset = findAsset(project, assetId);
    if (!asset || !frameGridOf(asset)) return NO_TILESET_TEXTURE;
    const key = textureKeyForAsset(asset);
    return this.textures.exists(key) ? key : NO_TILESET_TEXTURE;
  }

  /**
   * Builds one `Tilemap` per document layer and wraps them in a Container.
   *
   * Each map is parsed from a plain 2D array, which is the one shape Phaser
   * builds a map from without a Tiled file — and it is the same array the
   * exporter writes into its `TILEMAPS` table, so the canvas and the generated
   * game are cut from one description.
   *
   * **The wrapper is the particles wrapper's argument, not decoration.** A node
   * is one display object in `displayObjects`, and a map is now several drawn
   * things, so something has to hold them. A Container does, and its children
   * are private to the renderer for the reason the emitter's marker is:
   * `syncNodes` recurses into a container *by node type*, so nothing walks into
   * this one, nothing measures it, and `reparent`'s index assertion never sees
   * it.
   *
   * The thing that would otherwise break is `localRectOf`, since a tilemap
   * layer's origin is its top-left where a Container's box is centred. Rather
   * than a branch there, `applyNode` publishes the map's box into
   * `containerBounds` — which `localRectOf` already reads first and
   * `applyContainerBounds` already offsets the hit area from. The outline, both
   * handles, the published bounds and the snapping all keep reading one
   * function.
   *
   * Neither `addTilesetImage` nor `createLayer` can fail here, which is what
   * the assertion and the cast say: the first returns null only for a texture
   * key that does not exist, and `tilesetKeyFor` has just checked; the second
   * only for a layer id that is missing or already built, and each map is made
   * one line above with exactly one layer in it.
   */
  private createTilemapLayers(props: TilemapProps, key: string): Phaser.GameObjects.Container {
    const map = tileMapOf(this.syncing, props);
    const textureKey = this.tilesetKeyFor(this.syncing, props.assetId);
    const grid = frameGridOf(map.asset);

    const tilemaps: Phaser.Tilemaps.Tilemap[] = [];
    const layers: Phaser.Tilemaps.TilemapLayer[] = [];
    for (const source of map.layers) {
      const rows = Array.from({ length: map.rows }, (_, row) =>
        source.data.slice(row * map.columns, (row + 1) * map.columns),
      );
      const tilemap = this.make.tilemap({
        data: rows,
        tileWidth: map.tileWidth,
        tileHeight: map.tileHeight,
      });
      const tileset = tilemap.addTilesetImage(
        'tiles',
        textureKey,
        map.tileWidth,
        map.tileHeight,
        grid ? grid.margin : 0,
        grid ? grid.spacing : 0,
      )!;
      // `gpu: false` by explicit omission, and the cast is that decision: a GPU
      // layer would need `generateLayerDataTexture()` after every stroke and
      // cannot mix tilesets, and the declared return covers both kinds.
      //
      // One `Tilemap` per layer rather than one map with several: `make.tilemap`
      // builds its layer from the `data` it is handed, and that form takes one
      // grid. It is also exactly what the exporter emits, so the two halves of
      // the feature are cut from one description here as they were before.
      const layer = tilemap.createLayer(0, tileset, 0, 0) as Phaser.Tilemaps.TilemapLayer;
      tilemaps.push(tilemap);
      layers.push(layer);
    }

    this.tilemaps.set(key, tilemaps);
    this.tilemapLayers.set(key, layers);
    // What is on screen, so `applyNode`'s diff starts from the truth rather
    // than from an assumption about it.
    this.tileData.set(key, map.layers.map((layer) => layer.data));
    // Sized here as well as in `applyNode`, so the hit area `createDisplayObject`
    // builds from `hitAreaFor` is the map's box on the very first frame rather
    // than the 0x0 a fresh Container reports.
    return this.add
      .container(0, 0, layers)
      .setSize(map.columns * map.tileWidth, map.rows * map.tileHeight);
  }



  /**
   * What this node's display object was built from, or undefined for a node
   * whose object can always be updated in place.
   *
   * Undefined for every type but `tilemap`, which is what lets `syncNodes`
   * compare it unconditionally: the stored value is undefined too, so the
   * comparison is trivially equal and costs nothing for the other five.
   *
   * Typography adds nothing here, deliberately. A `Text` re-lays itself out on
   * `setStyle`, so every one of its dials is an in-place setter — the emitter's
   * `setConfig` case rather than the nine-slice's and the tile sprite's, which
   * bake their geometry when they are constructed and so have to be rebuilt.
   * Folding a style signature in would rebuild the object on every keystroke in
   * the inspector, which is what `applyTextStyle`'s cache is for instead.
   */
  private shapeOf(node: GameObjectNode): string | undefined {
    if (node.type === 'rectangle' && node.props.progress) return 'progress';
    // A panel and a tile sprite both build their geometry from the texture when
    // they are constructed — the nine-slice its vertices, the tile sprite its
    // fill pattern — so re-pointing either at another image or another frame is
    // a new object rather than a changed one. Folding the two into a signature
    // means `syncNodes`' existing "the shape changed, rebuild it" branch does
    // the whole job, exactly as it does for a tilemap. Everything else about
    // both — size, insets, offset, tile scale, tint, alpha — is an in-place
    // setter and deliberately not in here, or every keystroke in the inspector
    // would rebuild the object.
    if (node.type === 'nineslice' || node.type === 'tileSprite') {
      const key = this.textureKeyFor(this.syncing, node.props.assetId);
      const asset = findAsset(this.syncing, node.props.assetId);
      return `${key}:${this.drawableFrame(key, resolveFrame(asset, node.props.frame))}`;
    }
    if (node.type !== 'tilemap') return undefined;
    return tilemapSignatureOf(
      tileMapOf(this.syncing, node.props),
      this.tilesetKeyFor(this.syncing, node.props.assetId),
    );
  }

  /**
   * Destroys a drawn object and everything held alongside it under its key.
   *
   * Both the sync's prune and its "the type changed, rebuild it" branch go
   * through here, because a tilemap's `Tilemap` and its drawn tile cache are
   * not the display object and a bare `destroy()` leaks both.
   */
  private destroyDisplayObject(key: string, object: Renderable): void {
    object.destroy();
    this.displayObjects.delete(key);
    this.containerBounds.delete(key);
    for (const tilemap of this.tilemaps.get(key) ?? []) tilemap.destroy();
    this.tilemaps.delete(key);
    this.tilemapLayers.delete(key);
    this.tileData.delete(key);
    // The container's own `destroy` takes the emitter and the marker with it,
    // so only the lookups have to be dropped by hand.
    this.emitters.delete(key);
    this.emitterConfigs.delete(key);
    // A text style cache entry outliving its object would have the next node to
    // land on this key skip the style it has never actually been given.
    this.textStyles.delete(key);
    // Same two lines, one map over: a stale signature would have the next node
    // to land on this key skip filters it has never actually been given.
    // The controllers themselves need no removal — a `Controller` is destroyed
    // with its `FilterList`, which is destroyed with the game object above.
    this.nodeEffects.delete(key);
    // And once more, one map over: a stale offset would have the next node to
    // land on this key drawn somewhere its own factor never asked for.
    this.drawOffsets.delete(key);
    // A tween outliving its object is one writing to a destroyed target, and
    // the next node to land on this key would inherit a signature it was never
    // given. The same two lines, one map over.
    this.nodeTweens.get(key)?.tween.remove();
    this.nodeTweens.delete(key);
    this.nodeTweenSignatures.delete(key);
    this.tweenGhosts.delete(key);
  }

  /**
   * Brings the game's animation manager in line with the document's clips.
   *
   * The same diff `syncTextures` runs, for the same reason and with the same
   * signature trick: an `Animation` is built from its frames when it is
   * created, so an edited clip is a different animation rather than a changed
   * one, and the key carries enough of the clip that editing it makes the old
   * key unwanted and the new one missing.
   *
   * A clip whose texture has not decoded yet is simply skipped. The decode
   * re-runs the whole sync when it lands, which is the same path that gets its
   * sprites off the placeholder.
   */
  private syncAnimations(project: Project): void {
    const wanted = new Set<string>();
    this.animationForClip.clear();

    for (const clip of project.animations) {
      const asset = findAsset(project, clip.assetId);
      if (!asset) continue;
      const textureKey = textureKeyForAsset(asset);
      if (!this.textures.exists(textureKey)) continue;

      // Frames are checked against the texture actually loaded, not against the
      // document's idea of how the image is cut: a frame the texture does not
      // have produces an animation that renders nothing. `has` takes the frame
      // as a string either way, so an atlas name and a grid index go through
      // this untouched — which is the whole of what this half of the feature
      // needed, because the clip already carries whichever the asset's cut
      // calls for and `anims.create` takes both.
      const texture = this.textures.get(textureKey);
      const frames = clip.frames.filter((frame) => texture.has(String(frame)));
      if (frames.length === 0) continue;

      const key = animationKeyFor(clip, textureKey);
      this.animationForClip.set(clip.id, key);
      wanted.add(key);
      if (this.anims.exists(key)) continue;

      this.anims.create({
        key,
        frames: frames.map((frame) => ({ key: textureKey, frame })),
        frameRate: clip.frameRate,
        repeat: clip.repeat,
      });
      this.animationKeys.add(key);
    }

    for (const key of this.animationKeys) {
      if (wanted.has(key)) continue;
      this.anims.remove(key);
      this.animationKeys.delete(key);
    }
  }

  // ---------------------------------------------------------------------------
  // Input
  // ---------------------------------------------------------------------------

  private registerInput(): void {
    const store = useEditorStore;

    // A finger never holds perfectly still. Without a threshold, a tap meant to
    // select registers as a one-pixel drag and opens a pointless undo step.
    this.input.dragDistanceThreshold = 8;

    this.input.on(
      Phaser.Input.Events.GAMEOBJECT_DOWN,
      (pointer: Phaser.Input.Pointer, object: Phaser.GameObjects.GameObject) => {
        const id = object.getData('nodeId') as string | undefined;
        if (!id) return;
        const state = store.getState();
        // The press has already been taken by the stroke. Selecting here as
        // well would move the inspector off the map being painted, and on touch
        // would re-arm the two-step rule against whatever was grazed.
        if (state.paintingId) return;
        this.selectionAtPress = state.selectedIds;
        this.additivePress = this.isAdditive(pointer);

        // Additive: the press adds this object to the selection or takes it out
        // again, and never starts a move. Separating the two is what makes
        // building a selection on a phone possible at all — a press that both
        // extended the selection and began dragging it would move everything
        // already picked every time another object was added.
        if (this.additivePress) {
          state.toggleSelect(id);
          return;
        }

        // Pressing something already selected leaves the selection alone, so
        // the press can go on to move it — that is what makes a multi-object
        // drag possible, and it is the same rule that lets a press inside a
        // selected group move the group. Selecting one of a group's children
        // takes a press with the group not selected, or the scene tree.
        if (state.selectedIds.length > 1 && state.selectedIds.includes(id)) return;
        if (this.proxyTargetFor(id)) return;
        store.getState().select(id);
      },
    );

    // A press that hits nothing clears the selection and starts a camera pan.
    this.input.on(
      Phaser.Input.Events.POINTER_DOWN,
      (pointer: Phaser.Input.Pointer, currentlyOver: Phaser.GameObjects.GameObject[]) => {
        // Paint mode owns the canvas: while it is on, a press lays a tile and
        // does nothing else. It is handled here rather than in GAMEOBJECT_DOWN
        // because a press outside the map still has to end the stroke's
        // transaction cleanly, and because a cell can be reached over empty
        // canvas on the way back into the map.
        if (this.beginPaint(pointer)) return;
        if (currentlyOver.length > 0) return;
        this.selectionAtPress = [];
        this.additivePress = false;
        store.getState().select(null);
        this.isPanning = true;
      },
    );

    this.input.on(Phaser.Input.Events.POINTER_UP, () => {
      this.isPanning = false;
      this.pinchDistance = 0;
      this.finishPaint();
      // Not just DRAG_END: if Phaser never emits one, an open transaction would
      // silently swallow every later edit's undo entry.
      this.finishDrag();
    });

    this.input.on(Phaser.Input.Events.POINTER_MOVE, (pointer: Phaser.Input.Pointer) => {
      if (this.painting) {
        if (pointer.isDown) this.paintAt(pointer);
        return;
      }
      if (!this.isPanning || !pointer.isDown || this.pinchDistance > 0) return;
      const camera = this.cameras.main;
      camera.scrollX -= (pointer.x - pointer.prevPosition.x) / camera.zoom;
      camera.scrollY -= (pointer.y - pointer.prevPosition.y) / camera.zoom;
      this.cameraTouched = true;
    });

    this.input.on(
      Phaser.Input.Events.POINTER_WHEEL,
      (pointer: Phaser.Input.Pointer, _over: unknown, _dx: number, dy: number) => {
        this.zoomBy(dy > 0 ? 0.9 : 1.1, pointer.x, pointer.y);
      },
    );

    // Phaser's own drag system handles the pointer bookkeeping and the 8px
    // threshold; the positions it reports are ignored in favour of the pointer's
    // world coordinates, which are the same for every node the gesture moves.
    this.input.on(
      Phaser.Input.Events.DRAG_START,
      (pointer: Phaser.Input.Pointer, object: Phaser.GameObjects.GameObject) => {
        // Nothing on the canvas is draggable while a map is being painted. The
        // press has already gone to the stroke, and the handles are hidden, so
        // this is the `additivePress` refusal below by a different route: a
        // gesture that meant one thing must not also mean another.
        if (store.getState().paintingId) {
          this.dragRejected = true;
          return;
        }

        // The handle first, and before the touch rule below: it carries no
        // nodeId, so that rule would compare null against the selection, decide
        // they differ and reject every scale drag made with a finger.
        if (object.getData('handle') === 'scale') {
          this.beginScale(pointer);
          return;
        }

        // The rotate knob is here for exactly the same reasons, and it only
        // exists while one object is selected, so the two-step rule has already
        // been satisfied by the time a finger can reach it.
        if (object.getData('handle') === 'rotate') {
          this.beginRotate(pointer);
          return;
        }

        // And a guide, for the first of those two reasons: it carries no
        // nodeId, so the touch rule below would compare null against the
        // selection, find they differ and reject every guide drag made with a
        // finger. It is exempt on its own merits as well — the two-step rule
        // exists because a fingertip lands on whichever *object* it grazed, and
        // a guide is chrome the user aimed at deliberately.
        if (object.getData('handle') === 'guide') {
          const id = object.getData('guideId') as string | undefined;
          const axis = object.getData('guideAxis') as 'x' | 'y' | undefined;
          if (!id || !axis) return;
          this.draggingGuide = { id, axis };
          this.dragRejected = false;
          store.getState().beginTransaction();
          return;
        }

        // An additive press is a selection change and nothing else; letting
        // Phaser turn it into a drag would move the object you were only trying
        // to add to the selection.
        if (this.additivePress) {
          this.dragRejected = true;
          return;
        }

        const pressed = (object.getData('nodeId') as string | undefined) ?? null;
        // A press inside a selected group moves the group, not the child.
        const id = this.proxyTargetFor(pressed) ?? pressed;

        // Touch is a two-step interaction: the first press only selects, and
        // only an already-selected object can then be dragged. A fingertip
        // covers far more than a cursor, so honouring the first touch as a drag
        // moved whichever object it happened to graze. A mouse is precise
        // enough that press-and-drag in one gesture is still the right feel.
        if (pointer.wasTouch && (!id || !this.selectionAtPress.includes(id))) {
          this.dragRejected = true;
          return;
        }

        const state = store.getState();
        const children = activeScene(state.project).children;
        const selected = selectionRoots(children, state.selectedIds);
        // Pressing one of several selected objects moves all of them; pressing
        // anything else moves only what was pressed, which is also what makes a
        // mouse press-and-drag on an unselected object still work.
        const movesSelection = id !== null && selected.length > 1 && selected.includes(id);
        const picked = movesSelection ? selected : id ? [id] : [];
        // A following emitter whose target is in the same drag is carried by it —
        // it is drawn at the target plus its own offset — so moving it as well
        // would move the trail twice. Every node here takes one displacement, so
        // this is `compensateFollowers` for equal deltas, answered by leaving it
        // out rather than by subtracting.
        const scene = activeScene(state.project);
        const ids = picked.filter((nodeId) => {
          const node = scene.children.find((child) => child.id === nodeId);
          const target = node ? particleFollowOf(node, scene, true) : null;
          return target === null || !picked.includes(target.id);
        });

        const nodes = ids.flatMap((nodeId) => {
          const node = findNode(children, nodeId);
          return node
            ? [{ id: nodeId, startX: node.transform.x, startY: node.transform.y }]
            : [];
        });
        if (nodes.length === 0) {
          this.dragRejected = true;
          return;
        }

        this.dragRejected = false;
        this.dragging = {
          nodes,
          pointerX: pointer.worldX,
          pointerY: pointer.worldY,
          startBounds: this.boundsOfSet(nodes.map((item) => item.id)),
          // Everything picked, carried trails included: a trail riding along
          // with the drag is not a line anything should snap to.
          targets: this.snapTargetsFor(picked, state.project),
          snappedX: false,
          snappedY: false,
        };
        // One undo entry per drag, not one per pointer-move.
        store.getState().beginTransaction();
      },
    );

    this.input.on(
      Phaser.Input.Events.DRAG,
      (pointer: Phaser.Input.Pointer, object: Phaser.GameObjects.GameObject) => {
        if (object.getData('handle') === 'scale') {
          // The scale is a function of where the pointer is relative to the
          // object, so this gesture reads the pointer directly.
          this.applyScale(pointer);
          return;
        }

        if (object.getData('handle') === 'rotate') {
          this.applyRotate(pointer);
          return;
        }

        // A guide follows the pointer on its own axis and ignores the other.
        // It does not snap: a guide is the thing objects snap *to*, so pulling
        // it onto an object's edge would only say that edge twice, and the
        // interesting case — a guide on a round number — is the grid's job and
        // the inspector's.
        const guide = this.draggingGuide;
        if (guide) {
          const line = object as Phaser.GameObjects.Rectangle;
          const position = guide.axis === 'x' ? pointer.worldX : pointer.worldY;
          line[guide.axis] = position;
          store.getState().moveGuide(guide.id, position);
          return;
        }

        const drag = this.dragging;
        if (this.dragRejected || !drag) return;

        // Every node in the set moves by the same pointer displacement, each
        // measured in the space its own position lives in, so objects sitting
        // in differently transformed groups still travel together. The
        // transaction DRAG_START opened covers all of it.
        //
        // Exact floats while the finger is down; finishDrag rounds once at the
        // end. Rounding per-move would step in whole world units, which is
        // visible as stutter when the camera is zoomed in.
        // The correction is worked out once, in world space, on the box the
        // whole set occupies — then folded into the pointer position every node
        // is measured against, so one snap moves the set as one piece. Snapping
        // per node would pull each of them onto a different line and tear the
        // selection apart.
        const target = this.snappedPointer(drag, pointer);

        for (const item of drag.nodes) {
          const moving = this.displayObjects.get(item.id);
          if (!moving) continue;
          const from = this.toParentSpace(moving, { x: drag.pointerX, y: drag.pointerY });
          const to = this.toParentSpace(moving, target);
          store.getState().updateTransform(item.id, {
            x: item.startX + to.x - from.x,
            y: item.startY + to.y - from.y,
          });
        }
      },
    );

    // Every way a gesture can end routes here, because on a real device several
    // of them fire and some of them don't: DRAG_END, a normal pointer up, a
    // pointer released off-canvas, or the browser cancelling the touch outright
    // when it decides the gesture was a scroll.
    const endGesture = () => {
      this.isPanning = false;
      this.pinchDistance = 0;
      // A stroke ends on every one of these for the reason a drag does: a
      // browser that reclaims the gesture fires only `pointercancel`, and a
      // transaction left open swallows every later edit's undo step.
      this.finishPaint();
      this.finishDrag();
    };

    this.input.on(Phaser.Input.Events.DRAG_END, endGesture);
    this.input.on(Phaser.Input.Events.POINTER_UP_OUTSIDE, endGesture);
    this.game.canvas.addEventListener('pointercancel', endGesture);
    this.game.canvas.addEventListener('touchcancel', endGesture);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.game.canvas?.removeEventListener('pointercancel', endGesture);
      this.game.canvas?.removeEventListener('touchcancel', endGesture);
    });
  }

  /**
   * Closes an open drag, whatever ended it, and snaps the final position to
   * whole pixels.
   *
   * Idempotent on purpose: on a real device more than one of DRAG_END,
   * POINTER_UP, POINTER_UP_OUTSIDE and pointercancel can fire for the same
   * gesture, and sometimes only one of them does. Calling this from all of them
   * is what makes a drag end reliably rather than depending on which events the
   * browser chose to send.
   */
  private finishDrag(): void {
    this.dragRejected = false;
    this.guides = [];
    this.spacings = [];
    this.angleMarks = [];
    this.angleLabel = null;
    this.heldGuides.clear();

    // A guide gesture ends here with the rest of them, and for the same reason:
    // several of the end events fire on a real device and sometimes only one
    // does, and a transaction left open swallows every later edit's undo step.
    if (this.draggingGuide) {
      const { id, axis } = this.draggingGuide;
      const store = useEditorStore.getState();
      const scene = activeScene(store.project);
      const guide = guidesOf(scene).find((candidate) => candidate.id === id);
      // Nulled before the store writes, for the reason `draggingId` had to be:
      // `endTransaction` publishes a change, and the sync it triggers is what
      // settles the guide on its final position. Still standing, that sync is
      // skipped and the guide sits stale until something unrelated redraws it.
      this.draggingGuide = null;
      if (guide) {
        // Released outside the scene, it is thrown away — the convention every
        // editor with rulers uses, and the one deletion gesture that needs no
        // control on a 390px screen. Inside the same transaction, so dragging a
        // guide off is one undo step and not two.
        const limit = axis === 'x' ? scene.width : scene.height;
        if (guide.position < 0 || guide.position > limit) store.removeGuide(id);
        else store.moveGuide(id, Math.round(guide.position));
      }
      store.endTransaction();
    }

    // A scale gesture ends through exactly the same paths as a move, for the
    // same reason: on a real device several of them fire and some of them
    // don't, and a transaction left open swallows every later edit's undo step.
    if (this.scaling) {
      const { id } = this.scaling;
      this.scaling = null;
      const store = useEditorStore.getState();
      const node = findNode(activeScene(store.project).children, id);
      if (node) {
        // Settle on a readable number, the way a move settles on whole pixels.
        // Inside the transaction, so it is part of the same undo step and not a
        // second one the user never asked for.
        store.updateTransform(id, {
          scaleX: roundScale(node.transform.scaleX),
          scaleY: roundScale(node.transform.scaleY),
        });
      }
      store.endTransaction();
    }

    // And a rotate gesture, on the same footing.
    if (this.rotating) {
      const { id } = this.rotating;
      // Nulled before the store write, for the reason `draggingId` had to be:
      // `endTransaction` publishes a change, and gesture state still standing
      // when that sync runs is how an edit ends up looking like it only applies
      // once you press something else.
      this.rotating = null;
      const store = useEditorStore.getState();
      const node = findNode(activeScene(store.project).children, id);
      if (node) store.updateTransform(id, { rotation: roundRotation(node.transform.rotation) });
      store.endTransaction();
    }

    const drag = this.dragging;
    if (!drag) return;
    this.dragging = null;

    const store = useEditorStore;
    for (const item of drag.nodes) {
      const node = findNode(activeScene(store.getState().project).children, item.id);
      if (!node) continue;
      // Whole pixels, except on an axis a snap is holding: rounding there
      // would undo by up to half a pixel the alignment the snap had just made,
      // which is exactly the thing the gesture was for. A snapped axis settles
      // on three decimals instead — finer than the eye at any zoom, and enough
      // to keep 479.99999999999994 out of the inspector.
      store.getState().updateTransform(item.id, {
        x: drag.snappedX ? roundPosition(node.transform.x) : Math.round(node.transform.x),
        y: drag.snappedY ? roundPosition(node.transform.y) : Math.round(node.transform.y),
      });
    }
    store.getState().endTransaction();
  }

  // ---------------------------------------------------------------------------
  // Snapping
  // ---------------------------------------------------------------------------

  /** The box a set of nodes occupies together, as last drawn. */
  private boundsOfSet(ids: readonly string[]): Rect | undefined {
    const boxes = ids.flatMap((id) => {
      const object = this.displayObjects.get(id);
      if (!object) return [];
      const bounds = this.worldBoundsOf(object);
      return [{ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }];
    });
    return unionRect(boxes);
  }

  /**
   * Everything the moving set may snap to: every other drawn object, plus the
   * scene rectangle itself.
   *
   * Three kinds of node are deliberately left out. The moving nodes and
   * anything inside them travel with the gesture, so they are not lines to
   * catch on. An *ancestor* of a moving node is excluded for a subtler reason:
   * a container's box is the union of its children, so dragging a child changes
   * the very box it would be snapping to — the target would chase the gesture.
   * And a hidden object is not on screen, so a guide leading to it would point
   * at nothing.
   *
   * The scene rectangle is in for the case with no other objects at all:
   * centring the first object of a new project is the most common alignment
   * there is, and it has nothing else to line up against.
   *
   * A prefab's contents drop out on their own: their display keys name no
   * document node, so `findNode` returns nothing for them. That is the right
   * answer rather than a lucky one — an instance snaps as one object, because
   * one object is what it is.
   */
  private snapTargetsFor(moving: readonly string[], project: Project): Rect[] {
    const roots = activeScene(project).children;
    const movingNodes = moving.flatMap((id) => findNode(roots, id) ?? []);

    const targets: Rect[] = [];
    for (const [id, object] of this.displayObjects) {
      if (!object.visible) continue;
      const node = findNode(roots, id);
      if (!node) continue;
      const related = movingNodes.some(
        (movingNode) => containsNode(movingNode, id) || containsNode(node, movingNode.id),
      );
      if (related) continue;
      const bounds = this.worldBoundsOf(object);
      targets.push({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
    }

    const scene = activeScene(project);
    targets.push({ x: 0, y: 0, width: scene.width, height: scene.height });
    return targets;
  }

  /**
   * Where the pointer should be treated as being, once the snap has had its
   * say — the raw position when snapping is off or nothing is in range.
   *
   * Returning a pointer position rather than a corrected object position is
   * what lets the per-node loop stay exactly as it was: every node already
   * converts this one world point into its own parent space, so a group inside
   * a rotated container snaps correctly with no extra maths.
   */
  private snappedPointer(
    drag: NonNullable<EditorScene['dragging']>,
    pointer: Phaser.Input.Pointer,
  ): { x: number; y: number } {
    const raw = { x: pointer.worldX, y: pointer.worldY };
    drag.snappedX = false;
    drag.snappedY = false;
    this.guides = [];
    this.spacings = [];
    this.heldGuides.clear();

    const start = drag.startBounds;
    const state = useEditorStore.getState();
    const { snapEnabled, gridEnabled, gridSize, guidesVisible } = state;
    if (!start || (!snapEnabled && !gridEnabled)) return raw;

    const moved: Rect = {
      ...start,
      x: start.x + raw.x - drag.pointerX,
      y: start.y + raw.y - drag.pointerY,
    };
    // Every toggle is expressed by withholding what it feeds the geometry
    // rather than by a flag it has to interpret: no targets is no object
    // snapping, no pitch is no grid, no lines is no guides. Guides ride on the
    // magnet rather than a switch of their own — it already means "agree with
    // something specific" — and are withheld when they are hidden too, by the
    // rule that keeps hidden objects out of the targets: a snap onto a line
    // that is not on screen is the editor moving things for a reason the user
    // cannot see.
    const result = snapMove(
      moved,
      snapEnabled ? drag.targets : [],
      SNAP_THRESHOLD / this.cameras.main.zoom,
      {
        grid: gridEnabled ? gridSize : 0,
        guides: snapEnabled && guidesVisible ? this.guideLinesFor(state.project) : undefined,
      },
    );

    drag.snappedX = result.dx !== 0;
    drag.snappedY = result.dy !== 0;
    this.guides = result.guides;
    this.spacings = result.spacings;
    // Positions come back rather than ids — `snapping.ts` knows nothing about
    // the document — so the guides holding the drag are matched back here.
    for (const guide of guidesOf(activeScene(state.project))) {
      if (result.guideLines[guide.axis].includes(guide.position)) {
        this.heldGuides.add(guide.id);
      }
    }
    return { x: raw.x + result.dx, y: raw.y + result.dy };
  }

  /**
   * Redraws the guides for the current frame.
   *
   * Cleared and rebuilt every frame rather than diffed: there are at most a
   * handful of them, they change on every pointer move, and a Graphics object
   * makes one draw call for all of them however many there are. The line width
   * is divided by the camera zoom for the same reason the selection outline's
   * is — a guide is a screen-space annotation, not something in the scene.
   */
  private drawGuides(): void {
    this.guideGraphics.clear();
    if (this.guides.length === 0) return;

    this.guideGraphics.lineStyle(GUIDE_WIDTH / this.cameras.main.zoom, GUIDE_COLOR, 1);
    for (const guide of this.guides) {
      if (guide.axis === 'x') {
        this.guideGraphics.lineBetween(guide.position, guide.from, guide.position, guide.to);
      } else {
        this.guideGraphics.lineBetween(guide.from, guide.position, guide.to, guide.position);
      }
    }
  }

  /**
   * Draws the equal gaps the current snap is claiming, as capped bars with the
   * distance on them.
   *
   * The bar and its caps go on the guide layer, in the guide colour: it is the
   * same feedback about the same gesture, and a second palette would only ask
   * the user to learn which magenta means what. What separates the two is the
   * shape — a guide runs *through* objects, a bar runs *between* them and stops
   * at a cap on each side.
   *
   * The number matters more than it looks. Two gaps a few pixels apart are
   * indistinguishable at a glance, so a pair of bare bars is a claim the user
   * has to take on trust; "24" twice is a claim they can check.
   */
  private drawSpacings(): void {
    if (this.spacings.length > 0) {
      const { zoom } = this.cameras.main;
      const cap = SPACING_CAP / zoom;
      this.guideGraphics.lineStyle(GUIDE_WIDTH / zoom, GUIDE_COLOR, 1);

      for (const spacing of this.spacings) {
        // Too small to draw as a gap: the caps alone would overlap, and two
        // objects that close read as touching rather than as spaced.
        if (spacing.distance * zoom < MIN_SPACING) continue;
        const middle = (spacing.from + spacing.to) / 2;

        if (spacing.axis === 'x') {
          this.guideGraphics.lineBetween(spacing.from, spacing.cross, spacing.to, spacing.cross);
          this.guideGraphics.lineBetween(spacing.from, spacing.cross - cap, spacing.from, spacing.cross + cap);
          this.guideGraphics.lineBetween(spacing.to, spacing.cross - cap, spacing.to, spacing.cross + cap);
        } else {
          this.guideGraphics.lineBetween(spacing.cross, spacing.from, spacing.cross, spacing.to);
          this.guideGraphics.lineBetween(spacing.cross - cap, spacing.from, spacing.cross + cap, spacing.from);
          this.guideGraphics.lineBetween(spacing.cross - cap, spacing.to, spacing.cross + cap, spacing.to);
        }

        const label = this.labelAt(this.usedLabels);
        this.usedLabels += 1;
        label
          .setVisible(true)
          .setText(String(Math.round(spacing.distance)))
          .setScale(1 / zoom)
          .setPosition(
            spacing.axis === 'x' ? middle : spacing.cross,
            spacing.axis === 'x' ? spacing.cross : middle,
          );
      }
    }

  }

  /**
   * The oriented ticks for a rotation agreement: one through the turned
   * object's pivot and one through each object it caught on.
   *
   * On the guide layer and in the guide colour, because it is the same feedback
   * about the same kind of gesture and a second magenta would only ask the user
   * to learn which is which. What the tick cannot do is carry the claim: two
   * objects at 37° share a *direction*, which has no position, so the segment
   * is drawn somewhere chosen rather than on a locus both objects genuinely sit
   * on. That is what the readout below is for, and it is why the tick is never
   * drawn without it.
   */
  private drawAngleMarks(): void {
    if (this.angleMarks.length === 0) return;
    const { zoom } = this.cameras.main;
    const half = ANGLE_MARK_LENGTH / zoom / 2;
    this.guideGraphics.lineStyle(GUIDE_WIDTH / zoom, GUIDE_COLOR, 1);

    for (const mark of this.angleMarks) {
      const radians = Phaser.Math.DegToRad(mark.angle);
      const dx = Math.cos(radians) * half;
      const dy = Math.sin(radians) * half;
      this.guideGraphics.lineBetween(mark.x - dx, mark.y - dy, mark.x + dx, mark.y + dy);
    }
  }

  /**
   * The degree readout for a rotation snap — the half of the feedback that is
   * checkable.
   *
   * Two tilts three degrees apart are indistinguishable at a glance, exactly as
   * two gaps a few pixels apart are, so the number does here what the spacing
   * bars' labels do there: it turns a claim the user has to take on trust into
   * one they can read. For a step snap it is the whole of the feedback, since
   * there is no protractor on the canvas for the angle to visibly land on.
   */
  private drawAngleLabel(): void {
    const readout = this.angleLabel;
    if (!readout) return;
    const { zoom } = this.cameras.main;
    this.labelAt(this.usedLabels)
      .setVisible(true)
      .setText(readout.text)
      .setScale(1 / zoom)
      .setPosition(readout.x, readout.y);
    this.usedLabels += 1;
  }

  /**
   * The nth pooled overlay label, created on first use.
   *
   * Pooled, so the labels a busier frame created are parked rather than
   * destroyed — a gesture creates and drops these several times a second.
   */
  private labelAt(index: number): Phaser.GameObjects.Text {
    let label = this.overlayLabels[index];
    if (!label) {
      label = this.add
        .text(0, 0, '', {
          fontFamily: 'system-ui, sans-serif',
          fontSize: '11px',
          color: '#ffffff',
          // A filled chip rather than bare text: the label sits on top of
          // whatever the user is dragging over, and white on an arbitrary
          // background is only legible by luck.
          backgroundColor: '#ff3ea5',
          padding: { x: 3, y: 1 },
        })
        .setOrigin(0.5)
        .setDepth(999)
        .setVisible(false);
      this.overlayLabels[index] = label;
    }
    return label;
  }

  /**
   * Redraws the grid when anything it depends on has changed.
   *
   * Anchored at the scene origin and clipped to the scene rectangle, rather
   * than filling the viewport: the grid is a property of the scene being built,
   * and one that carried on past the frame would say the space outside it is
   * somewhere objects belong.
   *
   * Lines are one screen pixel at any zoom, for the reason every other overlay
   * here is — but unlike the others the grid can be asked to draw hundreds of
   * them, so below a few pixels a square it draws none at all.
   */
  private drawGrid(): void {
    const { gridEnabled, gridSize } = useEditorStore.getState();
    const scene = activeScene(useEditorStore.getState().project);
    const { zoom } = this.cameras.main;
    const visible = gridEnabled && gridSize * zoom >= MIN_GRID_PIXELS;
    const signature = visible
      ? `${gridSize}:${zoom}:${scene.width}:${scene.height}`
      : '';
    if (signature === this.gridSignature) return;
    this.gridSignature = signature;

    this.gridGraphics.clear();
    if (!visible) return;

    this.gridGraphics.lineStyle(1 / zoom, GRID_COLOR, GRID_ALPHA);
    for (let x = gridSize; x < scene.width; x += gridSize) {
      this.gridGraphics.lineBetween(x, 0, x, scene.height);
    }
    for (let y = gridSize; y < scene.height; y += gridSize) {
      this.gridGraphics.lineBetween(0, y, scene.width, y);
    }
  }

  /**
   * Draws the user's guides, and keeps each one grabbable.
   *
   * Every frame rather than on a store change, because the two things that
   * decide a guide's size on screen — its two-pixel thickness and its grab band
   * — are both functions of the camera zoom, and a pinch is not a store change.
   * Re-applying the hit area each time is the same trap the scale handle
   * documents: `setSize` does not carry the hit area with it, so a guide whose
   * band was set at one zoom is grabbable in the wrong place at the next.
   *
   * Depth 998: above the objects and the grid, because a guide hidden behind a
   * rectangle is neither visible nor grabbable; below the snap guides, the
   * selection outline and the handles at 999+, which describe the gesture
   * actually in progress and must never be covered by the furniture.
   */
  private syncPlacedGuides(): void {
    const { project, guidesVisible } = useEditorStore.getState();
    const scene = activeScene(project);
    const guides = guidesVisible ? guidesOf(scene) : [];
    const { zoom } = this.cameras.main;
    const thickness = PLACED_GUIDE_WIDTH / zoom;
    const band = PLACED_GUIDE_TOUCH / zoom;

    guides.forEach((guide, index) => {
      let line = this.placedGuides[index];
      if (!line) {
        line = this.add.rectangle(0, 0, 1, 1, PLACED_GUIDE_COLOR).setDepth(998);
        line.setData('handle', 'guide');
        this.placedGuides.push(line);
      }

      // The guide under the finger keeps the position the gesture gave it; the
      // store catches up on release.
      const dragging = this.draggingGuide?.id === guide.id;
      const position = dragging ? line[guide.axis] : guide.position;

      const width = guide.axis === 'x' ? thickness : scene.width;
      const height = guide.axis === 'x' ? scene.height : thickness;
      line.setSize(width, height);
      line.setPosition(
        guide.axis === 'x' ? position : scene.width / 2,
        guide.axis === 'x' ? scene.height / 2 : position,
      );
      line.setVisible(true);
      line.setData('guideId', guide.id);
      line.setData('guideAxis', guide.axis);

      // A guide holding the current drag turns the snap magenta. Not a second
      // line drawn beside it — that would say the same thing twice, which is
      // why the grid draws nothing — but the line itself answering *which*
      // guide caught, the question a uniform grid never raises.
      const held = this.heldGuides.has(guide.id);
      line.setFillStyle(held ? GUIDE_COLOR : PLACED_GUIDE_COLOR);

      // The band is the touch target, not the line: two pixels is unhittable
      // with a thumb. Measured from the local top-left, like every hit area
      // here, so it has to be re-offset as well as resized.
      const hitWidth = guide.axis === 'x' ? band : width;
      const hitHeight = guide.axis === 'x' ? height : band;
      const rectangle = new Phaser.Geom.Rectangle(
        (width - hitWidth) / 2,
        (height - hitHeight) / 2,
        hitWidth,
        hitHeight,
      );
      if (line.input) {
        (line.input.hitArea as Phaser.Geom.Rectangle).setTo(
          rectangle.x,
          rectangle.y,
          rectangle.width,
          rectangle.height,
        );
        line.setInteractive();
      } else {
        line.setInteractive(rectangle, Phaser.Geom.Rectangle.Contains);
      }
      this.input.setDraggable(line);
    });

    // Unused entries are hidden *and* disabled. `setVisible(false)` alone does
    // not stop Phaser hit-testing an object, so a switched-off guide would go
    // on stealing presses from the objects under it with nothing on screen to
    // explain why.
    for (let index = guides.length; index < this.placedGuides.length; index += 1) {
      this.placedGuides[index].setVisible(false).disableInteractive();
    }
  }

  /** The guides' positions per axis, as `snapMove` wants them. */
  private guideLinesFor(project: Project): { x: number[]; y: number[] } {
    const lines: { x: number[]; y: number[] } = { x: [], y: [] };
    for (const guide of guidesOf(activeScene(project))) {
      // The one being dragged is not a line to snap to: it would catch on
      // itself and never move.
      if (this.draggingGuide?.id === guide.id) continue;
      lines[guide.axis].push(guide.position);
    }
    return lines;
  }

  /**
   * Whether this press adds to the selection instead of replacing it.
   *
   * Shift, Ctrl or Cmd where there is a keyboard, and the scene tree's own
   * toggle everywhere — a phone has no modifier key, and multi-select that only
   * worked on a desktop would not be multi-select in this editor.
   */
  private isAdditive(pointer: Phaser.Input.Pointer): boolean {
    if (useEditorStore.getState().multiSelect) return true;
    const event = pointer.event as MouseEvent | TouchEvent | undefined;
    if (!event || !('shiftKey' in event)) return false;
    return event.shiftKey || event.ctrlKey || event.metaKey;
  }

  // ---------------------------------------------------------------------------
  // Corner scaling
  // ---------------------------------------------------------------------------

  /**
   * Records what the gesture will be resolved against: the object's unscaled
   * size, the scale it started at, and how far the pointer was from the corner
   * when it grabbed it.
   *
   * The grab offset is what stops the object jumping the instant you touch the
   * handle — a fingertip lands somewhere in a 44px target, not on the corner.
   */
  private beginScale(pointer: Phaser.Input.Pointer): void {
    const store = useEditorStore.getState();
    // Single selection only. Scaling several objects at once means scaling them
    // about a shared centre, which is a different gesture from "drag this
    // object's own corner" — the handle is hidden rather than made to mean two
    // things, and the inspector's Scale fields still reach one object.
    const id = store.selectedIds.length === 1 ? primaryId(store) : null;
    const object = id ? this.displayObjects.get(id) : undefined;
    if (!id || !object) return;

    // The bottom-right of the object's own box, in its unscaled local space.
    // For everything but a container that is half its size; a container's box
    // is its children's, which need not be centred on it at all.
    const rect = this.localRectOf(object);
    const cornerX = rect.right;
    const cornerY = rect.bottom;
    // A corner on the origin gives the gesture nothing to scale against —
    // every pointer position would divide by zero.
    if (Math.abs(cornerX) < 1e-6 || Math.abs(cornerY) < 1e-6) return;

    // Everything is resolved in the object's *parent* space, which for a
    // top-level object is world space and for a nested one is the container's.
    // That is the space its own x/y/rotation/scale are expressed in, so the
    // maths below is the same at every depth.
    const corner = this.toParentSpace(object, this.cornerOf(object));
    const grab = this.toParentSpace(object, { x: pointer.worldX, y: pointer.worldY });
    this.scaling = {
      id,
      halfWidth: cornerX,
      halfHeight: cornerY,
      scaleX: object.scaleX,
      scaleY: object.scaleY,
      grabOffsetX: corner.x - grab.x,
      grabOffsetY: corner.y - grab.y,
    };
    // One undo entry for the whole gesture, exactly as a move drag does.
    store.beginTransaction();
  }

  /**
   * Turns the pointer's position into a scale.
   *
   * The maths is done in the object's own unrotated frame, so a rotated object
   * scales along its own axes rather than the screen's — dragging the corner of
   * a tilted object outward makes it bigger, not sheared.
   */
  private applyScale(pointer: Phaser.Input.Pointer): void {
    const gesture = this.scaling;
    const object = gesture ? this.displayObjects.get(gesture.id) : undefined;
    if (!gesture || !object) return;

    const point = this.toParentSpace(object, { x: pointer.worldX, y: pointer.worldY });
    const angle = -object.rotation;
    const dx = point.x + gesture.grabOffsetX - object.x;
    const dy = point.y + gesture.grabOffsetY - object.y;
    const localX = dx * Math.cos(angle) - dy * Math.sin(angle);
    const localY = dx * Math.sin(angle) + dy * Math.cos(angle);

    const store = useEditorStore.getState();
    let scaleX: number;
    let scaleY: number;

    if (store.lockAspect) {
      // Project the pointer onto the diagonal the corner started on. Taking one
      // axis and copying it to the other would make the object lurch whenever
      // the drag was more vertical than horizontal; a projection lets the
      // corner track the pointer as closely as one number can.
      const cornerX = gesture.halfWidth * gesture.scaleX;
      const cornerY = gesture.halfHeight * gesture.scaleY;
      const lengthSquared = cornerX * cornerX + cornerY * cornerY;
      if (lengthSquared === 0) return;
      const factor = (localX * cornerX + localY * cornerY) / lengthSquared;
      scaleX = gesture.scaleX * factor;
      scaleY = gesture.scaleY * factor;
    } else {
      scaleX = localX / gesture.halfWidth;
      scaleY = localY / gesture.halfHeight;
    }

    // Clamped rather than allowed through zero into a mirrored object: a flip
    // is a separate idea, and a scale that passes through 0 leaves the handle
    // stuck at the object's centre with no way back.
    store.updateTransform(gesture.id, {
      scaleX: Math.max(MIN_SCALE, scaleX),
      scaleY: Math.max(MIN_SCALE, scaleY),
    });
  }

  /**
   * The object's own bottom-right corner in world space, rotation, scale and
   * every enclosing container included — the world matrix does all of it.
   */
  /**
   * Opens a rotate gesture, capturing everything it will be resolved against.
   *
   * Single selection only, exactly as scaling is, and the reason is stronger
   * here: turning a *set* about a shared centre moves every member's position
   * as well as its angle — each one orbits the pivot — which is a different
   * action against the store, not this gesture with a longer list. So the knob
   * is hidden for a set rather than made to mean two things.
   */
  private beginRotate(pointer: Phaser.Input.Pointer): void {
    const store = useEditorStore.getState();
    const id = store.selectedIds.length === 1 ? primaryId(store) : null;
    const object = id ? this.displayObjects.get(id) : undefined;
    const children = activeScene(store.project).children;
    const node = id ? findNode(children, id) : undefined;
    // Every bail is before `beginTransaction`: it snapshots the document
    // whether or not an edit follows, and one left open swallows the undo step
    // of every edit after it.
    if (!id || !object || !node) return;

    const grab = this.toParentSpace(object, { x: pointer.worldX, y: pointer.worldY });

    this.rotating = {
      id,
      pivotX: object.x,
      pivotY: object.y,
      // From the document, not from `object.rotation`: Phaser's is radians and
      // is a derived copy, and round-tripping through it is exactly the drift
      // `tidyTransform` exists to clean up.
      startRotation: node.transform.rotation,
      grabAngle: degreesBetween(object.x, object.y, grab.x, grab.y),
      parentRotation: worldTransformOf(children, findParent(children, id)?.id ?? null).rotation,
      targets: this.angleTargetsFor(id, store.project),
    };
    store.beginTransaction();
  }

  /**
   * Turns the object to follow the pointer round its pivot.
   *
   * Both angles are measured in the *parent's* space, so a container's own
   * rotation cancels out of their difference exactly and what comes out is the
   * change in the local angle — which is the number the document stores. That
   * is the parent-space rule the corner-scale code follows, applied to angles,
   * and it is why nothing here composes or inverts a rotation by hand.
   */
  private applyRotate(pointer: Phaser.Input.Pointer): void {
    const gesture = this.rotating;
    const object = gesture ? this.displayObjects.get(gesture.id) : undefined;
    if (!gesture || !object) return;

    const point = this.toParentSpace(object, { x: pointer.worldX, y: pointer.worldY });
    const now = degreesBetween(gesture.pivotX, gesture.pivotY, point.x, point.y);
    // Against the gesture's start, and wrapped: without the wrap, a pointer
    // crossing the half turn would spin the object all the way round the other
    // way.
    const raw = gesture.startRotation + wrapDegrees(now - gesture.grabAngle);

    useEditorStore.getState().updateTransform(gesture.id, {
      rotation: this.snappedRotation(gesture, raw),
    });
  }

  /**
   * The angle the turn should actually land on — the raw one when both toggles
   * are off or nothing is in range.
   *
   * The snap resolves in **world** degrees and the correction is folded back
   * into the local value, so an object inside a tilted group agrees with what
   * is on the screen rather than with its parent's frame.
   */
  private snappedRotation(gesture: NonNullable<EditorScene['rotating']>, raw: number): number {
    this.angleMarks = [];
    this.angleLabel = null;

    const { snapEnabled, gridEnabled, angleStep } = useEditorStore.getState();
    if (!snapEnabled && !gridEnabled) return raw;

    const object = this.displayObjects.get(gesture.id);
    if (!object) return raw;
    const pivot = object.getWorldTransformMatrix().transformPoint(0, 0);

    // Each toggle withholds what it feeds the geometry rather than setting a
    // flag the geometry reads: no targets is no neighbour snap, no step is no
    // step. One code path, and it cannot disagree with the toolbar.
    const result = snapRotation(
      { angle: raw + gesture.parentRotation, x: pivot.x, y: pivot.y },
      snapEnabled ? gesture.targets : [],
      SNAP_ANGLE,
      { step: gridEnabled ? angleStep : 0 },
    );

    // Only while something is holding it. A number that appeared throughout the
    // gesture would be a readout; appearing only when the angle has been caught
    // makes it mean the same thing a guide does.
    if (result.delta !== 0) {
      this.angleMarks = result.marks;
      this.angleLabel = { text: `${Math.round(result.angle)}\u00b0`, x: pivot.x, y: pivot.y };
    }
    return raw + result.delta;
  }

  /**
   * Every other drawn node's world angle and pivot, for a rotate gesture to
   * agree with.
   *
   * The same three exclusions `snapTargetsFor` makes, for the same reasons: a
   * descendant turns with the gesture, an ancestor's own angle composes into
   * the very number being measured, and a hidden object is not on screen for a
   * tick to point at.
   *
   * The scene rectangle is *not* here, though it is a target for a move. It has
   * no tilt of its own to agree with, and offering it as "an object at 0°"
   * would have the magnet quietly do the step's job — upright would then snap
   * with the grid switched off, which is not what either toggle says.
   */
  private angleTargetsFor(moving: string, project: Project): AngleTarget[] {
    const roots = activeScene(project).children;
    const movingNode = findNode(roots, moving);
    if (!movingNode) return [];

    const targets: AngleTarget[] = [];
    for (const [id, object] of this.displayObjects) {
      if (!object.visible) continue;
      const node = findNode(roots, id);
      if (!node) continue;
      if (containsNode(movingNode, id) || containsNode(node, moving)) continue;
      const pivot = object.getWorldTransformMatrix().transformPoint(0, 0);
      // The angle comes from the document through `worldTransformOf` — degrees,
      // composed down the chain — rather than from Phaser's `object.rotation`,
      // which is local radians and would silently mean the wrong thing for
      // anything inside a rotated group.
      targets.push({ angle: worldTransformOf(roots, id).rotation, x: pivot.x, y: pivot.y });
    }
    return targets;
  }

  private cornerOf(object: Renderable): { x: number; y: number } {
    const rect = this.localRectOf(object);
    const point = object.getWorldTransformMatrix().transformPoint(rect.right, rect.bottom);
    return { x: point.x, y: point.y };
  }

  /**
   * The selected group a press on `id` should move instead of `id` itself, or
   * null when the press is its own business.
   */
  private proxyTargetFor(id: string | null): string | null {
    if (!id) return null;
    const state = useEditorStore.getState();
    const children = activeScene(state.project).children;
    for (const selected of state.selectedIds) {
      if (selected === id) continue;
      const node = findNode(children, selected);
      if (node?.type === 'container' && containsNode(node, id)) return selected;
    }
    return null;
  }

  /**
   * A world point in the space the object's own transform is expressed in: the
   * enclosing container's, or world space for a top-level object.
   */
  private toParentSpace(
    object: Renderable,
    point: { x: number; y: number },
  ): { x: number; y: number } {
    const parent = object.parentContainer;
    if (!parent) return point;
    const local = parent.getWorldTransformMatrix().applyInverse(point.x, point.y);
    return { x: local.x, y: local.y };
  }

  update(): void {
    this.updatePinch();
    // Every path that moves the zoom — wheel, pinch, the zoom bar, the keys,
    // Fit, a resize re-fit, a scene switch — is caught here, once, rather than
    // each having to remember to report itself. `publishViewZoom` ignores an
    // unchanged value, so an idle frame costs a comparison.
    publishViewZoom(this.cameras.main.zoom);
    this.updateSelectionOutline();
    // `drawGuides` clears the shared Graphics; everything drawing into it has
    // to come after. The label budget is one per frame across both drawers —
    // scoped to either of them, whichever ran second would hide the other's.
    this.usedLabels = 0;
    this.drawGuides();
    this.drawAngleMarks();
    this.drawSpacings();
    this.drawAngleLabel();
    for (let index = this.usedLabels; index < this.overlayLabels.length; index += 1) {
      this.overlayLabels[index].setVisible(false);
    }
    this.drawGrid();
    this.drawPaintGrid();
    this.syncPlacedGuides();
    this.drawBodies();
    this.drawCamera();
    this.drawTouchZones();
    this.drawTweenGhosts();
    this.drawSpawnPoints();
  }

  /** Two fingers down: zoom by how much the gap between them changed. */
  private updatePinch(): void {
    const [first, second] = [this.input.pointer1, this.input.pointer2];
    if (!first?.isDown || !second?.isDown) {
      this.pinchDistance = 0;
      return;
    }

    this.isPanning = false;
    const distance = Phaser.Math.Distance.Between(first.x, first.y, second.x, second.y);
    if (this.pinchDistance > 0 && distance > 0) {
      const midX = (first.x + second.x) / 2;
      const midY = (first.y + second.y) / 2;
      this.zoomBy(distance / this.pinchDistance, midX, midY);
    }
    this.pinchDistance = distance;
  }

  /**
   * Zooms around a screen point, keeping the world point under it fixed —
   * otherwise pinching drifts the scene away from the user's fingers.
   */
  private zoomBy(factor: number, screenX: number, screenY: number): void {
    this.zoomAbout(this.cameras.main.zoom * factor, screenX, screenY);
  }

  /**
   * The absolute form, so a stop lands on exactly 1 rather than on a product
   * that rounds to 0.9999999 and reads as 100% while drawing at 99.99.
   */
  private zoomAbout(target: number, screenX: number, screenY: number): void {
    const camera = this.cameras.main;
    const next = Phaser.Math.Clamp(target, MIN_ZOOM, MAX_ZOOM);
    if (next === camera.zoom) return;

    const before = camera.getWorldPoint(screenX, screenY);
    camera.setZoom(next);
    const after = camera.getWorldPoint(screenX, screenY);
    camera.scrollX += before.x - after.x;
    camera.scrollY += before.y - after.y;
    this.cameraTouched = true;
  }

  /**
   * One stop along `ZOOM_STEPS`, about the middle of the viewport so what the
   * user was looking at stays in front of them.
   */
  zoomStep(dir: 1 | -1): void {
    this.zoomAboutCentre(nextZoomStep(this.cameras.main.zoom, dir));
  }

  /** 100%: one scene unit is one screen pixel. */
  zoomToActual(): void {
    this.zoomAboutCentre(1);
  }

  private zoomAboutCentre(target: number): void {
    const camera = this.cameras.main;
    if (camera.width === 0 || camera.height === 0) return;
    this.zoomAbout(target, camera.width / 2, camera.height / 2);
  }

  /** Frames the whole scene in the viewport. Also the "reset view" action. */
  zoomToFit(): void {
    const camera = this.cameras.main;
    if (camera.width === 0 || camera.height === 0) return;

    const scene = activeScene(useEditorStore.getState().project);
    const zoom = Phaser.Math.Clamp(
      Math.min(camera.width / scene.width, camera.height / scene.height) * 0.9,
      MIN_ZOOM,
      MAX_ZOOM,
    );
    camera.setZoom(zoom);
    camera.centerOn(scene.width / 2, scene.height / 2);
    // An explicit Fit hands control back to the auto-framing.
    this.cameraTouched = false;
  }

  // ---------------------------------------------------------------------------
  // Store -> display objects
  // ---------------------------------------------------------------------------

  private syncFromStore(state: EditorState): void {
    const scene = activeScene(state.project);
    const switched = this.drawnSceneId !== null && this.drawnSceneId !== scene.id;
    this.drawnSceneId = scene.id;
    this.cameras.main.setBackgroundColor(scene.backgroundColor);

    this.sceneFrame.setPosition(0, 0).setSize(scene.width, scene.height);

    // Before the nodes: a sprite created this pass needs its texture to already
    // exist, or Phaser falls back to its own missing-texture green square.
    this.syncTextures(state.project);
    // Before the nodes for `syncTextures`' reason exactly: a text object
    // created this pass measures itself against whatever the document's font
    // set holds at that moment, and one built a tick too early is laid out in
    // the fallback face.
    this.syncFonts(state.project);
    // And after the textures, because an animation is built from a texture's
    // frames — but still before the nodes, which play what it registers.
    this.syncAnimations(state.project);
    this.previewing = state.previewMotion;
    this.syncing = state.project;

    const seen = new Set<string>();
    // The keys that name an actual document node, which is what
    // `publishMeasuredBounds` may publish and nothing else. Filled by
    // `syncNodes` rather than derived from the key's shape, so the separator
    // that builds a derived key stays a detail of one function.
    this.documentKeys = new Set<string>();
    // Rebuilt by `applyNode`, so a node that loses its tween loses its ghost in
    // the same pass rather than leaving one on the canvas until something else
    // redraws.
    this.tweenGhosts.clear();
    // Read here rather than in `update()`, the `tweenGhosts` pattern: this goes
    // through `rulesOf`, which is far more work than a per-frame draw should be
    // doing, and a spawn point changes only when the document does. Nothing is
    // built from it — the canvas runs no rule — so this is a mark, not a state.
    this.spawnPoints = rulePointsOf(state.project, scene);
    this.syncNodes(scene.children, null, seen, '');

    for (const [id, object] of this.displayObjects) {
      if (seen.has(id)) continue;
      // Destroying a container destroys its children with it, so an object
      // pruned here may already be gone. Phaser's destroy() is a no-op the
      // second time, which is what makes that safe rather than lucky.
      this.destroyDisplayObject(id, object);
    }

    this.applyFollows(scene, gameViewportOf(state.project, scene));
    this.publishMeasuredBounds();

    // After the objects, not before: `zoomToFit` frames the scene rectangle,
    // and this way the frame it settles on is the one the user sees drawn.
    if (switched) this.zoomToFit();
  }

  /**
   * Outlines every object in the scene that carries a physics body.
   *
   * The box is deliberately *not* the selection outline's box. An Arcade body
   * is axis-aligned and nothing in Phaser turns one, so a rotated object's body
   * is always a straight rectangle — but it is the rectangle that *contains*
   * the turned object rather than one of the object's own unrotated size, which
   * is what `bodyBoxOf` answers and what the export's `setSize` now builds.
   * Drawing it any other way would show the user a shape their exported game
   * does not have, which is precisely what this drew before iteration 26: a
   * 300x20 platform stood on end kept a 300x20 horizontal body, on the canvas
   * and in the game alike. Centred on the object's position because every type
   * that can carry a body has a centred origin, which is also how Phaser places
   * the body from `displayOrigin`.
   *
   * A round body is a circle inscribed in the object's measured box, and it is
   * the one outline that is the same under both engines and at every angle —
   * so it is also the first Arcade outline that turns *with* its object rather
   * than growing to hold it. `bodyShapeOf` answers it as its own union member,
   * which is what made this method a compile error until it drew one.
   *
   * A static body gets a cross through it as well as an outline. That is one
   * colour and two extra lines rather than a second palette entry, and it says
   * the one thing about a body that is visible on a canvas nobody is
   * simulating: this one is never going to move.
   *
   * Only `scene.children` is walked, which is the top-level rule again and the
   * reason nothing here has to check for it — `physicsOf` is handed `true`
   * because this loop cannot reach a node for which it would be false.
   *
   * In `update()` rather than at the end of the sync, with `drawGrid`,
   * `syncPlacedGuides` and the selection outline, and for exactly their reason:
   * the stroke is a *screen* width divided by the camera zoom, and a pinch
   * changes the zoom without touching the store. Drawn on the sync alone it
   * would be left at whatever width the last edit happened to see — a hairline
   * after zooming in, which is the one-pixel-line trap arriving by a new route.
   */
  private drawBodies(): void {
    this.bodyGraphics.clear();
    const scene = activeScene(useEditorStore.getState().project);
    // Read once for the whole scene, because the engine is the scene's: a body
    // is drawn the way the world it lives in would simulate it, and there is no
    // per-node answer to look up.
    const { engine } = scenePhysicsOf(scene);
    // One read for the scene, and the same reader the exporter and the touch
    // zones use: a Matter scene drives nothing, so no arrows are drawn for a
    // node whose exported game would not read its keys.
    const driven = new Set(drivenIn(scene).map((child) => child.id));

    const width = BODY_WIDTH / this.cameras.main.zoom;
    let styled = false;

    for (const node of scene.children) {
      const body = physicsOf(node, true);
      // A hidden object is not on screen, so an outline round it would be a
      // mark with nothing under it — the rule that already keeps hidden objects
      // out of the snap targets.
      if (!body || !node.visible) continue;
      const object = this.displayObjects.get(node.id);
      if (!object) continue;

      // The shape the scene's engine actually gives this object, which is the
      // whole of what choosing Matter buys: upright and grown for Arcade,
      // turned for Matter. `bodyShapeOf` is the one builder for it and the
      // exported helpers are its other consumers, so the outline and the game
      // cannot disagree about the shape — the `textStyleOf` rule, on the one
      // thing here nobody can see until the game is in their hand.
      const box = bodyShapeOf(
        engine,
        body.shape,
        object.displayWidth,
        object.displayHeight,
        node.transform.rotation,
      );
      // The same offset `applyNode` drew the object with, read back rather than
      // recomputed, so the outline cannot separate from the box it is around.
      // Added to the *document's* position rather than read off `object.x`,
      // which would be identical today and would quietly start following a
      // tweened object under ▶ — a behaviour change this has no business making.
      const offset = this.drawOffsets.get(node.id) ?? ZERO_OFFSET;
      const cx = node.transform.x + offset.x;
      const cy = node.transform.y + offset.y;

      if (node.enemy && useEditorStore.getState().selectedIds.includes(node.id)) {
        const enemy = enemyOf(node, scene);
        if (enemy) {
          const x = enemy.endX + offset.x;
          const y = enemy.endY + offset.y;
          this.bodyGraphics.lineStyle(width, 0xff9770, 0.9);
          this.bodyGraphics.lineBetween(cx, cy, x, y);
          this.bodyGraphics.strokeCircle(x, y, 4 * width);
          if (enemy.targetId) this.bodyGraphics.strokeCircle(cx, cy, enemy.radius);
          styled = false;
        }
      }

      if (!styled) {
        this.bodyGraphics.lineStyle(width, BODY_COLOR, 1);
        styled = true;
      }

      // How big the driven arrows are drawn, which is the only thing below
      // that needs a size and not a shape.
      let span: number;
      if (box.kind === 'circle') {
        // A round body: the circle inscribed in the object's box, the same at
        // every angle and under either engine — which is why there is no
        // rotation to apply and no engine branch here at all.
        const r = box.radius;
        if (!(r > 0)) continue;
        this.bodyGraphics.strokeCircle(cx, cy, r);
        if (body.kind === 'static') {
          // The box's cross, as two diameters at 45 degrees: one colour and two
          // more lines, the same mark for the same fact on a different shape.
          const d = r * Math.SQRT1_2;
          this.bodyGraphics.lineBetween(cx - d, cy - d, cx + d, cy + d);
          this.bodyGraphics.lineBetween(cx + d, cy - d, cx - d, cy + d);
        }
        span = r * 2;
      } else {
        const w = box.width;
        const h = box.height;
        if (!(w > 0) || !(h > 0)) continue;

        // Four corners rather than a `strokeRect`, because a Matter body's
        // answer is a turned rectangle and `strokeRect` can only draw an
        // upright one. The Arcade branch answers `rotation: 0`, where the sin
        // is 0 and the cos is 1 and this reduces to exactly the box
        // `strokeRect` drew before — which is what lets one path serve both
        // rather than a branch per mark.
        const radians = (box.rotation * Math.PI) / 180;
        const cos = Math.cos(radians);
        const sin = Math.sin(radians);
        // `Vector2` rather than a plain pair because that is what
        // `strokePoints` is typed to take, and the exported `.ts` is not the
        // only thing here compiled under `strict`.
        const at = (dx: number, dy: number) =>
          new Phaser.Math.Vector2(cx + dx * cos - dy * sin, cy + dx * sin + dy * cos);
        const tl = at(-w / 2, -h / 2);
        const tr = at(w / 2, -h / 2);
        const br = at(w / 2, h / 2);
        const bl = at(-w / 2, h / 2);

        this.bodyGraphics.strokePoints([tl, tr, br, bl], true, true);
        if (body.kind === 'static') {
          this.bodyGraphics.lineBetween(tl.x, tl.y, br.x, br.y);
          this.bodyGraphics.lineBetween(tr.x, tr.y, bl.x, bl.y);
        }
        span = Math.min(w, h);
      }
      // A driven object gets a pair of arrows pointing the way its keys push
      // it: one colour and more marks, exactly as a static body is told apart
      // by a cross rather than by a second palette entry. It says the one
      // thing about controls that is visible on a canvas nobody is simulating
      // — which of these the player is holding.
      //
      // Filled, not stroked, which is the emitter marker's rule arriving a
      // second time: a thin line never reaches full strength on screen, so an
      // outlined arrow is both hard to see under a thumb and — because a
      // diagonal is antialiased along its whole length — nearly invisible to a
      // colour assertion. A filled triangle is solid in its middle.
      // Deliberately *not* turned with the box above. A velocity read off the
      // keys pushes an object along the world's axes whichever engine is
      // simulating it, so arrows that followed the object's own angle would say
      // something the exported `update()` does not do.
      if (driven.has(node.id)) {
        const arm = span / 5;
        this.bodyGraphics.fillStyle(BODY_COLOR, 1);
        this.bodyGraphics.fillTriangle(cx - arm * 2, cy, cx - arm, cy - arm, cx - arm, cy + arm);
        this.bodyGraphics.fillTriangle(cx + arm * 2, cy, cx + arm, cy - arm, cx + arm, cy + arm);
      }
    }
  }

  /**
   * Draws the scene camera's opening view.
   *
   * One rectangle, and which rectangle it is comes entirely from
   * `cameraViewOf`. The editor never applies the document's camera to its own,
   * because the editor's camera is the user's view of the scene: applying it
   * would mean the user could not look anywhere else without editing the
   * document, and that panning would rewrite it. Physics' "drawn, never run",
   * one iteration on — `setBackgroundColor` in `syncFromStore` stays the only
   * thing the document has ever written to the editor's camera.
   *
   * Nothing is drawn for a camera still at its default. It would land exactly
   * on `sceneFrame` and say the same thing twice, and the grid already settles
   * that question: it stops drawing when it has nothing left to say, while the
   * geometry carries on regardless.
   *
   * In `update()` with `drawGrid`, `syncPlacedGuides` and `drawBodies`, and for
   * their reason — the stroke is a *screen* width divided by the camera zoom,
   * and a pinch changes the zoom without touching the store. Signature-gated
   * like the grid, because on almost every frame none of it has moved.
   */
  private drawCamera(): void {
    const { project } = useEditorStore.getState();
    const scene = activeScene(project);
    const { zoom } = this.cameras.main;
    // Measured against the game's canvas, which a fixed game size makes
    // something other than this scene's own rectangle — and then the frame is
    // worth drawing even for a camera at its default, because it no longer
    // lands on `sceneFrame`.
    const viewport = gameViewportOf(project, scene);
    const view = cameraViewOf(scene, viewport);
    const fitsScene = viewport.width === scene.width && viewport.height === scene.height;
    const signature = isDefaultCamera(cameraOf(scene)) && fitsScene
      ? ''
      : `${view.x}:${view.y}:${view.width}:${view.height}:${zoom}`;
    if (signature === this.cameraSignature) return;
    this.cameraSignature = signature;

    this.cameraGraphics.clear();
    if (!signature) return;

    this.cameraGraphics.lineStyle(CAMERA_WIDTH / zoom, CAMERA_COLOR, 1);
    this.cameraGraphics.strokeRect(view.x, view.y, view.width, view.height);
  }

  /**
   * Where the exported game will draw its on-screen buttons.
   *
   * Drawn, never pressed — physics' "drawn, never run" and the camera's "drawn,
   * never applied", one feature on. These rings are not interactive and nothing
   * in the editor reads them: a button that moved an object here would move it
   * in the document, which is the whole reason a physics step is not run either.
   *
   * In `update()` with `drawGrid`, `syncPlacedGuides`, `drawBodies` and
   * `drawCamera`, and for their reason — the stroke is a *screen* width divided
   * by the camera zoom, and a pinch changes the zoom without touching the
   * store. Signature-gated like the camera, because on almost every frame none
   * of it has moved.
   *
   * Stroked rather than filled, which is the opposite call from the emitter
   * marker and the control arrows and is right for the opposite reason: those
   * are small marks that have to survive antialiasing, where these are large
   * and sit over the level being built. A filled disc would hide what the
   * player is going to be standing on.
   */
  private drawTouchZones(): void {
    const { project } = useEditorStore.getState();
    const scene = activeScene(project);
    const { zoom } = this.cameras.main;
    // Map screen-space controls into the same world rectangle as drawCamera.
    const viewport = gameViewportOf(project, scene);
    const view = cameraViewOf(scene, viewport);
    const scale = view.width / viewport.width;
    const buttons = touchZonesOf(scene, viewport).map((button) => ({
      ...button,
      x: view.x + button.x * scale,
      y: view.y + button.y * scale,
      radius: button.radius * scale,
    }));
    const signature = buttons.length
      ? `${zoom}:${buttons.map((b) => `${b.key}@${b.x},${b.y}/${b.radius}`).join('|')}`
      : '';
    if (signature === this.touchSignature) return;
    this.touchSignature = signature;

    this.touchGraphics.clear();
    // Parked rather than destroyed, the rotate readout's pool exactly: a scene
    // resize republishes this several times a second while the field is edited.
    for (const label of this.touchLabels) label.setVisible(false);
    if (!signature) return;

    this.touchGraphics.lineStyle(TOUCH_WIDTH / zoom, TOUCH_COLOR, 1);
    buttons.forEach((button, index) => {
      this.touchGraphics.strokeCircle(button.x, button.y, button.radius);

      let label = this.touchLabels[index];
      if (label === undefined) {
        label = this.add
          .text(0, 0, '', { color: '#ff5c33' })
          .setOrigin(0.5)
          .setDepth(997.6);
        this.touchLabels.push(label);
      }
      // In scene units, so the glyph zooms with everything else and needs no
      // per-frame rescale of its own — unlike the handles, which hold a fixed
      // screen size and therefore have to fight the camera every frame.
      label.setFontSize(Math.round(button.radius));
      label.setText(button.label);
      label.setPosition(button.x, button.y);
      label.setVisible(true);
    });
  }

  /**
   * Outlines where each tween ends up, for every tween that is not running.
   *
   * Shown exactly when the motion is not — one condition, `nodeTweens.has(key)`,
   * so there is one notion of "running" rather than two. The emitter marker's
   * rule, one feature over.
   *
   * In `update()` rather than at the end of the sync for `drawBodies`' reason:
   * the stroke and the dash are screen widths divided by the camera zoom, and a
   * pinch changes the zoom without touching the store. Signature-gated like the
   * camera frame and the touch rings, because on almost every frame none of it
   * has moved.
   *
   * Dashed, and stroked rather than filled. The dash is what tells a ghost from
   * the object it is a copy of at a glance — this is the one mark on the canvas
   * that is deliberately the same shape and size as a real object. Filled, it
   * would hide the layout the object is about to travel across, which is the
   * touch rings' argument.
   */
  private drawTweenGhosts(): void {
    const zoom = this.cameras.main.zoom;
    const parts: string[] = [];
    for (const [key, target] of this.tweenGhosts) {
      if (this.nodeTweens.has(key)) continue;
      parts.push(
        `${key}@${target.x},${target.y},${target.rotation},${target.scaleX},${target.scaleY}`,
      );
    }
    const signature = parts.length ? `${zoom}:${parts.join('|')}` : '';
    if (signature === this.ghostSignature) return;
    this.ghostSignature = signature;

    this.ghostGraphics.clear();
    if (!signature) return;

    this.ghostGraphics.lineStyle(TWEEN_WIDTH / zoom, TWEEN_COLOR, 1);
    const dash = TWEEN_DASH / zoom;

    for (const [key, target] of this.tweenGhosts) {
      if (this.nodeTweens.has(key)) continue;
      const object = this.displayObjects.get(key);
      if (!object) continue;

      // The object's own box, so a tilemap's top-left origin and a container's
      // measured bounds are both already right — `localRectOf` is the one place
      // either is expressed.
      const rect = this.localRectOf(object);
      // Its parent's world matrix composed with the *destination's* local
      // transform, which is what puts a container child's ghost in its parent's
      // frame exactly as the child itself is. Built rather than borrowed from
      // the object, because the object is standing somewhere else.
      const local = new Phaser.GameObjects.Components.TransformMatrix();
      // The destination in the frame the object itself is drawn in — a pinned
      // object's ghost belongs beside the pinned object, not out in the world.
      // Only ever non-zero for a top-level node, which is the only kind that
      // can carry a factor at all.
      const offset = this.drawOffsets.get(key) ?? ZERO_OFFSET;
      local.applyITRS(
        target.x + offset.x,
        target.y + offset.y,
        Phaser.Math.DegToRad(target.rotation),
        target.scaleX,
        target.scaleY,
      );
      const world = new Phaser.GameObjects.Components.TransformMatrix();
      const parent = object.parentContainer;
      if (parent) {
        parent.getWorldTransformMatrix(world);
        world.multiply(local, world);
      } else {
        world.copyFrom(local);
      }

      const corners = [
        world.transformPoint(rect.x, rect.y),
        world.transformPoint(rect.right, rect.y),
        world.transformPoint(rect.right, rect.bottom),
        world.transformPoint(rect.x, rect.bottom),
      ];
      for (let index = 0; index < corners.length; index += 1) {
        this.dashedLine(corners[index], corners[(index + 1) % corners.length], dash);
      }
    }
  }

  /**
   * A ring and a cross wherever a rule will build a prefab, with its name.
   *
   * In `update()` with `drawGrid`, `drawBodies`, `drawCamera`, `drawTouchZones`
   * and `drawTweenGhosts`, and for their reason: the stroke and the radius are
   * *screen* widths divided by the camera zoom, and a pinch changes the zoom
   * without touching the store. Signature-gated like all of them, because on
   * almost every frame none of it has moved — and here the gate is cheap in a
   * way theirs are not, since `spawnPoints` was already resolved by the sync.
   *
   * Nothing here is interactive, so there is no gesture, no hit area and no
   * two-step-touch question. A spawn point is moved by its two fields on the
   * panel, exactly as the camera's frame is.
   */
  private drawSpawnPoints(): void {
    const { zoom } = this.cameras.main;
    const signature = this.spawnPoints.length
      ? `${zoom}:${this.spawnPoints
          .map((p) => `${p.x},${p.y}/${p.name}@${p.anchor ? `${p.anchor.x},${p.anchor.y}` : ''}`)
          .join('|')}`
      : '';
    if (signature === this.spawnSignature) return;
    this.spawnSignature = signature;

    this.spawnGraphics.clear();
    // Parked rather than destroyed, the touch glyphs' and the rotate readout's
    // rule: dragging a coordinate field republishes this several times a second.
    for (const label of this.spawnLabels) label.setVisible(false);
    if (!signature) return;

    const radius = SPAWN_RADIUS / zoom;
    this.spawnGraphics.lineStyle(SPAWN_WIDTH / zoom, SPAWN_COLOR, 1);
    this.spawnPoints.forEach((point, index) => {
      this.spawnGraphics.strokeCircle(point.x, point.y, radius);
      // The cross runs past the ring, so the exact point is readable rather
      // than merely enclosed — a ring on its own states a region.
      const arm = radius * 1.6;
      this.spawnGraphics.lineBetween(point.x - arm, point.y, point.x + arm, point.y);
      this.spawnGraphics.lineBetween(point.x, point.y - arm, point.x, point.y + arm);
      // A spawn built at an object is tethered to it, from the object's
      // position to the ring's edge. Without the line an offset ring reads as
      // a fixed point, which is the one thing it is not: it goes wherever the
      // object has gone by the time the rule fires. Drawn from the document
      // position only — this is a mark about a rule, not a drawn object, so a
      // scroll factor's offset has nothing to say about it.
      if (point.anchor !== undefined) {
        const dx = point.x - point.anchor.x;
        const dy = point.y - point.anchor.y;
        const length = Math.hypot(dx, dy);
        if (length > radius) {
          const scale = (length - radius) / length;
          this.spawnGraphics.lineBetween(
            point.anchor.x,
            point.anchor.y,
            point.anchor.x + dx * scale,
            point.anchor.y + dy * scale,
          );
        }
      }

      let label = this.spawnLabels[index];
      if (label === undefined) {
        label = this.add
          .text(0, 0, '', { color: '#00c2a0' })
          .setOrigin(0.5, 0)
          .setDepth(997.8);
        this.spawnLabels.push(label);
      }
      // Screen-constant like the ring, so the name stays readable at every
      // zoom — the handles' treatment rather than the touch glyphs', which are
      // sized in scene units because the thing they label is.
      label.setFontSize(12);
      label.setScale(1 / zoom);
      label.setText(point.name);
      label.setPosition(point.x, point.y + arm + SPAWN_WIDTH / zoom);
      label.setVisible(true);
    });
  }

  /** One edge of a ghost, drawn as a run of dashes of a fixed world length. */
  private dashedLine(
    from: { x: number; y: number },
    to: { x: number; y: number },
    dash: number,
  ): void {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (!(length > 0) || !(dash > 0)) return;

    // Whole dashes only, sized to fit the edge — so a small object's outline is
    // still visibly broken rather than one dash and a long gap, and every
    // corner lands on ink.
    const count = Math.max(1, Math.round(length / (dash * 2)));
    const step = length / count;
    for (let index = 0; index < count; index += 1) {
      const start = (index * step) / length;
      const end = (index * step + step / 2) / length;
      this.ghostGraphics.lineBetween(
        from.x + dx * start,
        from.y + dy * start,
        from.x + dx * end,
        from.y + dy * end,
      );
    }
  }

  /**
   * Hands every object's drawn box to `core/bounds`, where align and distribute
   * read it.
   *
   * Published from here rather than measured in the store because this is the
   * only place that knows: a text object's size is whatever the font measured
   * to, and a group's is the union of its contents. The same `worldBoundsOf`
   * the selection outline and the scale handle use, so the box an alignment
   * moves is exactly the box the user can see around the object.
   *
   * Straight into a module, not back into the store: this scene syncs on every
   * store change, so a write into the store here would schedule the next sync.
   */
  private publishMeasuredBounds(): void {
    const boxes = new Map<string, Rect>();
    for (const [id, object] of this.displayObjects) {
      // A prefab's contents are not document nodes: nothing can select, align,
      // distribute or snap to one on its own, so a box under a derived key
      // would be an entry no caller could ever have a node id for.
      if (!this.documentKeys.has(id)) continue;
      const bounds = this.worldBoundsOf(object);
      boxes.set(id, {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
      });
    }
    publishBounds(boxes);
  }

  /**
   * Diffs one level of the document against the display list, then recurses
   * into containers.
   *
   * Depth-first and children-before-parent: a container's size, hit area and
   * selection box are all derived from what is inside it, so it can only be
   * laid out once its contents have been.
   */
  private syncNodes(
    nodes: GameObjectNode[],
    parent: Phaser.GameObjects.Container | null,
    seen: Set<string>,
    prefix: string,
  ): void {
    nodes.forEach((node, index) => {
      const key = prefix + node.id;
      seen.add(key);
      if (prefix === '') this.documentKeys.add(key);
      let object = this.displayObjects.get(key);

      // A node whose type changed has to be rebuilt, not updated — and so does
      // one whose *shape* changed, which today means a tilemap that has been
      // re-cut, resized or pointed at another tileset. Phaser fixes a map's
      // dimensions and tile size when it parses one, so those are a new map
      // rather than a changed one, exactly as a re-cut sheet is a new texture.
      const shape = this.shapeOf(node);
      if (object && (object.getData('nodeType') !== node.type || object.getData('nodeShape') !== shape)) {
        this.destroyDisplayObject(key, object);
        object = undefined;
      }

      if (!object) {
        object = this.createDisplayObject(node, key, prefix === '');
        this.displayObjects.set(key, object);
      }

      this.reparent(object, parent, index);

      if (node.type === 'container') {
        this.syncNodes(node.children, object as Phaser.GameObjects.Container, seen, prefix);
      } else if (node.type === 'instance') {
        // Drawn from the definition, never from `node.children` — an instance
        // has none, and a hand-edited file that gives it some is describing
        // nodes no tree row and no export would ever mention.
        this.syncNodes(
          prefabChildrenOf(this.syncing, node),
          object as Phaser.GameObjects.Container,
          seen,
          `${key}/`,
        );
      }

      // `parent === null` is the top-level test: every recursion into a
      // `container` or an `instance` below passes one.
      this.applyNode(object, node, index, key, parent === null);
    });
  }

  // -- painting ---------------------------------------------------------------

  /**
   * The cell of the painted map under the pointer, in tile coordinates.
   *
   * Measured in the layer's *own* space through the inverse of its world
   * matrix, which is the same trick `toParentSpace` plays one level up: a
   * tilemap inside a rotated, scaled group is then no different from one at the
   * top level, and nothing here composes a transform by hand. The layer's local
   * origin is its top-left, so a cell is a plain division from there — and the
   * result is deliberately not clamped, because a stroke that runs off the edge
   * is a normal gesture that `paintTiles` drops on its own.
   */
  private cellAt(
    layer: Phaser.Tilemaps.TilemapLayer,
    map: TileMap,
    pointer: Phaser.Input.Pointer,
  ): TileCell {
    const local = layer.getWorldTransformMatrix().applyInverse(pointer.worldX, pointer.worldY);
    return {
      column: Math.floor(local.x / map.tileWidth),
      row: Math.floor(local.y / map.tileHeight),
    };
  }

  /** The painted node, the layer being painted, and its resolved grid. */
  private paintTarget(): {
    nodeId: string;
    layerId: string;
    layer: Phaser.Tilemaps.TilemapLayer;
    resolved: TileLayer;
    map: TileMap;
  } | null {
    const state = useEditorStore.getState();
    if (!state.paintingId) return null;
    const node = findNode(activeScene(state.project).children, state.paintingId);
    if (!node || node.type !== 'tilemap') return null;
    // Resolved through `tileLayerOf` rather than read from the store directly:
    // a null or stale `activeLayerId` means the frontmost layer, and answering
    // that in one place is what stops the brush, the palette and the paint grid
    // disagreeing about which layer is being worked on.
    const map = tileMapOf(state.project, node.props);
    const resolved = tileLayerOf(map, state.activeLayerId);
    const index = map.layers.indexOf(resolved);
    const layer = this.tilemapLayers.get(state.paintingId)?.[index];
    if (!layer) return null;
    return { nodeId: node.id, layerId: resolved.id, layer, resolved, map };
  }

  /**
   * Starts a stroke, if the canvas is in paint mode. Answers whether the press
   * was taken, so the caller can stop treating it as a selection or a pan.
   *
   * The transaction opens here and closes in `finishPaint`, so one stroke is
   * one undo step. Without that the history — whole-project snapshots — would
   * take an entry per pointer-move, which is the held-arrow-key problem with a
   * faster finger.
   */
  private beginPaint(pointer: Phaser.Input.Pointer): boolean {
    const target = this.paintTarget();
    if (!target) return false;

    // The layer is fixed when the stroke starts rather than read per sample,
    // for the reason the moving set is measured once at `DRAG_START`: a
    // gesture is about one thing, and a layer switched mid-stroke would have
    // one drag write two arrays inside one undo step.
    this.painting = { nodeId: target.nodeId, layerId: target.layerId, last: null };
    useEditorStore.getState().beginTransaction();
    this.paintAt(pointer);
    return true;
  }

  /**
   * Lays the brush along the way from the last cell to this one.
   *
   * Every cell on the segment, not just the one under the pointer: pointer
   * samples arrive several tiles apart on a fast drag, and painting only where
   * they land leaves a dotted line. Stepping by the larger of the two spans
   * visits each cell on the way exactly once.
   */
  private paintAt(pointer: Phaser.Input.Pointer): void {
    const stroke = this.painting;
    const target = this.paintTarget();
    if (!stroke || !target || target.nodeId !== stroke.nodeId) return;

    const cell = this.cellAt(target.layer, target.map, pointer);
    const from = stroke.last ?? cell;
    const steps = Math.max(Math.abs(cell.column - from.column), Math.abs(cell.row - from.row));
    const cells: TileCell[] = [];
    for (let step = 0; step <= steps; step += 1) {
      const at = steps === 0 ? 1 : step / steps;
      cells.push({
        column: Math.round(from.column + (cell.column - from.column) * at),
        row: Math.round(from.row + (cell.row - from.row) * at),
      });
    }
    stroke.last = cell;

    const state = useEditorStore.getState();
    state.paintTiles(
      stroke.nodeId,
      stroke.layerId,
      cells,
      state.erasing ? EMPTY_TILE : state.brushTile,
    );
  }

  /**
   * Ends a stroke. Idempotent, because several of the end events fire on a real
   * device and sometimes only one does.
   *
   * The stroke is cleared *before* the transaction closes, exactly as a drag
   * clears its own state first: `endTransaction` publishes a store change, and
   * a sync that still believed a stroke was running would be one that had to be
   * reasoned about rather than one that cannot happen.
   */
  private finishPaint(): void {
    if (!this.painting) return;
    this.painting = null;
    useEditorStore.getState().endTransaction();
  }

  /**
   * The painted map's own cell grid, and the cell the pointer is over.
   *
   * Drawn from a signature like `drawGrid`, and for a sharper version of its
   * reason: a stroke publishes a store change per pointer-move, and a full-size
   * map is five hundred line segments — redrawing those on every one of them is
   * the frame budget the gesture needs. Depth 998 puts it above the objects, so
   * the cells are visible over what is painted, and below the snap overlays and
   * the handles at 999 and up.
   *
   * The solid cells are marked here rather than in `drawBodies`, and that is
   * the load-bearing half of the choice. `drawBodies` runs every frame and
   * walks the scene's children; a map is up to `MAX_TILEMAP_SIDE` squared
   * cells, so a per-cell pass there is sixty-five thousand fills a frame for a
   * mark nobody is looking at while they place a sprite. Here the whole draw is
   * behind a signature, so it costs that once per change — and paint mode is
   * where a person is deciding which tiles are walls. Outside it, the palette's
   * own green-bordered cells are what say which frames are solid.
   *
   * The mark is an outline in `BODY_COLOR` over a wash of it, not the wash
   * alone: a translucent fill is a blend of the tile's colour and this one and
   * lands on neither, so a solid tile would be visible to a person and
   * invisible to the colour assertion that proves it is drawn. The outline is
   * `BODY_WIDTH` for the reason it is that colour — a solid tile is the map's
   * body, and the two say so the same way.
   *
   * `data` and `collides` join the signature by *identity* rather than by
   * value: `tileMapOf` hands back the document's own arrays when they are well
   * formed, so a reference comparison is exact, and joining sixty-five thousand
   * numbers into a string every frame is the cost this gating exists to avoid.
   *
   * All of it is the *active* layer's, and only that layer's. The grid lines are
   * the map's, but which cells are solid is a question about one layer since
   * iteration 25 — and marking every layer's would say that the floor under a
   * wall is a wall too.
   */
  private drawPaintGrid(): void {
    const target = this.paintTarget();
    if (!target) {
      if (this.paintGraphics.visible) this.paintGraphics.setVisible(false).clear();
      this.paintSignature = '';
      return;
    }

    const { map, layer, resolved } = target;
    const { zoom } = this.cameras.main;
    const hover = this.painting?.last;
    // The layer's *world* frame, decomposed, rather than its own transform: a
    // map nested in a rotated or scaled group is drawn through its parents, and
    // the overlay is a top-level object with no parents to be drawn through.
    // The same reason the gestures resolve against a world matrix rather than
    // adding stored transforms up.
    const world = layer.getWorldTransformMatrix().decomposeMatrix();
    const signature = [
      target.nodeId,
      map.columns,
      map.rows,
      map.tileWidth,
      map.tileHeight,
      zoom,
      world.translateX,
      world.translateY,
      world.rotation,
      world.scaleX,
      world.scaleY,
      resolved.id,
      hover ? `${hover.column},${hover.row}` : '',
    ].join(':');
    if (
      signature === this.paintSignature &&
      resolved.data === this.paintData &&
      resolved.collides === this.paintCollides
    ) {
      return;
    }
    this.paintSignature = signature;
    this.paintData = resolved.data;
    this.paintCollides = resolved.collides;

    const width = map.columns * map.tileWidth;
    const height = map.rows * map.tileHeight;
    this.paintGraphics.setVisible(true).clear();
    this.paintGraphics.setPosition(world.translateX, world.translateY);
    this.paintGraphics.setRotation(world.rotation);
    this.paintGraphics.setScale(world.scaleX, world.scaleY);

    // Which cells will stop something. Under the grid lines rather than over
    // them, so the map still reads as a grid while the walls are being laid.
    const solidCells: number[] = [];
    if (resolved.collides.length > 0) {
      const solid = new Set(resolved.collides);
      for (let index = 0; index < resolved.data.length; index += 1) {
        if (solid.has(resolved.data[index])) solidCells.push(index);
      }
      this.paintGraphics.fillStyle(BODY_COLOR, 0.18);
      for (const index of solidCells) {
        this.paintGraphics.fillRect(
          (index % map.columns) * map.tileWidth,
          Math.floor(index / map.columns) * map.tileHeight,
          map.tileWidth,
          map.tileHeight,
        );
      }
    }

    // Divided by the scale it is about to be drawn through as well as by the
    // zoom, so the cell lines stay one screen pixel whatever the map is doing.
    this.paintGraphics.lineStyle(
      1 / (zoom * Math.abs(world.scaleX || 1)),
      GRID_COLOR,
      GRID_ALPHA,
    );
    for (let column = 0; column <= map.columns; column += 1) {
      const x = column * map.tileWidth;
      this.paintGraphics.lineBetween(x, 0, x, height);
    }
    for (let row = 0; row <= map.rows; row += 1) {
      const y = row * map.tileHeight;
      this.paintGraphics.lineBetween(0, y, width, y);
    }

    // And their outlines over the grid, in the body outline's own colour and at
    // its own width: a solid tile is the map's body, so saying it in a second
    // colour would be a second thing for a reader to learn about one idea. The
    // wash alone would not do — a translucent fill is a blend of two colours
    // and never lands on this one, which is the difference between a mark a
    // person can see and one a colour assertion can measure.
    if (solidCells.length > 0) {
      this.paintGraphics.lineStyle(
        BODY_WIDTH / (zoom * Math.abs(world.scaleX || 1)),
        BODY_COLOR,
        1,
      );
      for (const index of solidCells) {
        this.paintGraphics.strokeRect(
          (index % map.columns) * map.tileWidth,
          Math.floor(index / map.columns) * map.tileHeight,
          map.tileWidth,
          map.tileHeight,
        );
      }
    }

    if (hover && hover.column >= 0 && hover.row >= 0 && hover.column < map.columns && hover.row < map.rows) {
      this.paintGraphics.fillStyle(SELECTION_COLOR, 0.25);
      this.paintGraphics.fillRect(
        hover.column * map.tileWidth,
        hover.row * map.tileHeight,
        map.tileWidth,
        map.tileHeight,
      );
    }
  }

  /**
   * Puts a display object under the right parent, in the right place in its
   * list.
   *
   * Order inside a container is the list order, not depth: a child's `depth`
   * only sorts it within its container, and the container's own list is what
   * actually renders. `moveTo` is therefore the nested equivalent of the
   * `setDepth(index)` the scene's top level uses.
   */
  private reparent(
    object: Renderable,
    parent: Phaser.GameObjects.Container | null,
    index: number,
  ): void {
    const current = object.parentContainer ?? null;
    if (current !== parent) {
      current?.remove(object);
      if (parent) parent.add(object);
      else this.add.existing(object);
    }
    if (parent && parent.getIndex(object) !== index) parent.moveTo(object, index);
  }

  /**
   * `key` is what `displayObjects` stores the object under, and it goes onto the
   * object as `nodeId` — for a scene node the two are the same string, and for
   * a prefab's contents the key is the instance's key plus the child's id, so
   * two placements of one prefab cannot share an entry.
   *
   * `interactive` is false for exactly those derived children, which is what
   * keeps that difference from mattering anywhere else: with no input on them,
   * `GAMEOBJECT_DOWN` can never fire for a key that names no node, so a press
   * on a prefab lands on the instance's own hit area and selects the instance.
   * An instance is therefore grabbable over its whole box — where a group is
   * deliberately grabbed by its children — and needs no `dragProxy`.
   */
  private createDisplayObject(
    node: GameObjectNode,
    key: string,
    interactive: boolean,
  ): Renderable {
    let object: Renderable;

    switch (node.type) {
      case 'rectangle':
        object = node.props.progress
          ? this.add.container(0, 0, [this.add.rectangle(), this.add.rectangle().setOrigin(0, 0.5)])
          : this.add.rectangle(0, 0, node.props.width, node.props.height);
        break;
      case 'ellipse':
        object = this.add.ellipse(0, 0, node.props.width, node.props.height);
        break;
      case 'text':
        object = this.add.text(0, 0, node.props.text).setOrigin(0.5);
        break;
      case 'sprite':
        object = this.add.sprite(0, 0, this.textureKeyFor(this.syncing, node.props.assetId));
        break;
      case 'nineslice': {
        const { props } = node;
        const key = this.textureKeyFor(this.syncing, props.assetId);
        const asset = findAsset(this.syncing, props.assetId);
        const insets = sliceInsetsOf(asset, props, PLACEHOLDER_SIZE);
        object = this.add.nineslice(
          0,
          0,
          key,
          this.drawableFrame(key, resolveFrame(asset, props.frame)),
          props.width,
          props.height,
          insets.left,
          insets.right,
          insets.top,
          insets.bottom,
        );
        break;
      }
      case 'tileSprite': {
        const { props } = node;
        const key = this.textureKeyFor(this.syncing, props.assetId);
        const asset = findAsset(this.syncing, props.assetId);
        object = this.add.tileSprite(
          0,
          0,
          props.width,
          props.height,
          key,
          this.drawableFrame(key, resolveFrame(asset, props.frame)),
        );
        break;
      }
      case 'tilemap':
        object = this.createTilemapLayers(node.props, key);
        break;
      case 'particles':
        object = this.createEmitter(node.props, key);
        break;
      case 'container':
      case 'instance':
        // Sized in applyNode from whatever ends up inside it; a container needs
        // a size at all only because that is how Phaser gives it a hit area. An
        // instance is the same object drawing borrowed contents.
        object = this.add.container(0, 0).setSize(EMPTY_GROUP_SIZE, EMPTY_GROUP_SIZE);
        break;
    }

    object.setData('nodeId', key);
    object.setData('nodeType', node.type);
    object.setData('nodeShape', this.shapeOf(node));
    if (interactive) {
      object.setInteractive(hitAreaFor(object, node), hitTestFor(node));
      this.input.setDraggable(object);
    }
    return object;
  }

  /**
   * A particles node's display object: a fixed-size Container holding the
   * marker and the emitter itself.
   *
   * The wrapper is not decoration. A `ParticleEmitter` has Transform and
   * Visible but no ComputedSize and no Origin, so it has no width, no height
   * and no `displayOriginX` — and `InputManager.pointWithinHitArea` adds that
   * origin to every point it tests, so an emitter on its own can never be hit
   * at all. A Container has all three, which makes the node selectable,
   * draggable, scalable and turnable with no special case anywhere: the
   * existing `localRectOf` falls through to a centred `width`/`height` box for
   * a container with no measured bounds, and `hitAreaFor` and `applyHitArea`
   * already do the right thing for one.
   *
   * Its children are private to the renderer — `syncNodes` recurses into
   * `container` and `instance` nodes only, and `applyContainerBounds` is
   * called for those two — so nothing here disturbs "draw order is the array
   * order, at every level".
   */
  private createEmitter(
    props: ParticlesProps,
    key: string,
  ): Phaser.GameObjects.Container {
    const group = this.add.container(0, 0).setSize(EMITTER_SIZE, EMITTER_SIZE);

    const marker = this.add.image(0, 0, EMITTER_TEXTURE);
    const emitter = this.add.particles(0, 0, this.textureKeyFor(this.syncing, props.assetId));
    // An emitter is `emitting` from the moment it is built, so a new one — or
    // one rebuilt because its node type changed — would puff for a frame
    // before the first `applyNode` could stop it.
    emitter.stop(true);

    group.add([marker, emitter]);
    this.emitters.set(key, emitter);
    return group;
  }

  /** The marker inside a particles node's container. */
  private markerOf(group: Phaser.GameObjects.Container): Phaser.GameObjects.Image {
    return group.list[0] as Phaser.GameObjects.Image;
  }

  private applyNode(
    object: Renderable,
    node: GameObjectNode,
    index: number,
    key: string,
    topLevel: boolean,
  ): void {
    const { transform } = node;

    // A scroll factor moves where the object is *drawn* without moving what the
    // document says, so it is worked out once here and remembered for the two
    // marks that are drawn around this object rather than by it.
    //
    // It is drawn as an offset and never by setting `object.scrollFactorX`, and
    // that is the whole reason this is three lines rather than one. The editor's
    // `cameras.main` is the **user's own view** — pan, pinch, ⤢ Fit — so an
    // object given a factor of 0 here would pin itself to the viewport and slide
    // about the scene as the user looked around. The document means the *game's*
    // camera, which this canvas never applies; what it can honestly say is where
    // the object sits at the frame the game opens on, which is what
    // `scrollOffsetOf` answers and what the violet frame already claims to show.
    const scene = activeScene(this.syncing);
    const factor = scrollFactorOf(node, topLevel);
    const scroll = scrollOffsetOf(scene, factor, gameViewportOf(this.syncing, scene));
    // And a trail: Phaser fires a following emitter's particles at the target's
    // `x`/`y` plus the emitter's own, so the emitter's stored position is an
    // offset and it is drawn beside the target. The target's **document**
    // position, never where it is drawn — that is the number Phaser reads, a
    // scroll factor on the target changes where the *target* is drawn and not
    // what `target.x` holds. `particleFollowOf` answers null below the top
    // level, so this is zero for every derived child.
    const followed = particleFollowOf(node, scene, topLevel);
    const offset = {
      x: scroll.x + (followed?.transform.x ?? 0),
      y: scroll.y + (followed?.transform.y ?? 0),
    };
    if (offset.x === 0 && offset.y === 0) this.drawOffsets.delete(key);
    else this.drawOffsets.set(key, offset);

    // Always mirror the document, including mid-drag. An earlier version skipped
    // the object under the pointer to stop the rounded store value fighting the
    // gesture, but that made what you see depend on a delicate ordering of
    // events — and any gesture the browser cut short (pointercancel) left the
    // object stranded at a stale position. The drag now stores exact floats and
    // rounds once on release, so there is nothing to fight and the invariant is
    // simply: drawn position == stored position, always.
    // …with exactly two exceptions, and both are deliberate rather than holes
    // in the paragraph above.
    //
    // The second one first, because it is the standing one: a node with a
    // scroll factor is drawn at `x + scroll * (1 - factor)`, the place it
    // occupies at the frame the game opens on. That is not the tween's kind of
    // break. A tween's is *temporary and thrown away* — switch ▶ off and every
    // object is back where the document put it. This one never goes away, and
    // it does not need to: it is a **constant** per node, read off the
    // document's own camera, so it is exact rather than drifting, it is zero
    // for every node at the default factor and for every scene whose camera
    // opens at the origin, and the drag cancels it by construction — that
    // gesture applies a pointer *displacement* to each node's stored start
    // value, and a constant added to both sides subtracts out. What it buys is
    // the one thing that is not negotiable: the canvas and the export cannot
    // disagree about where an object is drawn.
    //
    // And the first: while ▶ is on, a tween owns the properties it
    // drives. This is *not* the physics refusal. A physics step rewrites the
    // numbers the document is made of because there is nowhere else for the
    // result to go; a tween's result is thrown away the instant it stops, so
    // the document never moves and switching preview off puts every object back
    // exactly where it says. The canvas stops mirroring the document for as
    // long as the toggle is on, which is what a playing animation already does
    // to the frame a sprite shows.
    //
    // Released *above* the writes, so the sync that switches preview off has
    // already let go by the time the document's values are restored. Doing it
    // afterwards leaves the object stranded wherever the tween happened to
    // be — the `draggingId`-cleared-too-late trap by a new route, and it looks
    // exactly like "the toggle only applies when I touch something else".
    const held = this.releaseTween(node, key);

    // Per property rather than `setPosition`/`setScale`, because the two axes
    // are independently tweenable: an object sliding sideways under ▶ still
    // follows a vertical nudge, and a tween on alpha alone must not pin
    // anything at all.
    if (!held.has('x')) object.x = transform.x + offset.x;
    if (!held.has('y')) object.y = transform.y + offset.y;
    if (!held.has('rotation')) object.setRotation(Phaser.Math.DegToRad(transform.rotation));
    if (!held.has('scaleX')) object.scaleX = transform.scaleX;
    if (!held.has('scaleY')) object.scaleY = transform.scaleY;
    // Alpha is written here for every type rather than eight times inside the
    // switch below, and that centralisation is what makes it tweenable at all.
    // It used to be per-type, and the shapes were the odd one out: they carried
    // the document's alpha as the *fill's* alpha while everything else carried
    // it as the object's — and the exporter has always used `.setAlpha()` for
    // all of them. Invisible while nothing animates, since a solid fill over
    // the background composites the same either way, and wrong the moment a
    // tween eases one channel while the export eases the other.
    if (!held.has('alpha')) object.setAlpha(node.props.alpha);
    object.setVisible(node.visible);
    object.setDepth(index);
    this.applyBlend(object, node);

    switch (node.type) {
      case 'rectangle':
      case 'ellipse': {
        if (node.type === 'rectangle' && object instanceof Phaser.GameObjects.Container && node.props.progress) {
          const { width, height, fill, progress } = node.props;
          const fraction = progressFraction(node.props, findVariable(this.syncing, progress.variableId));
          const [track, bar] = object.list as Phaser.GameObjects.Rectangle[];
          track.setSize(width, height).setFillStyle(hexToNumber(fill), fraction === null ? 0 : 0.22);
          bar.setPosition(-width / 2, 0).setSize(width, height)
            .setFillStyle(hexToNumber(fill)).setScale(fraction ?? 1, 1);
          this.publishContainerBounds(object, key, new Phaser.Geom.Rectangle(-width / 2, -height / 2, width, height));
          break;
        }
        const shape = object as Phaser.GameObjects.Rectangle | Phaser.GameObjects.Ellipse;
        // Alpha is the object's now, written once above for every type — so
        // the fill carries the colour and nothing else.
        shape.setFillStyle(hexToNumber(node.props.fill));
        if (shape.width !== node.props.width || shape.height !== node.props.height) {
          shape.setSize(node.props.width, node.props.height);
        }
        break;
      }
      case 'sprite': {
        const sprite = object as Phaser.GameObjects.Sprite;
        const project = this.syncing;
        const key = this.textureKeyFor(project, node.props.assetId);
        const asset = findAsset(project, node.props.assetId);
        const frame = resolveFrame(asset, node.props.frame);

        const clip = findAnimation(project, node.props.animationId);
        const animation = clip ? this.animationForClip.get(clip.id) : undefined;

        if (this.previewing && animation) {
          // `true` is ignoreIfPlaying: without it every store change — a
          // selection, a nudge of some other object — would restart the
          // animation from frame 0, so nothing would ever visibly advance.
          sprite.play(animation, true);
        } else {
          if (sprite.anims.isPlaying) sprite.stop();
          const drawn = this.drawableFrame(key, frame);
          // Swapping the image or the frame changes the object's size, which
          // the hit area below then follows — the same reason text needs it as
          // you type.
          if (sprite.texture.key !== key) sprite.setTexture(key, drawn);
          else sprite.setFrame(drawn);
        }

        // Multiply is the default tint mode, so white is exactly "no tint".
        sprite.setTint(hexToNumber(node.props.tint));
        sprite.setFlip(node.props.flipX, node.props.flipY);
        break;
      }
      case 'nineslice': {
        const panel = object as Phaser.GameObjects.NineSlice;
        const props = node.props;
        const insets = sliceInsetsOf(
          findAsset(this.syncing, props.assetId),
          props,
          PLACEHOLDER_SIZE,
        );
        // One call for the size and the four insets together, which is how
        // Phaser wants them: `setSize` alone leaves the slice geometry built
        // for the old box, so a widened panel would stretch as if it were an
        // image. The texture and the frame are not here at all — they are in
        // `shapeOf`, so changing either rebuilds the object.
        if (
          panel.width !== props.width ||
          panel.height !== props.height ||
          panel.leftWidth !== insets.left ||
          panel.rightWidth !== insets.right ||
          panel.topHeight !== insets.top ||
          panel.bottomHeight !== insets.bottom
        ) {
          panel.setSlices(
            props.width,
            props.height,
            insets.left,
            insets.right,
            insets.top,
            insets.bottom,
          );
        }
        panel.setTint(hexToNumber(props.tint));
        break;
      }
      case 'tileSprite': {
        const tiled = object as Phaser.GameObjects.TileSprite;
        const props = node.props;
        if (tiled.width !== props.width || tiled.height !== props.height) {
          tiled.setSize(props.width, props.height);
        }
        // The pattern's own offset and size, which are not the transform's:
        // scaling the object stretches the box and the pattern with it, while
        // these leave the box alone and change how the texture sits inside it.
        tiled.setTilePosition(props.tilePositionX, props.tilePositionY);
        tiled.setTileScale(props.tileScaleX, props.tileScaleY);
        tiled.setTint(hexToNumber(props.tint));
        break;
      }
      case 'tilemap': {
        const group = object as Phaser.GameObjects.Container;
        const map = tileMapOf(this.syncing, node.props);
        const layers = this.tilemapLayers.get(key) ?? [];
        const drawn = this.tileData.get(key);

        map.layers.forEach((source, index) => {
          const layer = layers[index];
          if (!layer) return;
          // Only the cells that changed. The layer was built from `drawn`, and
          // `syncNodes` has already rebuilt the whole stack if the grid's shape
          // or the layer list moved, so the two arrays are the same length here
          // by construction.
          const before = drawn?.[index];
          if (before !== source.data) {
            for (let cell = 0; cell < source.data.length; cell += 1) {
              if (before && before[cell] === source.data[cell]) continue;
              layer.putTileAt(source.data[cell], cell % map.columns, Math.floor(cell / map.columns));
            }
          }
          layer.setVisible(source.visible);
        });
        this.tileData.set(
          key,
          map.layers.map((source) => source.data),
        );

        // Alpha on the container, so it multiplies down onto every layer — the
        // particles wrapper's call, and what the exported `.setAlpha` does to
        // each emitted layer.
        // The map's own box, published where a group's measured one goes. That
        // is what keeps a tilemap layer's top-left origin expressed in exactly
        // one place: `localRectOf` reads `containerBounds` before it reaches its
        // centred fallback, and `applyContainerBounds` offsets the hit area from
        // it. See `createTilemapLayers`.
        this.publishContainerBounds(
          group,
          key,
          new Phaser.Geom.Rectangle(0, 0, map.columns * map.tileWidth, map.rows * map.tileHeight),
        );
        break;
      }
      case 'particles': {
        const group = object as Phaser.GameObjects.Container;
        // On the container, so it multiplies down onto the marker and the
        // particles alike — what "fade this emitter" should mean, and what the
        // exported `.setAlpha` does to the bare emitter.
        this.applyEmitter(group, node.props, blendModeOf(node), key);
        break;
      }
      case 'container':
      case 'instance': {
        const group = object as Phaser.GameObjects.Container;
        // Alpha on a Container multiplies down onto its children, which is
        // exactly what "fade the whole group" should mean — and what an
        // instance's alpha should mean over a prefab's contents.
        // Keyed by the display key, not the node id: a container *inside* a
        // definition is drawn once per instance, and each of those needs its
        // own box. `localRectOf` reads it back through the same `nodeId` this
        // key was written to.
        this.applyContainerBounds(group, key);
        break;
      }
      case 'text': {
        const text = object as Phaser.GameObjects.Text;
        const content = this.labelText(node.props);
        if (text.text !== content) text.setText(content);
        this.applyTextStyle(text, node.props, key);
        break;
      }
    }

    // After the switch, because a `particles` node's emitter is built by the
    // case above and this reaches into it.
    this.applyEffects(object, node, key);

    this.applyHitArea(object);

    // Recorded here because this is the one place that holds a display key and
    // the node it draws at the same time: a derived child inside a prefab is in
    // no array the scene owns, so nothing downstream could look one up.
    const destination = tweenOf(node);
    if (destination !== null && node.visible) {
      this.tweenGhosts.set(key, {
        x: destination.to.x ?? transform.x,
        y: destination.to.y ?? transform.y,
        rotation: destination.to.rotation ?? transform.rotation,
        scaleX: destination.to.scaleX ?? transform.scaleX,
        scaleY: destination.to.scaleY ?? transform.scaleY,
      });
    }

    // After the writes, not before: a tween created this pass has to start from
    // the document's own values rather than from wherever the last one left the
    // object. Together with `releaseTween` above the writes, that makes the
    // ordering this feature depends on structural rather than remembered.
    this.startTween(object, node, key);
  }

  /**
   * Lets go of any tween that should no longer be holding this object, and
   * answers with the properties the surviving one drives.
   *
   * The returned set is the one the live tween was actually built from rather
   * than one derived fresh here. On the pass where a tween's definition changes
   * those two disagree — by exactly the property that was just switched on or
   * off — and the skip has to follow the tween that is running, not the one
   * that is about to be.
   */
  private releaseTween(node: GameObjectNode, key: string): ReadonlySet<TweenProperty> {
    const tween = this.previewing ? tweenOf(node) : null;
    // A hidden object is not on screen, so animating it is work with nothing to
    // show for it — the rule that already keeps hidden objects out of the snap
    // targets and out of `drawBodies`.
    const live = this.nodeTweens.get(key);

    // The start values are part of the signature, and that is the half a reader
    // will not expect. Without them a drag under ▶ is invisible: the tween
    // holds x, so `applyNode` skips the write, so the object never follows the
    // finger. With them, a nudge restarts the tween from where the object now
    // sits, while a selection — or a nudge of some *other* object — leaves
    // every signature alone and nothing restarts. That second half is
    // `play(key, true)`'s ignoreIfPlaying and `setConfig`'s cache guard, third
    // time: the scene syncs on every store change, so an unguarded rebuild
    // means nothing ever visibly travels anywhere.
    const signature =
      tween !== null && node.visible ? this.tweenSignatureOf(node, tween, key) : '';

    if (live && this.nodeTweenSignatures.get(key) === signature) {
      return live.held;
    }

    if (live) {
      // `remove`, not `stop`: a stopped tween is only flagged for removal and
      // is still in the manager for another update, which would let it write
      // once more over the values the lines below are about to restore.
      live.tween.remove();
      this.nodeTweens.delete(key);
      this.nodeTweenSignatures.delete(key);
    }
    return EMPTY_HELD;
  }

  /**
   * What a live tween was built from: the tween itself and the document's own
   * value for each property it drives.
   *
   * One builder, so `releaseTween`'s comparison and `startTween`'s record
   * cannot disagree about what counts as the same tween — which would leave one
   * of them rebuilding on every store change.
   */
  private tweenSignatureOf(node: GameObjectNode, tween: NodeTween, key: string): string {
    const from = TWEEN_PROPERTIES.filter((property) => property in tween.to).map((property) =>
      property === 'alpha' ? node.props.alpha : node.transform[property],
    );
    // And the draw offset `startTween` adds to the destination, so a trail's own
    // tween re-aims when the object it follows is moved rather than going on
    // travelling to where that object used to be.
    const offset = this.drawOffsets.get(key) ?? ZERO_OFFSET;
    return JSON.stringify([tween, from, offset.x, offset.y]);
  }

  /**
   * Starts the tween this node asks for, if one is wanted and none is running.
   *
   * `persist: true` because a tween that is not repeating forever completes,
   * and Phaser destroys a completed tween unless told otherwise — which would
   * leave `nodeTweens` holding a corpse the skip above still believes in. With
   * it the scene owns every tween's whole life, which is what lets one map
   * answer both "is this one running" and "what is it driving".
   */
  private startTween(object: Renderable, node: GameObjectNode, key: string): void {
    if (this.nodeTweens.has(key)) return;
    const tween = this.previewing ? tweenOf(node) : null;
    if (tween === null || !node.visible) return;

    const held = new Set<TweenProperty>();
    const targets: Record<string, number> = {};
    // A tween's `x`/`y` is a destination in the document's terms, and the object
    // is drawn offset from those — by a scroll factor, or by the target a trail
    // follows, whose `to.x` in the export moves the *offset*. Adding the same
    // constant `applyNode` drew it with is what keeps the canvas tweening to the
    // place the game will, and what the ghost beside it already assumes.
    const offset = this.drawOffsets.get(key) ?? ZERO_OFFSET;
    for (const property of TWEEN_PROPERTIES) {
      const value = tween.to[property];
      if (value === undefined) continue;
      held.add(property);
      // `TWEEN_PHASER_KEY`, never the document's own name — `rotation` on a
      // Game Object is radians, and this document's is degrees.
      targets[TWEEN_PHASER_KEY[property]] =
        property === 'x' ? value + offset.x : property === 'y' ? value + offset.y : value;
    }

    this.nodeTweens.set(key, {
      tween: this.tweens.add({
        targets: object,
        ...targets,
        duration: tween.duration,
        delay: tween.delay,
        ease: tween.ease,
        yoyo: tween.yoyo,
        repeat: tween.repeat,
        repeatDelay: tween.repeatDelay,
        persist: true,
      }),
      held,
    });
    this.nodeTweenSignatures.set(key, this.tweenSignatureOf(node, tween, key));
  }

  /**
   * What one text node actually draws: its caption, and the value it follows.
   *
   * **The starting value, which is the document's own statement and not a
   * simulation.** A bound label reads the variable's declared value — the frame
   * the game opens on — for the reason the camera frame is drawn and never
   * applied: the canvas says what the document says, and the number a running
   * game would have reached is something no editor here computes. Nothing about
   * this moves on its own, which is why `hasMotionIn` is untouched and this is
   * not on the preview toggle.
   *
   * Read from `this.syncing`, the project this pass is drawing, because a
   * variable is project state and `applyNode` holds only the node.
   */
  private labelText(props: TextProps): string {
    const label = labelOf(props, this.syncing);
    if (label === null) return props.text;
    return props.text + formatVariable(label.variable.value, label.decimals, label.pad);
  }

  /**
   * Brings one text object in line with its node's typography.
   *
   * Cache-guarded, for `applyEmitter`'s reason: every one of these calls
   * re-rasterises the text's canvas, and the scene syncs on every store change.
   *
   * **`setStyle` does not carry `padding`, `lineSpacing` or `letterSpacing`,
   * and that is the whole reason this is a method rather than one line.**
   * Phaser's `TextStyle` keeps a `propertyMap` of the keys it copies out of a
   * style object, and those three are not in it — they live on the `Text` game
   * object instead. The *constructor* reads them (`new Text(...)` checks
   * `style.padding` and the other two by hand), which is why the exported code
   * can put everything in one config literal and this cannot. Handing them to
   * `setStyle` here silently does nothing, and "the wrap works but the line
   * spacing is ignored" is exactly how that looks from the canvas.
   *
   * The three setters come first and `setStyle` last so that its own
   * `updateText` is the one that lays out the final result.
   */
  private applyTextStyle(
    text: Phaser.GameObjects.Text,
    props: TextProps,
    key: string,
  ): void {
    const style = textStyleOf(props);
    const signature = JSON.stringify(style);
    if (this.textStyles.get(key) === signature) return;
    this.textStyles.set(key, signature);

    text.setPadding(style.padding.x, style.padding.y, style.padding.x, style.padding.y);
    text.setLineSpacing(style.lineSpacing);
    text.setLetterSpacing(style.letterSpacing);
    text.setStyle(style);
  }

  /**
   * Brings one object's Phaser filters in line with its node.
   *
   * Cache-guarded on the whole list and rebuilt rather than patched — see
   * `nodeEffects` for why both halves of that are load-bearing.
   *
   * `internal` rather than `external`, and that is not a coin toss. An internal
   * filter runs before the camera transform, in the object's own local space,
   * so a glow on a turned object turns with it and a blur along X blurs along
   * the object's X — which is what "an effect on this object" means. External
   * is screen space and full-screen: on a per-object effect it is both dearer
   * and wrong. A stored `space` field would be a second answer to a question
   * that choosing "on this object" already settles.
   *
   * Filters are **WebGL only**: `enableFilters` returns early when the renderer
   * has no `gl`, leaving `filters` null, and the object then draws plain — here
   * and in the export alike, so the two still agree. The panel says so, because
   * a silently absent feature reads as a broken one.
   *
   * Nothing here touches `object.width`/`height`, which is why `localRectOf`,
   * `hitAreaFor`, `applyHitArea`, `publishMeasuredBounds`, both handles and the
   * snapping all needed no edit at all. Worth saying, because on that list "no
   * branch needed" and "forgot a branch" read identically.
   */
  /**
   * How this object composites with what is behind it, written once here for
   * every type rather than ten times inside the switch — alpha's own
   * centralisation and for its reason: one write is one thing the canvas and
   * the export cannot disagree about.
   *
   * **No cache guard, and the absence is deliberate** — which needs saying,
   * because the three neighbours that look most like this one all have one.
   * `applyTextStyle`, `setConfig` and `applyEffects` are guarded because
   * applying is expensive or destructive: `setStyle` re-rasterises a text
   * object's own canvas, `setConfig` calls `resetCounters` and restarts the
   * flow, `applyEffects` tears down and rebuilds a `FilterList`. Phaser's
   * `setBlendMode` assigns a number and marks the object dirty; it is
   * idempotent and has nothing to invalidate, so the scene syncing on every
   * store change costs nothing here. (The batch flush the Phaser docs warn
   * about is a cost of *drawing* two different modes in a row, which a guard
   * could not avoid anyway.)
   *
   * And nothing is tracked for SHUTDOWN, which is the same kind of absence one
   * layer out: a texture belongs to the game, an animation to its manager and a
   * `FontFace` to the page, so all three outlive the scene — while a blend mode
   * is a number on the object and dies with it. There is not even a
   * `destroyDisplayObject` line to add, because nothing is cached.
   */
  private applyBlend(object: Renderable, node: GameObjectNode): void {
    // A `particles` node is blended on its **emitter**, and it is the one case
    // in this feature — `applyEffects`' argument immediately below, for its
    // reason. That Container also holds the editor's own pink marker, which is
    // chrome the exported game does not have, so blending the wrapper would
    // make the canvas and the export disagree about a picture.
    //
    // It needs no write here at all: the mode is part of `emitterConfigFor`'s
    // config, exactly as it is part of the exporter's config literal, so the
    // canvas and the export set an emitter's blend through the *same shape* —
    // `textStyleOf`'s two-consumer rule — and the existing `emitterConfigs`
    // guard already covers it. Reaching in and calling `setBlendMode` on the
    // emitter beside that would be two notions of one state, which is the
    // eraser's and the emitter marker's refusal.
    if (node.type === 'particles') return;

    object.setBlendMode(blendModeOf(node));
  }

  private applyEffects(object: Renderable, node: GameObjectNode, key: string): void {
    const effects = effectsOf(node);
    const signature = JSON.stringify(effects);
    if (this.nodeEffects.get(key) === signature) return;
    this.nodeEffects.set(key, signature);

    // The emitter itself for a `particles` node, not the wrapper — the one
    // case in this feature, and the one that matters. That container also holds
    // the editor's own marker, which is chrome the exported game does not have,
    // so filtering it would make the canvas and the export disagree about a
    // picture. Everything else is its own display object: an `instance` and a
    // `tilemap` are Containers *of* what the node is, so the whole prefab and
    // the whole map take one pass, which is what an effect on either means.
    const target: Phaser.GameObjects.GameObject =
      (node.type === 'particles' ? this.emitters.get(key) : undefined) ?? object;

    // The passes that will actually run, which since iteration 40 is not the
    // same list as the document's: a mask with no usable texture adds nothing
    // (see `maskTextureKeyFor`). Filtered here rather than inside the loop so
    // that a node whose only effect is one of those takes the early return
    // below — `enableFilters` is idempotent and calling it always would be
    // safe, but it allocates a camera per object, and "a mask has been added
    // and no image picked yet" is an ordinary state to be in while the panel
    // is open rather than a hand-edited curiosity. `emitNode` builds its call
    // list before its own gate for exactly this reason, so the two sides go on
    // agreeing about when an object carries filters at all.
    //
    // The *signature* above deliberately stays the document's own list. It is
    // what `syncTextures`' `nodeEffects.clear()` exists to invalidate, and
    // computing it from the filtered list instead would hide that dependency
    // behind an accident.
    const drawable = effects.filter(
      (effect) => effect.kind !== 'mask' || this.maskTextureKeyFor(effect.assetId) !== null,
    );

    if (drawable.length === 0) {
      target.filters?.internal.clear();
      return;
    }

    target.enableFilters();
    const list = target.filters?.internal;
    if (!list) return;

    list.clear();
    for (const effect of drawable) {
      switch (effect.kind) {
        case 'glow':
          list.addGlow(
            hexToNumber(effect.color),
            effect.outerStrength,
            effect.innerStrength,
            effect.scale,
          );
          break;
        case 'blur':
          list.addBlur(effect.quality, effect.x, effect.y, effect.strength);
          break;
        case 'shadow':
          list.addShadow(
            effect.x,
            effect.y,
            effect.decay,
            effect.power,
            hexToNumber(effect.color, 0x000000),
          );
          break;
        case 'pixelate':
          list.addPixelate(effect.amount);
          break;
        case 'mask': {
          // `addMask` takes the texture *key* — a string, which is the form
          // this document has always stored — and the `invert` flag second, so
          // the two fields are a prefix of Phaser's own argument list and
          // nothing is printed that the document does not hold. The three
          // arguments after them are a view camera, a transform mode and a
          // scale factor, every one of which would have to be invented.
          //
          // A mask with nothing to sample adds no pass at all; see
          // `maskTextureKeyFor` for why that is not the placeholder.
          // Non-null by construction: `drawable` above dropped every mask
          // this answers null for.
          const maskKey = this.maskTextureKeyFor(effect.assetId);
          if (maskKey) list.addMask(maskKey, effect.invert);
          break;
        }
      }
    }
  }

  /**
   * Brings one emitter in line with its node, and decides whether it runs.
   *
   * Running is a single condition rather than several: preview has to be on,
   * *and* there has to be a real image to throw. Without the second half an
   * emitter with no image chosen would spray the 96px marker across the scene,
   * which is neither what the document says nor anything a user asked for.
   *
   * The marker is shown exactly when the emitter is not — one field, two
   * controls, never two notions of the same state.
   */
  private applyEmitter(
    group: Phaser.GameObjects.Container,
    props: ParticlesProps,
    blend: BlendMode,
    key: string,
  ): void {
    const emitter = this.emitters.get(key);
    if (!emitter) return;

    const config = this.emitterConfigFor(props, blend);
    const signature = JSON.stringify(config);
    // `setConfig` calls `resetCounters`, which restarts the flow — so applying
    // it on every store change would mean nothing ever visibly emitted.
    if (this.emitterConfigs.get(key) !== signature) {
      emitter.setConfig(config);
      this.emitterConfigs.set(key, signature);
    }

    const textureKey = this.textureKeyFor(this.syncing, props.assetId);
    const running = this.previewing && textureKey !== PLACEHOLDER_TEXTURE;
    if (running && !emitter.emitting) emitter.start();
    // `stop(true)` kills what is already in flight rather than letting it die
    // out over a lifespan: switching preview off has to put the canvas back
    // where it was immediately, which is the whole point of the toggle.
    if (!running && emitter.emitting) emitter.stop(true);

    this.markerOf(group).setVisible(!running);
  }

  /**
   * Points each following emitter at the object it follows, so a trail under ▶
   * is left behind a *moving* target rather than only drawn beside a still one.
   *
   * The wrapper already stands where the game will fire from — the target's
   * document position plus the offset, through `drawOffsets` — so the inner
   * emitter is told to follow the target's display object *less the position
   * that object stands at when nothing is moving it*. At rest that adds nothing;
   * while a tween holds the target it adds exactly how far the tween has taken
   * it, and the particles already in flight stay where they were fired, which
   * is Phaser's own trail and the export's.
   *
   * A pass of its own after `syncNodes` rather than a line in `applyEmitter`,
   * because an emitter can come before its target in the array and the target's
   * display object may be the one this very sync has just built.
   */
  private applyFollows(scene: SceneDoc, viewport: { width: number; height: number }): void {
    for (const node of scene.children) {
      if (node.type !== 'particles') continue;
      const emitter = this.emitters.get(node.id);
      if (!emitter) continue;
      const target = particleFollowOf(node, scene, true);
      const object = target ? this.displayObjects.get(target.id) : undefined;
      if (!target || !object) {
        if (emitter.follow !== null) emitter.stopFollow();
        continue;
      }
      // Where `applyNode` puts the target when no tween holds it — the same sum,
      // so the difference is zero whenever nothing is moving.
      const rest = scrollOffsetOf(scene, scrollFactorOf(target, true), viewport);
      emitter.startFollow(
        object,
        -(target.transform.x + rest.x),
        -(target.transform.y + rest.y),
      );
    }
  }

  /**
   * The node's settings as a Phaser emitter config.
   *
   * The texture and the frame go *in the config* rather than into a rebuild
   * signature: `setConfig` routes them to `setTexture` and `setEmitterFrame`,
   * so an emitter can be re-pointed in place — and a rebuild would kill every
   * live particle, which for a field like Lifespan means the canvas going
   * blank each time the number is nudged.
   */
  private emitterConfigFor(props: ParticlesProps, blend: BlendMode): Record<string, unknown> {
    const asset = findAsset(this.syncing, props.assetId);
    return {
      texture: this.textureKeyFor(this.syncing, props.assetId),
      frame: resolveFrame(asset, props.frame),
      lifespan: props.lifespan,
      speed: { min: props.speedMin, max: props.speedMax },
      angle: { min: props.angleMin, max: props.angleMax },
      scale: { start: props.scaleStart, end: props.scaleEnd },
      alpha: { start: props.alphaStart, end: props.alphaEnd },
      quantity: props.quantity,
      frequency: props.frequency,
      gravityX: props.gravityX,
      gravityY: props.gravityY,
      tint: hexToNumber(props.tint),
      // Resolved rather than read raw, so a pre-v15 emitter keeps the mode it
      // was written with and a current one reads the node's field — and so the
      // canvas and the exporter's own config literal say the same thing.
      blendMode: blend,
    };
  }

  /**
   * Recomputes a container's local bounds from its children and hands them to
   * Phaser as the container's size and hit area.
   *
   * The hit area is offset rather than centred: a container's origin is its
   * transform point, not the middle of its contents, so a group whose children
   * all sit to one side of it would otherwise be grabbable everywhere except
   * where it is drawn. Phaser measures a custom hit area from
   * (-displayOrigin), which is what the half-size shift below undoes.
   */
  private applyContainerBounds(
    group: Phaser.GameObjects.Container,
    id: string,
  ): void {
    this.publishContainerBounds(group, id, this.measureContainer(group));
  }

  /**
   * The half of the above that does not measure.
   *
   * A tilemap's box is *known* rather than measured — it is the grid times the
   * tile size — so it publishes through here instead. Sharing the tail is what
   * keeps the half-size hit-area shift written once: a second copy of it is a
   * second chance to get the sign wrong, and a wrong sign is a map grabbable
   * everywhere except where it is drawn.
   */
  private publishContainerBounds(
    group: Phaser.GameObjects.Container,
    id: string,
    bounds: Phaser.Geom.Rectangle,
  ): void {
    this.containerBounds.set(id, bounds);
    group.setSize(bounds.width, bounds.height);

    const area = group.input?.hitArea;
    if (area instanceof Phaser.Geom.Rectangle) {
      area.setTo(
        bounds.x + bounds.width / 2,
        bounds.y + bounds.height / 2,
        bounds.width,
        bounds.height,
      );
    }
  }

  /** The union of the container's children, in the container's own space. */
  private measureContainer(
    group: Phaser.GameObjects.Container,
  ): Phaser.Geom.Rectangle {
    let bounds: Phaser.Geom.Rectangle | null = null;

    for (const child of group.list as Renderable[]) {
      const box = transformedBounds(this.localRectOf(child), child.getLocalTransformMatrix());
      bounds = bounds ? Phaser.Geom.Rectangle.Union(bounds, box) : box;
    }

    return (
      bounds ??
      new Phaser.Geom.Rectangle(
        -EMPTY_GROUP_SIZE / 2,
        -EMPTY_GROUP_SIZE / 2,
        EMPTY_GROUP_SIZE,
        EMPTY_GROUP_SIZE,
      )
    );
  }

  /**
   * The object's extent in its own unscaled local space.
   *
   * Everything but a container is drawn from its centre, so its box is simply
   * its size around the origin. A container's box is whatever its children
   * happen to occupy, which `measureContainer` worked out in the same pass that
   * drew them.
   */
  private localRectOf(object: Renderable): Phaser.Geom.Rectangle {
    if (object instanceof Phaser.GameObjects.Container) {
      const id = object.getData('nodeId') as string | undefined;
      const bounds = id ? this.containerBounds.get(id) : undefined;
      if (bounds) return bounds;
    }
    const { width, height } = object;
    // No tilemap case, and that is not an omission. A tilemap draws as a
    // Container of layers whose box `applyNode` publishes into
    // `containerBounds`, so a map is answered by the branch above before it ever
    // reaches here — which is what keeps its top-left origin expressed in one
    // place rather than two. A bare `TilemapLayer` only ever appears as a child
    // of that container, and nothing measures those.
    return new Phaser.Geom.Rectangle(-width / 2, -height / 2, width, height);
  }

  /** The object's axis-aligned box in world space, containers included. */
  private worldBoundsOf(object: Renderable): Phaser.Geom.Rectangle {
    return transformedBounds(this.localRectOf(object), object.getWorldTransformMatrix());
  }

  /**
   * Keeps the input hit area in step with the object's size. Without this, a
   * resized object stays clickable only at its original dimensions — and a text
   * object, whose size follows its content, drifts out of step as you type.
   */
  private applyHitArea(object: Renderable): void {
    // A container's hit area is its children's box, which applyContainerBounds
    // has already set — its own width/height mean nothing here.
    if (object instanceof Phaser.GameObjects.Container) return;

    const area = object.input?.hitArea;
    if (!area) return;

    const { width, height } = object;

    if (area instanceof Phaser.Geom.Ellipse) {
      area.setPosition(width / 2, height / 2);
      area.setSize(width, height);
    } else if (area instanceof Phaser.Geom.Rectangle) {
      area.setTo(0, 0, width, height);
    }
  }

  private updateSelectionOutline(): void {
    const state = useEditorStore.getState();
    const targets = state.selectedIds
      .map((id) => this.displayObjects.get(id))
      .filter((object): object is Renderable => object !== undefined && object.visible);

    targets.forEach((target, index) => {
      // The same box the scale handle and the hit area are built from, rather
      // than Phaser's getBounds(): a Container's getBounds() collapses to a
      // point when it is empty, and an empty group is exactly the one you most
      // need to see the outline of.
      const bounds = this.worldBoundsOf(target);
      this.outlineAt(index)
        .setVisible(true)
        .setPosition(bounds.x, bounds.y)
        .setSize(bounds.width, bounds.height)
        // Constant on-screen thickness however far the camera is zoomed.
        .setStrokeStyle(2 / this.cameras.main.zoom, SELECTION_COLOR);
    });

    for (let index = targets.length; index < this.selectionOutlines.length; index += 1) {
      this.selectionOutlines[index].setVisible(false);
    }

    // Both handles belong to a single object's own frame; with several selected
    // there is no one corner for one to sit on and no one pivot for the other
    // to turn about. See `beginScale` and `beginRotate` — one gate, so the two
    // cannot disagree about when they exist.
    const primary = primaryId(state);
    const handleTarget =
      state.selectedIds.length === 1 && primary && !state.paintingId
        ? this.displayObjects.get(primary)
        : undefined;
    if (handleTarget && handleTarget.visible) {
      this.updateScaleHandle(handleTarget);
      this.updateRotateHandle(handleTarget);
    } else {
      this.scaleHandle.setVisible(false);
      this.rotateHandle.setVisible(false);
    }
  }

  /**
   * Parks the rotate knob beyond the middle of the selected object's top edge.
   *
   * The direction is taken from the world matrix rather than from any stored
   * angle, so a container's rotation, scale and depth all compose into it for
   * free — the same reason `cornerOf` transforms a point instead of adding
   * rotations up.
   */
  private updateRotateHandle(target: Renderable): void {
    const { zoom } = this.cameras.main;
    const size = ROTATE_HANDLE_SIZE / zoom;
    const touch = HANDLE_TOUCH_SIZE / zoom;

    const rect = this.localRectOf(target);
    const midX = (rect.x + rect.right) / 2;
    const matrix = target.getWorldTransformMatrix();
    const edge = matrix.transformPoint(midX, rect.y);
    // A second point one unit further up the object's own axis, so the
    // direction survives any rotation and any scale.
    const above = matrix.transformPoint(midX, rect.y - 1);
    const dx = above.x - edge.x;
    const dy = above.y - edge.y;
    // A collapsed scale still has a direction to park along; fall back to
    // straight up rather than dividing by zero.
    const length = Math.hypot(dx, dy);
    const unitX = length === 0 ? 0 : dx / length;
    const unitY = length === 0 ? -1 : dy / length;
    const reach = ROTATE_HANDLE_OFFSET / zoom;

    this.rotateHandle
      .setVisible(true)
      .setPosition(edge.x + unitX * reach, edge.y + unitY * reach)
      // `setRadius`, not `setDisplaySize`: it resizes the geometry and with it
      // `width`/`height`, so the hit area below stays in world units. Scaling
      // the knob instead would leave the hit area in *scaled* units and make
      // the 44px target wrong by the zoom squared.
      .setRadius(size / 2)
      .setStrokeStyle(1 / zoom, 0x0d1117);

    // The same rule as the scale handle: resizing does not carry the hit area,
    // and the hit area is what the finger actually hits.
    const area = this.rotateHandle.input?.hitArea;
    if (area instanceof Phaser.Geom.Rectangle) {
      const pad = (touch - size) / 2;
      area.setTo(-pad, -pad, touch, touch);
    }
  }

  /** The pooled outline for the nth selected object, created on first use. */
  private outlineAt(index: number): Phaser.GameObjects.Rectangle {
    let outline = this.selectionOutlines[index];
    if (!outline) {
      outline = this.add
        .rectangle(0, 0, 10, 10)
        .setOrigin(0)
        .setStrokeStyle(2, SELECTION_COLOR)
        .setFillStyle()
        .setDepth(1000)
        .setVisible(false);
      this.selectionOutlines[index] = outline;
    }
    return outline;
  }

  /**
   * Parks the scale handle on the selected object's bottom-right corner.
   *
   * On the object's *own* corner, not the corner of the axis-aligned selection
   * box: for a rotated object those are different points, and the handle has to
   * sit where the maths in `applyScale` thinks it is or the object jumps when
   * you grab it.
   *
   * Everything is divided by the camera zoom so the handle keeps one size on
   * screen. A handle that shrank with the scene would be untappable at the zoom
   * levels where precise sizing matters most.
   */
  private updateScaleHandle(target: Renderable): void {
    const { zoom } = this.cameras.main;
    const size = HANDLE_SIZE / zoom;
    const touch = HANDLE_TOUCH_SIZE / zoom;
    const corner = this.cornerOf(target);

    this.scaleHandle
      .setVisible(true)
      .setPosition(corner.x, corner.y)
      .setSize(size, size)
      .setStrokeStyle(1 / zoom, 0x0d1117);

    // setSize does not carry the hit area with it, and the hit area is what the
    // finger actually hits — it stays the touch target's size, centred on the
    // much smaller square that is drawn.
    const area = this.scaleHandle.input?.hitArea;
    if (area instanceof Phaser.Geom.Rectangle) {
      const pad = (touch - size) / 2;
      area.setTo(-pad, -pad, touch, touch);
    }
  }
}
