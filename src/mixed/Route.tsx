import { newId } from '../core/schema';
import { NumberField } from '../three/Inspector3D';
import { MAX_BRANCHES, sharedVariableIds, type Branch, type Flow, type MixedProject } from './model';

export const comparisons = { gte: '≥', lt: '<', eq: '=' };

export function stageName(project: MixedProject, index: number) {
  const stage = project.stages[index];
  if (!stage) return 'Missing stage';
  const name = stage.dimension === '2d'
    ? project.phaser.scenes.find(scene => scene.id === stage.sceneId)?.name
    : project.worlds.find(world => world.id === stage.worldId)?.project.name;
  return `${index + 1} · ${stage.dimension.toUpperCase()} · ${name ?? 'Missing'}`;
}

export function variableName(project: MixedProject, id: string) {
  if (id === project.scoreId) return 'Score';
  if (id === project.hpId) return 'HP';
  return project.phaser.variables.find(v => v.id === id)?.name ?? 'Missing variable';
}

export function Overview({ project }: { project: MixedProject }) {
  const { stages } = project;
  const link = (id: string) => {
    const i = stages.findIndex(s => s.id === id);
    return i < 0 ? 'Missing destination' : <a href={'#visit-' + i}>{stageName(project, i)}</a>;
  };
  return <ol className="mixed-map" aria-label="Route overview">
    {stages.map(({ id, flow }, i) => <li key={id}>
      <strong>{link(id)}</strong>
      {flow?.kind === 'choose' ? <>
        {flow.branches.map((b, n) => <span key={b.id}>
          {n + 1}. {variableName(project, b.variableId)} {comparisons[b.op]} {b.value} → {link(b.target)}
        </span>)}
        <span>Otherwise → {link(flow.fallback)}</span>
      </> : !flow && stages[i + 1] ? <span>→ {link(stages[i + 1].id)}</span> : <span>End</span>}
    </li>)}
  </ol>;
}

export function ExitEditor({ project, index, onChange }: {
  project: MixedProject;
  index: number;
  onChange: (flow?: Flow) => void;
}) {
  const { stages } = project;
  const flow = stages[index].flow;
  const later = stages.slice(index + 1);
  const ids = [...new Set(sharedVariableIds(project))];
  const destination = (value: string, set: (id: string) => void) =>
    <select value={value} onChange={e => set(e.target.value)}>
      {!later.some(s => s.id === value) && <option value={value} disabled>Choose a later stage…</option>}
      {later.map((s, n) => <option key={s.id} value={s.id}>{stageName(project, index + n + 1)}</option>)}
    </select>;
  const choose = flow?.kind === 'choose' ? flow : undefined;
  const branches = choose?.branches ?? [];
  function update(next: Branch[]) {
    if (choose) onChange({ ...choose, branches: next });
  }
  function move(from: number, to: number) {
    const next = [...branches];
    next.splice(to, 0, ...next.splice(from, 1));
    update(next);
  }
  return <div className="mixed-exit">
    <div className="mixed-editor__fields">
      <label>Exit
        <select value={flow?.kind ?? 'auto'} onChange={e => {
          if (e.target.value === 'choose') onChange({ kind: 'choose', branches: [], fallback: later[0].id });
          else onChange(e.target.value === 'end' ? { kind: 'end' } : undefined);
        }}>
          <option value="auto">{later.length ? 'Next in order' : 'Automatic · last stage'}</option>
          <option value="choose" disabled={!later.length}>Choose destination</option>
          <option value="end">End here</option>
        </select>
      </label>
    </div>
    {choose && <>
      <p>First match wins. Checks run after the stage goal and its actions.</p>
      {branches.map((b, n) => {
        const patch = (change: Partial<Branch>) => update(branches.map(item => item === b ? { ...b, ...change } : item));
        return <fieldset className="mixed-stage" key={b.id}>
          <legend>Choice {n + 1}</legend>
          <div className="mixed-editor__fields">
            <label>Variable
              <select value={b.variableId} onChange={e => patch({ variableId: e.target.value })}>
                {!ids.includes(b.variableId) && <option disabled value={b.variableId}>Choose a shared variable…</option>}
                {ids.map(id => <option key={id} value={id}>{variableName(project, id)}</option>)}
              </select>
            </label>
            <label>Comparison
              <select value={b.op} onChange={e => patch({ op: e.target.value as Branch['op'] })}>
                <option value="gte">At least</option><option value="lt">Less than</option><option value="eq">Equal to</option>
              </select>
            </label>
            <label>Value
              <NumberField key={b.value} label="Value" min={-1e9} max={1e9} step={0.1}
                value={b.value} onCommit={value => patch({ value })} />
            </label>
            <label>Go to{destination(b.target, target => patch({ target }))}</label>
          </div>
          <div className="mixed-editor__toolbar">
            <button className="btn" disabled={!n} onClick={() => move(n, n - 1)}>Higher priority</button>
            <button className="btn" disabled={n === branches.length - 1} onClick={() => move(n, n + 1)}>Lower priority</button>
            <button className="btn" onClick={() => update(branches.filter(item => item !== b))}>Remove choice</button>
          </div>
        </fieldset>;
      })}
      <div className="mixed-editor__toolbar">
        <button className="btn" disabled={!later.length || branches.length >= MAX_BRANCHES}
          onClick={() => update([...branches, { id: newId(), variableId: project.scoreId, op: 'gte', value: 10,
            target: later.find(s => s.id !== choose.fallback)?.id ?? later[0].id }])}>Add choice</button>
      </div>
      <div className="mixed-editor__fields">
        <label>Otherwise{destination(choose.fallback, fallback => onChange({ ...choose, fallback }))}</label>
      </div>
    </>}
  </div>;
}
