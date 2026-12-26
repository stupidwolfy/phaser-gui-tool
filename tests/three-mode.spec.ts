import { test, expect, type Page } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { padRun3D } from '../src/three/model';
import { EditorPage } from './helpers/editor';
import { findColor } from './helpers/pixels';

const three = (page: Page) => page.locator('.three-editor');
const score = (page: Page) => page.locator('.three-game-score strong');
const status = (page: Page) => three(page).locator('.three-status');
const draft3D = 'phaser-gui-tool:three:draft:v1';
const draft2D = 'phaser-gui-tool:draft:v1';

async function selectFile(page: Page, name: string, buffer: Buffer) {
  const chosen = page.waitForEvent('filechooser');
  await three(page).getByRole('button', { name: 'Open project', exact: true }).click();
  await (await chosen).setFiles({ name, mimeType: 'application/json', buffer });
}

async function moveUp(page: Page, mobile: boolean, until: () => Promise<void>) {
  if (!mobile) {
    await page.keyboard.down('ArrowUp');
    try { await until(); }
    finally { await page.keyboard.up('ArrowUp'); }
    return;
  }
  const button = page.getByRole('button', { name: 'Move up', exact: true });
  const { x, y, width, height } = (await button.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: x + width / 2, y: y + height / 2 }],
  });
  try { await until(); }
  finally {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
  }
}

test('3D edits, undo, project download, reopen and separate drafts', async ({ page, isMobile }, info) => {
  test.slow();
  const editor = await EditorPage.open(page, isMobile);
  await editor.addObject('Rectangle');
  await editor.setField('Name', 'Kept 2D rectangle');
  await editor.closePanels();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), draft2D)).toContain('Kept 2D rectangle');
  const prior = await page.evaluate((key) => localStorage.getItem(key), draft2D);
  await editor.newProject('3D · Pad Run (Three.js)');
  await expect(three(page).getByRole('heading', { name: 'Three.js editor' })).toBeVisible();
  const canvas = three(page).getByLabel('3D scene viewport');
  await expect(canvas).toBeVisible();
  const before = await canvas.screenshot();
  await three(page).getByRole('button', { name: 'Add cube' }).click();
  if (isMobile) await three(page).getByRole('button', { name: 'Inspector', exact: true }).click();
  const name = three(page).getByRole('textbox', { name: 'Object name' });
  await name.fill('My box');
  const x = three(page).getByRole('spinbutton', { name: 'Position X' });
  await x.fill('3');
  await x.press('Enter');
  await expect(x).toHaveValue('3');
  expect((await canvas.screenshot()).equals(before)).toBe(false);
  await three(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(x).toHaveValue('0');
  await three(page).getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(x).toHaveValue('3');
  if (!isMobile) {
    await three(page).getByRole('button', { name: 'Move', exact: true }).click();
    const red = await findColor(page, await canvas.screenshot(), '#ff0000', 10);
    expect(red.count).toBeGreaterThan(5);
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + red.x, box.y + red.y);
    await page.mouse.down();
    await page.mouse.move(box.x + red.x + 45, box.y + red.y + 15, { steps: 6 });
    await page.mouse.up();
    await expect(x).not.toHaveValue('3');
    await three(page).getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(x).toHaveValue('3');
    await three(page).getByRole('button', { name: 'Orbit', exact: true }).click();
  }
  await expect(status(page)).toContainText('Browser draft saved');
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), draft3D)).toContain('My box');
  expect(await page.evaluate((key) => localStorage.getItem(key), draft2D)).toBe(prior);

  const pending = page.waitForEvent('download');
  await three(page).getByRole('button', { name: 'Save project' }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('pad-run-3d.scene3d.json');
  await expect(status(page)).toContainText('Download requested');
  const file = info.outputPath(download.suggestedFilename());
  await download.saveAs(file);

  await three(page).getByRole('button', { name: 'Back to 2D' }).click();
  await expect(page.getByTestId('viewport')).toBeVisible();
  const archive = await editor.saveToFile();
  expect(archive.contents).toContain('Kept 2D rectangle');
  await editor.closePanels();
  await editor.openPanel('file');
  await editor.panel('file').getByRole('button', { name: isMobile ? 'New project' : 'New', exact: true }).click();
  await page.getByRole('button', { name: 'Open or resume 3D editor' }).click();
  await expect(name).toHaveValue('My box');
  await page.reload();
  await expect(status(page)).toContainText('Recovered browser draft');

  const accept = (dialog: import('@playwright/test').Dialog) => void dialog.accept();
  page.on('dialog', accept);
  try {
    await selectFile(page, 'wrong.json', Buffer.from(archive.contents));
    await expect(status(page)).toContainText('Choose a Three.js project (.scene3d.json) with version 1 or 2.');
    const chooser = page.waitForEvent('filechooser');
    await three(page).getByRole('button', { name: 'Open project', exact: true }).click();
    await (await chooser).setFiles(file);
    await expect(status(page)).toContainText('Opened pad-run-3d.scene3d.json');
  } finally {
    page.off('dialog', accept);
  }
  await three(page).getByRole('button', { name: /My box/ }).click();
  if (isMobile) await three(page).getByRole('button', { name: 'Inspector', exact: true }).click();
  await expect(x).toHaveValue('3');
  await expect(three(page).getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
});

test('3D play collects, restarts and respects authored walls; exported file plays offline', async ({
  page, isMobile, context,
}, info) => {
  test.slow();
  const editor = await EditorPage.open(page, isMobile);
  await editor.newProject('3D · Pad Run (Three.js)');
  await three(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByLabel('3D game viewport')).toBeVisible();
  await expect(score(page)).toHaveText('Score 0 / 5');
  await moveUp(page, isMobile, () => expect(score(page)).toHaveText('Score 1 / 5'));
  await page.getByRole('button', { name: 'Restart', exact: true }).click();
  await expect(score(page)).toHaveText('Score 0 / 5');
  await three(page).getByRole('button', { name: 'Stop' }).click();

  const { assets: unusedAssets, ...blocked } = padRun3D();
  expect(unusedAssets).toEqual([]);
  const barrier = blocked.nodes.find((node) => node.id === 'barrier')!;
  barrier.position = [-4.5, 0.55, 0.6];
  barrier.scale = [2, 1.1, 0.3];
  const accept = (dialog: import('@playwright/test').Dialog) => void dialog.accept();
  page.on('dialog', accept);
  try {
    await selectFile(page, 'blocked.scene3d.json', Buffer.from(JSON.stringify({ ...blocked, version: 1 })));
    await expect(status(page)).toContainText('Opened blocked.scene3d.json');
  } finally {
    page.off('dialog', accept);
  }
  await three(page).getByRole('button', { name: 'Play', exact: true }).click();
  // Keep moving well beyond the time needed to reach the collectible without a wall.
  await moveUp(page, isMobile, () => page.waitForTimeout(1500));
  await expect(score(page)).toHaveText('Score 0 / 5');
  await three(page).getByRole('button', { name: 'Stop' }).click();
  await three(page).getByRole('button', { name: /Center barrier/ }).click();
  if (isMobile) await three(page).getByRole('button', { name: 'Inspector', exact: true }).click();
  await three(page).getByRole('button', { name: 'Delete object' }).click();

  await context.setOffline(true);
  const requested = page.waitForEvent('download');
  await three(page).getByRole('button', { name: 'Export offline HTML' }).click();
  const download = await requested;
  const path = info.outputPath(download.suggestedFilename());
  await download.saveAs(path);
  const offline = await context.newPage();
  const external: string[] = [];
  offline.on('request', (request) => {
    if (/^https?:/.test(request.url())) external.push(request.url());
  });
  await offline.goto(pathToFileURL(path).href);
  await expect(offline.getByLabel('3D game viewport')).toBeVisible();
  await moveUp(offline, isMobile, () => expect(score(offline)).toHaveText('Score 1 / 5'));
  expect(external).toEqual([]);
});
