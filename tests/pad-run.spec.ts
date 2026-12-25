import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { test, expect, type Locator } from '@playwright/test';
import { EditorPage } from './helpers/editor';

test('Pad Run plays on first visit and offline', async ({ page, context, isMobile }, info) => {
  test.slow();
  // Observe Phaser's text textures without reading the game's internal state.
  await context.addInitScript(() => {
    const hud: Record<string, number> = {};
    Object.assign(window, { hud });
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, width?) {
      const match = /^(Score|HP)\s+(-?\d+)$/.exec(text);
      if (match) hud[match[1]] = Number(match[2]);
      if (width === undefined) draw.call(this, text, x, y);
      else draw.call(this, text, x, y, width);
    };
  });
  const editor = await EditorPage.open(page, Boolean(isMobile), true);
  async function play(canvas: Locator) {
    const surface = await canvas.elementHandle();
    if (!surface) throw new Error('Game did not mount');
    const state = () => surface.evaluate((el) => {
      if (!(el instanceof HTMLCanvasElement)) throw new Error('Missing canvas');
      const row = el.getContext('2d')!.getImageData(0, 310, 960, 1).data;
      const xs = [];
      for (let i = 0; i < row.length; i += 4) {
        if (row[i] === 255 && row[i + 1] === 218 && row[i + 2] === 98) xs.push(i / 4);
      }
      const x = Math.round((xs[0] + xs[xs.length - 1]) / 2);
      return { x, ...(window as Window & { hud?: object }).hud };
    });
    await expect.poll(state, { timeout: 30000 }).toEqual({ x: 638, Score: 0, HP: 3 });
    await canvas.screenshot({ path: info.outputPath(canvas.page() === page ? 'play.png' : 'offline.png') });
    const box = (await canvas.boundingBox())!;
    const touch = isMobile ? await context.newCDPSession(canvas.page()) : null;
    async function move(key: string, x: number, wall: number, score: number, hp: number) {
      if (touch) await touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart', touchPoints: [{
          x: box.x + box.width * x / 960, y: box.y + box.height * 378 / 540,
        }],
      });
      else await canvas.page().keyboard.down(key);
      try {
        await expect.poll(state, { timeout: 45000 }).toEqual({ x: wall, Score: score, HP: hp });
      } finally {
        if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        else await canvas.page().keyboard.up(key);
      }
    }
    await move('ArrowRight', 243, 888, 10, 4);
    await move('ArrowLeft', 81, 388, 5, 3);
    const position = { x: box.width * 864 / 960, y: box.height * 42 / 540 };
    if (isMobile) await canvas.tap({ position });
    else await canvas.click({ position });
    await expect.poll(state, { timeout: 30000 }).toEqual({ x: 638, Score: 0, HP: 3 });
  }
  await editor.play();
  await play(page.frameLocator('.play__frame').locator('canvas'));
  await editor.stopPlay();
  await writeFile(info.outputPath('scene.ts'), (await editor.exportCode('ts')).contents);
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

test('Pad Run controls and rules stay editable across Save and Open', async ({ page, isMobile }, info) => {
  test.slow();
  const editor = await EditorPage.open(page, Boolean(isMobile));
  await editor.selectInTree('Player');
  await editor.setField('Walk speed', 240);
  await editor.deselect();
  await editor.openRule('East boost');
  await editor.setField('Rule 1 do 1 by', 12);
  const saved = await editor.saveToFile();
  const file = info.outputPath(saved.name);
  await writeFile(file, saved.archive);
  await editor.newProject();
  await editor.openFile(file);
  const scene = JSON.parse((await editor.saveToFile()).contents).scenes[0];
  expect(scene.rules[0].do[0].by).toBe(12);
  expect(scene.children.find((n: { name: string }) => n.name === 'Player').controls.speed).toBe(240);
});
