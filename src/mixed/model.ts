import { createNode, createScene } from '../core/defaults';
import { templateProject } from '../core/padRun';
import { newId, type Project } from '../core/schema';
import { parseProject } from '../io/fileIO';
import { padRun3D, parseProject3D, playIssue, type Project3D } from '../three/model';

export const MAX_STAGES = 8;
export type Stage =
  | { id: string; dimension: '2d'; sceneId: string; watch: 'score' | 'hp'; goal: number }
  | { id: string; dimension: '3d'; pickupGoal: number; hpChange: number };

export interface MixedProject {
  format: 'phaser-gui-tool-mixed';
  version: 2;
  phaser: Project;
  three: Project3D;
  scoreId: string;
  hpId: string;
  stages: Stage[];
}

export function twoStage(sceneId: string, goal = 10): Stage {
  return { id: newId(), dimension: '2d', sceneId, watch: 'score', goal };
}

export function threeStage(pickupGoal = 1, hpChange = -1): Stage {
  return { id: newId(), dimension: '3d', pickupGoal, hpChange };
}

export function mixedTemplate(): MixedProject {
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
  return {
    format: 'phaser-gui-tool-mixed', version: 2, phaser, three: padRun3D(),
    scoreId: score.id, hpId: hp.id,
    stages: [twoStage(firstScene), threeStage(), twoStage(returned.id)],
  };
}

function validStage(stage: Stage) {
  if (!stage || typeof stage.id !== 'string' || !stage.id.trim()) return false;
  if (stage.dimension === '2d') return typeof stage.sceneId === 'string' &&
    (stage.watch === 'score' || stage.watch === 'hp') && Number.isFinite(stage.goal);
  return stage.dimension === '3d' && Number.isSafeInteger(stage.pickupGoal) &&
    stage.pickupGoal > 0 && Number.isFinite(stage.hpChange);
}

export function parseMixed(raw: string): MixedProject {
  const doc = JSON.parse(raw);
  if (doc?.format !== 'phaser-gui-tool-mixed' || (doc.version !== 1 && doc.version !== 2))
    throw new Error('Choose a mixed project file (version 1 or 2).');
  const { scoreId, hpId } = doc;
  if (typeof scoreId !== 'string' || typeof hpId !== 'string') throw new Error('Invalid shared variable IDs.');
  let stages: Stage[] = doc.stages;
  if (doc.version === 1) {
    const { firstScene, returnScene, scoreGoal, pickupGoal, hpChange } = doc;
    if (!Number.isFinite(scoreGoal) || !Number.isFinite(pickupGoal) || !Number.isFinite(hpChange))
      throw new Error('Invalid Dimension Relay goals or HP change.');
    stages = [twoStage(firstScene, scoreGoal), threeStage(pickupGoal, hpChange), twoStage(returnScene)];
  }
  if (!Array.isArray(stages) || !stages.length || stages.length > MAX_STAGES ||
      !stages.every(validStage) || new Set(stages.map(s => s.id)).size !== stages.length)
    throw new Error(`Use 1–${MAX_STAGES} stages with unique IDs, numeric goals and positive whole pickup counts.`);
  return {
    format: doc.format, version: 2, stages, scoreId, hpId,
    phaser: parseProject(JSON.stringify(doc.phaser)), three: parseProject3D(JSON.stringify(doc.three)),
  };
}

// Allow unfinished routes to be saved and repaired after scene or variable deletion.
export function mixedIssue(project: MixedProject) {
  const { phaser, stages, scoreId, hpId, three } = project;
  if (scoreId === hpId || ![scoreId, hpId].every(id => {
    const matches = phaser.variables.filter(v => v.id === id);
    return matches.length === 1 && Number.isFinite(matches[0].value);
  })) return 'Choose two distinct numeric 2D variables for Score and HP.';
  if (stages.at(-1)?.dimension !== '2d') return 'End the route with a 2D scene.';
  if (!stages.some(s => s.dimension === '3d')) return 'Add a 3D visit to the route.';
  const pickups = three.nodes.filter(node => node.role === 'collectible').length;
  for (const [i, stage] of stages.entries()) {
    const previous = stages[i - 1];
    if (stage.dimension === '2d') {
      if (phaser.scenes.filter(s => s.id === stage.sceneId).length !== 1)
        return `Stage ${i + 1} needs an existing, unambiguous 2D scene.`;
      if (previous?.dimension === '2d' && previous.sceneId === stage.sceneId)
        return `Choose a different scene for stage ${i + 1} or remove the repeated stage.`;
    } else {
      if (previous?.dimension === '3d') return 'Separate consecutive 3D visits with a 2D scene.';
      if (pickups < stage.pickupGoal) return `Stage ${i + 1} has only ${pickups} collectibles. Lower its goal or add pickups.`;
    }
  }
  return playIssue(three);
}
