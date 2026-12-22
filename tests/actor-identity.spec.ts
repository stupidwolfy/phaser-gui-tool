import { expect, test } from '@playwright/test';
import { defaultPhysicsBody, newProject } from '../src/core/defaults';
import { defaultControls, defaultEnemy, rulesOf } from '../src/core/schema';
import { activeScene, useEditorStore } from '../src/core/store';
import { generateScene } from '../src/io/exportPhaser';

const state = useEditorStore.getState;
const current = () => activeScene(state().project);

test('actor placement gives each guard its own route, contact cooldown and action anchors', () => {
  const project = newProject();
  const scene = project.scenes[0];
  const [player, guard] = scene.children;
  player.physics = defaultPhysicsBody();
  guard.physics = defaultPhysicsBody();
  guard.enemy = { ...defaultEnemy(guard, scene), targetId: player.id };
  const pair = { aId: player.id, bId: guard.id };
  scene.colliders = [{ ...pair, id: 'touch', kind: 'overlap' }];
  project.variables = [{ id: 'hp', name: 'Health', value: 5 }];
  scene.rules = [
    {
      id: 'hurt', name: 'Hit', when: { kind: 'collide', ...pair, cooldownMs: 550 },
      conditions: [{ variableId: 'hp', op: 'gt', value: 0 }],
      do: [
        { kind: 'addVar', variableId: 'hp', by: -1 },
        { kind: 'setPosition', nodeId: guard.id, atId: guard.id, x: 5, y: 0 },
      ],
    },
    {
      id: 'once', name: 'Once', when: { kind: 'sceneStart' }, conditions: [],
      do: [{ kind: 'setPosition', nodeId: player.id, atId: guard.id, x: 30, y: 0 }],
    },
  ];
  state().loadProject(project, null);
  const before = structuredClone(current());
  state().placeActorCopies(guard.id, 2, -60, 90);
  const copies = current().children.slice(3);
  expect(copies).toHaveLength(2);
  const rules = rulesOf(state().project, current());
  expect(rules).toHaveLength(4);
  expect(new Set(rules.map(rule => rule.id)).size).toBe(4);
  expect(new Set(current().colliders?.map(pair => pair.id)).size).toBe(3);
  copies.forEach((copy, i) => {
    expect(copy.enemy).toMatchObject({
      targetId: player.id, endX: guard.enemy!.endX - 60 * (i + 1), endY: guard.enemy!.endY + 90 * (i + 1),
    });
    expect(rules[i + 2]).toMatchObject({
      when: { aId: player.id, bId: copy.id, cooldownMs: 550 },
      conditions: [{ variableId: 'hp' }],
      do: [{ variableId: 'hp' }, { nodeId: copy.id, atId: copy.id }],
    });
  });
  expect(generateScene(state().project, 'ts').match(/delayedCall\(550,/g)).toHaveLength(3);
  state().undo();
  expect(current()).toEqual(before);
  state().redo();
  expect(current().children.slice(3)).toEqual(copies);
  state().deleteNode(copies[0].id);
  expect(rulesOf(state().project, current())).toHaveLength(3);
  state().deleteNode(player.id);
  expect(current().children.find(child => child.id === copies[1].id)?.enemy?.targetId).toBeNull();
});

test('invalid placement, missing targets and player controls are safe', () => {
  const project = newProject();
  const scene = project.scenes[0];
  const [player, guard] = scene.children;
  player.physics = defaultPhysicsBody();
  player.controls = defaultControls();
  guard.physics = defaultPhysicsBody();
  guard.enemy = { ...defaultEnemy(guard, scene), targetId: 'gone' };
  state().loadProject(project, null);
  const before = current();
  state().placeActorCopies('gone', 1, 10, 10);
  state().placeActorCopies(player.id, 1, 10, 10);
  state().placeActorCopies(guard.id, 33, 10, 10);
  state().placeActorCopies(guard.id, 2, 0, 0);
  state().placeActorCopies(guard.id, 2, NaN, 10);
  expect(current()).toBe(before);
  state().placeActorCopies(guard.id, 1, 10, 10);
  expect(current().children.at(-1)?.enemy?.targetId).toBeNull();
  expect(current().children[1].enemy?.targetId).toBe('gone');
});
