import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { test, expect, type Locator } from '@playwright/test';
import { EditorPage } from './helpers/editor';

for (const [title, mode] of [
  ['Pad Run plays on first visit and offline', 'first'],
  ['Step Up plays from New and offline', 'platformer'],
  ['Inserted Pad Run preserves another scene’s counter on restart and offline', 'inserted'],
] as const) test(title, async ({ page, context, isMobile }, info) => {
  test.slow();
  const inserted = mode === 'inserted';
  const side = mode === 'platformer';
  // Observe Phaser's text textures without reading the game's internal state.
  await context.addInitScript(() => {
    const hud: Record<string, number> = {};
    Object.assign(window, { hud });
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, width?) {
      const match = /^(Score|HP)\s+(-?\d+)$/.exec(text);
      if (match) hud[match[1]] = Number(match[2]);
      if (/^Arrow keys or pad\d+$/.test(text)) hud.counter = Number(text.slice('Arrow keys or pad'.length));
      if (width === undefined) draw.call(this, text, x, y);
      else draw.call(this, text, x, y, width);
    };
  });
  const editor = await EditorPage.open(page, Boolean(isMobile), !inserted);
  if (side) await editor.newProject('Platformer · Step Up');
  if (inserted) {
    await editor.newProject();
    await editor.addVariable();
    await editor.setVariable(1, 'Counter', 0);
    await editor.setChoice('Renderer', 'Canvas');
    await editor.addScene('Top-down · Pad Run');
    await editor.selectInTree('Movement');
    await editor.setLabelVariable('Counter');
    await editor.switchToScene('MainScene');
    const rule = await editor.addRule();
    await editor.openRule(rule);
    await editor.setChoice('Rule 1 do 1', 'Add to a variable');
    await editor.setField('Rule 1 do 1 by', 7);
    await editor.panel('inspect').getByTitle('Add an action to rule 1').click();
    await editor.setChoice('Rule 1 do 2', 'Go to a scene');
    await editor.setChoice('Rule 1 do 2 scene', 'PadRun');
  }
  async function play(canvas: Locator) {
    const surface = await canvas.elementHandle();
    if (!surface) throw new Error('Game did not mount');
    const state = (y = 310) => surface.evaluate((el, rowY) => {
      if (!(el instanceof HTMLCanvasElement)) throw new Error('Missing canvas');
      const row = el.getContext('2d')!.getImageData(0, rowY, 960, 1).data;
      const xs = [];
      for (let i = 0; i < row.length; i += 4) {
        if (row[i] === 255 && row[i + 1] === 218 && row[i + 2] === 98) xs.push(i / 4);
      }
      const x = Math.round((xs[0] + xs[xs.length - 1]) / 2);
      return { x, ...(window as Window & { hud?: object }).hud };
    }, y);
    const counter = inserted ? { counter: 7 } : {};
    await expect.poll(state, { timeout: 30000 }).toEqual({ x: side ? 100 : 638, Score: 0, HP: 3, ...counter });
    await canvas.screenshot({ path: info.outputPath(canvas.page() === page ? 'play.png' : 'offline.png') });
    const box = (await canvas.boundingBox())!;
    const touch = isMobile ? await context.newCDPSession(canvas.page()) : null;
    async function move(key: string, x: number, wall: number, score: number, hp: number, row = 310) {
      if (touch) await touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart', touchPoints: [{
          x: box.x + box.width * x / 960, y: box.y + box.height * 378 / 540,
        }],
      });
      else await canvas.page().keyboard.down(key);
      try {
        await expect.poll(() => state(row), { timeout: 45000 }).toEqual({ x: wall, Score: score, HP: hp, ...counter });
      } finally {
        if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        else await canvas.page().keyboard.up(key);
      }
    }
    if (side) {
      await move('ArrowRight', 243, 446, 5, 3);
      // Observe the airborne player, then gravity returning it to the ground.
      await move('ArrowUp', 879, 446, 5, 3, 220);
      await expect.poll(state, { timeout: 30000 }).toEqual({ x: 446, Score: 5, HP: 3 });
    } else {
      await move('ArrowRight', 243, 888, 10, 4);
      await move('ArrowLeft', 81, 388, 5, 3);
    }
    // Require a fresh reading from the new scene after Restart.
    if (inserted) await surface.evaluate(() => {
      delete (window as Window & { hud?: Record<string, number> }).hud?.counter;
    });
    const position = { x: box.width * 864 / 960, y: box.height * 42 / 540 };
    if (isMobile) await canvas.tap({ position });
    else await canvas.click({ position });
    await expect.poll(state, { timeout: 30000 }).toEqual({ x: side ? 100 : 638, Score: 0, HP: 3, ...counter });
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

for (const side of [false, true]) test((side ? 'Step Up' : 'Pad Run') + ' controls and rules stay editable across Save and Open', async ({ page, isMobile }, info) => {
  test.slow();
  const editor = await EditorPage.open(page, Boolean(isMobile));
  await editor.newProject(side ? 'Platformer · Step Up' : 'Top-down · Pad Run');
  await editor.selectInTree('Player');
  await editor.setField('Walk speed', 240);
  await editor.deselect();
  await editor.openRule(side ? 'First boost' : 'East boost');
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
