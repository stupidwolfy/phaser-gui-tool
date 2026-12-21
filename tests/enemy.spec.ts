import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { Locator } from '@playwright/test';
import { defaultPhysicsBody, newProject } from '../src/core/defaults';
import { activeScene, useEditorStore } from '../src/core/store';
import { defaultControls, defaultEnemy, enemyOf } from '../src/core/schema';
import { generateScene } from '../src/io/exportPhaser';
import { expect, test } from './helpers/fixtures';

test('enemy movement is opt-in and unsupported actors keep their existing behavior', () => {
  const project = newProject();
  const scene = project.scenes[0];
  const [guard, player] = scene.children;
  guard.physics = defaultPhysicsBody();
  player.physics = defaultPhysicsBody();
  const original = generateScene(project, 'js');
  expect(original).not.toContain('worldstep');
  guard.enemy = { ...defaultEnemy(guard, scene), targetId: 'missing', endX: NaN, radius: -1 };
  expect(enemyOf(guard, scene)).toMatchObject({
    targetId: null, endX: defaultEnemy(guard, scene).endX, radius: 1,
  });
  expect(generateScene(project, 'js')).toContain('), null, ');
  guard.enemy.targetId = guard.id;
  expect(enemyOf(guard, scene)?.targetId).toBeNull();
  guard.controls = defaultControls();
  expect(enemyOf(guard, scene)).toBeNull();
  delete guard.controls;
  expect(enemyOf({ ...guard }, scene)).toBeNull();
  guard.physics = defaultPhysicsBody('static');
  expect(enemyOf(guard, scene)).toBeNull();
  guard.physics = defaultPhysicsBody();
  scene.physics = { engine: 'matter', gravityX: 0, gravityY: 0 };
  expect(generateScene(project, 'js')).not.toContain('worldstep');
});

test('duplicating a scene remaps the target and removing it falls back to patrol', () => {
  const project = newProject();
  const [guard, player] = project.scenes[0].children;
  guard.physics = defaultPhysicsBody();
  player.physics = defaultPhysicsBody();
  const state = useEditorStore.getState;
  state().loadProject(project, null);
  state().setNodeEnemy(guard.id, { targetId: player.id });
  state().duplicateScene();
  const current = () => activeScene(state().project).children;
  const [, copy] = current();
  expect(copy.id).not.toBe(player.id);
  expect(current()[0].enemy?.targetId).toBe(copy.id);
  state().deleteNode(copy.id);
  expect(current()[0].enemy?.targetId).toBeNull();
  state().undo();
  expect(current()[0].enemy?.targetId).toBe(copy.id);
});

test('a guard patrols, pursues, returns and survives loss and retry', async ({
  editor, page, context, isMobile,
}, info) => {
  test.slow();
  await editor.clearScene();
  await editor.deselect();
  await editor.setChoice('Renderer', 'Canvas');
  for (const player of [true, false]) {
    await editor.addObject(player ? 'Rectangle' : 'Ellipse');
    await editor.setField('Name', player ? 'Player' : 'Guard');
    await editor.setField('X', player ? 480 : 400);
    await editor.setField('Y', player ? 460 : 150);
    await editor.setField('Width', 40);
    await editor.setField('Height', 40);
    await editor.setPhysics(true);
    if (player) {
      await editor.setPhysicsFlag('Affected by gravity', false);
      await editor.setControls(true);
      await editor.setChoice('Control mode', 'Top-down — walk any way');
      await editor.setTouchControls(true);
      await editor.setField('Walk speed', 300);
    } else {
      await editor.checkbox('Enemy patrol').check();
      await editor.setField('Patrol end X', 560);
      await editor.setField('Patrol speed', 120);
      await editor.setChoice('Chase target', 'Player');
      await editor.setField('Detection radius', 240);
      await editor.setField('Chase speed', 55);
    }
  }
  await editor.addCollider('Player', 'Guard', 'Overlap');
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
  await editor.setField('Rule 1 do 1 x', 480);
  await editor.setField('Rule 1 do 1 y', 340);

  const loss = await editor.addRule();
  await editor.setRuleTrigger(loss, 2, 'two objects touch');
  await editor.openRule(loss);
  await editor.setChoice('Rule 2 do 1', 'Remove an object');
  await editor.setChoice('Rule 2 do 1 object', 'Player');

  const retry = await editor.addRule();
  await editor.setRuleTrigger(retry, 3, 'an object is tapped');
  await editor.openRule(retry);
  await editor.setChoice('Rule 3 tap on', 'Retry');
  await editor.setChoice('Rule 3 do 1', 'Restart this scene');

  const saved = await editor.saveToFile();
  const path = info.outputPath(saved.name);
  await writeFile(path, saved.archive);
  await editor.openFile(path);
  const ts = (await editor.exportCode('ts')).contents;
  expect(ts).toContain('worldstep');
  await writeFile(info.outputPath('scene.ts'), ts);

  async function play(canvas: Locator) {
    // Track the centres of the two painted shapes, excluding the touch pad.
    const positions = () => canvas.evaluate((element: HTMLCanvasElement) => {
      const pixels = element.getContext('2d')!.getImageData(340, 100, 280, 440).data;
      let x = 0, y = 0, n = 0, player = 0, count = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const row = 100 + Math.floor(i / 1120);
        if (pixels[i] === 255 && pixels[i + 1] === 184 && pixels[i + 2] === 79) {
          x += 340 + (i / 4) % 280;
          y += row;
          n++;
        } else if (pixels[i] === 79 && pixels[i + 1] === 140 && pixels[i + 2] === 255) {
          player += row;
          count++;
        }
      }
      return { x: x / n, y: y / n, player: count ? player / count : -1 };
    });
    const poll = (key: 'x' | 'y' | 'player') =>
      expect.poll(async () => (await positions())[key], { timeout: 30000, intervals: [100, 200] });
    await poll('x').toBeGreaterThan(520);
    await poll('x').toBeLessThan(440);
    const box = await canvas.boundingBox();
    if (!box) throw new Error('Missing game canvas');
    const tap = async (x: number, y: number) => {
      const position = { x: box.width * x / 960, y: box.height * y / 540 };
      if (isMobile) await canvas.tap({ position });
      else await canvas.click({ position });
    };
    await tap(480, 460);
    await poll('y').toBeGreaterThan(180);
    const current = canvas.page();
    const touch = isMobile ? await context.newCDPSession(current) : null;
    if (touch) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [
        { x: box.x + box.width * 162 / 960, y: box.y + box.height * 459 / 540 },
      ] });
    } else await current.keyboard.down('ArrowDown');
    try {
      await poll('player').toBeGreaterThan(425);
    } finally {
      if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await current.keyboard.up('ArrowDown');
    }
    await poll('y').toBeLessThan(151);
    await poll('x').toBeGreaterThan(520);
    await tap(480, (await positions()).player);
    await poll('player').toBe(-1);
    await poll('y').toBeLessThan(151);
    await tap(800, 430);
    await poll('player').toBeGreaterThan(450);
    await poll('x').toBeGreaterThan(520);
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
