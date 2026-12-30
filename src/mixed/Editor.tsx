import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DraftCheckpoint, emptyDraft } from '../io/autosave';
import { downloadFile } from '../io/fileIO';
import { newId } from '../core/schema';
import { NumberField } from '../three/Inspector3D';
import { padRun3D } from '../three/model';
import type { Dimension, EditorConnection } from './editorBridge';
import { MAX_STAGES, MAX_WORLDS, forkTemplate, mixedIssue, mixedTemplate, parseMixed, sharedVariableIds, threeStage, twoStage, type MixedProject, type Stage } from './model';
import { ExitEditor, Overview } from './Route';
import { MixedPlay } from './PlayDebugger';
import './editor.css';

const draftKey = 'phaser-gui-tool:mixed:draft:v1';
const maxFileBytes = 40 * 1024 * 1024;
export default function MixedEditor({ active, onBack }: { active: boolean; onBack: () => void }) {
  const [project, setProject] = useState(mixedTemplate);
  const current = useRef(project);
  const past = useRef<MixedProject[]>([]);
  const future = useRef<MixedProject[]>([]);
  const [draftStatus, setDraftStatus] = useState(emptyDraft);
  const [draft] = useState(() => new DraftCheckpoint(setDraftStatus, draftKey, parseMixed, JSON.stringify));
  const [dirty, setDirty] = useState(false);
  const [dimension, setDimension] = useState<Dimension | null>(null);
  const [worldSelection, setWorldSelection] = useState('');
  const [game, setGame] = useState<{ html: string; session: string }>();
  const [showDebug, setShowDebug] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const world = project.worlds.find(({ id }) => id === worldSelection) ?? project.worlds[0];
  const worldId = world?.id;

  useEffect(() => {
    const recovered = draft.restore();
    if (recovered) {
      current.current = recovered;
      setProject(recovered);
      setDirty(true);
    }
    return () => draft.cancel();
  }, [draft]);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty]);

  function apply(next: MixedProject) {
    current.current = next;
    setProject(next);
    setDirty(true);
    draft.schedule(next);
  }

  function edit(patch: Partial<MixedProject>) {
    const previous = current.current;
    if (Object.entries(patch).every(([key, value]) => previous[key as keyof MixedProject] === value)) return;
    past.current = [...past.current.slice(-49), previous];
    future.current = [];
    const next = { ...previous, ...patch };
    if (next.stages.some(stage => stage.flow)) next.version = 5;
    apply(next);
  }

  function moveHistory(from: MixedProject[], to: MixedProject[]) {
    const next = from.pop();
    if (!next) return;
    to.push(current.current);
    apply(next);
  }

  useLayoutEffect(() => {
    if (!dimension) return;
    const connect = (child: Window, requested: Dimension): EditorConnection | undefined => {
      const connected = () => frame.current?.contentWindow === child;
      if (!connected() || dimension !== requested) return;
      const onBack = () => { if (connected()) setDimension(null); };
      if (requested === '2d') return {
        dimension: requested, project: current.current.phaser, onBack,
        onChange: (phaser) => { if (connected()) edit({ phaser }); },
      };
      const target = current.current.worlds.find(({ id }) => id === worldId);
      if (!target) return;
      return {
        dimension: requested, project: target.project, onBack,
        onChange: (three) => {
          if (connected()) edit({
            worlds: current.current.worlds.map(item => item.id === target.id ? { ...item, project: three } : item),
          });
        },
      };
    };
    window.connectMixedEditor = connect;
    return () => { if (window.connectMixedEditor === connect) delete window.connectMixedEditor; };
  }, [dimension, draft, worldId]);

  async function open(file: File) {
    const baseline = current.current;
    setBusy(true);
    try {
      if (file.size > maxFileBytes) throw new Error('Mixed projects must be 40 MiB or smaller.');
      const next = parseMixed(await file.text());
      if (current.current !== baseline) throw new Error('The project changed while reading the file. Try Open again.');
      if (!draft.discard()) throw new Error('Cannot clear the browser draft. Your current mixed project was kept.');
      past.current = [];
      future.current = [];
      current.current = next;
      setProject(next);
      setDirty(false);
      draft.schedule(next);
      setNotice(`Opened ${file.name}`);
    } catch (error) {
      setNotice(error instanceof SyntaxError ? 'Choose a valid mixed project file.' : (error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function save() {
    const data = JSON.stringify(project);
    if (new Blob([data]).size > maxFileBytes) {
      setNotice('Mixed projects must be 40 MiB or smaller. Reduce the asset library before saving.');
      return;
    }
    downloadFile(data, 'project.mixed.json');
    setNotice('Download requested. Check your downloads.');
  }

  async function run(exportFile: boolean) {
    setBusy(true);
    setNotice('');
    try {
      const { mixedGameHtml } = await import('./export');
      const session = exportFile ? undefined : newId();
      const html = await mixedGameHtml(project, session);
      if (exportFile) {
        downloadFile(html, 'mixed-game.html', 'text/html');
        setNotice('Download requested. Check your downloads.');
      } else if (session) {
        setShowDebug(false);
        setGame({ html, session });
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not build the mixed game.');
    } finally {
      setBusy(false);
    }
  }

  const issue = mixedIssue(project);
  const { scenes, variables } = project.phaser;
  const { stages, worlds } = project;
  function addWorld(duplicate: boolean) {
    const source = duplicate ? world?.project : padRun3D();
    if (!source || worlds.length >= MAX_WORLDS) return;
    const id = newId();
    const baseName = duplicate ? `${source.name.slice(0, 90)} copy` : '3D World';
    let name = duplicate ? baseName : `${baseName} 1`;
    for (let n = 2; worlds.some(item => item.project.name === name); n++) name = `${baseName} ${n}`;
    edit({ worlds: [...worlds, { id, project: { ...source, name } }] });
    setWorldSelection(id);
  }
  function replaceStage(stage: Stage) {
    edit({ stages: current.current.stages.map(s => s.id === stage.id ? stage : s) });
  }
  function moveStage(index: number, delta: number) {
    const next = [...current.current.stages];
    next.splice(index + delta, 0, ...next.splice(index, 1));
    edit({ stages: next });
  }
  const variableChoices = variables.filter(({ value }) => Number.isFinite(value));
  const shared = new Set(sharedVariableIds(project));
  const sharedChoices = variableChoices.filter(({ id }) => shared.has(id));
  const extraChoices = [...new Set([
    ...variableChoices.filter(({ id }) => id !== project.scoreId && id !== project.hpId).map(({ id }) => id),
    ...project.sharedIds,
  ])];
  function sharedOptions(value: string) {
    return <>
      {!sharedChoices.some(({ id }) => id === value) && <option value={value} disabled>Choose a shared variable…</option>}
      {sharedChoices.map(({ id, name }) => <option key={id} value={id}>
        {id === project.scoreId ? 'Score' : id === project.hpId ? 'HP' : name}
      </option>)}
    </>;
  }
  const fields = [
    ['scoreId', 'Shared Score variable', variableChoices],
    ['hpId', 'Shared HP variable', variableChoices],
  ] as const;
  const editorUrl = dimension && `${location.pathname}?mixed-editor=${dimension}`;

  return (
    <div className="mixed-editor" hidden={!active}>
      <header className="mixed-editor__toolbar">
        <h1>Mixed scenes</h1>
        {dimension ? <button className="btn" onClick={() => setDimension(null)}>Back to route</button> : game ? (
          <>
            <button className="btn" onClick={() => setGame(undefined)}>Stop mixed game</button>
            <button className="btn" aria-pressed={showDebug} onClick={() => setShowDebug(open => !open)}>Route debugger</button>
          </>
        ) : <>
          <button className="btn" disabled={busy} onClick={onBack}>Back to 2D workspace</button>
          <button className="btn" disabled={busy} onClick={save}>Save mixed project</button>
          <button className="btn" disabled={busy} onClick={() => {
            if (!dirty || window.confirm('Replace your current mixed project?')) fileInput.current?.click();
          }}>Open mixed project</button>
          <button className="btn" disabled={busy || !past.current.length}
            onClick={() => moveHistory(past.current, future.current)}>Undo mixed edit</button>
          <button className="btn" disabled={busy || !future.current.length}
            onClick={() => moveHistory(future.current, past.current)}>Redo mixed edit</button>
        </>}
        <input hidden ref={fileInput} type="file" accept=".json" onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void open(file);
        }} />
      </header>
      {dimension && editorUrl ? (
        <iframe key={dimension} ref={frame} title={`${dimension.toUpperCase()} scene editor`} src={editorUrl} />
      ) : game ? (
        <MixedPlay key={game.session} {...game} project={project} showDebug={showDebug} />
      ) : (
        <main className="mixed-editor__route">
          <h2>Scene route</h2>
          <div className="mixed-editor__toolbar">
            <button disabled={busy} className="btn" onClick={() => {
              if (!window.confirm('Replace the mixed route and its scenes with Forked Relay? You can undo this edit.')) return;
              edit(forkTemplate());
              setNotice('Forked Relay loaded. Move left or right, then up in 3D.');
            }}>Load branching example</button>
            <span>Forked Relay · Move left or right, then up in 3D.</span>
          </div>
          <Overview project={project} />
          <div className="mixed-editor__fields">
            {fields.map(([key, label, choices]) => (
              <label key={key}>{label}
                <select value={project[key]} disabled={busy} onChange={(event) => edit({ [key]: event.target.value })}>
                  {!choices.some(({ id }) => id === project[key]) && <option value={project[key]}>Choose…</option>}
                  {choices.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
            ))}
          </div>
          <fieldset className="mixed-stage" disabled={busy}>
            <legend>Additional shared variables</legend>
            <div className="mixed-editor__fields mixed-shared-variables">
              {extraChoices.map(id => {
                const variable = variables.find(v => v.id === id);
                const selected = project.sharedIds.includes(id);
                return <label key={id}>
                  <input type="checkbox" checked={selected} onChange={e => edit({
                    sharedIds: e.target.checked ? [...project.sharedIds, id] : project.sharedIds.filter(value => value !== id),
                  })} />
                  {variable?.name ?? id}{!variable || !Number.isFinite(variable.value) ? ' (unavailable)' : ''}
                </label>;
              })}
              {!extraChoices.length && <span>Add a numeric variable in the 2D editor to share it.</span>}
            </div>
          </fieldset>
          <p>Play starts at stage 1. Set Exit to choose later destinations. A 2D goal is checked after a shared value changes.
            Each 3D visit starts with fresh pickups. End in 2D or choose End here for a 3D finish.</p>
          {stages.map((stage, i) => {
            const rule = stage.dimension === '3d' ? stage.pickupRule : undefined;
            const target = stage.dimension === '3d' && worlds.find(w => w.id === stage.worldId);
            const pickups = target ? target.project.nodes.filter(node => node.role === 'collectible').length : 0;
            return (
              <fieldset id={'visit-' + i} key={stage.id} disabled={busy} className="mixed-stage">
                <legend>Stage {i + 1} · {stage.dimension.toUpperCase()}</legend>
                <div className="mixed-editor__fields">
                  {stage.dimension === '2d' ? <>
                    <label>Scene
                      <select value={stage.sceneId} onChange={e => replaceStage({ ...stage, sceneId: e.target.value })}>
                        {!scenes.some(s => s.id === stage.sceneId) && <option value={stage.sceneId}>Choose a scene…</option>}
                        {scenes.map((s, n) => <option key={s.id} value={s.id}>{n + 1}. {s.name}</option>)}
                      </select>
                    </label>
                    {stage.flow?.kind === 'end' || (i === stages.length - 1 && !stage.flow) ? <p>Final stage</p> : <>
                      <label>Advance when
                        <select value={stage.watchId} onChange={e => replaceStage({ ...stage, watchId: e.target.value })}>
                          {sharedOptions(stage.watchId)}
                        </select>
                      </label>
                      <label>At least
                        <NumberField key={stage.goal} label="At least" min={-1e9} max={1e9} step={1}
                          value={stage.goal} onCommit={goal => replaceStage({ ...stage, goal })} />
                      </label>
                    </>}
                  </> : <>
                    <label>3D world
                      <select value={stage.worldId} onChange={e => replaceStage({ ...stage, worldId: e.target.value })}>
                        {!target && <option value={stage.worldId} disabled>Choose a 3D world…</option>}
                        {worlds.map(w => <option key={w.id} value={w.id}>{w.project.name}</option>)}
                      </select>
                    </label>
                    <label>Pickups to advance
                      <select value={stage.pickupGoal}
                        onChange={e => replaceStage({ ...stage, pickupGoal: Number(e.target.value) })}>
                        {stage.pickupGoal > pickups && <option value={stage.pickupGoal}>{stage.pickupGoal} (unavailable)</option>}
                        {Array.from({ length: pickups }, (_, n) => <option key={n} value={n + 1}>{n + 1}</option>)}
                      </select>
                    </label>
                    <label>Variable to change on completion
                      <select value={stage.changeId} onChange={e => replaceStage({ ...stage, changeId: e.target.value })}>
                        {sharedOptions(stage.changeId)}
                      </select>
                    </label>
                    <label>{stage.changeId === project.hpId ? 'HP change on return' : 'Change by'}
                      <NumberField key={stage.delta} label={stage.changeId === project.hpId ? 'HP change on return' : 'Change by'}
                        min={-1e9} max={1e9} step={0.1} value={stage.delta}
                        onCommit={delta => replaceStage({ ...stage, delta })} />
                    </label>
                  </>}
                </div>
                {stage.dimension === '3d' && (rule ? <fieldset className="mixed-stage">
                  <legend>On each pickup</legend>
                  <p>Runs before the completion change, including on the last pickup.</p>
                  <div className="mixed-editor__fields">
                    <label>Pickup action
                      <select value={rule.action} onChange={e => replaceStage({ ...stage,
                        pickupRule: { ...rule, action: e.target.value === 'set' ? 'set' : 'add' } })}>
                        <option value="add">Add</option>
                        <option value="set">Set</option>
                      </select>
                    </label>
                    <label>Pickup target
                      <select value={rule.variableId} onChange={e => replaceStage({ ...stage,
                        pickupRule: { ...rule, variableId: e.target.value } })}>{sharedOptions(rule.variableId)}</select>
                    </label>
                    <label>Pickup amount
                      <NumberField key={rule.amount} label="Pickup amount" min={-1e9} max={1e9} step={0.1}
                        value={rule.amount} onCommit={amount => replaceStage({ ...stage, pickupRule: { ...rule, amount } })} />
                    </label>
                    <label>Apply when
                      <select value={rule.check?.variableId ?? ''} onChange={e => replaceStage({ ...stage,
                        pickupRule: { ...rule, check: e.target.value ?
                          { variableId: e.target.value, minimum: rule.check?.minimum ?? 0 } : undefined } })}>
                        <option value="">Always</option>
                        {sharedOptions(rule.check?.variableId ?? project.scoreId)}
                      </select>
                    </label>
                    {rule.check && <label>Is at least
                      <NumberField key={rule.check.minimum} label="Pickup minimum" min={-1e9} max={1e9} step={0.1}
                        value={rule.check.minimum} onCommit={minimum => replaceStage({ ...stage,
                          pickupRule: { ...rule, check: { variableId: rule.check!.variableId, minimum } } })} />
                    </label>}
                  </div>
                  <div className="mixed-editor__toolbar">
                    <button className="btn" onClick={() => replaceStage({ ...stage, pickupRule: undefined })}>Remove pickup rule</button>
                  </div>
                </fieldset> : <div className="mixed-editor__toolbar">
                  <button className="btn" onClick={() => replaceStage({ ...stage,
                    pickupRule: { action: 'add', variableId: project.scoreId, amount: 1 } })}>Add pickup rule</button>
                </div>)}
                <ExitEditor project={project} index={i} onChange={flow => replaceStage({ ...stage, flow })} />
                <div className="mixed-editor__toolbar">
                  <button className="btn" disabled={!i} onClick={() => moveStage(i, -1)}>Move up</button>
                  <button className="btn" disabled={i === stages.length - 1} onClick={() => moveStage(i, 1)}>Move down</button>
                  <button className="btn" disabled={stages.length === 1}
                    onClick={() => edit({ stages: stages.filter(s => s.id !== stage.id) })}>Remove stage</button>
                </div>
              </fieldset>
            );
          })}
          <div className="mixed-editor__toolbar">
            <button className="btn" disabled={busy || stages.length >= MAX_STAGES}
              onClick={() => edit({ stages: [...stages, twoStage(scenes[0].id, project.scoreId)] })}>Add 2D stage</button>
            <button className="btn" disabled={busy || stages.length >= MAX_STAGES || !worldId}
              onClick={() => { if (worldId) edit({ stages: [...stages, threeStage(worldId, project.hpId)] }); }}>Add 3D visit</button>
            <small>{stages.length} / {MAX_STAGES} stages</small>
          </div>
          <h2>3D worlds</h2>
          <div className="mixed-editor__fields">
            <label>World to edit
              <select value={worldId ?? ''} disabled={busy || !worldId} onChange={e => setWorldSelection(e.target.value)}>
                {!worldId && <option value="">No 3D worlds</option>}
                {worlds.map(w => <option key={w.id} value={w.id}>{w.project.name}</option>)}
              </select>
            </label>
          </div>
          <div className="mixed-editor__toolbar">
            <button className="btn" disabled={busy || worlds.length >= MAX_WORLDS}
              onClick={() => addWorld(false)}>Add 3D world</button>
            <button className="btn" disabled={busy || !world || worlds.length >= MAX_WORLDS}
              onClick={() => addWorld(true)}>Duplicate 3D world</button>
            <button className="btn" disabled={busy || !worldId} onClick={() => {
              if (world && window.confirm(`Remove "${world.project.name}"? Its route visits will need a new world.`))
                edit({ worlds: worlds.filter(w => w.id !== worldId) });
            }}>Remove 3D world</button>
            <button className="btn" disabled={busy || !world} onClick={() => setDimension('3d')}>Edit 3D scene</button>
          </div>
          <div className="mixed-editor__toolbar">
            <button className="btn" disabled={busy} onClick={() => setDimension('2d')}>Edit 2D scenes</button>
            <button className="btn btn--primary" disabled={busy || !!issue} onClick={() => void run(false)}>Play mixed game</button>
            <button className="btn" disabled={busy || !!issue} onClick={() => void run(true)}>Export mixed HTML</button>
          </div>
          {issue && <p role="alert">{issue}</p>}
          <p role="status">{busy ? 'Preparing mixed project…' : notice}</p>
          <small>{draftStatus.message}</small>
        </main>
      )}
    </div>
  );
}
