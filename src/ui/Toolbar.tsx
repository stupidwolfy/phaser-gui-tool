import { hasMotionIn, useEditorStore } from '../core/store';
import { supportsFileSystemAccess } from '../io/fileIO';

export interface ToolbarActions {
  onNew: () => void;
  onOpen: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onExportSceneTs: () => void;
  onExportSceneJs: () => void;
  onExportHtml: () => void;
  onExportOffline: () => void;
  onExportBundle: () => void;
}

/**
 * A magnet, drawn rather than typed.
 *
 * The rest of the toolbar is Unicode glyphs, but no text-presentation magnet
 * exists — the emoji one renders in colour, so it ignores the active state's
 * white foreground and looks wrong in a row of monochrome controls. A dozen
 * lines of SVG inherit `currentColor` and render identically everywhere.
 */
function SnapIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {/* A horseshoe, open downward, with the tips left square: at 14px the
          poles cannot be distinguished by colour the way a real magnet icon
          does it, so the shape has to carry it alone. */}
      <path
        d="M4 13.2V8a4 4 0 0 1 8 0v5.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
      />
    </svg>
  );
}

/**
 * The grid, as four lines.
 *
 * A hash rather than a checkerboard: at 14px the squares of a drawn grid merge
 * into a grey block, while four strokes stay four strokes. Like the magnet it
 * is SVG inheriting `currentColor`, so it follows the toggle's active state
 * instead of fighting it the way an emoji would.
 */
function GridIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d="M6 2v12M10 2v12M2 6h12M2 10h12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      />
    </svg>
  );
}

/**
 * Play and stop, as one glyph that swaps.
 *
 * A triangle and a square, drawn rather than typed for the reason the magnet
 * and the grid are: ▶ and ■ have emoji presentations that render in colour on
 * some platforms and ignore the active state's white foreground. The shape
 * changes with the state rather than only the highlight, because "is it
 * previewing" is answered from across the room by a square-versus-triangle and
 * not by a shade of blue.
 */
function PreviewIcon({ playing }: { playing: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {playing ? (
        <rect x="3.5" y="3.5" width="9" height="9" fill="currentColor" />
      ) : (
        <path d="M4 2.5 13 8l-9 5.5Z" fill="currentColor" />
      )}
    </svg>
  );
}

/**
 * Run the game: a triangle inside a screen.
 *
 * Drawn rather than typed for the reason the three above it are, and shaped
 * against `PreviewIcon` rather than in isolation. Preview and Play are two
 * different things — one animates the *document's* canvas, the other runs a
 * *game* in a document of its own — and a second bare triangle beside the first
 * would say they were the same thing at a glance. The frame around it is the
 * whole distinction: something else's screen, with something playing on it.
 */
function PlayIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect
        x="1.6"
        y="2.6"
        width="12.8"
        height="10.8"
        rx="1.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path d="M6.6 5.6 11 8l-4.4 2.4Z" fill="currentColor" />
    </svg>
  );
}

/**
 * Top bar.
 *
 * On a phone this keeps only what you reach for mid-edit — history, fit, save —
 * because the full set overflowed a 390px screen and clipped the Save button.
 * Everything else moves to the File sheet.
 */
export function Toolbar({
  actions,
  compact,
}: {
  actions: ToolbarActions;
  compact: boolean;
}) {
  const dirty = useEditorStore((s) => s.dirty);
  const canUndo = useEditorStore((s) => s.past.length > 0);
  const canRedo = useEditorStore((s) => s.future.length > 0);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const snapEnabled = useEditorStore((s) => s.snapEnabled);
  const setSnapEnabled = useEditorStore((s) => s.setSnapEnabled);
  const gridEnabled = useEditorStore((s) => s.gridEnabled);
  const setGridEnabled = useEditorStore((s) => s.setGridEnabled);
  const previewMotion = useEditorStore((s) => s.previewMotion);
  const setPreviewMotion = useEditorStore((s) => s.setPreviewMotion);
  // Only a project with something that moves gets the button — an animation
  // clip, or an emitter anywhere in it. A 390px toolbar already clips when
  // everything is shown, and a control that can only ever do nothing is worth
  // less than the width it costs — while a project that *does* move needs it in
  // the toolbar rather than a panel, because on a phone a panel is a sheet
  // covering the canvas you are trying to watch.
  const hasMotion = useEditorStore((s) => hasMotionIn(s.project));
  const playGameRunning = useEditorStore((s) => s.playGameRunning);
  const setPlayGameRunning = useEditorStore((s) => s.setPlayGameRunning);

  return (
    <header className="toolbar" role="toolbar" aria-label="Project tools">
      <div className="toolbar__brand">
        <span className="toolbar__logo" aria-hidden="true">
          ◆
        </span>
        {!compact && <span className="toolbar__title">Phaser GUI Tool</span>}
        {/* Beside the name rather than at the far end: on a 390px toolbar the
            far end is Save, which already only just fits, and here Help costs
            the width of one glyph in both layouts. One press at every width is
            the requirement, so it is never moved into the File sheet. */}
        <HelpButton />
      </div>

      {!compact && <ProjectNameField />}

      {/* Nothing is stored on a server, so an explicit unsaved marker carries
          more weight here than it would in an app with a backend. */}
      <span
        className={`toolbar__dirty ${dirty ? 'is-dirty' : ''}`}
        title={dirty ? 'Unsaved changes' : 'No unsaved changes'}
        aria-label={dirty ? 'Unsaved changes' : 'No unsaved changes'}
      >
        {dirty ? '●' : ''}
      </span>

      <div className="toolbar__spacer" />

      <div className="toolbar__group">
        <button className="btn" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
          ↶
        </button>
        <button className="btn" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
          ↷
        </button>
        {/* In the toolbar rather than the tree or the inspector because it is
            the one group that survives the compact layout: snapping changes what
            a drag does, so it has to be reachable without opening a panel — on a
            phone the panels are modal sheets covering the canvas you are
            dragging on. */}
        <button
          className={`btn btn--toggle ${snapEnabled ? 'is-active' : ''}`}
          aria-pressed={snapEnabled}
          onClick={() => setSnapEnabled(!snapEnabled)}
          title={snapEnabled ? 'Snapping on' : 'Snapping off'}
          aria-label="Snap to objects"
        >
          <SnapIcon />
        </button>
        {/* Beside the magnet because it is the same kind of control — what a
            drag does — and because the two are read together: which of them is
            lit is the whole answer to "why did it land there". The pitch itself
            is a number you set once, so it stays in the Scene panel. */}
        <button
          className={`btn btn--toggle ${gridEnabled ? 'is-active' : ''}`}
          aria-pressed={gridEnabled}
          onClick={() => setGridEnabled(!gridEnabled)}
          title={gridEnabled ? 'Grid on' : 'Grid off'}
          aria-label="Snap to grid"
        >
          <GridIcon />
        </button>
        {hasMotion && (
          <button
            className={`btn btn--toggle ${previewMotion ? 'is-active' : ''}`}
            aria-pressed={previewMotion}
            onClick={() => setPreviewMotion(!previewMotion)}
            title={
              previewMotion
                ? 'Preview motion is on — stop passive canvas animation'
                : 'Preview motion — animate sprites, particles, and tweens without changing the document'
            }
            aria-label="Preview motion"
          >
            <PreviewIcon playing={previewMotion} />
          </button>
        )}
        {/* In both layouts, where every other export control is desktop-only.
            Play is worth most on the device where downloading an .html and
            finding something to open it with is hardest — and unlike the three
            Export buttons it produces nothing to file away, so it costs the
            File sheet nothing to leave it here.

            An action rather than a toggle: the overlay covers this whole bar,
            so the way out belongs on the surface the mode has taken, which is
            the rule that put the way out of paint mode on the tile bar. */}
        <button
          className={`btn btn--play ${playGameRunning ? 'is-running' : ''}`}
          onClick={() => setPlayGameRunning(true)}
          title="Play game — run the exported game without changing the document"
          aria-label="Play game"
          aria-haspopup="dialog"
          data-state={playGameRunning ? 'running' : 'stopped'}
        >
          <PlayIcon />
        </button>
      </div>

      <div className="toolbar__group">
        {!compact && (
          <>
            <button className="btn" onClick={actions.onNew} title="New project">
              New
            </button>
            <button className="btn" onClick={actions.onOpen} title="Open a project file">
              Open
            </button>
          </>
        )}
        <button className="btn btn--primary" onClick={actions.onSave} title="Save (Ctrl+S)">
          Save
        </button>
        {!compact && (
          <button className="btn" onClick={actions.onSaveAs} title="Save to a new file">
            Save As
          </button>
        )}
      </div>

      {!compact && (
        <div className="toolbar__group">
          <span className="toolbar__groupLabel">Export</span>
          <button
            className="btn"
            onClick={actions.onExportSceneTs}
            title="Export a TypeScript Phaser Scene class"
            aria-label="Export TypeScript scene"
          >
            .ts
          </button>
          <button
            className="btn"
            onClick={actions.onExportSceneJs}
            title="Export a JavaScript Phaser Scene class"
            aria-label="Export JavaScript scene"
          >
            .js
          </button>
          <button
            className="btn"
            onClick={actions.onExportHtml}
            title="Export a smaller game page that loads Phaser from the internet"
            aria-label="Export runnable HTML page"
          >
            .html
          </button>
          <button
            className="btn"
            onClick={actions.onExportOffline}
            title="Include Phaser so the game plays without internet access"
            aria-label="Export offline HTML game"
          >
            Offline
          </button>
          <button
            className="btn"
            onClick={actions.onExportBundle}
            title="Export a ready-to-build project with the assets as files"
            aria-label="Export project bundle"
          >
            .zip
          </button>
        </div>
      )}
    </header>
  );
}

function HelpButton() {
  const openHelp = useEditorStore((s) => s.openHelp);
  return (
    <button
      className="btn toolbar__help"
      onClick={() => openHelp()}
      title="Help (?)"
      aria-label="Help"
      aria-haspopup="dialog"
    >
      ?
    </button>
  );
}

function ProjectNameField() {
  const name = useEditorStore((s) => s.project.name);
  const renameProject = useEditorStore((s) => s.renameProject);
  return (
    <input
      className="toolbar__name"
      value={name}
      aria-label="Project name"
      onChange={(event) => renameProject(event.target.value)}
    />
  );
}

/** The mobile File sheet: the document actions the compact toolbar drops. */
export function FilePanel({ actions }: { actions: ToolbarActions }) {
  const name = useEditorStore((s) => s.project.name);
  const fileName = useEditorStore((s) => s.fileName);
  const dirty = useEditorStore((s) => s.dirty);
  const renameProject = useEditorStore((s) => s.renameProject);

  return (
    <div className="panel">
      <label className="field">
        <span className="field__label">Project name</span>
        <input
          className="field__input"
          value={name}
          onChange={(event) => renameProject(event.target.value)}
        />
      </label>

      <div className="panel__section">File</div>
      <div className="stack">
        <button className="btn btn--primary btn--block" onClick={actions.onSave}>
          Save to device
        </button>
        <button className="btn btn--block" onClick={actions.onOpen}>
          Open project…
        </button>
        {/* Without the File System Access API every save is a fresh download,
            so a separate "Save As" would do exactly the same thing. */}
        {supportsFileSystemAccess() && (
          <button className="btn btn--block" onClick={actions.onSaveAs}>
            Save as new file…
          </button>
        )}
        <button className="btn btn--block" onClick={actions.onNew}>
          New project
        </button>
      </div>

      <div className="panel__section">Export to Phaser</div>
      <div className="stack">
        <button className="btn btn--block" onClick={actions.onExportSceneTs}>
          Scene class (.ts)
        </button>
        <button className="btn btn--block" onClick={actions.onExportSceneJs}>
          Scene class (.js)
        </button>
        <button className="btn btn--block" onClick={actions.onExportHtml}>
          Playable game page (.html)
        </button>
        <button className="btn btn--block" onClick={actions.onExportOffline}>
          Offline game (.html)
        </button>
        <button className="btn btn--block" onClick={actions.onExportBundle}>
          Project bundle (.zip)…
        </button>
      </div>
      <p className="hint">
        The .ts and .js files are ES modules that drop into an existing Phaser project.
        Playable game page loads Phaser online. Offline game includes Phaser in a larger file. The bundle
        is a ready-to-build project with every image, sound and font as a file.
      </p>

      <p className="hint">
        {fileName ? `Last file: ${fileName}. ` : ''}
        {dirty ? 'You have unsaved changes.' : 'No unsaved changes.'}
      </p>
      <p className="hint">
        Check downloads after saving without a file picker. Nothing is uploaded.
      </p>
    </div>
  );
}
