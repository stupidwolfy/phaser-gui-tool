import { createNode, createScene, defaultPhysicsBody, projectWithScene } from './defaults';
import { defaultControls, newId, type GameObjectNode, type Project, type SceneRule } from './schema';

/** A regular editable scene and its project variables. Every invocation owns
 * its IDs, including the references in labels, collision pairs and actions. */
export function createPadRunScene() {
  const scene = createScene('PadRun');
  scene.backgroundColor = '#21384a';
  const score = { id: newId(), name: 'Score', value: 0 };
  const health = { id: newId(), name: 'Health', value: 3 };
  const boosts = { id: newId(), name: 'Boosts', value: 0 };
  const rules: SceneRule[] = [];
  scene.rules = rules;
  scene.colliders = [];

  const ink = '#102234';
  const mint = '#5ee9b6';
  const coral = '#ff8179';
  const gold = '#ffda62';
  const white = '#f0f7ff';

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

  const player = createNode('ellipse', 638, 310, 'Player');
  Object.assign(player.props, { width: 48, height: 48, fill: gold });
  player.physics = { ...defaultPhysicsBody(), shape: 'circle', allowGravity: false };
  player.controls = { ...defaultControls(), mode: 'topDown', speed: 220, touch: true };

  function contact(node: GameObjectNode, kind: 'collide' | 'overlap') {
    node.physics = defaultPhysicsBody('static');
    const pair = { aId: player.id, bId: node.id };
    scene.colliders!.push({ id: newId(), ...pair, kind });
    return pair;
  }

  // Keep the playfield clear of both the HUD and the directional pad.
  contact(shape('Control deck', 158, 270, 316, 540, ink), 'collide');
  contact(shape('Status strip', 638, 42, 644, 84, '#162c40'), 'collide');
  caption('Title', 'PAD RUN', 158, 42, 46, gold);
  const goal = caption('Goal', 'Get all 3 boosts', 158, 98, 28);
  caption('Boost key', '+10 pts   +1 HP', 158, 145, 27, mint);
  caption('Hazard key', '−5 pts   −1 HP', 158, 184, 27, coral);
  caption('Movement', 'Arrow keys or pad', 158, 234, 24);
  caption('Score readout', 'Score  ', 408, 42, 29, white, score.id);
  caption('Health readout', 'HP  ', 568, 42, 27, white, health.id);
  const bar = shape('Health bar', 695, 42, 146, 18, mint);
  if (bar.type === 'rectangle') bar.props.progress = { variableId: health.id, min: 0, max: 6 };
  const restart = shape('Restart plate', 864, 42, 146, 54, '#365674');
  caption('Restart', 'Restart', 864, 42, 27);

  for (const [name, x, y, width, height] of [
    ['West wall', 348, 310, 32, 150],
    ['East wall', 928, 310, 32, 150],
    ['North wall', 598, 168, 170, 32],
    ['South wall', 678, 452, 170, 32],
  ] as const) {
    contact(shape(name, x, y, width, height, '#809bb5'), 'collide');
  }

  function pad(name: string, x: number, y: number, positive: boolean) {
    const tile = shape(name, x, y, 76, 76, positive ? mint : coral);
    const sign = caption(name + ' sign', positive ? '+' : '−', x, y, 50, ink);
    rules.push({
      id: newId(), name, when: { kind: 'collide', ...contact(tile, 'overlap') },
      conditions: [],
      do: [
        { kind: 'addVar', variableId: score.id, by: positive ? 10 : -5 },
        { kind: 'addVar', variableId: health.id, by: positive ? 1 : -1 },
        { kind: 'destroy', nodeId: tile.id },
        { kind: 'destroy', nodeId: sign.id },
      ],
    });
    if (positive) rules[rules.length - 1].do.push({ kind: 'addVar', variableId: boosts.id, by: 1 });
  }

  pad('East boost', 788, 310, true);
  pad('West hazard', 488, 310, false);
  pad('Northwest boost', 412, 164, true);
  pad('Northeast hazard', 842, 164, false);
  pad('Southeast boost', 852, 454, true);
  scene.children.push(player);
  rules.push({
    id: newId(), name: 'All boosts collected', when: { kind: 'varChange', variableId: boosts.id },
    conditions: [{ variableId: boosts.id, op: 'eq', value: 3 }],
    do: [{ kind: 'setText', nodeId: goal.id, text: 'All boosts found!' }],
  }, {
    id: newId(), name: 'Restart run', when: { kind: 'tap', nodeId: restart.id },
    conditions: [], do: [{ kind: 'resetRun' }, { kind: 'restartScene' }],
  });
  return { scene, variables: [score, health, boosts] };
}

export function createPadRunProject(): Project {
  const { scene, variables } = createPadRunScene();
  return { ...projectWithScene('Pad Run', scene), variables, settings: { renderer: 'canvas' } };
}
