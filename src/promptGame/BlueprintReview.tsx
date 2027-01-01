import { defaultRunRules, layoutDescriptions, type RunProfile } from '../core/padRun';
import { blueprintFields, palettes, speeds } from './blueprint';
import type { RunGenre } from './protocol';

const names = [
  ['title', 'Game title'],
  ['collectible', 'Pickup name'],
  ['hazard', 'Hazard name'],
] as const;
const numbers = [
  ['pickups', 'Pickups'],
  ['points', 'Points per pickup'],
  ['health', 'Starting HP'],
  ['hazardDamage', 'HP lost per hazard'],
  ['winScore', 'Winning score (0 disables score win)'],
] as const;

export function BlueprintReview({ profile, genre, issue, onChange }: {
  profile: RunProfile;
  genre: RunGenre;
  issue: string;
  onChange: (next: RunProfile) => void;
}) {
  const layout = profile.layout ?? 'arena';
  const rules = { ...defaultRunRules, ...profile };
  return (
    <section aria-label="Blueprint preview">
      <h3>{profile.title || 'Blueprint review'}</h3>
      <div className="prompt-game__fields">
        {names.map(([key, label]) => <label key={key}>{label}
          <input value={profile[key]} maxLength={blueprintFields[key].maxLength}
            onChange={event => onChange({ ...profile, [key]: event.target.value })} />
        </label>)}
        {genre === 'topDown' && <label>Layout
          <select value={layout} onChange={event => onChange({ ...profile, layout: event.target.value as RunProfile['layout'] })}>
            {Object.entries(layoutDescriptions).map(([key, description]) =>
              <option key={key} value={key}>{description.split(' —')[0]}</option>)}
          </select>
        </label>}
        <label>Palette
          <select value={profile.palette} onChange={event => onChange({ ...profile, palette: event.target.value as RunProfile['palette'] })}>
            {palettes.map(palette => <option key={palette}>{palette}</option>)}
          </select>
        </label>
        <label>Movement speed
          <select value={profile.speed} onChange={event => onChange({ ...profile, speed: event.target.value as RunProfile['speed'] })}>
            {speeds.map(speed => <option key={speed}>{speed}</option>)}
          </select>
        </label>
        {numbers.map(([key, label]) => {
          const { minimum, maximum } = blueprintFields[key];
          return <label key={key}>{label}
            <input type="number" min={minimum} max={maximum} step={1}
              value={Number.isFinite(rules[key]) ? rules[key] : ''}
              onChange={event => onChange({ ...profile, [key]: event.target.valueAsNumber })} />
          </label>;
        })}
      </div>
      <label><input type="checkbox" checked={rules.loseAtZero}
        onChange={event => onChange({ ...profile, loseAtZero: event.target.checked })} /> End the run at zero HP</label>
      <p>{genre === 'platformer' ? 'Steps — use the jump button to climb platforms.' : layoutDescriptions[layout]}</p>
      {issue ? <p role="alert">{issue}</p> : <>
        <p>Collect {profile.pickups} · {profile.collectible} · {profile.points} points each</p>
        <p>Avoid {profile.hazard} · {profile.health} starting HP · Hazards cost {rules.hazardDamage} HP and 5 points</p>
        <p>{rules.winScore ? `Win at ${rules.winScore} points.` : 'Collect all pickups to complete the goal.'}
          {rules.loseAtZero ? ' Lose at zero HP.' : ''}</p>
      </>}
    </section>
  );
}
