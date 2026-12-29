import { createNode, createScene } from '../core/defaults';
import { templateProject } from '../core/padRun';
import { newId, type Project } from '../core/schema';
import { parseProject } from '../io/fileIO';
import { padRun3D, parseProject3D, playIssue, type Project3D } from '../three/model';

export const MAX_STAGES = 8;
export const MAX_WORLDS = 8;
const legacyWorldId = 'original-world';
export interface PickupRule {
  variableId: string;
  action: 'add' | 'set';
  amount: number;
  check?: { variableId: string; minimum: number };
}

export const MAX_BRANCHES = 6;
export interface Branch {
  id: string;
  variableId: string;
  op: 'gte' | 'lt' | 'eq';
  value: number;
  target: string;
}
export type Flow = { kind: 'end' } | { kind: 'choose'; branches: Branch[]; fallback: string };

export type Stage = { flow?: Flow } & (
  | { id: string; dimension: '2d'; sceneId: string; watchId: string; goal: number }
  | { id: string; dimension: '3d'; worldId: string; pickupGoal: number; changeId: string; delta: number; pickupRule?: PickupRule });

export interface World {
  id: string;
  project: Project3D;
}

export interface MixedProject {
  format: 'phaser-gui-tool-mixed';
  version: 4 | 5;
  phaser: Project;
  worlds: World[];
  scoreId: string;
  hpId: string;
  sharedIds: string[];
  stages: Stage[];
}

export function twoStage(sceneId: string, watchId: string, goal = 10): Stage {
  return { id: newId(), dimension: '2d', sceneId, watchId, goal };
}

export function threeStage(worldId: string, changeId: string, pickupGoal = 1, delta = -1): Stage {
  return { id: newId(), dimension: '3d', worldId, pickupGoal, changeId, delta };
}

export function sharedVariableIds(project: MixedProject) {
  return [project.scoreId, project.hpId, ...project.sharedIds];
}

export const mixedTemplate = () => buildTemplate(false);
export const forkTemplate = () => buildTemplate(true);

function buildTemplate(fork: boolean): MixedProject {
  const phaser = templateProject('topDown');
  phaser.name = 'Dimension Relay';
  const [score, hp] = phaser.variables;
  const firstScene = phaser.activeSceneId;
  const goal = phaser.scenes[0].children.find((node) => node.name === 'Goal');
  if (goal?.type === 'text') goal.props.text = 'Find the east boost';
  const label = (name: string, text: string, y: number, variableId?: string) => {
    const node = createNode('text', 480, y, name);
    if (node.type === 'text') {
      Object.assign(node.props, { text, fontSize: 46, bold: true, color: '#f0f7ff' });
      if (variableId) node.props.label = { variableId, decimals: 0, pad: 0 };
    }
    return node;
  };
  const returned = createScene('Home', [
    label('Title', 'Back in 2D', 125), label('Score readout', 'Score  ', 250, score.id),
    label('Health readout', 'HP  ', 345, hp.id),
  ]);
  returned.backgroundColor = '#21384a';
  returned.rules = [{
    id: 'relay-home-bonus', name: 'Home bonus', when: { kind: 'sceneStart' },
    conditions: [], do: [{ kind: 'addVar', variableId: score.id, by: 1 }],
  }];
  phaser.scenes.push(returned);
  if (fork) {
    phaser.name = 'Forked Relay';
    if (goal?.type === 'text') goal.props.text = 'Go left or right';
    const finish = createScene('Summit', [
      label('Title', 'Summit reached!', 125), label('Score readout', 'Score  ', 250, score.id),
      label('Health readout', 'HP  ', 345, hp.id),
    ]);
    finish.backgroundColor = '#104536';
    phaser.scenes.push(finish);
    const worlds = ['Sunrise', 'Twilight'].map((name, i) => {
      const project = padRun3D();
      project.name = name;
      const floor = project.nodes.find(node => node.id === 'floor');
      if (floor) floor.color = i ? '#433360' : '#26504b';
      return { id: newId(), project };
    });
    const home = twoStage(returned.id, score.id);
    home.flow = { kind: 'end' };
    const summit = twoStage(finish.id, score.id);
    const visits = worlds.map(world => ({
      ...threeStage(world.id, score.id, 1, 3),
      pickupRule: { action: 'add' as const, variableId: score.id, amount: 2 },
      flow: { kind: 'choose' as const, branches: [
        { id: newId(), variableId: score.id, op: 'gte' as const, value: 15, target: summit.id },
      ], fallback: home.id },
    }));
    const start = twoStage(firstScene, hp.id, 1);
    start.flow = { kind: 'choose', branches: [
      { id: newId(), variableId: score.id, op: 'gte', value: 10, target: visits[0].id },
    ], fallback: visits[1].id };
    return { format: 'phaser-gui-tool-mixed', version: 5, phaser, worlds,
      scoreId: score.id, hpId: hp.id, sharedIds: [], stages: [start, ...visits, home, summit] };
  }
  return {
    format: 'phaser-gui-tool-mixed', version: 4, phaser, worlds: [{ id: legacyWorldId, project: padRun3D() }],
    scoreId: score.id, hpId: hp.id, sharedIds: [],
    stages: [twoStage(firstScene, score.id), threeStage(legacyWorldId, hp.id), twoStage(returned.id, score.id)],
  };
}

function validStage(stage: Stage) {
  if (!stage || typeof stage.id !== 'string' || !stage.id.trim()) return false;
  if (stage.dimension === '2d') return typeof stage.sceneId === 'string' &&
    typeof stage.watchId === 'string' && Number.isFinite(stage.goal);
  return stage.dimension === '3d' && typeof stage.worldId === 'string' && Number.isSafeInteger(stage.pickupGoal) &&
    stage.pickupGoal > 0 && typeof stage.changeId === 'string' && Number.isFinite(stage.delta);
}

function validFlow(flow: Flow) {
  if (flow?.kind === 'end') return true;
  return flow?.kind === 'choose' && typeof flow.fallback === 'string' &&
    Array.isArray(flow.branches) && flow.branches.length <= MAX_BRANCHES &&
    flow.branches.every(b => typeof b?.id === 'string' && b.id.trim() &&
      typeof b.variableId === 'string' && ['gte', 'lt', 'eq'].includes(b.op) &&
      Number.isFinite(b.value) && typeof b.target === 'string') &&
    new Set(flow.branches.map(b => b.id)).size === flow.branches.length;
}

export function parseMixed(raw: string): MixedProject {
  const doc = JSON.parse(raw);
  if (doc?.format !== 'phaser-gui-tool-mixed' || ![1, 2, 3, 4, 5].includes(doc.version))
    throw new Error('Choose a mixed project file (version 1–5).');
  const { scoreId, hpId } = doc;
  if (typeof scoreId !== 'string' || typeof hpId !== 'string') throw new Error('Invalid shared variable IDs.');
  let stages: Stage[] = doc.stages;
  if (doc.version === 1) {
    const { firstScene, returnScene, scoreGoal, pickupGoal, hpChange } = doc;
    if (!Number.isFinite(scoreGoal) || !Number.isFinite(pickupGoal) || !Number.isFinite(hpChange))
      throw new Error('Invalid Dimension Relay goals or HP change.');
    stages = [twoStage(firstScene, scoreId, scoreGoal), threeStage(legacyWorldId, hpId, pickupGoal, hpChange), twoStage(returnScene, scoreId)];
  } else if (doc.version < 4 && Array.isArray(doc.stages)) {
    stages = doc.stages.map((stage: { id: string; dimension: string; sceneId: string; watch: string; goal: number;
      worldId: string; pickupGoal: number; hpChange: number } | null) => {
      if (stage?.dimension === '2d' && (stage.watch === 'score' || stage.watch === 'hp'))
        return { id: stage.id, dimension: '2d', sceneId: stage.sceneId, goal: stage.goal,
          watchId: stage.watch === 'score' ? scoreId : hpId };
      if (stage?.dimension === '3d') return { id: stage.id, dimension: '3d',
        worldId: doc.version === 2 ? legacyWorldId : stage.worldId,
        pickupGoal: stage.pickupGoal, changeId: hpId, delta: stage.hpChange };
      return null;
    });
  }
  if (!Array.isArray(stages) || !stages.length || stages.length > MAX_STAGES ||
      !stages.every(validStage) || new Set(stages.map(s => s.id)).size !== stages.length)
    throw new Error(`Use 1–${MAX_STAGES} stages with unique IDs, numeric goals and positive whole pickup counts.`);
  for (const [i, stage] of stages.entries()) {
    const flow = stage.flow;
    if (flow !== undefined && (doc.version !== 5 || !validFlow(flow)))
      throw new Error(`Stage ${i + 1} needs a valid version 5 route with unique branch IDs and finite comparisons.`);
    if (stage.dimension !== '3d' || stage.pickupRule === undefined) continue;
    const rule = stage.pickupRule;
    if (!rule || typeof rule.variableId !== 'string' || !['add', 'set'].includes(rule.action) ||
        !Number.isFinite(rule.amount) || (rule.check !== undefined &&
        (typeof rule.check?.variableId !== 'string' || !Number.isFinite(rule.check.minimum))))
      throw new Error(`Stage ${i + 1} needs a valid Add or Set pickup rule with finite numbers.`);
  }
  const worlds: World[] = doc.version >= 3 ? doc.worlds : [{ id: legacyWorldId, project: doc.three }];
  if (!Array.isArray(worlds) || worlds.length > MAX_WORLDS ||
      !worlds.every(world => typeof world?.id === 'string' && world.id.trim()) ||
      new Set(worlds.map(world => world.id)).size !== worlds.length)
    throw new Error(`Use up to ${MAX_WORLDS} 3D worlds with unique IDs.`);
  const sharedIds: string[] = doc.version >= 4 ? doc.sharedIds : [];
  if (!Array.isArray(sharedIds) || !sharedIds.every(id => typeof id === 'string' && id))
    throw new Error('Invalid additional shared variable IDs.');
  const boundIds = new Set([scoreId, hpId, ...sharedIds, ...stages.map(s => s.dimension === '2d' ? s.watchId : s.changeId)]);
  for (const stage of stages) {
    if (stage.flow?.kind === 'choose') for (const b of stage.flow.branches) boundIds.add(b.variableId);
    if (stage.dimension !== '3d' || !stage.pickupRule) continue;
    boundIds.add(stage.pickupRule.variableId);
    if (stage.pickupRule.check) boundIds.add(stage.pickupRule.check.variableId);
  }
  if (Array.isArray(doc.phaser?.variables)) {
    const seen = new Set<string>();
    for (const variable of doc.phaser.variables) {
      const id = variable?.id;
      if (!boundIds.has(id)) continue;
      if (seen.has(id)) throw new Error(`More than one Phaser variable uses the bound ID "${id}". Choose a project with unique variable IDs.`);
      seen.add(id);
    }
  }
  return {
    format: doc.format, version: doc.version === 5 ? 5 : 4, stages, scoreId, hpId, sharedIds,
    phaser: parseProject(JSON.stringify(doc.phaser)),
    worlds: worlds.map(({ id, project }) => ({ id, project: parseProject3D(JSON.stringify(project)) })),
  };
}

// Allow unfinished routes to be saved and repaired after scene or variable deletion.
export function mixedIssue(project: MixedProject) {
  const { phaser, stages, scoreId, hpId, worlds } = project;
  const shared = sharedVariableIds(project);
  if (scoreId === hpId || ![scoreId, hpId].every(id => {
    const matches = phaser.variables.filter(v => v.id === id);
    return matches.length === 1 && Number.isFinite(matches[0].value);
  })) return 'Choose two distinct numeric 2D variables for Score and HP.';
  if (new Set(shared).size !== shared.length) return 'Each shared variable must be selected once. Remove the duplicate selection.';
  for (const id of project.sharedIds) {
    const variable = phaser.variables.find(v => v.id === id);
    if (!variable || !Number.isFinite(variable.value))
      return `Shared variable "${variable?.name ?? id}" is missing or non-numeric. Edit it in 2D or remove it from the shared list.`;
  }
  if (stages.at(-1)?.dimension === '3d' && !stages.at(-1)?.flow)
    return 'Set the last 3D visit to End here or add a 2D scene.';
  if (!stages.some(s => s.dimension === '3d')) return 'Add a 3D visit to the route.';
  const reached = new Set([stages[0].id]);
  for (const [i, stage] of stages.entries()) {
    const flow = stage.flow;
    const previous = stages[i - 1]?.flow ? undefined : stages[i - 1];
    const destinations = flow?.kind === 'choose'
      ? [...flow.branches.map(b => b.target), flow.fallback]
      : !flow && stages[i + 1] ? [stages[i + 1].id] : [];
    if (flow?.kind === 'choose') {
      for (const [n, branch] of flow.branches.entries()) {
        if (!shared.includes(branch.variableId))
          return `Stage ${i + 1}, choice ${n + 1} needs a shared numeric variable.`;
      }
      for (const [n, id] of destinations.entries()) {
        if (!stages.slice(i + 1).some(s => s.id === id)) {
          const edge = n === flow.branches.length ? 'fallback' : 'choice ' + (n + 1);
          return `Stage ${i + 1} · ${edge} needs a later destination. Choose one, reorder stages or change the exit.`;
        }
      }
    }
    if (reached.has(stage.id)) for (const id of destinations) reached.add(id);
    if (stage.dimension === '2d') {
      if (destinations.length && !shared.includes(stage.watchId))
        return `Stage ${i + 1} needs a shared numeric variable for its threshold.`;
      if (phaser.scenes.filter(s => s.id === stage.sceneId).length !== 1)
        return `Stage ${i + 1} needs an existing, unambiguous 2D scene.`;
      if (previous?.dimension === '2d' && previous.sceneId === stage.sceneId)
        return `Choose a different scene for stage ${i + 1} or remove the repeated stage.`;
    } else {
      const rule = stage.pickupRule;
      if (rule && !shared.includes(rule.variableId))
        return `Stage ${i + 1} needs a shared pickup target. Share it again or choose another variable.`;
      if (rule?.check && !shared.includes(rule.check.variableId))
        return `Stage ${i + 1} needs a shared pickup check variable. Choose one or remove the check.`;
      if (!shared.includes(stage.changeId))
        return `Stage ${i + 1} needs a shared numeric variable to change on completion.`;
      const world = worlds.find(({ id }) => id === stage.worldId);
      if (!world) return `Stage ${i + 1} needs a 3D world. Choose one or remove the visit.`;
      if (previous?.dimension === '3d' && previous.worldId === stage.worldId)
        return `Choose a different world for stage ${i + 1} or separate these visits with a 2D scene.`;
      const issue = playIssue(world.project);
      if (issue) return `Stage ${i + 1} · ${world.project.name}. ${issue}`;
      const pickups = world.project.nodes.filter(node => node.role === 'collectible').length;
      if (pickups < stage.pickupGoal) return `Stage ${i + 1} has only ${pickups} collectibles. Lower its goal or add pickups.`;
    }
  }
  const orphan = stages.findIndex(stage => !reached.has(stage.id));
  if (orphan >= 0) return `Stage ${orphan + 1} is unreachable. Connect it from an earlier stage or remove it.`;
}
