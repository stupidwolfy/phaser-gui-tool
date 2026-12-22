import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { Locator } from '@playwright/test';
import { expect, test } from './helpers/fixtures';

test('place a row of moving pickups, tap one and collect another by contact', async ({
  editor, page, context, isMobile,
}, info) => {
  test.slow();
  await editor.clearScene();
  await editor.deselect();
  await editor.setChoice('Renderer', 'Canvas');
  for (const player of [true, false]) {
    await editor.addObject(player ? 'Rectangle' : 'Ellipse');
    await editor.setField('Name', player ? 'Player' : 'Coin');
    await editor.setField('X', player ? 480 : 240);
    await editor.setField('Y', player ? 420 : 120);
    if (!player) await editor.setField('Height', 160);
    await editor.setPhysics(true);
    if (player) {
      await editor.setPhysicsFlag('Affected by gravity', false);
    } else {
      await editor.checkbox('Enemy patrol').check();
      await editor.setField('Patrol end X', 240);
      await editor.setField('Patrol end Y', 240);
      await editor.setField('Patrol speed', 120);
    }
  }
  await editor.addCollider('Player', 'Coin', 'Overlap');
  await editor.addObject('Text');
  await editor.setField('Name', 'Retry');
  await editor.setField('Content', 'Retry');
  await editor.setField('X', 800);
  await editor.setField('Y', 430);
  await editor.deselect();

  const lure = await editor.addRule();
  await editor.setRuleTrigger(lure, 1, 'an object is tapped');
  await editor.openRule(lure);
  await editor.setChoice('Rule 1 tap on', 'Player');
  await editor.setChoice('Rule 1 do 1', 'Move an object to');
  await editor.setChoice('Rule 1 do 1 object', 'Player');
  await editor.setField('Rule 1 do 1 x', 720);
  await editor.setField('Rule 1 do 1 y', 180);

  const collect = await editor.addRule();
  await editor.setRuleTrigger(collect, 2, 'two objects touch');
  await editor.openRule(collect);
  await editor.setChoice('Rule 2 do 1', 'Remove an object');
  await editor.setChoice('Rule 2 do 1 object', 'Coin');

  const retry = await editor.addRule();
  await editor.setRuleTrigger(retry, 3, 'an object is tapped');
  await editor.openRule(retry);
  await editor.setChoice('Rule 3 tap on', 'Retry');
  await editor.setChoice('Rule 3 do 1', 'Restart this scene');

  const tapCoin = await editor.addRule();
  await editor.setRuleTrigger(tapCoin, 4, 'an object is tapped');
  await editor.openRule(tapCoin);
  await editor.setChoice('Rule 4 tap on', 'Coin');
  await editor.setChoice('Rule 4 do 1', 'Remove an object');
  await editor.setChoice('Rule 4 do 1 object', 'Coin');

  await editor.selectInTree('Coin');
  await editor.openPanel('inspect');
  const panel = editor.panel('inspect');
  await panel.getByText('Place actor copies', { exact: true }).click();
  await editor.setField('Copies', 2);
  await editor.setField('Step X', 240);
  await panel.getByRole('button', { name: 'Place copies', exact: true }).click();
  await expect(editor.field('Name')).toHaveValue('Coin 3');

  const saved = await editor.saveToFile();
  const path = info.outputPath(saved.name);
  await writeFile(path, saved.archive);
  await editor.openFile(path);
  const ts = (await editor.exportCode('ts')).contents;
  expect(ts).toContain('worldstep');
  await writeFile(info.outputPath('scene.ts'), ts);

  async function play(canvas: Locator) {
    // Read the actual painted coins in their three separate lanes.
    const coins = () => canvas.evaluate((element: HTMLCanvasElement) => {
      const ctx = element.getContext('2d')!;
      return [240, 480, 720].map(x => {
        const line = ctx.getImageData(x, 20, 1, 320).data;
        let total = 0, count = 0;
        for (let i = 0; i < line.length; i += 4) {
          if (line[i] === 255 && line[i + 1] === 184 && line[i + 2] === 79) {
            total += 20 + i / 4;
            count++;
          }
        }
        return count ? total / count : -1;
      });
    });
    const check = expect.configure({ timeout: 45000 });
    const occupied = async () => (await coins()).map(y => y > 0);
    await check.poll(async () => Math.min(...await coins())).toBeGreaterThan(200);
    await check.poll(occupied).toEqual([true, true, true]);
    const box = await canvas.boundingBox();
    if (!box) throw new Error('Missing game canvas');
    const tap = async (x: number, y: number) => {
      const position = { x: box.width * x / 960, y: box.height * y / 540 };
      if (isMobile) await canvas.tap({ position });
      else await canvas.click({ position });
    };
    // The centre of the route stays inside the pickup throughout its motion,
    // even if a frame passes between pointer targeting and delivery.
    await tap(480, 180);
    await check.poll(occupied).toEqual([true, false, true]);
    await tap(480, 420);
    await check.poll(occupied).toEqual([true, false, false]);
    await tap(800, 430);
    await check.poll(occupied).toEqual([true, true, true]);
    await check.poll(async () => Math.min(...await coins())).toBeGreaterThan(200);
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
