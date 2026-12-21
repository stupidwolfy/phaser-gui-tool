import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import { newProject } from '../src/core/defaults';
import { linkedVariableIds, rulesOf, ruleUsesVariable, type SceneRule } from '../src/core/schema';
import { validateProject } from '../src/core/validation';
import { generateScene } from '../src/io/exportPhaser';
import { expect, test } from './helpers/fixtures';
import { findColor } from './helpers/pixels';

test('missing or incompatible sources never turn a guarded write into an unconditional one', () => {
  const project = newProject();
  project.variables = [{ id: 'a', name: 'A', value: 'one' }, { id: 'b', name: 'B', value: 'two' }];
  const scene = project.scenes[0];
  const rule: SceneRule = {
    id: 'copy', name: 'Copy', when: { kind: 'sceneStart' },
    conditions: [{ variableId: 'a', op: 'ne', value: { variableId: 'b' } }],
    do: [{ kind: 'setVar', variableId: 'a', value: { variableId: 'b' } }],
  };
  scene.rules = [rule];
  expect(ruleUsesVariable(rule, 'b')).toBe(true);
  expect(generateScene(project, 'ts')).toContain('this.registry.set("a", this.registry.get("b"));');
  rule.conditions[0].op = 'gt';
  expect(rulesOf(project, scene)).toEqual([]);
  rule.conditions[0].op = 'ne';
  project.variables[1].value = 4;
  expect(rulesOf(project, scene)).toEqual([]);
  expect(validateProject(project).some(i => i.code === 'reference.rule-source-invalid')).toBe(true);
  project.variables.pop();
  rule.conditions = [];
  rule.do.push({ kind: 'restartScene' });
  expect(rulesOf(project, scene)).toEqual([]);
  expect(ruleUsesVariable(rule, 'b')).toBe(true);
});

test('addition sources follow IDs and invalid sources disable the entire rule', () => {
  const project = newProject();
  project.variables = [{ id: 'a', name: 'Score', value: 0 }, { id: 'b', name: 'Bonus', value: 2 }];
  const scene = project.scenes[0];
  const rule: SceneRule = {
    id: 'score', name: 'Score', when: { kind: 'sceneStart' }, conditions: [],
    do: [{ kind: 'addVar', variableId: 'a', by: { variableId: 'b' } }, { kind: 'restartScene' }],
  };
  scene.rules = [rule];
  expect(ruleUsesVariable(rule, 'b')).toBe(true);
  expect(linkedVariableIds(project)).toEqual(new Set(['a', 'b']));
  project.variables[1].name = 'Prize';
  expect(generateScene(project, 'js')).toContain('this.registry.inc("score", this.registry.get("prize"));');
  const checkInvalid = () => {
    expect(rulesOf(project, scene)).toEqual([]);
    expect(validateProject(project).some(i => i.code === 'reference.rule-source-invalid')).toBe(true);
  };
  project.variables[1].value = '2';
  checkInvalid();
  project.variables.pop();
  checkInvalid();
  rule.do[0] = { kind: 'addVar', variableId: 'a', by: { variableId: 'a' } };
  checkInvalid();
});

const target = '#4f8cff';
const retry = '#ffb84f';

test('a visual rule copies only a new record, across retries and exported reloads', async ({
  editor, page, context, isMobile,
}, info) => {
  test.slow();
  await editor.clearScene();
  await editor.addObject('Rectangle');
  await editor.setField('Name', 'Target');
  await editor.setField('X', 300);
  await editor.setField('Y', 270);
  await editor.deselect();
  await editor.addObject('Ellipse');
  await editor.setField('Name', 'Retry');
  await editor.setField('X', 660);
  await editor.setField('Y', 270);
  await editor.deselect();
  await editor.addVariable();
  await editor.setVariable(1, 'Score', 0);
  await editor.addVariable();
  await editor.setVariable(2, 'Best', 1);
  await editor.setVariablePersist(2, true);

  const add = async (i: number, trigger: string) => {
    const rule = await editor.addRule();
    await editor.setRuleTrigger(rule, i, trigger);
    await editor.openRule(rule);
  };
  await add(1, 'an object is tapped');
  await editor.setChoice('Rule 1 tap on', 'Target');
  await editor.setChoice('Rule 1 do 1', 'Add to a variable');
  await add(2, 'a variable changes');
  await editor.panel('inspect').getByTitle('Add a check to rule 2').click();
  await editor.setChoice('Rule 2 check 1 is', 'is over');
  if (isMobile) await editor.setChoice('Rule 2 check 1 source', 'Best');
  else await editor.choice('Rule 2 check 1 source').press('End');
  await editor.setChoice('Rule 2 do 1', 'Set a variable');
  await editor.setChoice('Rule 2 do 1 variable', 'Best');
  await editor.setChoice('Rule 2 do 1 source', 'Score');
  await editor.panel('inspect').getByTitle('Add an action to rule 2').click();
  await editor.setChoice('Rule 2 do 2', 'Remove an object');
  await editor.setChoice('Rule 2 do 2 object', 'Target');
  await add(3, 'an object is tapped');
  await editor.setChoice('Rule 3 tap on', 'Retry');
  await editor.setChoice('Rule 3 do 1', 'Reset unsaved variables');
  await editor.panel('inspect').getByTitle('Add an action to rule 3').click();
  await editor.setChoice('Rule 3 do 2', 'Restart this scene');

  const saved = await editor.saveToFile();
  const path = info.outputPath(saved.name);
  await (await import('node:fs/promises')).writeFile(path, saved.archive);
  await editor.openFile(path);
  const ts = (await editor.exportCode('ts')).contents;
  expect(ts).toContain('this.registry.get("score") > this.registry.get("best")');
  expect(ts).toContain('this.registry.set("best", this.registry.get("score"));');

  async function round(p: Page, surface: Locator, best: number) {
    const read = async (color: string) => findColor(p, await surface.screenshot(), color);
    const tap = async (color: string) => {
      const { x, y, count } = await read(color);
      expect(count).toBeGreaterThan(20);
      if (isMobile) await surface.tap({ position: { x, y } });
      else await surface.click({ position: { x, y } });
    };
    await expect.poll(async () => (await read(target)).count).toBeGreaterThan(20);
    for (let i = 0; i <= best; i++) await tap(target);
    await expect.poll(async () => (await read(target)).count).toBe(0);
    await tap(retry);
    await expect.poll(async () => (await read(target)).count).toBeGreaterThan(20);
  }

  await editor.play();
  await round(page, editor.playFrame(), 1);
  await round(page, editor.playFrame(), 2);
  await editor.stopPlay();

  await editor.openPanel('file');
  const download = page.waitForEvent('download');
  await editor.panel('file').getByRole('button', {
    name: isMobile ? 'Offline game (.html)' : 'Export offline HTML game', exact: true,
  }).click();
  const html = await readFile(await (await download).path(), 'utf8');
  const game = await context.newPage();
  // A stable local origin gives the downloaded game persistent browser storage.
  const url = new URL('record.html', page.url()).href;
  await game.route(url, route => route.fulfill({ contentType: 'text/html', body: html }));
  await game.goto(url);
  await round(game, game.locator('canvas'), 1);
  await game.reload();
  await round(game, game.locator('canvas'), 2);
});
