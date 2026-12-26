import { useId, useState } from 'react';
import { labels, roles, transformLimits, type Node3D, type Role3D, type Vector3D } from './model';

const axes = ['X', 'Y', 'Z'] as const;
const transforms = {
  position: 'Position',
  rotation: 'Rotation (degrees)',
  scale: 'Scale',
} as const;
type Channel = keyof typeof transforms;

function VectorField({ channel, value, onChange }: {
  channel: Channel;
  value: Vector3D;
  onChange: (value: Vector3D) => void;
}) {
  const [min, max] = transformLimits[channel];
  return (
    <fieldset className="three-vector">
      <legend>{transforms[channel]}</legend>
      {axes.map((axis, index) => (
        <label key={axis}>
          {axis}
          <NumberField
            key={value[index]}
            label={`${transforms[channel]} ${axis}`}
            min={min}
            max={max}
            step={channel === 'rotation' ? 1 : 0.05}
            value={value[index]}
            onCommit={(part) => {
              const next: Vector3D = [...value];
              next[index] = part;
              onChange(next);
            }}
          />
        </label>
      ))}
    </fieldset>
  );
}

// Leaving the field or pressing Enter groups typing into one undo step.
function NumberField({ label, min, max, step, value, onCommit }: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onCommit: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  return (
    <input
      aria-label={label}
      type="number"
      min={min}
      max={max}
      step={step}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={(event) => {
        const number = event.target.valueAsNumber;
        const next = Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : value;
        setText(String(next));
        if (next !== value) onCommit(next);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
    />
  );
}

export function Inspector3D({ node, onChange, onDelete, onDuplicate, hasAnotherPlayer }: {
  node: Node3D | undefined;
  onChange: (patch: Partial<Node3D>) => void;
  onDelete: () => void;
  onDuplicate?: () => void;
  hasAnotherPlayer: boolean;
}) {
  const title = useId();
  const isMesh = node && node.kind !== 'camera' && node.kind !== 'light';
  return (
    <section className="three-panel three-inspector" aria-labelledby={title}>
      <h2 id={title}>Inspector</h2>
      {!node && <p>Select an object in the scene or viewport.</p>}
      {node && (
        <div className="three-fields" key={node.id}>
          <p className="three-node-type">{labels[node.kind]}</p>
          <label>
            Object name
            <input maxLength={100} value={node.name} onChange={(event) => onChange({ name: event.target.value })} />
          </label>
          {(Object.keys(transforms) as Channel[]).map((channel) => (
            (isMesh || channel !== 'scale') &&
              <VectorField key={channel} channel={channel} value={node[channel]}
                onChange={(value) => onChange({ [channel]: value })} />
          ))}
          {node.kind !== 'camera' && node.kind !== 'model' && (
            <label className="three-color">
              {isMesh ? 'Material color' : 'Light color'}
              <input type="color" value={node.color} onChange={(event) => onChange({ color: event.target.value })} />
            </label>
          )}
          {node.kind === 'light' && (
            <label>
              Intensity
              <NumberField key={node.intensity} label="Intensity" min={0} max={10} step={0.1}
                value={node.intensity} onCommit={(intensity) => onChange({ intensity })} />
            </label>
          )}
          {isMesh && (
            <label>
              Gameplay role
              <select value={node.role} onChange={(event) => onChange({ role: event.target.value as Role3D })}>
                {roles.map((role) => (
                  <option key={role} value={role} disabled={role === 'player' && hasAnotherPlayer}>
                    {role[0].toUpperCase() + role.slice(1)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="three-add">
            {node.kind === 'model' && <button type="button" className="btn" disabled={!onDuplicate}
              onClick={onDuplicate}>Duplicate model</button>}
            <button type="button" className="btn three-remove" onClick={onDelete}>Delete object</button>
          </div>
        </div>
      )}
    </section>
  );
}
