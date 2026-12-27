import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { DraftCheckpoint, emptyDraft } from '../io/autosave';
import { downloadFile } from '../io/fileIO';
import { offlineGame3D } from './export3D';
import { AssetLibrary3D } from './AssetLibrary3D';
import { Inspector3D, NumberField } from './Inspector3D';
import { encodeGLB, ModelCache } from './modelCache';
import type { LoadedModels } from './glb.js';
import {
  kinds, labels, makeNode, MAX_ASSETS, MAX_FILE_BYTES, MAX_LIBRARY_BYTES, MAX_MODEL_BYTES, MAX_NODES,
  gravityRange, modelByteLength, padRun3D, parseProject3D, physicsDemo3D, playIssue, transformLimits,
  type Asset3D, type Kind3D, type Node3D, type Project3D,
} from './model';
import { EditViewport3D, PlayViewport3D, type GizmoMode } from './Viewport3D';
import './game.css';
import './editor.css';

const draftKey = 'phaser-gui-tool:three:draft:v1';
const emptyModels: LoadedModels = new Map();
const gizmos: [GizmoMode, string][] = [
  ['orbit', 'Orbit'], ['translate', 'Move'], ['rotate', 'Rotate'], ['scale', 'Scale'],
];

interface History {
  project: Project3D;
  past: Project3D[];
  future: Project3D[];
  opened: Project3D | null;
}

function newHistory(project: Project3D, opened: boolean): History {
  return { project, past: [], future: [], opened: opened ? project : null };
}

export default function ThreeEditor({ active, createRequest, onBack, managed }: {
  active: boolean;
  createRequest: number;
  onBack: () => void;
  managed?: { project: Project3D; onChange: (project: Project3D) => void };
}) {
  const [history, setHistory] = useState(() => newHistory(padRun3D(), true));
  const current = useRef(history);
  const [draftStatus, setDraftStatus] = useState(emptyDraft);
  const [draft] = useState(() => new DraftCheckpoint(setDraftStatus, draftKey, parseProject3D, JSON.stringify));
  const [fileStatus, setFileStatus] = useState('No file opened');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<string | null>('runner');
  const [gizmo, setGizmo] = useState<GizmoMode>('orbit');
  const [playing, setPlaying] = useState(false);
  const [panel, setPanel] = useState<'scene' | 'assets' | 'inspect'>('scene');
  const [cache] = useState(() => new ModelCache());
  const [modelView, setModelView] = useState({ models: emptyModels, error: '', pending: false });
  const liveModels = useRef<ReturnType<ModelCache['acquire']> | null>(null);
  const retiredModels = useRef<(() => void)[]>([]);
  const [importing, setImporting] = useState(false);
  const [generator, setGenerator] = useState<{
    Dialog: typeof import('./generate/GenerateModelDialog').GenerateModelDialog;
    epoch: number;
  } | null>(null);
  const generatorRequest = useRef(0);
  const title = useRef<HTMLHeadingElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const importEpoch = useRef(0);
  const documentEpoch = useRef(0);
  const opening = useRef<{ baseline: Project3D } | null>(null);
  const requestSeen = useRef(0);

  const { project, past, future } = history;
  const node = project.nodes.find((item) => item.id === selected);
  const hasCamera = project.nodes.some((item) => item.kind === 'camera');
  const issue = playIssue(project);
  const readyToPlay = !issue && !modelView.pending && !modelView.error && !importing;

  function updateHistory(next: History, checkpoint = true) {
    if (next.project.assets !== current.current.project.assets ||
        (next.project.assets.length > 0 && !liveModels.current)) {
      const previous = liveModels.current;
      if (previous) retiredModels.current.push(previous.release);
      const lease = next.project.assets.length ? cache.acquire(next.project.assets) : null;
      liveModels.current = lease;
      setModelView({ models: emptyModels, error: '', pending: !!lease });
      if (lease) void lease.ready.then((result) => {
        if (liveModels.current === lease) setModelView({ ...result, pending: false });
      });
    }
    current.current = next;
    setHistory(next);
    if (checkpoint) {
      if (managed) managed.onChange(next.project);
      else draft.schedule(next.project);
    }
  }

  useEffect(() => {
    // The viewport has taken the new model set before releasing retired meshes.
    for (const release of retiredModels.current.splice(0)) release();
  }, [modelView]);

  useEffect(() => {
    const recovered = managed?.project ?? draft.restore();
    if (recovered) {
      updateHistory(newHistory(recovered, false), false);
      setSelected(recovered.nodes.find((item) => managed && item.role === 'player')?.id ?? recovered.nodes[0]?.id ?? null);
      if (!managed) setFileStatus('Unsaved file changes');
    }
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (current.current.project !== current.current.opened) event.preventDefault();
    };
    if (!managed) window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      draft.cancel();
      liveModels.current?.release();
      liveModels.current = null;
      for (const release of retiredModels.current.splice(0)) release();
    };
  }, [draft, managed]);

  function replace(next: Project3D, fileName?: string) {
    if (!managed && !draft.discard()) {
      setNotice('Cannot clear the browser draft. Your current 3D project was kept.');
      return;
    }
    documentEpoch.current += 1;
    generatorRequest.current += 1;
    setGenerator(null);
    setPlaying(false);
    updateHistory(newHistory(next, !!fileName));
    setSelected(next.nodes.find((item) => item.role === 'player')?.id ?? next.nodes[0]?.id ?? null);
    setGizmo('orbit');
    setFileStatus(fileName ? `Opened ${fileName}` : 'Unsaved file changes');
    setNotice('');
  }

  function create(project = padRun3D()) {
    if (current.current.project !== current.current.opened &&
        !window.confirm('Discard unsaved 3D changes and start a new 3D project?')) return;
    replace(project);
  }

  useEffect(() => {
    if (active) title.current?.focus();
  }, [active]);
  useEffect(() => {
    if (createRequest === requestSeen.current) return;
    requestSeen.current = createRequest;
    create();
  }, [createRequest]);

  function edit(apply: (base: Project3D) => Project3D) {
    const base = current.current;
    const next = apply(base.project);
    if (base.project === next) return;
    updateHistory({ ...base, project: next, past: [...base.past.slice(-59), base.project], future: [] });
    setFileStatus('Unsaved file changes');
    setNotice('');
  }

  function moveHistory(direction: 'undo' | 'redo') {
    const base = current.current;
    const next = direction === 'undo' ? base.past.at(-1) : base.future[0];
    if (!next) return;
    updateHistory(direction === 'undo'
      ? { ...base, project: next, past: base.past.slice(0, -1), future: [base.project, ...base.future] }
      : { ...base, project: next, past: [...base.past, base.project], future: base.future.slice(1) });
    setFileStatus(next === base.opened ? 'No file changes' : 'Unsaved file changes');
    setNotice('');
  }

  function updateNode(id: string, patch: Partial<Node3D>) {
    edit((base) => {
      const match = base.nodes.find((item) => item.id === id);
      if (!match || Object.entries(patch).every(([key, value]) =>
        JSON.stringify(match[key as keyof Node3D]) === JSON.stringify(value))) return base;
      return { ...base, nodes: base.nodes.map((item) => item.id === id ? { ...item, ...patch } : item) };
    });
  }

  function add(kind: Kind3D) {
    const item = makeNode(kind, crypto.randomUUID());
    if (kind === 'camera') {
      item.position = [0, 13, 12];
      item.rotation = [-47, 0, 0];
    }
    if (kind === 'ground') item.position = [0, -0.1, 0];
    edit((base) => ({ ...base, nodes: [...base.nodes, item] }));
    setSelected(item.id);
  }

  function pickGLB() {
    importEpoch.current = documentEpoch.current;
    importInput.current?.click();
  }

  async function addGLB(name: string, bytes: ArrayBuffer, epoch: number) {
    if (bytes.byteLength > MAX_MODEL_BYTES) throw new Error('GLB files must be 8 MiB or smaller.');
    if (epoch !== documentEpoch.current) throw new Error('The active 3D project changed.');
    const asset = { id: crypto.randomUUID(), name, glb: encodeGLB(bytes) };
    const validation = cache.acquire([asset]);
    try {
      const { error } = await validation.ready;
      if (epoch !== documentEpoch.current) throw new Error('The active 3D project changed.');
      if (error) throw new Error(error);
      const { assets } = current.current.project;
      if (assets.some((item) => item.glb === asset.glb)) throw new Error('This GLB is already in the Asset Library.');
      if (assets.length >= MAX_ASSETS ||
          assets.reduce((sum, item) => sum + modelByteLength(item.glb), bytes.byteLength) > MAX_LIBRARY_BYTES) {
        throw new Error('The asset library holds up to 32 GLBs and 16 MiB of model bytes.');
      }
      edit((base) => ({ ...base, assets: [...base.assets, asset] }));
      setNotice(`Imported ${asset.name} into the Asset Library.`);
    } finally {
      validation.release();
    }
  }

  async function openGenerator() {
    const request = ++generatorRequest.current;
    const epoch = documentEpoch.current;
    try {
      const { GenerateModelDialog: Dialog } = await import('./generate/GenerateModelDialog');
      if (request === generatorRequest.current) setGenerator({ Dialog, epoch });
    } catch {
      if (request === generatorRequest.current) setNotice('Could not load the local 3D generator.');
    }
  }

  async function importGLB(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || importing) return;
    const epoch = importEpoch.current;
    setImporting(true);
    setNotice('');
    try {
      if (!/\.glb$/i.test(file.name)) throw new Error('Choose a .glb model.');
      if (file.size > MAX_MODEL_BYTES) throw new Error('GLB files must be 8 MiB or smaller.');
      const name = file.name.replace(/\.glb$/i, '').trim().slice(0, 100) || 'Model';
      await addGLB(name, await file.arrayBuffer(), epoch);
    } catch (error) {
      if (epoch === documentEpoch.current) {
        setNotice(error instanceof Error ? error.message : 'Could not import the GLB.');
      }
    } finally {
      setImporting(false);
    }
  }

  function placeModel(asset: Asset3D) {
    const item = {
      ...makeNode('model', crypto.randomUUID()),
      name: asset.name,
      assetId: asset.id,
      position: [0, 0, 0] as Node3D['position'],
    };
    edit((base) => ({ ...base, nodes: [...base.nodes, item] }));
    setSelected(item.id);
    setPanel('scene');
  }

  function duplicateModel(source: Node3D) {
    const [x, y, z] = source.position;
    const item: Node3D = {
      ...source,
      id: crypto.randomUUID(),
      name: `${source.name.slice(0, 95)} copy`,
      role: source.role === 'player' ? 'decoration' : source.role,
      position: [Math.min(x + 0.5, transformLimits.position[1]), y, z],
    };
    edit((base) => ({ ...base, nodes: [...base.nodes, item] }));
    setSelected(item.id);
  }

  function open() {
    opening.current = { baseline: current.current.project };
    fileInput.current?.click();
  }

  async function openFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    const operation = opening.current;
    if (!file || !operation) return;
    const { baseline } = operation;
    setNotice(`Checking ${file.name}…`);
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error('This file is too large for a 3D project.');
      const next = parseProject3D(await file.text());
      if (operation !== opening.current) return;
      const validation = cache.acquire(next.assets);
      try {
        const { error } = await validation.ready;
        if (operation !== opening.current) return;
        if (current.current.project !== baseline) {
          setNotice('The project changed while opening the file. Your edits were kept.');
          return;
        }
        if (error) throw new Error(error);
        if (baseline !== current.current.opened && !window.confirm('Discard unsaved 3D changes and open this project?')) {
          setNotice('');
          return;
        }
        replace(next, file.name);
      } finally {
        validation.release();
      }
    } catch (error) {
      if (operation !== opening.current) return;
      setNotice(error instanceof Error && !(error instanceof SyntaxError) ? error.message : 'Could not read this 3D project.');
    } finally {
      if (operation === opening.current) opening.current = null;
    }
  }

  function fileBase() {
    return current.current.project.name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'three-game';
  }

  function save() {
    downloadFile(JSON.stringify(current.current.project, null, 2), `${fileBase()}.scene3d.json`);
    setFileStatus('Download requested · Check downloads');
  }

  async function exportGame() {
    const snapshot = current.current.project;
    const name = `${fileBase()}.offline.html`;
    try {
      downloadFile(await offlineGame3D(snapshot), name, 'text/html');
      setNotice(`Download requested for ${name}`);
    } catch {
      setNotice('Could not export the offline game. Try again.');
    }
  }

  function back() {
    generatorRequest.current += 1;
    setGenerator(null);
    setPlaying(false);
    onBack();
  }

  return (
    <div className="three-editor" hidden={!active} onKeyDown={(event) => {
      if (playing || generator || (!event.ctrlKey && !event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === 's') { event.preventDefault(); save(); }
      if (key === 'z' && !(event.target instanceof HTMLInputElement)) {
        event.preventDefault();
        moveHistory(event.shiftKey ? 'redo' : 'undo');
      }
    }}>
      <header className="three-top">
        <div className="three-heading">
          <h1 ref={title} tabIndex={-1}>Three.js editor</h1>
          <button type="button" className="btn" onClick={back}>{managed ? 'Back to mixed project' : 'Back to 2D'}</button>
        </div>
        {!playing && (
          <label className="three-project-name">
            Project name
            <input maxLength={100} value={project.name} onChange={(event) => {
              const name = event.target.value;
              edit((base) => ({ ...base, name }));
            }} />
          </label>
        )}
        <div className="three-actions">
          {playing
            ? <button type="button" className="btn btn--primary" onClick={() => setPlaying(false)}>Stop</button>
            : <>
                <button type="button" className="btn btn--primary" disabled={!readyToPlay} onClick={() => setPlaying(true)}>Play</button>
                <button type="button" className="btn" onClick={save}>Save project</button>
                <button type="button" className="btn" onClick={open}>Open project</button>
                <button type="button" className="btn" onClick={() => create()}>New 3D project</button>
                <button type="button" className="btn" disabled={!readyToPlay} onClick={() => void exportGame()}>Export offline HTML</button>
              </>}
        </div>
        <input ref={fileInput} type="file" hidden accept=".json,application/json" onChange={(event) => void openFile(event)} />
        <input ref={importInput} type="file" hidden accept=".glb,model/gltf-binary" onChange={(event) => void importGLB(event)} />
      </header>
      <div className="three-status" role="status">
        <span className={`draft-status is-${draftStatus.state}`}>{draftStatus.message}</span>
        <span>{fileStatus}</span>
        {(notice || issue) && <span>{notice || issue}</span>}
        {importing && <span>Checking GLB…</span>}
        {modelView.pending && <span>Loading models…</span>}
        {modelView.error && <span>{modelView.error}</span>}
      </div>
      <div className="three-workspace" data-panel={panel} hidden={playing}>
        <div className="three-tabs" aria-label="Editor panels">
          <button type="button" className="btn" aria-pressed={panel === 'scene'} onClick={() => setPanel('scene')}>Scene</button>
          <button type="button" className="btn" aria-pressed={panel === 'assets'} onClick={() => setPanel('assets')}>Assets</button>
          <button type="button" className="btn" aria-pressed={panel === 'inspect'} onClick={() => setPanel('inspect')}>Inspector</button>
        </div>
        <aside className="three-panel three-tree">
          <div className="three-desktop-tabs three-add" aria-label="Scene and assets">
            <button type="button" className="btn" aria-pressed={panel !== 'assets'} onClick={() => setPanel('scene')}>Scene</button>
            <button type="button" className="btn" aria-pressed={panel === 'assets'} onClick={() => setPanel('assets')}>Assets</button>
          </div>
          {panel === 'assets'
            ? <AssetLibrary3D assets={project.assets} nodes={project.nodes} models={modelView.models} importing={importing}
                onImport={pickGLB} onGenerate={() => void openGenerator()} onPlace={placeModel}
                onRemove={(asset) => edit((base) => ({
                  ...base, assets: base.assets.filter((item) => item.id !== asset.id),
                }))} />
            : <section className="three-scene" aria-labelledby="three-scene-heading">
                <h2 id="three-scene-heading">Scene</h2>
                <div className="three-fields">
                  <button type="button" className="btn" onClick={() => create(physicsDemo3D())}>New physics demo</button>
                  <label className="three-color">
                    Enable 3D physics
                    <input type="checkbox" checked={project.gravityY !== undefined} onChange={(event) => {
                      const enabled = event.target.checked;
                      edit((base) => ({ ...base, gravityY: enabled ? -9.81 : undefined }));
                    }} />
                  </label>
                  {project.gravityY !== undefined && (
                    <label>
                      Gravity Y
                      <NumberField key={project.gravityY} label="Gravity Y" min={gravityRange[0]} max={gravityRange[1]}
                        step={0.1} value={project.gravityY}
                        onCommit={(gravityY) => edit((base) => ({ ...base, gravityY }))} />
                    </label>
                  )}
                </div>
                <div className="three-add">
                  {kinds.map((kind) => (
                    <button key={kind} type="button" className="btn" onClick={() => add(kind)}
                      disabled={project.nodes.length >= MAX_NODES || (kind === 'camera' && hasCamera)}>
                      Add {labels[kind].toLowerCase()}
                    </button>
                  ))}
                </div>
                <ul aria-label="Scene objects">
                  {project.nodes.map((item) => (
                    <li key={item.id}>
                      <button type="button" aria-pressed={item.id === selected} onClick={() => setSelected(item.id)}>
                        <span>{item.name || labels[item.kind]}</span>
                        <small>{item.role === 'decoration' ? labels[item.kind] : item.role}</small>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>}
        </aside>
        <main className="three-viewport-column">
          <div className="three-view-tools">
            <div role="group" aria-label="Transform tools">
              {gizmos.map(([mode, label]) => (
                <button key={mode} type="button" className="btn" aria-pressed={mode === gizmo}
                  disabled={mode !== 'orbit' && (!node || (mode === 'scale' && (node.kind === 'camera' || node.kind === 'light')))}
                  onClick={() => setGizmo(mode)}>
                  {label}
                </button>
              ))}
            </div>
            <div role="group" aria-label="History">
              <button type="button" className="btn" disabled={!past.length} onClick={() => moveHistory('undo')}>Undo</button>
              <button type="button" className="btn" disabled={!future.length} onClick={() => moveHistory('redo')}>Redo</button>
            </div>
          </div>
          {active && <EditViewport3D nodes={project.nodes} models={modelView.models} selected={selected} mode={gizmo}
            onSelect={setSelected} onTransform={updateNode} />}
        </main>
        <Inspector3D node={node} physics={project.gravityY !== undefined} hasAnotherPlayer={project.nodes.some((item) => item.id !== selected && item.role === 'player')}
          onDuplicate={node?.kind === 'model' && project.nodes.length < MAX_NODES ? () => duplicateModel(node) : undefined}
          onChange={(patch) => { if (node) updateNode(node.id, patch); }}
          onDelete={() => {
            edit((base) => ({ ...base, nodes: base.nodes.filter((item) => item.id !== selected) }));
            setSelected(null);
            setGizmo('orbit');
          }} />
      </div>
      {active && playing && <PlayViewport3D project={project} models={modelView.models} />}
      {active && generator && <generator.Dialog
        onClose={() => setGenerator(null)}
        onAdd={(name, bytes) => addGLB(name, bytes, generator.epoch)}
      />}
    </div>
  );
}
