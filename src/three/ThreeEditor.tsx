import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { DraftCheckpoint, emptyDraft } from '../io/autosave';
import { downloadFile } from '../io/fileIO';
import { offlineGame3D } from './export3D';
import { Inspector3D } from './Inspector3D';
import {
  kinds, labels, makeNode, MAX_FILE_BYTES, MAX_NODES, padRun3D, parseProject3D, playIssue,
  type Kind3D, type Node3D, type Project3D,
} from './model';
import { EditViewport3D, PlayViewport3D, type GizmoMode } from './Viewport3D';
import './game.css';
import './editor.css';

const draftKey = 'phaser-gui-tool:three:draft:v1';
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

export default function ThreeEditor({ active, createRequest, onBack }: {
  active: boolean;
  createRequest: number;
  onBack: () => void;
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
  const [panel, setPanel] = useState<'scene' | 'inspect'>('scene');
  const title = useRef<HTMLHeadingElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const opening = useRef<{ baseline: Project3D } | null>(null);
  const requestSeen = useRef(0);

  const { project, past, future } = history;
  const node = project.nodes.find((item) => item.id === selected);
  const hasCamera = project.nodes.some((item) => item.kind === 'camera');
  const issue = playIssue(project);

  function updateHistory(next: History, checkpoint = true) {
    current.current = next;
    setHistory(next);
    if (checkpoint) draft.schedule(next.project);
  }

  useEffect(() => {
    const recovered = draft.restore();
    if (recovered) {
      updateHistory(newHistory(recovered, false), false);
      setSelected(recovered.nodes[0]?.id ?? null);
      setFileStatus('Unsaved file changes');
    }
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (current.current.project !== current.current.opened) event.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      draft.cancel();
    };
  }, [draft]);

  function replace(next: Project3D, fileName?: string) {
    if (!draft.discard()) {
      setNotice('Cannot clear the browser draft. Your current 3D project was kept.');
      return;
    }
    updateHistory(newHistory(next, !!fileName));
    setSelected(next.nodes.find((item) => item.role === 'player')?.id ?? next.nodes[0]?.id ?? null);
    setGizmo('orbit');
    setFileStatus(fileName ? `Opened ${fileName}` : 'Unsaved file changes');
    setNotice('');
  }

  function create() {
    if (current.current.project !== current.current.opened &&
        !window.confirm('Discard unsaved 3D changes and start a new 3D project?')) return;
    replace(padRun3D());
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
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error('This file is too large for a 3D project.');
      const next = parseProject3D(await file.text());
      if (operation !== opening.current) return;
      if (current.current.project !== baseline) {
        setNotice('The project changed while opening the file. Your edits were kept.');
        return;
      }
      if (baseline !== current.current.opened && !window.confirm('Discard unsaved 3D changes and open this project?')) return;
      replace(next, file.name);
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

  function exportGame() {
    const snapshot = current.current.project;
    const name = `${fileBase()}.offline.html`;
    try {
      downloadFile(offlineGame3D(snapshot), name, 'text/html');
      setNotice(`Download requested for ${name}`);
    } catch {
      setNotice('Could not export the offline game. Try again.');
    }
  }

  function back() {
    setPlaying(false);
    onBack();
  }

  return (
    <div className="three-editor" hidden={!active} onKeyDown={(event) => {
      if (playing || (!event.ctrlKey && !event.metaKey)) return;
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
          <button type="button" className="btn" onClick={back}>Back to 2D</button>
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
                <button type="button" className="btn btn--primary" disabled={!!issue} onClick={() => setPlaying(true)}>Play</button>
                <button type="button" className="btn" onClick={save}>Save project</button>
                <button type="button" className="btn" onClick={open}>Open project</button>
                <button type="button" className="btn" onClick={create}>New 3D project</button>
                <button type="button" className="btn" disabled={!!issue} onClick={exportGame}>Export offline HTML</button>
              </>}
        </div>
        <input ref={fileInput} type="file" hidden accept=".json,application/json" onChange={(event) => void openFile(event)} />
      </header>
      <div className="three-status" role="status">
        <span className={`draft-status is-${draftStatus.state}`}>{draftStatus.message}</span>
        <span>{fileStatus}</span>
        {(notice || issue) && <span>{notice || issue}</span>}
      </div>
      <div className="three-workspace" data-panel={panel} hidden={playing}>
        <div className="three-tabs" aria-label="Editor panels">
          <button type="button" className="btn" aria-pressed={panel === 'scene'} onClick={() => setPanel('scene')}>Scene</button>
          <button type="button" className="btn" aria-pressed={panel === 'inspect'} onClick={() => setPanel('inspect')}>Inspector</button>
        </div>
        <section className="three-panel three-tree" aria-labelledby="three-scene-heading">
          <h2 id="three-scene-heading">Scene</h2>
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
                <button type="button" aria-pressed={item.id === selected}
                  onClick={() => setSelected(item.id)}>
                  <span>{item.name || labels[item.kind]}</span>
                  <small>{item.role === 'decoration' ? labels[item.kind] : item.role}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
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
          {active && <EditViewport3D nodes={project.nodes} selected={selected} mode={gizmo}
            onSelect={setSelected} onTransform={updateNode} />}
        </main>
        <Inspector3D node={node} hasAnotherPlayer={project.nodes.some((item) => item.id !== selected && item.role === 'player')}
          onChange={(patch) => { if (node) updateNode(node.id, patch); }}
          onDelete={() => {
            edit((base) => ({ ...base, nodes: base.nodes.filter((item) => item.id !== selected) }));
            setSelected(null);
            setGizmo('orbit');
          }} />
      </div>
      {active && playing && <PlayViewport3D project={project} />}
    </div>
  );
}
