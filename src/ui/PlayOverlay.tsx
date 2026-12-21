import { IssueSummary } from './IssueSummary';
import { useEffect, useMemo, useRef, useState } from 'react';
import { activeScene, useEditorStore } from '../core/store';
import { generateRunnableHtml } from '../io/exportPhaser';
import { assertProjectExportable } from '../core/validation';

/**
 * The runtime the game runs on, as a URL this page can hand to a `<script>`.
 *
 * The exported `.html` fetches Phaser from a CDN pinned to the version the
 * project records, and Play cannot: this editor is offline-capable, is served
 * from Pages, and has never made a network request in its life. A Play button
 * that fails on a plane is not this editor's Play button. So the overlay hands
 * `generateRunnableHtml` the copy the app itself ships.
 *
 * Two things about this import are deliberate and neither is obvious.
 *
 * It is the *minified IIFE* build rather than the ESM one, because the page
 * this runs is unchanged from the file a user downloads: a classic `<script>`
 * that expects `window.Phaser` to exist by the time the next one runs.
 *
 * And it is reached by path rather than by specifier because Phaser's package
 * `exports` map has no deep entry — `"."` and `"./package.json"` only — so
 * `import 'phaser/dist/phaser.min.js?url'` does not resolve at all. It is the
 * same file `tests/export.spec.ts` has been answering the CDN with since the
 * export existed, which is what makes Play that harness rather than a second
 * way of running a project.
 *
 * The one honest difference from a downloaded export, recorded rather than
 * hidden: that file runs under the Phaser the *project* pins, and this runs
 * under the Phaser the *editor* bundles. For anything made in this editor they
 * are the same version.
 */
import phaserRuntimeUrl from '../../node_modules/phaser/dist/phaser.min.js?url';

/**
 * The exported game, running over the editor.
 *
 * Sixteen iterations have emitted behaviour this editor refuses to run — a body
 * is drawn and never simulated, a camera drawn and never applied, a touch
 * button drawn and never pressed, a rule emitted and never fired. Every one of
 * those refusals has the same reason: a simulating canvas rewrites the numbers
 * the document is made of, and there is no version of "run it for a moment"
 * that leaves the document alone.
 *
 * None of that weakens here, because **none of it happens on that canvas**. The
 * game runs in a document of its own, in a sandboxed iframe, and Stop throws
 * that document away. The editor's canvas goes on refusing to simulate
 * underneath, for exactly the reason it always did; what is new is a window
 * onto what the export already produced.
 *
 * Four consequences worth having in mind before editing this file:
 *
 * - **The page is generated once, on the press**, and there is no hot-reload
 *   question to answer because the overlay covers every control that could
 *   make an edit — the toolbar, the tree and the inspector alike. A running
 *   game is a game rather than a mirror of the document, and Stop then Play is
 *   the whole of the edit-to-run path.
 * - **Restart is a new realm, not a resumed one.** Re-keying the iframe throws
 *   away every texture, timer, tween, listener and sound the old one held,
 *   which is why there is no teardown here to write — the four bookkeeping maps
 *   `EditorScene` keeps on SHUTDOWN exist because a texture outlives a scene,
 *   and nothing outlives a discarded document.
 * - **`sandbox="allow-scripts"` gives the frame an opaque origin**, so the game
 *   cannot reach `parent`, `localStorage` or the autosaved draft. A classic
 *   script from this origin still loads (no CORS on those), WebGL still works,
 *   and `phaserRuntimeUrl` is absolute so srcdoc's inherited base URL is not a
 *   question. What it costs is an error channel: the overlay cannot read the
 *   frame, and giving the page one would mean changing the bytes the export
 *   ships — which is the one property this feature exists to preserve. Errors
 *   go to the browser console, named by frame, which is where a developer tool
 *   should put them.
 * - **The game takes the keyboard after its canvas is focused.** Stop therefore
 *   remains the dependable way out. Escape also closes the dialog while focus
 *   is on its control bar, but keystrokes sent into the sandboxed game belong
 *   to the game — which is right, since a driven object uses the arrow keys.
 */
export function PlayOverlay() {
  const playGameRunning = useEditorStore((s) => s.playGameRunning);
  if (!playGameRunning) return null;
  return <PlayFrame />;
}

/**
 * Split from the toggle above so that the whole of this — the generated page
 * included — is built when Play is pressed and discarded when it is stopped.
 * Held in the outer component instead, a `useMemo` would keep a multi-megabyte
 * string alive for the rest of the session on a project nobody is playing.
 */
function PlayFrame() {
  const setPlayGameRunning = useEditorStore((s) => s.setPlayGameRunning);
  const stopRef = useRef<HTMLButtonElement>(null);
  /** Bumping this re-keys the iframe, which is the whole of Restart. */
  const [run, setRun] = useState(0);
  const returnFocus = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);

  /**
   * The document as it was when this run began.
   *
   * Read through `getState()` rather than through a selector on purpose: this
   * component deliberately does **not** subscribe to the project. Nothing on
   * screen can edit it while the overlay is up, so a subscription could only
   * ever cost a re-render and a regenerated multi-megabyte string on a store
   * change nobody asked for — an autosave landing, say.
   */
  const { html, sceneName } = useMemo(() => {
    const { project } = useEditorStore.getState();
    // Belt-and-braces with the store gate: Restart and future Play entry points
    // use precisely the same pure export validation as downloaded formats.
    assertProjectExportable(project);
    return {
      html: generateRunnableHtml(project, phaserRuntimeUrl),
      sceneName: activeScene(project).name,
    };
  }, [run]);

  // Focus the way out, for the moment before the game claims the keyboard and
  // for every moment after a press on this bar brings it back. A sandboxed
  // frame cannot participate in the parent dialog's focus trap, so it is
  // removed from sequential focus and the game remains reachable by pointer.
  // Stop rather than Restart is the safe initial target: it restores the editor.
  useEffect(() => {
    stopRef.current?.focus();
    return () => {
      if (returnFocus.current?.isConnected) returnFocus.current.focus();
    };
  }, []);

  const stop = () => setPlayGameRunning(false);

  return (
    <div
      className="play"
      role="dialog"
      aria-modal="true"
      aria-label="Play game"
      data-state="running"
      onKeyDown={(event) => {
        if (event.key === 'Escape') stop();
      }}
    >
      <div className="play__bar">
        <span className="play__title" id="play-title">
          Play game running · {sceneName}
        </span>
        <IssueSummary inPlayBar />
        <button
          className="btn"
          onClick={() => setRun((current) => current + 1)}
          title="Restart Play game from the authored document"
          aria-label="Restart"
        >
          <span aria-hidden="true">↻</span> Restart
        </button>
        <button
          ref={stopRef}
          className="btn btn--primary"
          onClick={stop}
          title="Stop Play game and return to the unchanged document"
          aria-label="Stop"
        >
          <span aria-hidden="true">■</span> Stop
        </button>
      </div>
      {/*
        srcdoc rather than a blob URL: no origin-partitioning question to reason
        about and no URL to revoke, and the ~5 MB localStorage draft already
        caps a project well inside what an attribute holds comfortably. If that
        ever stops being true the swap is one line.
      */}
      <iframe
        key={run}
        className="play__frame"
        title={`${sceneName} — Play game running`}
        tabIndex={-1}
        sandbox="allow-scripts"
        srcDoc={html}
      />
    </div>
  );
}
