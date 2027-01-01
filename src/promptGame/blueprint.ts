import { layoutDescriptions, type RunProfile } from '../core/padRun';
import type { RunGenre } from './protocol';

export const promptLimit = 600;
export const examplePrompts = {
  space: 'Make Nebula Run, a fast space game with a pillars layout, 3 stars, comets to avoid, 15 points per star and 5 starting HP.',
  forest: 'Make Forest Trail, a slow forest game with a lanes layout, 2 acorns, thorns to avoid, 6 points per acorn and 2 starting HP.',
  platformer: 'Make a side-view platformer called Canopy Climb. Jump up steps to collect 3 acorns worth 8 points each, avoid thorns, and start with 4 HP. Use a forest palette and normal movement speed.',
};

const textPattern = /^[A-Za-z0-9][A-Za-z0-9 '&-]*$/;
const palettes = ['forest', 'space', 'desert', 'ocean'] as const;
const speeds = ['slow', 'normal', 'fast'] as const;
const layouts = Object.keys(layoutDescriptions) as (keyof typeof layoutDescriptions)[];
const properties = {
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

export const blueprintSchema = JSON.stringify({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});

export function suggestRunGenre(prompt: string): RunGenre {
  if (/\btop[- ]?down\b/i.test(prompt)) return 'topDown';
  return /\b(?:platformer|side[- ]view|jump(?:s|ing)?)\b/i.test(prompt) ? 'platformer' : 'topDown';
}

export function parseBlueprint(raw: string): RunProfile {
  if (raw.length > 2048) throw new Error('The model response exceeded the blueprint limit.');
  let value: unknown;
  try { value = JSON.parse(raw); }
  catch { throw new Error('The model did not return a complete JSON blueprint. Try a shorter, more specific prompt.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !Object.hasOwn(properties, key)))
    throw new Error('The model returned an unsupported blueprint. Try a prompt about a small collect-and-avoid game.');
  const { layout, title, collectible, hazard, palette, pickups, points, health, speed } = value as Record<string, unknown>;
  const name = (candidate: unknown, max: number): candidate is string =>
    typeof candidate === 'string' && candidate.length <= max && textPattern.test(candidate);
  const integer = (candidate: unknown, min: number, max: number): candidate is number =>
    typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= min && candidate <= max;
  const option = <T extends string>(candidate: unknown, choices: readonly T[]): candidate is T =>
    choices.some(choice => choice === candidate);
  if (!name(title, 24) || !name(collectible, 16) || !name(hazard, 16) ||
      !option(palette, palettes) || !integer(pickups, 1, 3) || !integer(points, 1, 20) ||
      !integer(health, 1, 8) || !option(speed, speeds))
    throw new Error('The model returned unsupported names or values. Try a simpler English prompt.');
  if (layout !== undefined && !option(layout, layouts))
    throw new Error('Unsupported layout. Try arena, lanes or pillars.');
  return { ...(layout === undefined ? {} : { layout }), title, collectible, hazard, palette, pickups, points, health, speed };
}
