import { expect, test } from '@playwright/test';
import { createNode, createScene, defaultPhysicsBody, newProject } from '../src/core/defaults';
import { defaultEnemy, rulesOf } from '../src/core/schema';
import { activeScene, actorDependencies, planActorTransfer, useEditorStore } from '../src/core/store';

function halls() {
  const project = newProject();
  const a = project.scenes[0];
  const [player, guard, label] = a.children;
  player.name = 'Player';
  guard.name = 'Guard';
  player.physics = defaultPhysicsBody();
  guard.physics = defaultPhysicsBody();
  guard.enemy = { ...defaultEnemy(guard, a), targetId: player.id };
  const pair = { aId: player.id, bId: guard.id };
  a.colliders = [{ ...pair, kind: 'overlap', id: 'pair' }];
  project.variables = [{ id: 'hp', name: 'Health', value: 2 }];
  a.rules = [
    {
      id: 'hit', name: 'Damage', when: { kind: 'collide', ...pair, cooldownMs: 500 },
      conditions: [{ variableId: 'hp', op: 'gt', value: 0 }],
      do: [
        { kind: 'addVar', variableId: 'hp', by: -1 },
        { kind: 'setPosition', nodeId: label.id, atId: guard.id, x: 5, y: 0 },
      ],
    },
    {
      id: 'tap', name: 'Move', when: { kind: 'tap', nodeId: guard.id }, conditions: [],
      do: [{ kind: 'setPosition', nodeId: guard.id, atId: player.id, x: 20, y: 0 }],
    },
    {
      id: 'global', name: 'Once', when: { kind: 'sceneStart' }, conditions: [],
      do: [{ kind: 'destroy', nodeId: guard.id }],
    },
  ];
  const other = createNode('rectangle', 420, 270, 'Player');
  other.physics = defaultPhysicsBody();
  const caption = createNode('text', 30, 40, 'Title');
  const b = createScene('Hall B', [other, caption]);
  project.scenes.push(b);
  const request = {
    id: guard.id, destination: b.id, x: 400, y: 100,
    bindings: new Map([[player.id, other.id], [label.id, caption.id]]),
  };
  return { project, a, b, player, guard, label, other, caption, request };
}

test('transfer rebinds each local reference, leaves the source intact and undoes once', () => {
  const { project, a, b, guard, other, caption, request } = halls();
  const original = structuredClone(project);
  const state = useEditorStore.getState;
  state().loadProject(project, null);
  state().copyActorToScene(request);
  const next = state().project;
  const dest = activeScene(next);
  const copy = dest.children.at(-1)!;
  expect(dest.id).toBe(b.id);
  expect(next.scenes[0]).toEqual(original.scenes[0]);
  expect(copy.id).not.toBe(guard.id);
  expect(copy.enemy).toMatchObject({ targetId: other.id, endX: 560, endY: 100 });
  expect(dest.colliders?.[0]).toMatchObject({ aId: other.id, bId: copy.id, kind: 'overlap' });
  expect(dest.colliders?.[0].id).not.toBe(a.colliders?.[0].id);
  const rules = rulesOf(next, dest);
  expect(rules).toHaveLength(2);
  expect(rules[0].id).not.toBe('hit');
  expect(rules[0]).toMatchObject({
    when: { aId: other.id, bId: copy.id, cooldownMs: 500 },
    conditions: [{ variableId: 'hp' }],
    do: [{ variableId: 'hp' }, { nodeId: caption.id, atId: copy.id }],
  });
  expect(rules[1]).toMatchObject({
    when: { nodeId: copy.id }, do: [{ nodeId: copy.id, atId: other.id }],
  });
  state().undo();
  expect(state().project).toEqual(original);
  state().redo();
  expect(state().project).toEqual(next);
});

test('invalid destinations or unresolved references never create partial actors', () => {
  const { project, a, b, player, label, other, caption, request } = halls();
  const state = useEditorStore.getState;
  state().loadProject(project, null);
  const before = state().project;
  for (const patch of [
    { destination: a.id }, { destination: 'gone' }, { x: Infinity },
    { bindings: new Map() }, { bindings: new Map([[player.id, player.id]]) },
    { bindings: new Map([[player.id, other.id], [label.id, other.id]]) },
    { bindings: new Map([[player.id, caption.id], [label.id, other.id]]) },
  ]) {
    state().copyActorToScene({ ...request, ...patch });
    expect(state().project).toBe(before);
  }
  b.physics = { engine: 'matter', gravityX: 0, gravityY: 0 };
  expect(planActorTransfer(project, request)).toMatch(/Arcade/);
  delete b.physics;
  a.colliders!.push({ id: 'stale', aId: 'gone', bId: request.id, kind: 'collide' });
  expect(actorDependencies(project, a, a.children[1]).inactivePairs).toBe(1);
  a.rules![0].do.push({ kind: 'playSound', soundId: 'missing' });
  expect(planActorTransfer(project, request)).toMatch(/sound/);
  a.rules![0].do.pop();
  a.children = a.children.filter(child => child !== label);
  expect(planActorTransfer(project, request)).toMatch(/unavailable/);
});
