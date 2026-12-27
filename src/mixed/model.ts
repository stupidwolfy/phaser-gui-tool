import { createNode, createScene } from '../core/defaults';
import { templateProject } from '../core/padRun';
import type { Project } from '../core/schema';
import { parseProject } from '../io/fileIO';
import { padRun3D, parseProject3D, playIssue, type Project3D } from '../three/model';

export interface MixedProject {
  format: 'phaser-gui-tool-mixed';
  version: 1;
  phaser: Project;
  three: Project3D;
  firstScene: string;
  returnScene: string;
  scoreId: string;
  hpId: string;
  scoreGoal: number;
  pickupGoal: number;
  hpChange: number;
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
    format: 'phaser-gui-tool-mixed', version: 1, phaser, three: padRun3D(), firstScene,
    returnScene: returned.id, scoreId: score.id, hpId: hp.id, scoreGoal: 10, pickupGoal: 1, hpChange: -1,
  };
}

export function parseMixed(raw: string): MixedProject {
  const doc = JSON.parse(raw) as Partial<MixedProject> | null;
  if (!doc || doc.format !== 'phaser-gui-tool-mixed' || doc.version !== 1) throw new Error('Choose a mixed project file.');
  const { firstScene, returnScene, scoreId, hpId, scoreGoal, pickupGoal, hpChange } = doc;
  if (typeof firstScene !== 'string' || typeof returnScene !== 'string' || typeof scoreId !== 'string' ||
      typeof hpId !== 'string' || typeof scoreGoal !== 'number' || !Number.isFinite(scoreGoal) ||
      typeof pickupGoal !== 'number' || !Number.isInteger(pickupGoal) || pickupGoal < 1 ||
      typeof hpChange !== 'number' || !Number.isFinite(hpChange)) throw new Error('Invalid mixed route.');
  return {
    format: doc.format, version: doc.version, firstScene, returnScene, scoreId, hpId, scoreGoal, pickupGoal, hpChange,
    phaser: parseProject(JSON.stringify(doc.phaser)), three: parseProject3D(JSON.stringify(doc.three)),
  };
}

export function mixedIssue(project: MixedProject) {
  const { phaser, firstScene, returnScene, scoreId, hpId, three } = project;
  if (firstScene === returnScene || !phaser.scenes.some((s) => s.id === firstScene) ||
      !phaser.scenes.some((s) => s.id === returnScene)) return 'Choose two distinct 2D scenes.';
  if (scoreId === hpId || ![scoreId, hpId].every((id) => phaser.variables.some((v) => v.id === id && typeof v.value === 'number'))) {
    return 'Choose two distinct numeric 2D variables for Score and HP.';
  }
  if (three.nodes.filter((node) => node.role === 'collectible').length < project.pickupGoal) return 'Add enough 3D collectibles for the pickup goal.';
  return playIssue(three);
}
