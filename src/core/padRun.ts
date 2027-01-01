import { createNode, createScene, defaultPhysicsBody, projectWithScene } from './defaults';
import { defaultControls, newId, type GameObjectNode, type ImageAsset, type Project, type SceneRule } from './schema';

export type Template = 'blank' | 'topDown' | 'platformer';
export const layoutDescriptions = {
  arena: 'Arena — four short walls surround an open center.',
  lanes: 'Lanes — go around the right end of the upper wall and the left end of the lower wall.',
  pillars: 'Pillars — weave between four columns to reach the outer corners.',
};
export interface RunProfile {
  layout?: keyof typeof layoutDescriptions;
  title: string;
  collectible: string;
  hazard: string;
  palette: 'forest' | 'space' | 'desert' | 'ocean';
  pickups: number;
  points: number;
  health: number;
  speed: 'slow' | 'normal' | 'fast';
  hazardDamage?: number;
  winScore?: number;
  loseAtZero?: boolean;
}

export const defaultRunRules = { hazardDamage: 1, winScore: 0, loseAtZero: false };
export const runArtworkRoles = { player: 'Player', pickup: 'Pickup', hazard: 'Hazard' };
export type RunArtworkRole = keyof typeof runArtworkRoles;
export type RunArtwork = Partial<Record<RunArtworkRole, ImageAsset>>;

export function runActorBox(template: Exclude<Template, 'blank'>, role: RunArtworkRole, hasEnding: boolean) {
  if (role === 'player') return { width: 48, height: 48 };
  if (template === 'topDown') return { width: 76, height: 76 };
  // Preserve the clearance for the slowest platformer around a run-ending hazard.
  return { width: role === 'hazard' && hasEnding ? 28 : 54, height: 54 };
}

const palettes = {
  forest: ['#1f3830', '#102a20', '#87f59c', '#ff906b', '#ffdd77'],
  space: ['#292748', '#17142d', '#70e8ff', '#ff87aa', '#ffe091'],
  desert: ['#54372b', '#35251e', '#85f0bf', '#ff947d', '#ffe284'],
  ocean: ['#153e54', '#102a3a', '#7af5dd', '#ffa98f', '#ffe994'],
} as const;

/** A regular editable scene and its project variables. Every invocation owns
 * its IDs, including the references in labels, collision pairs and actions. */
export function templateScene(template: Template, profile?: RunProfile, artwork: RunArtwork = {}) {
  if (template === 'blank') return { scene: createScene('MainScene'), variables: [] };
  const side = template === 'platformer';
  const scene = createScene(side ? 'StepUp' : 'PadRun');
  if (side) scene.physics = { engine: 'arcade', gravityX: 0, gravityY: 920 };
  const [background, ink, mint, coral, gold] = profile ? palettes[profile.palette]
    : ['#21384a', '#102234', '#5ee9b6', '#ff8179', '#ffda62'];
  scene.backgroundColor = background;
  const score = { id: newId(), name: 'Score', value: 0 };
  const health = { id: newId(), name: 'Health', value: profile?.health ?? 3 };
  const boosts = { id: newId(), name: 'Boosts', value: 0 };
  const rules: SceneRule[] = [];
  scene.rules = rules;
  scene.colliders = [];

  const white = '#f0f7ff';
  const pickupCount = profile?.pickups ?? 3;
  const points = profile?.points ?? 10;
  const { hazardDamage, winScore, loseAtZero } = { ...defaultRunRules, ...profile };
  const ended = winScore > 0 || loseAtZero ? { id: newId(), name: 'Run ended', value: 0 } : undefined;
  const duringRun = ended ? [{ variableId: ended.id, op: 'eq' as const, value: 0 }] : [];
  const hazardKey = `−5 pts   ${hazardDamage ? '−' : ''}${hazardDamage} HP`;

  function shape(name: string, x: number, y: number, width: number, height: number,
    fill: string, type: 'rectangle' | 'ellipse' = 'rectangle') {
    const node = createNode(type, x, y, name);
    if (node.type !== 'rectangle' && node.type !== 'ellipse') throw new Error('Expected shape');
    Object.assign(node.props, { width, height, fill });
    scene.children.push(node);
    return node;
  }

  function caption(name: string, text: string, x: number, y: number, fontSize: number,
    color = white, variableId?: string) {
    const node = createNode('text', x, y, name);
    if (node.type !== 'text') throw new Error('Expected text');
    Object.assign(node.props, { text, fontSize, color, bold: true });
    if (variableId) node.props.label = { variableId, decimals: 0, pad: 0 };
    scene.children.push(node);
    return node;
  }

  function actor(role: RunArtworkRole, name: string, x: number, y: number, fill: string) {
    const asset = artwork[role];
    if (asset) {
      const node = createNode('sprite', x, y, name);
      if (node.type !== 'sprite') throw new Error('Expected sprite');
      node.props.assetId = asset.id;
      return node;
    }
    const node = createNode(role === 'player' ? 'ellipse' : 'rectangle', x, y, name);
    Object.assign(node.props, { ...runActorBox(side ? 'platformer' : 'topDown', role, !!ended), fill });
    return node;
  }

  const player = actor('player', 'Player', side ? 100 : 638, 310, gold);
  player.physics = { ...defaultPhysicsBody(), shape: side ? 'box' : 'circle', allowGravity: side };
  const speed = profile ? { slow: 150, normal: 220, fast: 300 }[profile.speed] : 220;
  player.controls = { ...defaultControls(), mode: side ? 'platformer' : 'topDown', speed, jump: 430, touch: true };

  function contact(node: GameObjectNode, kind: 'collide' | 'overlap') {
    node.physics = defaultPhysicsBody('static');
    const pair = { aId: player.id, bId: node.id };
    scene.colliders!.push({ id: newId(), ...pair, kind });
    return pair;
  }

  if (side) {
    // The ground doubles as a control deck, below the playable area.
    contact(shape('Ground', 480, 437, 960, 206, ink), 'collide');
    contact(shape('Lower step', 565, 299, 190, 70, '#49748b'), 'collide');
    contact(shape('Upper step', 810, 264, 300, 140, '#6496a8'), 'collide');
    caption('Title', profile?.title ?? 'STEP UP', 158, 42, profile ? Math.min(38, 440 / profile.title.length) : 44, gold);
    caption('Movement', 'Move ← →    Jump ↑ or ▲', 525, 390, 27);
    caption('Boost key', `+${points} pts   +1 HP`, 310, 479, 27, mint);
    caption('Hazard key', hazardKey, 650, 479, 27, coral);
  } else {
    contact(shape('Control deck', 158, 270, 316, 540, ink), 'collide');
    caption('Title', profile ? profile.title : 'PAD RUN', 158, 42, profile ? Math.min(38, 440 / profile.title.length) : 46, gold);
    caption('Boost key', `+${points} pts   +1 HP`, 158, 145, 27, mint);
    caption('Hazard key', hazardKey, 158, 184, 27, coral);
    caption('Movement', 'Arrow keys or pad', 158, 234, 24);
  }
  contact(shape('Status strip', 638, 42, 644, 84, '#162c40'), 'collide');
  const goalText = winScore ? `Score ${winScore} to win` : profile ? `Find ${pickupCount} · ${profile.collectible}` : 'Get all 3 boosts';
  const goal = caption('Goal', goalText, 158, 98, profile ? 22 : 28);
  caption('Score readout', 'Score  ', 408, 42, 29, white, score.id);
  caption('Health readout', 'HP  ', 568, 42, 27, white, health.id);
  const bar = shape('Health bar', 695, 42, 146, 18, mint);
  if (bar.type === 'rectangle') bar.props.progress = { variableId: health.id, min: 0, max: profile ? health.value + pickupCount : 6 };
  const restart = shape('Restart plate', 864, 42, 146, 54, '#365674');
  caption('Restart', 'Restart', 864, 42, 27);

  function pad(name: string, x: number, y: number, positive: boolean) {
    const role = positive ? 'pickup' : 'hazard';
    const tile = actor(role, name, x, y, positive ? mint : coral);
    scene.children.push(tile);
    const sign = artwork[role] ? undefined : caption(name + ' sign', positive ? '+' : '−', x, y, 50, ink);
    rules.push({
      id: newId(), name, when: { kind: 'collide', ...contact(tile, 'overlap') },
      conditions: duringRun,
      do: [
        { kind: 'addVar', variableId: score.id, by: positive ? points : -5 },
        { kind: 'addVar', variableId: health.id, by: positive ? 1 : -hazardDamage },
        { kind: 'destroy', nodeId: tile.id },
        ...(sign ? [{ kind: 'destroy' as const, nodeId: sign.id }] : []),
      ],
    });
    if (positive) rules[rules.length - 1].do.push({ kind: 'addVar', variableId: boosts.id, by: 1 });
  }

  if (side) {
    pad(profile ? `${profile.collectible} 1` : 'First boost', 220, 306, true);
    pad(profile ? `${profile.hazard} 1` : 'Low hazard', 363, 306, false);
    if (pickupCount >= 2) pad(profile ? `${profile.collectible} 2` : 'Step boost', 555, 236, true);
    if (pickupCount >= 3) pad(profile ? `${profile.collectible} 3` : 'Summit boost', 820, 166, true);
  } else {
    const layout = profile?.layout ?? 'arena';
    const walls = {
      lanes: [
        ['Upper divider', 550, 230, 468, 24],
        ['Lower divider', 726, 390, 468, 24],
      ],
      pillars: [
        ['Northwest pillar', 510, 170, 48, 150],
        ['Northeast pillar', 766, 170, 48, 150],
        ['Southwest pillar', 510, 450, 48, 150],
        ['Southeast pillar', 766, 450, 48, 150],
      ],
      arena: [
        ['West wall', 348, 310, 32, 150],
        ['East wall', 928, 310, 32, 150],
        ['North wall', 598, 168, 170, 32],
        ['South wall', 678, 452, 170, 32],
      ],
    } as const;
    for (const [name, x, y, width, height] of walls[layout]) {
      contact(shape(name, x, y, width, height, '#809bb5'), 'collide');
    }

    const positions = {
      arena: [[788, 310], [488, 310], [412, 164], [842, 164], [852, 454]],
      lanes: [[756, 310], [360, 310], [400, 150], [910, 150], [876, 470]],
      pillars: [[864, 310], [360, 310], [864, 158], [638, 158], [412, 462]],
    } as const;
    const [first, danger, second, trap, third] = positions[layout];
    pad(profile ? `${profile.collectible} 1` : 'East boost', first[0], first[1], true);
    pad(profile ? `${profile.hazard} 1` : 'West hazard', danger[0], danger[1], false);
    if (pickupCount >= 2) pad(profile ? `${profile.collectible} 2` : 'Northwest boost', second[0], second[1], true);
    pad(profile ? `${profile.hazard} 2` : 'Northeast hazard', trap[0], trap[1], false);
    if (pickupCount >= 3) pad(profile ? `${profile.collectible} 3` : 'Southeast boost', third[0], third[1], true);
  }
  const variables = [score, health, boosts];
  if (ended) variables.push(ended);
  scene.children.push(player);
  if (ended && winScore) {
    // The pickup count changes after score, health and removal have all committed.
    rules.push({
      id: newId(), name: 'Winning score reached', when: { kind: 'varChange', variableId: boosts.id },
      conditions: [...duringRun, { variableId: score.id, op: 'gte', value: winScore }],
      do: [
        { kind: 'setVar', variableId: ended.id, value: 1 },
        { kind: 'setText', nodeId: goal.id, text: 'You win!' },
        { kind: 'destroy', nodeId: player.id },
      ],
    }, {
      id: newId(), name: 'Pickups exhausted', when: { kind: 'varChange', variableId: boosts.id },
      conditions: [...duringRun, { variableId: boosts.id, op: 'eq', value: pickupCount },
        { variableId: score.id, op: 'lt', value: winScore }],
      do: [
        { kind: 'setVar', variableId: ended.id, value: 1 },
        { kind: 'setText', nodeId: goal.id, text: 'Goal missed · Restart' },
        { kind: 'destroy', nodeId: player.id },
      ],
    });
  } else {
    rules.push({
      id: newId(), name: 'All boosts collected', when: { kind: 'varChange', variableId: boosts.id },
      conditions: [...duringRun, { variableId: boosts.id, op: 'eq', value: pickupCount }],
      do: [{ kind: 'setText', nodeId: goal.id, text: profile ? 'All items found!' : 'All boosts found!' }],
    });
  }
  if (ended && loseAtZero) {
    rules.push({
      id: newId(), name: 'Health depleted', when: { kind: 'varChange', variableId: health.id },
      conditions: [...duringRun, { variableId: health.id, op: 'lte', value: 0 }],
      do: [
        { kind: 'setVar', variableId: ended.id, value: 1 },
        { kind: 'setVar', variableId: health.id, value: 0 },
        { kind: 'setText', nodeId: goal.id, text: 'Game over · 0 HP' },
        { kind: 'destroy', nodeId: player.id },
      ],
    });
  }
  rules.push({
    id: newId(), name: 'Restart run', when: { kind: 'tap', nodeId: restart.id },
    conditions: [],
    do: [
      ...variables.map(({ id, value }) => ({ kind: 'setVar' as const, variableId: id, value })),
      { kind: 'restartScene' },
    ],
  });
  return { scene, variables };
}

export function templateProject(template: Template, profile?: RunProfile, artwork: RunArtwork = {}): Project {
  const { scene, variables } = templateScene(template, profile, artwork);
  const name = profile?.title ?? (template === 'topDown' ? 'Pad Run' : template === 'platformer' ? 'Step Up' : 'Untitled Project');
  const project = projectWithScene(name, scene);
  if (template === 'blank') return project;
  const assets = [...new Map(Object.values(artwork).map(asset => [asset.id, asset])).values()];
  return { ...project, assets, variables, settings: { renderer: 'canvas', ...(assets.length ? { pixelArt: true } : {}) } };
}
