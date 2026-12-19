import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { FrameLocator, Locator, Page } from '@playwright/test';
import { expect, test } from './helpers/fixtures';
import { findColor } from './helpers/pixels';
import { newProject } from '../src/core/defaults';
import { generateRunnableHtml, generateScene } from '../src/io/exportPhaser';

test('pause is opt-in for old projects and shared across browser exports', () => {
  const project = newProject();
  expect(generateRunnableHtml(project)).not.toContain('createPauseButton');
  project.settings = { pauseButton: true };
  for (const output of [generateScene(project, 'ts'), generateScene(project, 'js'), generateRunnableHtml(project)]) {
    expect(output).toContain('createPauseButton(this);');
    expect(output).toContain('scene.sys.pause()');
    expect(output).toContain('scene.sys.resume()');
  }
});

test('players pause physics and a timer, resume and restart in Play and offline HTML', async ({
  editor, page, isMobile, context,
}, info) => {
  test.slow();
  await editor.clearScene();
  await editor.setSceneFlag('Pause button', true);
  await editor.addObject('Rectangle');
  await editor.setField('X', 150);
  await editor.setField('Y', 150);
  await editor.setPhysics(true);
  await editor.setPhysicsFlag('Affected by gravity', false);
  await editor.setField('Velocity X', 75);
  await editor.deselect();
  await editor.addObject('Ellipse');
  await editor.setField('Name', 'Countdown');
  await editor.setField('X', 480);
  await editor.setField('Y', 390);
  await editor.deselect();
  const timer = await editor.addRule();
  await editor.setRuleTrigger(timer, 1, 'a timer fires');
  await editor.setField('Rule 1 every', 3000);
  await editor.setChoice('Rule 1 do 1', 'Remove an object');
  await editor.setChoice('Rule 1 do 1 object', 'Countdown');
  const restart = await editor.addRule();
  await editor.setRuleTrigger(restart, 2, 'a key is pressed');
  await editor.setChoice('Rule 2 key', 'R');
  await editor.setChoice('Rule 2 do 1', 'Restart this scene');
  const saved = await editor.saveToFile();
  expect(JSON.parse(saved.contents).settings.pauseButton).toBe(true);
  const path = info.outputPath(saved.name);
  await writeFile(path, saved.archive);
  await editor.openFile(path);

  async function exercise(p: Page, root: Page | FrameLocator, surface: Locator) {
    const pause = root.getByRole('button', { name: 'Pause', exact: true });
    const resume = root.getByRole('button', { name: 'Resume', exact: true });
    await expect(pause).toBeVisible();
    if (isMobile) await pause.tap();
    else {
      await root.locator('canvas').click();
      await p.keyboard.press('p');
    }
    await expect(resume).toBeVisible();
    const read = async (color: string) => findColor(p, await surface.screenshot(), color, 10);
    // The paused view has a 40% navy overlay over the blue body and gold timer.
    const stopped = await read('#325aa4');
    expect(stopped.count).toBeGreaterThan(100);
    await p.waitForTimeout(3300);
    const still = await read('#325aa4');
    expect(still.count).toBeGreaterThan(100);
    expect(Math.abs(still.x - stopped.x)).toBeLessThan(2);
    expect((await read('#9c753a')).count).toBeGreaterThan(100);
    if (isMobile) await resume.tap();
    else await p.keyboard.press('p');
    await expect(pause).toBeVisible();
    await expect.poll(async () => (await read('#4f8cff')).x).toBeGreaterThan(stopped.x + 10);
    await expect.poll(async () => (await read('#ffb84f')).count).toBe(0);
    await root.locator('canvas').click();
    await p.keyboard.press('r');
    await expect.poll(async () => (await read('#ffb84f')).count).toBeGreaterThan(100);
    await expect(pause).toHaveCount(1);
    await pause.click();
    await expect(resume).toBeVisible();
    await resume.click();
  }

  await editor.play();
  await exercise(page, page.frameLocator('.play__frame'), editor.playFrame());
  await editor.stopPlay();
  await editor.openPanel('file');
  const download = page.waitForEvent('download');
  await editor.panel('file').getByRole('button', {
    name: isMobile ? 'Offline game (.html)' : 'Export offline HTML game', exact: true,
  }).click();
  const html = info.outputPath('pause.html');
  await (await download).saveAs(html);
  const game = await context.newPage();
  await context.setOffline(true);
  await game.goto(pathToFileURL(html).href);
  await exercise(game, game, game.locator('canvas'));
});
