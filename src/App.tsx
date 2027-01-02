import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type Phaser from 'phaser';
import phaserRuntimeUrl from '../node_modules/phaser/dist/phaser.min.js?url';
import phaserLicense from '../node_modules/phaser/LICENSE.md?raw';
import { templateProject, type RunArtwork, type RunProfile, type Template } from './core/padRun';
import type { RunGenre } from './promptGame/protocol';
import { useEditorStore } from './core/store';
import { BrowserDraft, emptyDraft } from './io/autosave';
import { type FileHandle, ProjectParseError, downloadFile, encodeDataUrl, openProject, saveProject } from './io/fileIO';
import {
  exportFileName,
  generateRunnableHtml,
  generateScene,
  type SceneLanguage,
} from './io/exportPhaser';
import { Viewport, fitView, resetZoom, zoomView } from './editor/Viewport';
import { ZoomBar } from './ui/ZoomBar';
import { Inspector } from './ui/Inspector';
import { Layout } from './ui/Layout';
import { HelpDialog } from './ui/HelpDialog';
import { ExportBundleDialog } from './ui/ExportBundleDialog';
import { PlayOverlay } from './ui/PlayOverlay';
import { IssueSummary } from './ui/IssueSummary';
import { ProjectValidationError, validateProject } from './core/validation';
import { SceneTree } from './ui/SceneTree';
import { FOCUS_TREE_FILTER_EVENT } from './ui/treeFilter';
import { FilePanel, Toolbar, type ToolbarActions } from './ui/Toolbar';
import { useIsMobile } from './ui/useMediaQuery';

/** Arrow-key nudge, in scene pixels; Shift takes the coarse step. */
const COARSE_NUDGE = 10;
const NUDGE_IDLE_MS = 600;
const PromptGameDialog = lazy(() => import('./promptGame/PromptGameDialog'));
const NUDGE_STEPS: Record<string, { dx: number; dy: number }> = {
  ArrowLeft: { dx: -1, dy: 0 },
  ArrowRight: { dx: 1, dy: 0 },
  ArrowUp: { dx: 0, dy: -1 },
  ArrowDown: { dx: 0, dy: 1 },
};

export default function App({ active, onThree, onMixed, managed = false }: {
  active: boolean;
  onThree?: (create: boolean) => void;
  onMixed?: () => void;
  managed?: boolean;
}) {
  const isMobile = useIsMobile();
  const gameRef = useRef<Phaser.Game | null>(null);
  // File capabilities belong to the active document, never to undo history,
  // serialized project data or a previously mounted editor.
  const destination = useRef<FileHandle | null>(null);
  const fileBusy = useRef(false);
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((current) => (current === message ? null : current)), 3200);
  }, []);

  const [draftStatus, setDraftStatus] = useState(emptyDraft);
  const [draft] = useState(() => new BrowserDraft(setDraftStatus));
  const [recovery, setRecovery] = useState(managed ? 'ready' : 'loading');
  const [fileStatus, setFileStatus] = useState('No file attached');

  useEffect(() => {
    if (active) gameRef.current?.resume();
    else gameRef.current?.pause();
  }, [active]);

  useEffect(() => {
    if (managed) return;
    let alive = true;
    let unsubscribe: (() => void) | undefined;
    void draft.open().then(recovered => {
      if (!alive) return;
      if (recovered) {
        useEditorStore.getState().loadProject(recovered, null, true);
        setFileStatus('Unsaved file changes');
      }
      unsubscribe = useEditorStore.subscribe((state, previous) => {
        if (state.project !== previous.project && state.dirty) {
          setFileStatus('Unsaved file changes');
          draft.schedule(state.project);
        }
      });
      setRecovery('ready');
    }).catch(() => {
      if (alive) setRecovery('blocked');
    });
    return () => {
      alive = false;
      unsubscribe?.();
      draft.cancel();
    };
  }, [draft, managed]);

  const discardDraft = useCallback(() => {
    if (managed || draft.discard()) return true;
    notify('Cannot clear the browser draft. Your current project was kept.');
    return false;
  }, [draft, managed, notify]);

  // Browsers only honour this prompt when there is unsaved work and the user
  // has interacted with the page — exactly the case we care about.
  useEffect(() => {
    if (managed) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (useEditorStore.getState().dirty) event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [managed]);

  // Serialize file commands (including shortcuts), while still allowing edits.
  const busy = useCallback(() => {
    if (!fileBusy.current) return false;
    notify('Finish the current file operation first.');
    return true;
  }, [notify]);

  const handleSave = useCallback(
    async (forcePrompt: boolean) => {
      if (busy()) return;
      const { project, markSaved } = useEditorStore.getState();
      fileBusy.current = true;
      try {
        useEditorStore.getState().showValidationIssues(validateProject(project));
        const result = await saveProject(project, forcePrompt ? null : destination.current);
        if (result.kind === 'download') {
          // The browser can still cancel the transfer after the click.
          destination.current = null;
          setFileStatus('Download requested · Check downloads');
          notify(`Download requested for ${result.fileName}. Check your downloads.`);
        } else if (result.kind === 'written') {
          destination.current = result.handle;
          markSaved(result.fileName, project);
          if (!useEditorStore.getState().dirty) setFileStatus('File saved');
          notify(useEditorStore.getState().dirty
            ? `Saved ${result.fileName}. Newer edits are still unsaved.`
            : `Saved ${result.fileName}`);
        }
      } catch (error) {
        notify(error instanceof Error ? error.message : 'Could not save the project.');
      } finally {
        fileBusy.current = false;
      }
    },
    [busy, notify],
  );

  const handleOpen = useCallback(async () => {
    if (busy()) return;
    const { dirty, project } = useEditorStore.getState();
    if (dirty && !window.confirm('Discard unsaved changes and open another project?')) return;
    fileBusy.current = true;
    try {
      const result = await openProject();
      if (!result) return;
      if (useEditorStore.getState().project !== project) {
        notify('The project changed while opening a file. Your edits were kept. Try Open again.');
        return;
      }
      if (!discardDraft()) return;
      destination.current = result.handle;
      useEditorStore.getState().loadProject(result.project, result.fileName);
      setFileStatus('File opened');
      if (!managed) draft.schedule(result.project);
      fitView(gameRef.current);
      notify(`Opened ${result.fileName}`);
    } catch (error) {
      notify(
        error instanceof ProjectParseError
          ? error.message
          : 'Could not open that file.',
      );
    } finally {
      fileBusy.current = false;
    }
  }, [busy, notify, discardDraft, draft, managed]);

  const chooser = useRef<HTMLDialogElement>(null);
  const [creating, setCreating] = useState<'project' | 'scene' | null>(null);
  const [promptGame, setPromptGame] = useState(false);
  const [template, setTemplate] = useState<Template | 'threePadRun'>('blank');
  useEffect(() => {
    if (creating) chooser.current?.showModal();
  }, [creating]);

  function choose(kind: 'project' | 'scene') {
    if (busy()) return;
    setTemplate('blank');
    setCreating(kind);
  }

  const create = () => {
    chooser.current?.close();
    if (!creating || busy()) return;
    if (template === 'threePadRun') {
      onThree?.(true);
      return;
    }
    if (creating === 'scene') {
      useEditorStore.getState().addScene(template);
      return;
    }
    if (
      useEditorStore.getState().dirty &&
      !window.confirm('Discard unsaved changes and start a new project?')
    ) {
      return;
    }
    if (!discardDraft()) return;
    destination.current = null;
    useEditorStore.getState().resetProject(template);
    setFileStatus('No file attached');
    fitView(gameRef.current);
  };

  function applyPromptGame(profile: RunProfile, genre: RunGenre, artwork: RunArtwork) {
    if (busy() || (useEditorStore.getState().dirty &&
        !window.confirm('Discard unsaved changes and start a new project?'))) return false;
    const project = templateProject(genre, profile, artwork);
    if (!discardDraft()) return false;
    destination.current = null;
    useEditorStore.getState().loadProject(project, null, true);
    setFileStatus('No file attached');
    fitView(gameRef.current);
    return true;
  }

  // Keyboard shortcuts, skipped while a field has focus so Ctrl+Z still means
  // "undo my typing" inside an input.
  useEffect(() => {
    if (!active || recovery !== 'ready') return;
    // Held arrow keys repeat at the OS rate, and every repeat is a store edit.
    // One transaction per press-and-hold keeps a nudge to a single undo step,
    // the same way a drag does. The timer is the fallback for a keyup lost to
    // the window losing focus mid-press.
    let nudging = false;
    let nudgeTimer: number | undefined;

    const beginNudge = () => {
      if (!nudging) {
        nudging = true;
        useEditorStore.getState().beginTransaction();
      }
      window.clearTimeout(nudgeTimer);
      nudgeTimer = window.setTimeout(endNudge, NUDGE_IDLE_MS);
    };

    const endNudge = () => {
      window.clearTimeout(nudgeTimer);
      if (!nudging) return;
      nudging = false;
      useEditorStore.getState().endTransaction();
    };

    const nudge = (step: { dx: number; dy: number }, coarse: boolean) => {
      const store = useEditorStore.getState();
      if (store.selectedIds.length === 0) return;
      const distance = coarse ? COARSE_NUDGE : 1;
      beginNudge();
      store.nudgeSelection(step.dx * distance, step.dy * distance);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const inField =
        target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
      const store = useEditorStore.getState();

      // While the game is running there is no editor to drive: the overlay
      // covers the canvas, the tree and every panel, so a nudge or a delete
      // here would edit a document nobody can see. Every shortcut below is off.
      //
      // Above the field check and above the modifier block on purpose. Ctrl+Z
      // is deliberately not exempt the way it is inside an input — undoing a
      // step the user cannot see is worse than a shortcut that does nothing —
      // and Ctrl+S is the one thing genuinely lost, where pressing Stop first
      // is a press and an unnoticed undo is work.
      //
      // **And there is no Escape here**, which is the one place Play breaks
      // this editor's own convention: Escape backs out of paint mode, and out
      // of a selection, and it does not back out of a running game. The reason
      // is that the game takes the keyboard the moment it boots — Phaser
      // focuses its own canvas, so the iframe becomes this document's
      // `activeElement` and every key after that goes to the game rather than
      // here. That is correct: a driven object is read with the arrow keys, and
      // an editor that stole a key back would be an editor breaking the game it
      // is running.
      //
      // So a shortcut would work for the moment between the press and the boot
      // and never again, which is worse than one that never works — a
      // half-present behaviour reads as a broken one. The way out is the Stop
      // button the overlay draws, which is where a phone would have put it
      // anyway. This block stays because focus does come back out here: the
      // overlay's own bar is in this document, and a press on Restart leaves it
      // holding the keyboard until the next boot.
      if (store.playGameRunning) return;

      // Help is modal: while it is open no key reaches the editor behind it, or
      // an arrow pressed on a topic button would nudge an object nobody can
      // see. The dialog handles its own Escape.
      if (store.helpTopic !== null) return;
      // The bundle dialog is modal for the same reason, and handles its own
      // Escape the same way.
      if (store.bundleDialogOpen) return;

      // `?` is Shift+/ on most layouts, so it is matched by the character, and
      // above the modifier block only in the sense that it never carries Ctrl.
      if (event.key === '?' && !inField && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        store.openHelp();
        return;
      }

      // `/` is the filter's key in most tools with a search box. Matched by
      // the character, like `?`, and sent as an event because the Scene panel
      // is a sheet on a phone and only `Layout` knows how to open one.
      if (event.key === '/' && !inField && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        window.dispatchEvent(new Event(FOCUS_TREE_FILTER_EVENT));
        return;
      }

      if (event.ctrlKey || event.metaKey) {
        const key = event.key.toLowerCase();
        if (key === 's') {
          event.preventDefault();
          void handleSave(false);
        } else if (key === 'o') {
          event.preventDefault();
          void handleOpen();
        } else if (inField) {
          // Everything below is an editor command; inside a field the browser's
          // own undo, copy and paste are what the user means.
          return;
        } else if (key === 'z') {
          event.preventDefault();
          if (event.shiftKey) store.redo();
          else store.undo();
        } else if (key === 'd') {
          event.preventDefault();
          store.duplicateSelection();
        } else if (key === 'c') {
          event.preventDefault();
          store.copySelection();
        } else if (key === 'v') {
          event.preventDefault();
          store.pasteNode();
        } else if (key === 'a') {
          // Top-level objects only: anything nested is already covered by the
          // group holding it. See `selectAll`.
          event.preventDefault();
          store.selectAll();
        } else if (key === 'g') {
          event.preventDefault();
          store.groupSelection();
        }
        return;
      }

      if (inField) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        // Paint mode first: Escape means "back out of what I am in", and the
        // mode is the innermost thing to be in. Clearing the selection under it
        // would leave the canvas painting a map the inspector no longer shows.
        if (store.paintingId) store.setPainting(null);
        else store.select(null);
        return;
      }

      // The editor's own view, not the document, so these sit above the paint
      // guard: zooming in to lay a tile is exactly what a painter wants. Bare
      // keys rather than Ctrl+=/−, which belong to the browser's page zoom —
      // taking those would break the one zoom a low-vision user relies on.
      if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        if (event.key === '=' || event.key === '+') {
          event.preventDefault();
          zoomView(gameRef.current, 1);
          return;
        }
        if (event.key === '-' || event.key === '_') {
          event.preventDefault();
          zoomView(gameRef.current, -1);
          return;
        }
        if (event.key === '0') {
          event.preventDefault();
          resetZoom(gameRef.current);
          return;
        }
        if (event.key === '!') {
          event.preventDefault();
          fitView(gameRef.current);
          return;
        }
      }

      // Every shortcut below edits the *selection*, and while a map is being
      // painted the press that would have chosen one lays a tile instead — so
      // deleting, duplicating or nudging here would act on whatever was
      // selected before the mode began, which is not what the user is looking
      // at. The undo keys are deliberately above this line.
      if (store.paintingId) return;

      if (
        (event.key === 'Delete' || event.key === 'Backspace') &&
        store.selectedIds.length > 0
      ) {
        event.preventDefault(); // Backspace still means "go back" in some browsers.
        store.deleteSelection();
        return;
      }

      const step = NUDGE_STEPS[event.key];
      if (step && store.selectedIds.length > 0) {
        event.preventDefault();
        nudge(step, event.shiftKey);
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key in NUDGE_STEPS) endNudge();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', endNudge);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', endNudge);
      endNudge();
    };
  }, [active, recovery, handleSave, handleOpen]);

  // Export always downloads rather than using the file picker: there is no
  // existing handle to write back to, and generated files are throwaway output.
  const handleExportScene = useCallback(
    (language: SceneLanguage) => {
      const { project } = useEditorStore.getState();
      const name = exportFileName(project, `.${language}`);
      try {
        useEditorStore.getState().showValidationIssues(validateProject(project));
        downloadFile(generateScene(project, language), name, 'text/plain');
        notify(`Exported ${name}`);
      } catch (error) {
        if (error instanceof ProjectValidationError) notify('Export blocked by validation errors.');
        else throw error;
      }
    },
    [notify],
  );

  const handleExportHtml = useCallback(async (offline: boolean) => {
    const { project } = useEditorStore.getState();
    const name = exportFileName(project, offline ? '.offline.html' : '.html');
    try {
      useEditorStore.getState().showValidationIssues(validateProject(project));
      let runtime: string | undefined;
      if (offline) {
        // Only read the editor's own runtime, never a URL from the project.
        // Data URLs keep the library bytes out of the HTML parser.
        const response = await fetch(phaserRuntimeUrl);
        if (!response.ok || !response.headers.get('content-type')?.includes('javascript')) {
          throw new Error('Phaser runtime unavailable');
        }
        const script = new Blob([`/*! ${phaserLicense} */\n`, await response.blob()]);
        runtime = encodeDataUrl('text/javascript', new Uint8Array(await script.arrayBuffer()));
      }
      downloadFile(generateRunnableHtml(project, runtime), name, 'text/html');
      notify(`Exported playable game page ${name}`);
    } catch (error) {
      if (error instanceof ProjectValidationError) notify('Export blocked by validation errors.');
      else if (offline) notify('Offline export failed. Reload the editor and try again.');
      else throw error;
    }
  }, [notify]);

  const actions: ToolbarActions = {
    onNew: () => choose('project'),
    onExportSceneTs: () => handleExportScene('ts'),
    onExportSceneJs: () => handleExportScene('js'),
    onExportHtml: () => void handleExportHtml(false),
    onExportOffline: () => void handleExportHtml(true),
    onExportBundle: () => useEditorStore.getState().setBundleDialogOpen(true),
    onOpen: () => void handleOpen(),
    onSave: () => void handleSave(false),
    onSaveAs: () => void handleSave(true),
  };

  if (recovery === 'loading') return <p role="status">Checking browser draft…</p>;
  if (recovery === 'blocked') return (
    <div className="panel">
      <p role="alert">Cannot recover the browser draft. Retry before discarding unsaved work.</p>
      <button className="btn" onClick={() => location.reload()}>Retry recovery</button>
      <button className="btn" onClick={() => {
        if (!window.confirm('Discard this browser draft permanently?')) return;
        if (discardDraft()) location.reload();
      }}>Discard draft</button>
      {toast && <p role="status">{toast}</p>}
    </div>
  );

  return (
    <>
      <Layout
        isMobile={isMobile}
        toolbar={<>
          <Toolbar compact={isMobile} actions={actions} />
          <div className="save-status" role="status" aria-atomic="true">
            <span className={`draft-status is-${draftStatus.state}`}>{draftStatus.message}</span>
            <span>{fileStatus}</span>
          </div>
        </>}
        viewport={
          <>
            <Viewport
              onReady={(game) => {
                gameRef.current = game;
                if (!active) game.pause();
              }}
            />
            <ZoomBar
              onZoomIn={() => zoomView(gameRef.current, 1)}
              onZoomOut={() => zoomView(gameRef.current, -1)}
              onReset={() => resetZoom(gameRef.current)}
              onFit={() => fitView(gameRef.current)}
            />
          </>
        }
        tree={<SceneTree onNewScene={() => choose('scene')} />}
        inspector={<Inspector />}
        fileMenu={<FilePanel actions={actions} />}
      />
      {creating && (
        <dialog className="templates" ref={chooser} aria-labelledby="template-title"
          onClose={() => setCreating(null)} onKeyDown={(event) => event.stopPropagation()}>
          <h2 id="template-title">New {creating}</h2>
          <p>{creating === 'scene'
            ? 'Add an independent scene to this project.'
            : 'Choose a template to replace the current project.'}</p>
          {([
            ['blank', 'Blank'],
            ['topDown', 'Top-down · Pad Run'],
            ['platformer', 'Platformer · Step Up'],
          ] as const).map(([id, label]) => (
            <label key={id}>
              <input type="radio" name="template" checked={template === id}
                onChange={() => setTemplate(id)} />
              {label}
            </label>
          ))}
          {creating === 'project' && onThree && (
            <label>
              <input type="radio" name="template" checked={template === 'threePadRun'}
                onChange={() => setTemplate('threePadRun')} />
              3D · Pad Run (Three.js)
            </label>
          )}
          <button className="btn btn--primary" onClick={create}>Create {creating}</button>
          <button className="btn" onClick={() => chooser.current?.close()}>Cancel</button>
          {creating === 'project' && onThree && (
            <button className="btn" onClick={() => { chooser.current?.close(); onThree(false); }}>
              Open or resume 3D editor
            </button>
          )}
          {creating === 'project' && onMixed && (
            <button className="btn" onClick={() => { chooser.current?.close(); onMixed(); }}>
              Open or resume mixed scenes
            </button>
          )}
          {creating === 'project' && !managed && (
            <button className="btn" onClick={() => { chooser.current?.close(); setPromptGame(true); }}>
              Generate 2D game from prompt
            </button>
          )}
        </dialog>
      )}
      {promptGame && <Suspense fallback={<p role="status">Opening local game generator…</p>}>
        <PromptGameDialog onApply={applyPromptGame} onClose={() => setPromptGame(false)} />
      </Suspense>}
      <PlayOverlay />
      <HelpDialog />
      <ExportBundleDialog notify={notify} />
      <IssueSummary />
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
