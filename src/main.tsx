import { lazy, StrictMode, Suspense, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { useEditorStore } from './core/store';
import { loadPrefs, savePrefs } from './io/prefs';
import { connectEditor } from './mixed/editorBridge';
import './styles/app.css';

function ThreeLoadError({ active, onBack }: { active: boolean; onBack: () => void }) {
  return (
    <div className="panel" hidden={!active}>
      <p role="alert">The Three.js editor could not load. Reload the page to retry.</p>
      <button className="btn" onClick={onBack}>Back to 2D</button>
    </div>
  );
}

const ThreeEditor = lazy(() => import('./three/ThreeEditor').catch(() => ({ default: ThreeLoadError })));
const MixedEditor = lazy(() => import('./mixed/Editor'));
const modeKey = 'phaser-gui-tool:editor-mode';

function Workspace() {
  const [threeActive, setThreeActive] = useState(() => {
    try { return localStorage.getItem(modeKey) === 'three'; }
    catch { return false; }
  });
  const [threeVisited, setThreeVisited] = useState(threeActive);
  const [createRequest, setCreateRequest] = useState(0);
  const [mixedActive, setMixedActive] = useState(false);
  const [mixedVisited, setMixedVisited] = useState(false);

  function switchMode(three: boolean) {
    setThreeActive(three);
    try { localStorage.setItem(modeKey, three ? 'three' : 'phaser'); }
    catch { /* Both modes are available without browser storage. */ }
  }

  function enterThree(create: boolean) {
    setThreeVisited(true);
    if (create) setCreateRequest((previous) => previous + 1);
    switchMode(true);
  }

  return (
    <>
      <div className="phaser-workspace" hidden={threeActive || mixedActive}>
        <App active={!threeActive && !mixedActive} onThree={enterThree} onMixed={() => {
          setMixedVisited(true);
          setMixedActive(true);
        }} />
      </div>
      {threeVisited && (
        <Suspense fallback={threeActive ? <p role="status">Opening Three.js editor…</p> : null}>
          <ThreeEditor active={threeActive && !mixedActive} createRequest={createRequest} onBack={() => switchMode(false)} />
        </Suspense>
      )}
      {mixedVisited && (
        <Suspense fallback={<p role="status">Opening mixed project…</p>}>
          <MixedEditor active={mixedActive} onBack={() => setMixedActive(false)} />
        </Suspense>
      )}
    </>
  );
}

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

/*
 * Editor preferences, wired up here rather than inside the store.
 *
 * Nothing in `core/` imports from `io/` — the store's job is the document and
 * the editor state over it, not where either is kept — so the composition root
 * does the reading and the writing and the store stays a leaf. It also has to
 * happen *before* `render`: hydrating in an effect instead would paint the
 * panel once with everything closed and then snap it open a frame later.
 */
const prefs = loadPrefs();
const embedded = connectEditor();
useEditorStore.getState().hydrateSections(prefs.sections.openByDefault, prefs.sections.overrides);
if (embedded?.dimension === '2d') {
  useEditorStore.getState().loadProject(embedded.project, null);
  useEditorStore.subscribe((state, previous) => {
    if (state.project !== previous.project) embedded.onChange(state.project);
  });
}

// A vanilla subscribe, the same channel `EditorScene` uses, because persisting
// is not a render. Writing on every change needs no debounce the way the draft
// does: this is fifty bytes at click rate, not a project full of images.
if (!embedded) useEditorStore.subscribe((state, previous) => {
  if (
    state.sectionsOpenByDefault === previous.sectionsOpenByDefault &&
    state.sectionOverrides === previous.sectionOverrides
  ) {
    return;
  }
  savePrefs({
    sections: {
      openByDefault: state.sectionsOpenByDefault,
      overrides: state.sectionOverrides,
    },
  });
});

createRoot(container).render(
  <StrictMode>
    {embedded?.dimension === '2d' ? <App active managed /> : embedded?.dimension === '3d' ? (
      <Suspense fallback={<p role="status">Opening Three.js editor…</p>}>
        <ThreeEditor active createRequest={0} onBack={embedded.onBack} managed={embedded} />
      </Suspense>
    ) : new URLSearchParams(location.search).has('mixed-editor') ? (
      <p role="alert">The mixed project could not connect to this editor.</p>
    ) : <Workspace />}
  </StrictMode>,
);
