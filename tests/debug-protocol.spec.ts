import { expect, test } from '@playwright/test';
import { defaultPhysicsBody, newProject } from '../src/core/defaults';
import { generateDebugPreview, generateRunnableHtml, generateScene } from '../src/io/exportPhaser';
import { readSample } from '../src/io/playDebug';

test('only bounded data from the active opaque frame and current session is accepted', () => {
  const sender = {} as Window;
  const data = {
    kind: 'play-diagnostics', session: 'here', scene: 0,
    values: [42, 'safe text'], history: [[0, 2, 1]],
  };
  const read = (patch: object, source: Window | null = sender, origin = 'null') =>
    readSample({ data: { ...data, ...patch }, source, origin } as MessageEvent, sender, 'here', [1], 2);
  expect(read({})).toEqual({ scene: 0, values: data.values, history: data.history });
  expect(read({}, {} as Window)).toBeNull();
  expect(read({}, null)).toBeNull();
  expect(read({}, sender, 'https://example.org')).toBeNull();
  for (const patch of [
    { kind: 'other' }, { session: 'old' }, { scene: 1 }, { scene: -1 },
    { values: [0, 'x'.repeat(257)] }, { values: [null, Infinity] }, { values: [{}, 1] },
    { history: [[1, 0, 2, 0]] }, { history: [[3]] }, { history: [[] , []] },
  ]) expect(read(patch)).toBeNull();
});

test('debugging observes the same short-circuit gate and leaves normal outputs alone', () => {
  const project = newProject();
  const scene = project.scenes[0];
  const [a, b] = scene.children;
  a.physics = defaultPhysicsBody();
  b.physics = defaultPhysicsBody();
  a.name = 'observe rule';
  const pair = { aId: a.id, bId: b.id };
  scene.colliders = [{ id: 'pair', ...pair, kind: 'overlap' }];
  project.variables = [{ id: 'hp', name: 'Health', value: 3 }, { id: 'gate', name: 'Gate', value: 'open' }];
  scene.rules = [{
    id: 'hit', name: 'Hit', when: { kind: 'collide', ...pair, cooldownMs: 500 },
    conditions: [
      { variableId: 'gate', op: 'eq', value: 'open' },
      { variableId: 'hp', op: 'gt', value: 0 },
    ],
    do: [{ kind: 'addVar', variableId: 'hp', by: -1 }],
  }];
  for (const engine of ['arcade', 'matter'] as const) {
    scene.physics = { engine, gravityX: 0, gravityY: 0 };
    const plain = generateRunnableHtml(project, 'local.js');
    const debug = generateDebugPreview(project, 'local.js', { session: 'abc', parentOrigin: 'https://example.org' });
    const gate = 'if (!contactCooldown && this.registry.get("gate") === "open" && this.registry.get("health") > 0)';
    expect(plain).toContain(gate);
    expect(debug).toContain(gate);
    expect(debug.split('this.registry.get("gate") === "open"')).toHaveLength(2);
    expect(debug).toContain('contactCooldown ? 1 : 0');
    expect(debug).toContain('play-diagnostics');
    expect(debug).toContain('window.clearInterval(timer)');
    expect(generateRunnableHtml(project, 'local.js')).toBe(plain);
    for (const output of [plain, generateScene(project, 'ts'), generateScene(project, 'js')]) {
      expect(output).not.toContain('play-diagnostics');
      expect(output).not.toContain('window.parent.postMessage');
    }
  }
});
