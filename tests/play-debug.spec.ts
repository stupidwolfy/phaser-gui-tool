import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { Locator } from '@playwright/test';
import { expect, test } from './helpers/fixtures';

test('debug continuous contact from a failed check through cooldown and retry', async ({
  editor, page, context, isMobile,
}, info) => {
  test.slow();
  await editor.clearScene();
  await editor.deselect();
  await editor.setChoice('Renderer', 'Canvas');
  await editor.addVariable();
  await editor.setVariable(1, 'Health', 2);
  await editor.addVariable();
  await editor.setVariableKind(2, 'Text');
  await editor.setVariable(2, 'Gate', 'closed');
  await editor.addObject('Rectangle');
  await editor.setField('Name', 'Player');
  await editor.setField('X', 420);
  await editor.setField('Y', 270);
  await editor.setField('Width', 400);
  await editor.setChoice('Progress variable', 'Health');
  await editor.setField('Bar maximum', 2);
  await editor.setPhysics(true);
  await editor.setPhysicsFlag('Affected by gravity', false);
  await editor.addObject('Ellipse');
  await editor.setField('Name', 'Hazard');
  await editor.setField('X', 640);
  await editor.setField('Y', 270);
  await editor.setPhysics(true);
  await editor.setPhysicsFlag('Affected by gravity', false);
  await editor.addCollider('Player', 'Hazard', 'Overlap');

  const damage = await editor.addRule();
  await editor.setRuleTrigger(damage, 1, 'two objects touch');
  await editor.openRule(damage);
  await editor.setField('Rule 1 cooldown (ms)', 2000);
  await editor.panel('inspect').getByTitle('Add a check to rule 1').click();
  await editor.setChoice('Rule 1 check 1', 'Gate');
  await editor.setField('Rule 1 check 1 value', 'open');
  await editor.setChoice('Rule 1 do 1', 'Add to a variable');
  await editor.setField('Rule 1 do 1 by', -1);

  const retry = await editor.addRule();
  await editor.setRuleTrigger(retry, 2, 'an object is tapped');
  await editor.openRule(retry);
  await editor.setChoice('Rule 2 tap on', 'Hazard');
  await editor.setChoice('Rule 2 do 1', 'Reset unsaved variables');
  await editor.panel('inspect').getByTitle('Add an action to rule 2').click();
  await editor.setChoice('Rule 2 do 2', 'Restart this scene');

  const unlock = await editor.addRule();
  await editor.setRuleTrigger(unlock, 3, 'an object is tapped');
  await editor.openRule(unlock);
  await editor.setChoice('Rule 3 tap on', 'Player');
  await editor.setChoice('Rule 3 do 1', 'Set a variable');
  await editor.setChoice('Rule 3 do 1 variable', 'Gate');
  await editor.setField('Rule 3 do 1 to', 'open');

  const saved = await editor.saveToFile();
  const path = info.outputPath(saved.name);
  await writeFile(path, saved.archive);
  await editor.openFile(path);
  const ts = (await editor.exportCode('ts')).contents;
  expect(ts).toContain('this.time.delayedCall(2000,');
  expect(ts).not.toContain('play-diagnostics');
  await writeFile(info.outputPath('scene.ts'), ts);

  const panel = page.getByRole('complementary', { name: 'Play debugger' });
  const watch = panel.getByRole('combobox');
  async function play(canvas: Locator, debug: boolean) {
    // Canvas mode lets us read two points in the actual painted bar without
    // screenshot encoding consuming the short window between hits.
    const health = () => canvas.evaluate((element: HTMLCanvasElement) => {
      const ctx = element.getContext('2d')!;
      const filled = (x: number) => {
        const [r, g, b] = ctx.getImageData(x, 270, 1, 1).data;
        return r === 79 && g === 140 && b === 255;
      };
      return Number(filled(320)) + Number(filled(520));
    });
    await expect.poll(health).toBe(2);
    if (debug) {
      await expect(panel).toContainText('Scene · MainScene');
      await expect(panel).toContainText('Gate = closed');
      await expect(panel).toContainText('Condition not met');
      await watch.selectOption('2');
      await expect(panel).toContainText('Not triggered');
      await watch.selectOption('0');
    }
    const box = await canvas.boundingBox();
    if (!box) throw new Error('Missing game canvas');
    if (debug) {
      const bounds = await panel.boundingBox();
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(box.y + 1);
    }
    const tap = async (x: number) => {
      const position = { x: box.width * x / 960, y: box.height / 2 };
      if (isMobile) await canvas.tap({ position });
      else await canvas.click({ position });
    };
    await tap(320);
    await expect.poll(health).toBe(1);
    if (debug) {
      await expect(panel).toContainText('Gate = open');
      await expect(panel).toContainText('Health = 1');
      await expect(panel).toContainText('Actions started');
      await expect(panel).toContainText('Cooldown active');
    }
    await expect.poll(health, { timeout: 30000 }).toBe(0);
    await tap(640);
    await expect.poll(health).toBe(2);
    if (debug) {
      await expect(panel).toContainText('Gate = closed');
      await expect(panel).toContainText('Condition not met');
      await expect(panel).not.toContainText('Actions started');
      await expect(panel).not.toContainText('Cooldown active');
      await watch.selectOption('2');
      await expect(panel).toContainText('Not triggered');
    }
  }

  await editor.play();
  await expect(panel).toHaveCount(0);
  await page.getByRole('button', { name: 'Debug (restarts Play)' }).click();
  await expect(panel).toContainText('Condition not met', { timeout: 30000 });
  await expect(page.locator('.play__frame')).toHaveAttribute('sandbox', 'allow-scripts');
  await play(page.frameLocator('.play__frame').locator('canvas'), true);
  await page.getByRole('button', { name: 'Restart', exact: true }).click();
  await expect(panel).toContainText('Condition not met', { timeout: 30000 });
  await editor.stopPlay();
  await expect(panel).toHaveCount(0);
  await editor.openPanel('file');
  const download = page.waitForEvent('download');
  await editor.panel('file').getByRole('button', {
    name: isMobile ? 'Offline game (.html)' : 'Export offline HTML game', exact: true,
  }).click();
  const file = info.outputPath('game.html');
  await (await download).saveAs(file);
  expect(await readFile(file, 'utf8')).not.toContain('play-diagnostics');
  const game = await context.newPage();
  await context.setOffline(true);
  await game.goto(pathToFileURL(file).href);
  await play(game.locator('canvas'), false);
});

test('the inspector follows scene changes and turning it off starts ordinary Play', async ({
  editor, page, isMobile,
}) => {
  test.slow();
  await editor.addScene();
  await editor.setField('Name', 'Finish');
  await editor.switchToScene('MainScene');
  const go = await editor.addRule();
  await editor.setRuleTrigger(go, 1, 'an object is tapped');
  await editor.openRule(go);
  await editor.setChoice('Rule 1 tap on', 'Platform');
  await editor.setChoice('Rule 1 do 1', 'Go to a scene');
  await editor.setChoice('Rule 1 do 1 scene', 'Finish');
  await editor.play();
  const toggle = page.getByRole('button', { name: 'Debug (restarts Play)' });
  await toggle.click();
  const panel = page.getByRole('complementary', { name: 'Play debugger' });
  await expect(panel).toContainText('Not triggered', { timeout: 30000 });
  const canvas = page.frameLocator('.play__frame').locator('canvas');
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Missing game canvas');
  const position = { x: box.width / 2, y: box.height * 320 / 540 };
  if (isMobile) await canvas.tap({ position });
  else await canvas.click({ position });
  await expect(panel).toContainText('Scene · Finish');
  await expect(panel).toContainText('No active rules');
  await expect(panel.getByRole('combobox')).toHaveCount(0);
  await toggle.click();
  await expect(panel).toHaveCount(0);
  await expect(canvas).toBeVisible();
  expect(await editor.playFrame().getAttribute('srcdoc')).not.toContain('play-diagnostics');
  await editor.stopPlay();
});
