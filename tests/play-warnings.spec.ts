import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { Locator, Page } from '@playwright/test';
import { newProject } from '../src/core/defaults';
import { findColor } from './helpers/pixels';
import { expect, test } from './helpers/fixtures';

async function moveRight(page: Page, canvas: Locator) {
  const player = async () => findColor(page, await canvas.screenshot(), '#4f8cff');
  await expect.poll(async () => (await player()).count).toBeGreaterThan(100);
  const before = await player();
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Missing canvas');
  const scale = box.width / 960;
  const x = box.x + 243 * scale;
  const y = box.y + 378 * scale;
  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  try {
    await expect.poll(async () => (await player()).x).toBeGreaterThan(before.x + 20 * scale);
  } finally {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.detach();
  }
}

test('Play keeps warnings accessible and mobile controls usable', async ({
  editor, page, context, isMobile,
}, info) => {
  test.slow();
  if (isMobile) await page.setViewportSize({ width: 390, height: 740 });
  await editor.clearScene();
  await editor.addScene();
  await editor.addScene();
  await editor.switchToScene('MainScene');
  await editor.addObject('Rectangle');
  await editor.setField('X', 480);
  await editor.setField('Y', 270);
  await editor.setPhysics(true);
  await editor.setPhysicsFlag('Affected by gravity', false);
  await editor.setControls(true);
  await editor.setTouchControls(true);
  await editor.play();
  const report = page.getByRole('complementary', { name: 'Validation issues' });
  if (!isMobile) {
    await expect(report).toContainText('2 warnings');
    await editor.stopPlay();
    return;
  }

  const toggle = page.getByRole('button', { name: '2 warnings', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(report).toBeHidden();
  await moveRight(page, page.frameLocator('.play__frame').locator('canvas'));
  await toggle.tap();
  await expect(report).toContainText('Scene 2');
  await report.getByRole('button', { name: 'Help for name.unsafe' }).first().click();
  await page.getByRole('button', { name: 'Close help' }).click();
  await report.getByRole('button', { name: 'Dismiss validation issues' }).click();
  await expect(toggle).toBeFocused();
  await toggle.press('Enter');
  await expect(report).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(report).toBeHidden();
  await expect(toggle).toBeFocused();
  await expect(editor.playFrame()).toBeVisible();
  await toggle.tap();
  await report.getByRole('button', { name: /Scene 2/ }).click();
  await expect(editor.playFrame()).toHaveCount(0);
  await report.getByRole('button', { name: 'Dismiss validation issues' }).click();
  await editor.openPanel('scene');
  await expect(editor.panel('scene').getByRole('button', { name: 'Switch to Scene 2' }))
    .toHaveAttribute('aria-pressed', 'true');
  await editor.switchToScene('MainScene');
  await editor.openPanel('file');
  const download = page.waitForEvent('download');
  await editor.panel('file').getByRole('button', { name: 'Offline game (.html)', exact: true }).click();
  const file = info.outputPath('game.html');
  await (await download).saveAs(file);
  await expect(report).toContainText('2 warnings');
  const game = await context.newPage();
  await context.setOffline(true);
  await game.goto(pathToFileURL(file).href);
  await moveRight(game, game.locator('canvas'));
});

test('a blocking error stays expanded and prevents Play', async ({ editor, page }, info) => {
  const project = newProject();
  project.scenes.push({ ...project.scenes[0], id: 'invalid', name: 'Invalid', children: [], width: 0 });
  const file = info.outputPath('invalid.phaser.json');
  await writeFile(file, JSON.stringify(project));
  await editor.openFile(file);
  await editor.closePanels();
  await page.getByRole('button', { name: 'Play game' }).click();
  const report = page.getByRole('complementary', { name: 'Validation issues' });
  await expect(report).toContainText('config.scene-size-invalid');
  await expect(editor.playFrame()).toHaveCount(0);
});
