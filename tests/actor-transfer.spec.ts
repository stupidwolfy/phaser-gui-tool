import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { Locator } from '@playwright/test';
import { expect, test } from './helpers/fixtures';

test('transfer a chasing guard with cooldown damage and retry between two halls', async ({
  editor, page, context, isMobile,
}, info) => {
  test.slow();
  await editor.clearScene();
  await editor.deselect();
  await editor.setChoice('Renderer', 'Canvas');
  await editor.addVariable();
  await editor.setVariable(1, 'Health', 2);
  await editor.setField('Name', 'Hall A');
  await editor.addScene();
  await editor.setField('Name', 'Hall B');
  for (const hall of ['Hall B', 'Hall A']) {
    if (hall === 'Hall A') await editor.switchToScene(hall);
    await editor.addObject('Rectangle');
    await editor.setField('Name', 'Player');
    await editor.setField('X', 420);
    await editor.setField('Y', 270);
    await editor.setField('Width', 400);
    await editor.setChoice('Progress variable', 'Health');
    await editor.setField('Bar maximum', 2);
    await editor.setPhysics(true);
    await editor.setPhysicsFlag('Affected by gravity', false);
  }
  await editor.addObject('Ellipse');
  await editor.setField('Name', 'Guard');
  await editor.setField('X', 300);
  await editor.setField('Y', 110);
  await editor.setPhysics(true);
  await editor.checkbox('Enemy patrol').check();
  await editor.setField('Patrol end X', 500);
  await editor.setChoice('Chase target', 'Player');
  await editor.setField('Detection radius', 400);
  await editor.addCollider('Player', 'Guard', 'Overlap');

  const damage = await editor.addRule();
  await editor.setRuleTrigger(damage, 1, 'two objects touch');
  await editor.openRule(damage);
  await editor.setField('Rule 1 cooldown (ms)', 2000);
  await editor.setChoice('Rule 1 do 1', 'Add to a variable');
  await editor.setField('Rule 1 do 1 by', -1);

  const retry = await editor.addRule();
  await editor.setRuleTrigger(retry, 2, 'an object is tapped');
  await editor.openRule(retry);
  await editor.setChoice('Rule 2 tap on', 'Guard');
  await editor.setChoice('Rule 2 do 1', 'Reset unsaved variables');
  await editor.panel('inspect').getByTitle('Add an action to rule 2').click();
  await editor.setChoice('Rule 2 do 2', 'Restart this scene');

  await editor.selectInTree('Guard');
  await editor.openPanel('inspect');
  const button = (name: string) => editor.panel('inspect').getByRole('button', { name, exact: true });
  const start = button('Copy actor to another scene');
  await start.click();
  await editor.setChoice('Destination scene', '1. Hall B');
  await expect(button('Copy actor')).toBeDisabled();
  await button('Cancel copy').click();
  await start.click();
  await editor.setChoice('Destination scene', '1. Hall B');
  await editor.setField('Copy X', 420);
  await editor.setField('Copy Y', 80);
  await editor.setChoice('Map 1. Player', '1. Player (rectangle)');
  await expect(editor.panel('inspect').getByText('Guard at (420, 80), patrol to (620, 80)')).toBeVisible();
  await button('Copy actor').click();
  await expect(editor.field('Patrol end X')).toHaveValue('620');
  await editor.undo();
  await editor.selectInTree('Guard');
  await editor.openPanel('inspect');
  await expect(editor.field('Patrol end X')).toHaveValue('500');
  await editor.closePanels();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await editor.selectInTree('Guard');
  await editor.openPanel('inspect');
  await expect(editor.field('Patrol end X')).toHaveValue('620');

  const saved = await editor.saveToFile();
  const path = info.outputPath(saved.name);
  await writeFile(path, saved.archive);
  await editor.openFile(path);
  const ts = (await editor.exportCode('ts')).contents;
  expect(ts).toContain('export default HallB;');
  expect(ts).toContain('300, 110, 500, 110,');
  expect(ts).toContain('420, 80, 620, 80,');
  expect(ts.match(/delayedCall\(2000,/g)).toHaveLength(2);
  await writeFile(info.outputPath('scene.ts'), ts);

  async function play(canvas: Locator) {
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
    await expect.poll(health, { timeout: 45000 }).toBe(1);
    await expect.poll(health, { timeout: 45000 }).toBe(0);
    const box = await canvas.boundingBox();
    if (!box) throw new Error('Missing game canvas');
    const position = { x: box.width * 420 / 960, y: box.height / 2 };
    if (isMobile) await canvas.tap({ position });
    else await canvas.click({ position });
    await expect.poll(health, { timeout: 45000 }).toBe(1);
  }

  await editor.play();
  await play(page.frameLocator('.play__frame').locator('canvas'));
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
  await play(game.locator('canvas'));
});
