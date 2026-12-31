import { pathToFileURL } from 'node:url';
import type { Locator } from '@playwright/test';
import type { Project } from '../src/core/schema';
import { test, expect } from './helpers/fixtures';
import type { EditorPage } from './helpers/editor';

async function snapshot(editor: EditorPage) {
  const file = await editor.saveToFile();
  const scene = (JSON.parse(file.contents) as Project).scenes[0];
  return { scene, open: async () => {
    await editor.openFile({ name: file.name, mimeType: 'application/zip', buffer: file.archive });
    await editor.closePanels();
  } };
}

async function object(editor: EditorPage, name: string, body = false) {
  await editor.addObject('Rectangle');
  await editor.setField('Name', name);
  if (body) await editor.setPhysics(true);
}

async function touch(editor: EditorPage, name: string, index: number) {
  const rule = await editor.addRule();
  await editor.openRule(rule);
  await editor.setField(`Rule ${index} name`, name);
  await editor.setChoice(`Rule ${index} do 1`, 'Remove an object');
  await editor.setChoice(`Rule ${index} do 1 object`, 'Enemy');
  await editor.setRuleTrigger(name, index, 'two objects touch');
}

test('incomplete touch stays editable with no bodies and commits just the final pair', async ({ editor, page }) => {
  test.slow();
  await editor.newProject();
  await object(editor, 'Lane');
  await object(editor, 'Enemy');
  await touch(editor, 'Touch probe', 1);
  const panel = editor.panel('inspect');
  await expect(panel.getByText('Choose two objects', { exact: false })).toBeVisible();
  await editor.undo();
  await editor.openRule('Touch probe');
  await expect(editor.choice('Rule 1 when')).toHaveValue('tap');
  await editor.closePanels();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await editor.openRule('Touch probe');
  await expect(editor.choice('Rule 1 when')).toHaveValue('collide');
  const before = await snapshot(editor);
  expect(before.scene.colliders ?? []).toEqual([]);
  await before.open();
  await editor.selectInTree('Lane');
  await editor.openRule('Touch probe');
  await expect(panel.getByTitle('Edit Touch probe')).toContainText('Inactive');
  await editor.setPhysics(true);
  await editor.selectInTree('Enemy');
  await editor.setPhysics(true);
  await object(editor, 'Base', true);
  await editor.deselect();
  await editor.openRule('Touch probe');
  await editor.setChoice('Rule 1 and', 'Base');
  await editor.setChoice('Rule 1 hits', 'Enemy');
  await panel.getByRole('button', { name: 'Apply and add Solid pair' }).click();
  const after = (await snapshot(editor)).scene;
  expect(after.rules?.[0]).toMatchObject({ id: before.scene.rules![0].id, name: 'Touch probe',
    do: before.scene.rules![0].do, when: { aId: after.children[1].id, bId: after.children[2].id } });
  expect(after.colliders).toHaveLength(1);
  expect(after.colliders![0]).toMatchObject({ aId: after.children[1].id, bId: after.children[2].id });
});

test('disabled pairs survive other collision edits, shared rule repair and deletion', async ({ editor, page }) => {
  test.slow();
  await editor.newProject();
  await editor.addVariable();
  await object(editor, 'Lane', true);
  await object(editor, 'Enemy', true);
  await editor.addCollider('Lane', 'Enemy', 'Overlap');
  await touch(editor, 'Probe A', 1);
  await editor.panel('inspect').getByTitle('Add a check to rule 1').click();
  await editor.setField('Rule 1 cooldown (ms)', 750);
  await touch(editor, 'Probe B', 2);
  await editor.selectInTree('Lane');
  await editor.setPhysics(false);
  expect(await editor.ruleCount()).toBe(2);
  const original = await snapshot(editor);
  expect(original.scene.colliders).toHaveLength(1);
  expect(original.scene.rules).toHaveLength(2);
  await original.open();
  await editor.deselect();
  expect(await editor.ruleCount()).toBe(2);
  const panel = editor.panel('inspect');
  await expect(panel.getByText(/Enable Physics Body on Lane/)).toHaveCount(2);
  const source = (await editor.exportCode('ts')).contents;
  expect(source).not.toContain('this.physics.add.overlap(');
  expect(source).not.toContain('this.physics.add.collider(');
  await editor.play();
  await page.getByRole('button', { name: 'Debug (restarts Play)' }).click();
  await expect(page.getByRole('complementary', { name: 'Play debugger' })).toContainText('No active rules');
  await editor.stopPlay();
  await editor.selectInTree('Enemy');
  expect(await editor.ruleCount()).toBe(2);
  await editor.selectInTree('Lane');
  await editor.setPhysics(true);
  await editor.openRule('Probe A');
  await expect(panel.getByTitle('Edit Probe A')).not.toContainText('Inactive');
  await editor.setPhysics(false);
  await object(editor, 'Base', true);
  await editor.addCollider('Enemy', 'Base', 'Overlap');
  await editor.openRule('Probe A');
  await editor.setChoice('Rule 1 hits', 'Enemy');
  await editor.setChoice('Rule 1 and', 'Base');
  await panel.getByRole('button', { name: 'Use existing Overlap pair' }).click();
  const repaired = (await snapshot(editor)).scene;
  expect(repaired.colliders).toHaveLength(2);
  expect(repaired.colliders![0]).toEqual(original.scene.colliders![0]);
  expect(repaired.rules![1]).toEqual(original.scene.rules![1]);
  const [first] = original.scene.rules!;
  expect(repaired.rules![0]).toEqual({ ...first, when: { ...first.when,
    aId: repaired.children[1].id, bId: repaired.children[2].id } });
  await editor.openPanel('inspect');
  await object(editor, 'Wall', true);
  await editor.deselect();
  await editor.setChoice('With 1', 'Wall');
  await expect(panel.getByText(/No collision links/)).toBeVisible();
  await editor.setChoice('With 1', 'Base');
  await expect(panel.getByText(/No collision links/)).toHaveCount(0);
  await panel.getByRole('button', { name: 'Remove collision 1' }).click();
  await editor.openRule('Probe A');
  await expect(panel.getByText(/No collision links/)).toBeVisible();
  await editor.setField('Rule 1 cooldown (ms)', 500);
  await panel.getByRole('button', { name: 'Apply and add Solid pair' }).click();
  await expect(panel.getByText(/No collision links/)).toHaveCount(0);
  await editor.undo();
  await editor.removeRule('Probe B');
  const final = (await snapshot(editor)).scene;
  expect(final.colliders).toEqual(original.scene.colliders);
  expect(final.rules).toHaveLength(1);
  expect(final.rules![0].id).toBe(first.id);
  await editor.undo();
  expect((await snapshot(editor)).scene.rules![1]).toEqual(original.scene.rules![1]);
});

for (const kind of ['Solid', 'Overlap'] as const) test(`decorative first object, Enemy hits Base once via ${kind} in Debug and offline`, async ({
  editor, page, context, isMobile,
}, info) => {
  test.slow();
  await editor.newProject();
  await editor.deselect();
  await editor.setChoice('Renderer', 'Canvas');
  await editor.addVariable();
  await editor.setVariable(1, 'Hits', 0);
  await object(editor, 'Rectangle');
  await editor.setField('X', 480);
  await editor.setField('Y', 90);
  await editor.setField('Width', 400);
  await editor.setChoice('Progress variable', 'Hits');
  await editor.setField('Bar maximum', 2);
  await object(editor, 'Enemy', true);
  await editor.setField('X', 220);
  await editor.setField('Y', 300);
  await editor.setPhysicsFlag('Affected by gravity', false);
  await editor.setField('Velocity X', 250);
  await object(editor, 'Base', true);
  await editor.setField('X', 650);
  await editor.setField('Y', 300);
  await editor.setChoice('Body', 'Static — never moves');
  if (kind === 'Overlap') await editor.addCollider('Enemy', 'Base', kind);
  await touch(editor, 'Touch probe', 1);
  await editor.panel('inspect').getByTitle('Add an action to rule 1').click();
  await editor.setChoice('Rule 1 do 2', 'Add to a variable');
  await editor.setField('Rule 1 do 2 by', 1);
  const { scene, open } = await snapshot(editor);
  const [, enemy, base] = scene.children;
  expect(scene.rules![0].when).toEqual({ kind: 'collide', aId: enemy.id, bId: base.id });
  expect(scene.colliders).toHaveLength(1);
  expect(scene.colliders![0].kind).toBe(kind === 'Solid' ? 'collide' : 'overlap');
  await open();
  const oneHit = (canvas: Locator) => expect.poll(() => canvas.evaluate((el: HTMLCanvasElement) => {
    const ctx = el.getContext('2d')!;
    return [330, 630].map(x => {
      const [r,g,b] = ctx.getImageData(x,90,1,1).data;
      return r === 79 && g === 140 && b === 255;
    });
  })).toEqual([true, false]);
  await editor.play();
  await page.getByRole('button', { name: 'Debug (restarts Play)' }).click();
  const debug = page.getByRole('complementary', { name: 'Play debugger' });
  await expect(debug).toContainText('Hits = 1');
  await expect(debug.getByRole('combobox')).toContainText('Touch probe');
  await oneHit(page.frameLocator('.play__frame').locator('canvas'));
  await editor.stopPlay();
  await editor.openPanel('file');
  const download = page.waitForEvent('download');
  await editor.panel('file').getByRole('button', {
    name: isMobile ? 'Offline game (.html)' : 'Export offline HTML game', exact: true,
  }).click();
  const file = info.outputPath('game.html');
  await (await download).saveAs(file);
  const game = await context.newPage();
  await context.setOffline(true);
  await game.goto(pathToFileURL(file).href);
  await oneHit(game.locator('canvas'));
});
