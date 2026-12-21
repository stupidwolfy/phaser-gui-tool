import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { Locator, Page } from '@playwright/test';
import { newProject } from '../src/core/defaults';
import { progressFraction } from '../src/core/schema';
import { validateProject } from '../src/core/validation';
import { generateScene } from '../src/io/exportPhaser';
import { expect, test } from './helpers/fixtures';
import { findColor } from './helpers/pixels';

test('inactive bars preserve the rectangle and report invalid bindings', () => {
  const project = newProject();
  const node = project.scenes[0].children[0];
  if (node.type !== 'rectangle') throw new Error('Expected a rectangle');
  const plain = generateScene(project, 'js');
  node.props.progress = { variableId: 'hp', min: -2, max: 2 };
  expect(generateScene(project, 'js')).toBe(plain);
  const check = () => validateProject(project).some(i => i.code === 'reference.progress-invalid');
  expect(check()).toBe(true);
  project.variables.push({ id: 'hp', name: 'HP', value: '2' });
  expect(check()).toBe(true);
  const hp = project.variables[0];
  hp.value = 10;
  expect(check()).toBe(false);
  expect(progressFraction(node.props, hp)).toBe(1);
  hp.value = -3;
  expect(progressFraction(node.props, hp)).toBe(0);
  node.props.progress.max = -2;
  expect(check()).toBe(true);
  expect(generateScene(project, 'ts')).not.toContain('const track =');
});

test('editing or removing the variable updates the canvas and saved rectangle', async ({ editor }) => {
  await editor.clearScene();
  await editor.addVariable();
  await editor.setVariable(1, 'Charge', 50);
  await editor.addObject('Rectangle');
  await editor.setChoice('Progress variable', 'Charge');
  const width = async () => {
    await editor.deselect();
    await editor.closePanels();
    return (await editor.findDrawnBox('#4f8cff', 10)).width;
  };
  const half = await width();
  expect(half).toBeGreaterThan(10);
  await editor.setVariable(1, 'Charge', -10);
  await editor.closePanels();
  expect((await editor.findDrawn('#4f8cff', 10)).count).toBe(0);
  await editor.removeVariable('Charge');
  expect(Math.abs(await width() - 2 * half)).toBeLessThan(4);
  const saved = JSON.parse((await editor.saveToFile()).contents);
  expect(saved.scenes[0].children[0].props).not.toHaveProperty('progress');
});

test('tap for increasing damage and restart in Play and offline HTML', async ({
  editor, page, context, isMobile,
}, info) => {
  test.slow();
  await editor.clearScene();
  await editor.addVariable();
  await editor.setVariable(1, 'Health', 5);
  await editor.addVariable();
  await editor.setVariable(2, 'Damage', 0);
  await editor.addObject('Rectangle');
  await editor.setField('Name', 'Health bar');
  await editor.setField('X', 480);
  await editor.setField('Y', 180);
  await editor.setField('Width', 400);
  await editor.setChoice('Progress variable', 'Health');
  await editor.setField('Bar minimum', 1);
  await editor.setField('Bar maximum', 5);
  await editor.deselect();
  await editor.addObject('Ellipse');
  await editor.setField('Name', 'Retry');
  await editor.setField('X', 480);
  await editor.setField('Y', 360);
  await editor.deselect();

  const add = async (i: number, trigger: string) => {
    const rule = await editor.addRule();
    await editor.setRuleTrigger(rule, i, trigger);
    await editor.openRule(rule);
  };
  await add(1, 'an object is tapped');
  await editor.setChoice('Rule 1 tap on', 'Health bar');
  await editor.setChoice('Rule 1 do 1', 'Add to a variable');
  // Decrement Damage before applying it. The same tap must use its new value.
  await editor.setChoice('Rule 1 do 1 variable', 'Damage');
  await editor.setField('Rule 1 do 1 by', -1);
  await editor.panel('inspect').getByTitle('Add an action to rule 1').click();
  await editor.setChoice('Rule 1 do 2', 'Add to a variable');
  await editor.setChoice('Rule 1 do 2 variable', 'Health');
  await editor.setChoice('Rule 1 do 2 source', 'Damage');
  await add(2, 'an object is tapped');
  await editor.setChoice('Rule 2 tap on', 'Retry');
  await editor.setChoice('Rule 2 do 1', 'Reset unsaved variables');
  await editor.panel('inspect').getByTitle('Add an action to rule 2').click();
  await editor.setChoice('Rule 2 do 2', 'Restart this scene');

  const saved = await editor.saveToFile();
  const path = info.outputPath(saved.name);
  await writeFile(path, saved.archive);
  await editor.openFile(path);
  const ts = (await editor.exportCode('ts')).contents;
  expect(ts).toContain('changedata-health');
  expect(ts).toContain('this.registry.inc("damage", -1);');
  expect(ts).toContain('this.registry.inc("health", this.registry.get("damage"));');
  await writeFile(info.outputPath('scene.ts'), ts);

  async function round(p: Page, surface: Locator) {
    const read = async (color = '#4f8cff') => findColor(p, await surface.screenshot(), color, 10);
    const tap = async ({ x, y }: { x: number; y: number }) => {
      if (isMobile) await surface.tap({ position: { x, y } });
      else await surface.click({ position: { x, y } });
    };
    await expect.poll(async () => (await read()).count).toBeGreaterThan(100);
    const full = await read();
    await tap(full);
    await expect.poll(async () => Math.round(4 * (await read()).count / full.count)).toBe(3);
    expect((await read()).x).toBeLessThan(full.x);
    await tap(full);
    await expect.poll(async () => Math.round(4 * (await read()).count / full.count)).toBe(1);
    await tap(full);
    await expect.poll(async () => (await read()).count).toBe(0);
    await tap(await read('#ffb84f'));
    await expect.poll(async () => (await read()).count).toBe(full.count);
    await tap(full);
    await expect.poll(async () => Math.round(4 * (await read()).count / full.count)).toBe(3);
  }

  await editor.play();
  await round(page, editor.playFrame());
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
  await round(game, game.locator('canvas'));
});
