import { test, expect } from '@playwright/test';
import { templateProject } from '../src/core/padRun';
import { useEditorStore } from '../src/core/store';
import { createProjectArchive, parseProjectArchive } from '../src/io/fileIO';
import { EditorPage } from './helpers/editor';

for (const kind of ['topDown', 'platformer'] as const) {
  test(kind + ' insertions own every reference and each take one undo step', () => {
    const state = useEditorStore.getState;
    const original = templateProject('blank');
    original.settings = { startSceneId: original.activeSceneId, renderer: 'webgl' };
    original.variables.push({ id: 'prior', name: 'Score', value: 42 });
    state().loadProject(original, null);
    state().addScene(kind);
    const first = state().project;
    state().addScene(kind);
    const both = state().project;
    expect(both.settings).toEqual(original.settings);
    expect(both.scenes[0]).toEqual(original.scenes[0]);
    expect(both.scenes[1]).toEqual(first.scenes[1]);
    expect(both.scenes[2].name).toBe(both.scenes[1].name + ' 2');
    expect(both.variables.map(v => v.name)).toEqual([
      'Score', 'Score 2', 'Health', 'Boosts', 'Score 3', 'Health 2', 'Boosts 2',
    ]);
    const saved = parseProjectArchive(createProjectArchive(both));
    const ids = new Set([original.activeSceneId, 'prior']);
    for (const [i, scene] of saved.scenes.slice(1).entries()) {
      const vars = saved.variables.slice(1 + i * 3, 4 + i * 3);
      const local = [scene, ...scene.children, ...scene.rules!, ...scene.colliders!, ...vars];
      for (const { id } of local) {
        expect(ids.has(id)).toBe(false);
        ids.add(id);
      }
      const nodes = scene.children.map(n => n.id);
      const variableIds = vars.map(v => v.id);
      JSON.stringify(scene, (key, value) => {
        if (key === 'variableId') expect(variableIds).toContain(value);
        if (['nodeId', 'aId', 'bId'].includes(key)) expect(nodes).toContain(value);
        return value;
      });
      expect(scene.rules!.find(rule => rule.name === 'Restart run')?.do).toEqual([
        ...vars.map(v => ({ kind: 'setVar', variableId: v.id, value: v.value })),
        { kind: 'restartScene' },
      ]);
    }
    state().undo();
    expect(state().project).toEqual(first);
    state().undo();
    expect(state().project).toEqual(original);
    state().redo();
    state().redo();
    expect(state().project).toEqual(both);
  });
}

test('New Scene cancels cleanly and adds independent steps while keeping the boot scene', async ({
  page, isMobile,
}) => {
  test.slow();
  const editor = await EditorPage.open(page, Boolean(isMobile));
  await editor.newProject('Top-down · Pad Run');
  await editor.addScene();
  await editor.setChoice('Start scene', 'PadRun');
  await editor.setChoice('Renderer', 'WebGL');
  const read = async () => JSON.parse((await editor.saveToFile()).contents);
  const before = await read();
  expect(before.scenes[1].children).toEqual([]);
  await editor.openPanel('scene');
  await editor.panel('scene').getByRole('button', { name: '+ Scene', exact: true }).click();
  await page.getByRole('radio', { name: /Platformer/ }).check();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await read()).toEqual(before);
  await editor.addScene('Platformer · Step Up');
  const first = await read();
  expect(first.settings).toEqual({ startSceneId: before.scenes[0].id, renderer: 'webgl' });
  expect(first.scenes.slice(0, 2)).toEqual(before.scenes);
  expect(first.variables).toHaveLength(6);
  await editor.addScene('Platformer · Step Up');
  const both = await read();
  expect(both.scenes[3].name).toBe('StepUp 2');
  expect(both.variables).toHaveLength(9);
  await editor.undo();
  expect(await read()).toEqual(first);
  await editor.closePanels();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  expect(await read()).toEqual(both);
});
