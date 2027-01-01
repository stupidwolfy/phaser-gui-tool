import { defaultRunRules, layoutDescriptions, type RunProfile } from '../core/padRun';
import type { RunGenre } from './protocol';

export const promptLimit = 600;
export const examplePrompts = {
  space: 'Make Nebula Run, a fast space game with a pillars layout, 3 stars, comets to avoid, 15 points per star and 5 starting HP.',
  forest: 'Make Forest Trail, a slow forest game with a lanes layout, 2 acorns, thorns to avoid, 6 points per acorn and 2 starting HP.',
  platformer: 'Make a side-view platformer called Canopy Climb. Jump up steps to collect 3 acorns worth 8 points each, avoid thorns, and start with 4 HP. Use a forest palette and normal movement speed.',
};

const textPattern = /^[A-Za-z0-9][A-Za-z0-9 '&-]*$/;
export const palettes = ['forest', 'space', 'desert', 'ocean'] as const;
export const speeds = ['slow', 'normal', 'fast'] as const;
const layouts = Object.keys(layoutDescriptions) as (keyof typeof layoutDescriptions)[];
const coreFields = {
  layout: { type: 'string', enum: layouts },
  title: { type: 'string', minLength: 1, maxLength: 24 },
  collectible: { type: 'string', minLength: 1, maxLength: 16 },
  hazard: { type: 'string', minLength: 1, maxLength: 16 },
  palette: { type: 'string', enum: palettes },
  pickups: { type: 'integer', minimum: 1, maximum: 3 },
  points: { type: 'integer', minimum: 1, maximum: 20 },
  health: { type: 'integer', minimum: 1, maximum: 8 },
  speed: { type: 'string', enum: speeds },
};
export const blueprintFields = {
  ...coreFields,
  hazardDamage: { type: 'integer', minimum: 0, maximum: 8 },
  winScore: { type: 'integer', minimum: 0, maximum: 60 },
  loseAtZero: { type: 'boolean' },
};

const schemaFor = (properties: typeof coreFields) => JSON.stringify({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
export const baseBlueprintSchema = schemaFor(coreFields);
export const blueprintSchema = schemaFor(blueprintFields);

export function asksForRules(prompt: string): boolean {
  return /\b(?:damage|costs? .*?HP|wins?|winning|los(?:e|es|ing|s|ses)|game over|end the (?:run|game)|(?:zero|0) HP)\b/i.test(prompt);
}

export function suggestRunGenre(prompt: string): RunGenre {
  if (/\btop[- ]?down\b/i.test(prompt)) return 'topDown';
  return /\b(?:platformer|side[- ]view|jump(?:s|ing)?)\b/i.test(prompt) ? 'platformer' : 'topDown';
}

export function parseBlueprint(raw: string, { allowCorrections = false } = {}): RunProfile {
  if (raw.length > 2048) throw new Error('The model response exceeded the blueprint limit.');
  let value: unknown;
  try { value = JSON.parse(raw); }
  catch { throw new Error('The model did not return a complete JSON blueprint. Try a shorter, more specific prompt.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !Object.hasOwn(blueprintFields, key)))
    throw new Error('The model returned an unsupported blueprint. Try a prompt about a small collect-and-avoid game.');
  const { layout, title, collectible, hazard, palette, pickups, points, health, speed,
    hazardDamage, winScore, loseAtZero } = value as Record<string, unknown>;
  const option = <T extends string>(candidate: unknown, choices: readonly T[]): candidate is T =>
    choices.some(choice => choice === candidate);
  if (typeof title !== 'string' || typeof collectible !== 'string' || typeof hazard !== 'string' ||
      typeof pickups !== 'number' || typeof points !== 'number' || typeof health !== 'number' ||
      !option(palette, palettes) || !option(speed, speeds) ||
      (hazardDamage !== undefined && typeof hazardDamage !== 'number') ||
      (winScore !== undefined && typeof winScore !== 'number') ||
      (loseAtZero !== undefined && typeof loseAtZero !== 'boolean'))
    throw new Error('The model returned unsupported field types. Try a simpler English prompt.');
  if (layout !== undefined && !option(layout, layouts))
    throw new Error('Unsupported layout. Try arena, lanes or pillars.');
  const profile = {
    ...(layout === undefined ? {} : { layout }), title, collectible, hazard, palette, pickups, points, health, speed,
    ...(hazardDamage === undefined ? {} : { hazardDamage }),
    ...(winScore === undefined ? {} : { winScore }),
    ...(loseAtZero === undefined ? {} : { loseAtZero }),
  };
  const issue = boundsIssue(profile);
  if (issue && !allowCorrections) throw new Error(issue);
  return profile;
}

function boundsIssue(profile: RunProfile): string {
  for (const [key, label] of [
    ['title', 'Game title'], ['collectible', 'Pickup name'], ['hazard', 'Hazard name'],
  ] as const) {
    const limit = blueprintFields[key].maxLength;
    if (profile[key].length > limit || !textPattern.test(profile[key]))
      return `${label} must use 1–${limit} characters, start with a letter or number, and omit punctuation except apostrophes, ampersands and hyphens.`;
  }
  const values = { ...defaultRunRules, ...profile };
  for (const [key, label] of [
    ['pickups', 'Pickups'], ['points', 'Points per pickup'], ['health', 'Starting HP'],
    ['hazardDamage', 'HP lost per hazard'], ['winScore', 'Winning score'],
  ] as const) {
    const { minimum, maximum } = blueprintFields[key];
    if (!Number.isInteger(values[key]) || values[key] < minimum || values[key] > maximum)
      return `${label} must be a whole number from ${minimum} to ${maximum}.`;
  }
  return '';
}

export function blueprintIssue(profile: RunProfile, genre: RunGenre): string {
  const issue = boundsIssue(profile);
  if (issue) return issue;
  const { winScore, hazardDamage, loseAtZero } = { ...defaultRunRules, ...profile };
  const maxScore = profile.pickups * profile.points;
  if (winScore > maxScore) return `Winning score must be at most ${maxScore} with these pickups.`;
  if (loseAtZero && genre === 'platformer' && hazardDamage <= profile.health)
    return 'Set hazard damage above starting HP so the ground hazard can end the run even after the first pickup.';
  if (loseAtZero && genre === 'topDown' && hazardDamage * 2 < profile.health)
    return 'Increase hazard damage or lower starting HP so the two hazards can end the run.';
  return '';
}
