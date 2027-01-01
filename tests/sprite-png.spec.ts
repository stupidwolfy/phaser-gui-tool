import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import type { Locator } from '@playwright/test';
import { expect, test } from './helpers/fixtures';
import type { EditorPage } from './helpers/editor';
import { findColor } from './helpers/pixels';
import { rectsPng, solidPng } from './helpers/png';

const mint = '#19ce94';
const purple = '#ad42ef';
const sprite = (color = mint) => rectsPng(16, 16, null, [{ x: 4, y: 5, w: 8, h: 7, hex: color }]);
const png = (buffer = sprite(), name = 'mint-charm.png') => ({ name, mimeType: 'image/png', buffer });

async function review(editor: EditorPage) {
  await editor.openPanel('inspect');
  await editor.panel('inspect').getByRole('button', { name: 'Review sprite PNG…' }).click();
  return editor.page.getByRole('dialog', { name: 'Review pixel sprite' });
}

test('reviewed PNGs validate, cancel and enter the library from a pasted image', async ({ editor, page, context }) => {
  await editor.addObject('Image');
  await editor.setField('Name', 'Keep this image');
  const draft = () => page.evaluate(() => localStorage.getItem('phaser-gui-tool:draft:v1'));
  await expect.poll(draft).toContain('Keep this image');
  const before = await draft();
  await context.setOffline(true);
  const dialog = await review(editor);
  const choose = dialog.getByLabel('Choose PNG file');
  const use = dialog.getByRole('button', { name: 'Use on this image' });
  const add = dialog.getByRole('button', { name: 'Add to Assets' });
  await choose.setInputFiles(png(Buffer.from('invalid png')));
  await expect(dialog.getByRole('alert')).toHaveText('Choose a complete PNG image.');
  await expect(add).toBeDisabled();
  await choose.setInputFiles(png(Buffer.alloc(512 * 1024 + 1)));
  await expect(dialog.getByRole('alert')).toContainText('512 KiB');
  await choose.setInputFiles(png(solidPng(257, 16, mint)));
  await expect(dialog.getByRole('alert')).toContainText('256×256');
  await expect(use).toBeDisabled();
  await choose.setInputFiles(png());
  await expect(dialog.getByAltText('Sprite preview')).toBeVisible();
  await expect(add).toBeEnabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await draft()).toBe(before);
  await expect(editor.panel('inspect').getByText('No image chosen')).toBeVisible();

  await review(editor);
  await dialog.evaluate((el, base64) => {
    const transfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(base64), text => text.charCodeAt(0));
    transfer.items.add(new File([bytes], 'clipboard.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, sprite(purple).toString('base64'));
  await expect(dialog.getByText('16×16 native pixels')).toBeVisible();
  await dialog.getByLabel('Asset name').fill('Purple charm.png');
  await add.click();
  await expect(dialog).toHaveCount(0);
  await expect(editor.panel('inspect').getByText('No image chosen')).toBeVisible();
  await expect(editor.panel('inspect').getByRole('button', { name: 'Remove Purple charm.png' })).toBeVisible();
  await expect.poll(draft).toContain('Purple charm.png');
});

test('using a pixel sprite is one edit and survives draft, archive and offline play', async ({
  editor, page, context, isMobile,
}, info) => {
  await editor.clearScene();
  await editor.deselect();
  await editor.setChoice('Renderer', 'Canvas');
  await editor.checkbox('Pixel art').check();
  await editor.addObject('Image');
  await editor.setField('Name', 'Charm');
  await editor.setField('X', 320);
  await editor.setField('Y', 250);
  await editor.setField('Scale X', 8);
  await editor.setField('Scale Y', 8);
  const dialog = await review(editor);
  await dialog.getByLabel('Choose PNG file').setInputFiles(png());
  const preview = dialog.getByAltText('Sprite preview');
  await expect(preview).toBeVisible();
  await expect(preview).toHaveCSS('image-rendering', 'pixelated');
  await expect(dialog.getByText('16×16 native pixels')).toBeVisible();
  expect(await preview.evaluate(async (element) => {
    const image = element as HTMLImageElement;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    return [...ctx.getImageData(0, 0, 1, 1).data, ...ctx.getImageData(7, 7, 1, 1).data];
  })).toEqual([0, 0, 0, 0, 25, 206, 148, 255]);
  await dialog.getByRole('button', { name: 'Use on this image' }).click();
  await expect(dialog).toHaveCount(0);
  const inspect = editor.panel('inspect');
  await expect(inspect.getByText('mint-charm.png · 16×16px')).toBeVisible();
  await editor.closePanels();
  await editor.undo();
  await editor.selectInTree('Charm');
  await expect(inspect.getByText('No image chosen')).toBeVisible();
  await expect(inspect.getByRole('button', { name: 'Remove mint-charm.png' })).toHaveCount(0);
  await editor.closePanels();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('phaser-gui-tool:draft:v1')))
    .toContain('mint-charm.png');
  await editor.reload();
  await expect(page.getByText(/Recovered browser draft/)).toBeVisible();
  await expect.poll(async () => (await editor.findDrawn(mint, 0)).count).toBeGreaterThan(20);

  const rule = await editor.addRule();
  await editor.setRuleTrigger(rule, 1, 'an object is tapped');
  await editor.openRule(rule);
  await editor.setChoice('Rule 1 tap on', 'Charm');
  await editor.setChoice('Rule 1 do 1', 'Move an object to');
  await editor.setChoice('Rule 1 do 1 object', 'Charm');
  await editor.setField('Rule 1 do 1 x', 700);
  await editor.setField('Rule 1 do 1 y', 250);
  await editor.closePanels();
  const saved = await editor.saveToFile();
  const archive = info.outputPath(saved.name);
  await writeFile(archive, saved.archive);
  const entries = unzipSync(saved.archive);
  const document = JSON.parse(strFromU8(entries['project.json']));
  const [asset] = document.assets;
  expect(document.assets).toHaveLength(1);
  expect(asset).toMatchObject({ name: 'mint-charm.png', width: 16, height: 16 });
  expect(document.scenes[0].children.find((node: { name: string }) => node.name === 'Charm').props.assetId).toBe(asset.id);
  await editor.newProject();
  await editor.openFile(archive);
  const reopened = unzipSync((await editor.saveToFile()).archive);
  const reopenedDocument = JSON.parse(strFromU8(reopened['project.json']));
  expect(reopenedDocument.assets).toEqual(document.assets);
  expect(reopenedDocument.scenes[0].children).toEqual(document.scenes[0].children);
  expect(reopened[asset.path]).toEqual(entries[asset.path]);

  async function play(canvas: Locator) {
    const colors = async () => findColor(canvas.page(), await canvas.screenshot(), mint, 0);
    await expect.poll(async () => (await colors()).count).toBeGreaterThan(20);
    const before = await colors();
    const position = { x: before.x, y: before.y };
    if (isMobile) await canvas.tap({ position });
    else await canvas.click({ position });
    await expect.poll(async () => (await colors()).x).toBeGreaterThan(before.x + 30);
  }
  await editor.play();
  await play(page.frameLocator('.play__frame').locator('canvas'));
  await editor.stopPlay();
  await editor.openPanel('file');
  const download = page.waitForEvent('download');
  await editor.panel('file').getByRole('button', {
    name: isMobile ? 'Offline game (.html)' : 'Export offline HTML game', exact: true,
  }).click();
  const html = info.outputPath('charm.html');
  await (await download).saveAs(html);
  const offline = await context.newPage();
  const requests: string[] = [];
  offline.on('request', request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  await context.setOffline(true);
  await offline.goto(pathToFileURL(html).href);
  await play(offline.locator('canvas'));
  expect(requests).toEqual([]);
});
