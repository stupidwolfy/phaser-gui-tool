import { pathToFileURL } from 'node:url';
import { findColor } from './helpers/pixels';
import { createHash } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { parseProjectArchive } from '../src/io/fileIO';
import { EditorPage } from './helpers/editor';

const key = 'phaser-gui-tool:draft:v1';
const status = (page: Page) => page.locator('.draft-status');
const raw = (page: Page) => page.evaluate(k => localStorage.getItem(k), key);

for (const full of [false, true]) test(full
  ? 'an actual Chromium quota failure preserves the previous sprite and archive bytes when IndexedDB is also full'
  : 'three accepted PNGs exceed localStorage and recover intact from IndexedDB', async ({
  page, browser, baseURL, isMobile,
}, info) => {
  test.skip(isMobile, 'Exercise the real origin quota once. Injected failures cover both layouts.');
  test.setTimeout(300000);
  const editor = await EditorPage.open(page, false);
  await editor.openMinimalExample();
  await editor.addObject('Image');
  // Opaque noise keeps each accepted PNG under the import limit but makes
  // three encoded assets larger than Chromium's localStorage allowance.
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 680;
    const ctx = c.getContext('2d')!;
    const data = ctx.createImageData(680, 680);
    let seed = 42;
    for (let i = 0; i < data.data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data.data[i] = (i % 4 === 3) ? 255 : seed >>> 24;
    }
    ctx.putImageData(data, 0, 0);
    ctx.fillStyle = '#ff00ff';
    ctx.fillRect(290, 290, 100, 100);
    return c.toDataURL().split(',')[1];
  });
  const buffer = Buffer.from(png, 'base64');
  for (const name of ['one.png', 'two.png']) await editor.importImage({ name, buffer });
  await expect.poll(() => page.evaluate(k => JSON.parse(localStorage.getItem(k) ?? '{}').assets?.length, key)).toBe(2);
  await page.evaluate(k => { Object.assign(window, { checkpointA: localStorage.getItem(k) }); }, key);
  await page.evaluate(({ full, key }) => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      try { write.call(this, name, value); }
      catch (error) {
        if (name === key && error instanceof DOMException) document.body.dataset.error = error.name;
        throw error;
      }
    };
    if (full) IDBObjectStore.prototype.add = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  }, { full, key });
  await editor.importImage({ name: 'three.png', buffer });
  await expect(page.locator('body')).toHaveAttribute('data-error', 'QuotaExceededError', { timeout: 30000 });
  if (full) {
    await expect(status(page)).toContainText('Browser draft failed (storage full) · Last checkpoint');
    expect(await page.evaluate(k => localStorage.getItem(k) ===
      (window as Window & { checkpointA?: string }).checkpointA, key)).toBe(true);
  } else {
    await expect(status(page)).toContainText('Browser draft saved');
    expect(await raw(page)).toMatch(/^idb:v1:/);
  }

  const saved = await editor.saveToFile();
  const archive = parseProjectArchive(saved.archive);
  expect(archive.assets.map(a => a.name)).toEqual(['one.png', 'two.png', 'three.png']);
  await expect(page.locator('.save-status')).toContainText('Download requested');
  await expect(page.getByTitle('Unsaved changes', { exact: true })).toBeVisible();
  await expect(status(page)).toContainText(full ? 'Browser draft failed' : 'Browser draft saved');
  await editor.reload();
  await expect(status(page)).toContainText('Newer edits may be missing');
  await expect.poll(async () => (await editor.findDrawn('#ff00ff')).count).toBeGreaterThan(100);
  const recovered = parseProjectArchive((await editor.saveToFile()).archive);
  const count = full ? 2 : 3;
  expect(recovered.assets.map(a => a.name)).toEqual(['one.png', 'two.png', 'three.png'].slice(0, count));
  const digest = (asset: { dataUrl: string }) => createHash('sha256')
    .update(Buffer.from(asset.dataUrl.split(',')[1], 'base64')).digest('hex');
  // Compare normalized PNG bytes, since import decodes and re-encodes.
  expect(recovered.assets.map(digest)).toEqual(archive.assets.slice(0, count).map(digest));
  expect(recovered.scenes[0].children.at(-1)?.props).toMatchObject({ assetId: recovered.assets[count - 1].id });
  if (!full) {
    await editor.play();
    await expect.poll(async () => (await editor.findInPlay('#ff00ff')).count).toBeGreaterThan(100);
    await editor.stopPlay();
    await editor.openPanel('file');
    const download = page.waitForEvent('download');
    await editor.panel('file').getByRole('button', { name: 'Export offline HTML game', exact: true }).click();
    const file = info.outputPath('sprite.html');
    await (await download).saveAs(file);
    const offline = await browser.newPage({ offline: true });
    try {
      await offline.goto(pathToFileURL(file).href);
      const canvas = offline.locator('canvas');
      await expect.poll(async () =>
        (await findColor(offline, await canvas.screenshot(), '#ff00ff')).count).toBeGreaterThan(100);
    } finally {
      await offline.close();
    }
  }
  const fresh = await browser.newPage({ baseURL });
  try {
    const reopened = await EditorPage.open(fresh, false);
    await reopened.openFile({ name: saved.name, mimeType: 'application/zip', buffer: saved.archive });
    // File selection returns before the multi-megabyte ZIP is read and parsed.
    // Wait for the document swap first, then for Phaser's independent decode.
    await expect(fresh.locator('.save-status')).toContainText('File opened', { timeout: 45000 });
    await expect.poll(async () => (await reopened.findDrawn('#ff00ff')).count, {
      timeout: 30000,
    }).toBeGreaterThan(100);
    const again = parseProjectArchive((await reopened.saveToFile()).archive);
    expect(again.assets.map(digest)).toEqual(archive.assets.map(digest));
    expect(again.scenes[0].children.at(-1)?.props).toMatchObject({ assetId: again.assets[2].id });
  } finally {
    await fresh.close();
  }
});

test('quota and generic failures keep only this document’s checkpoint and recover on a later edit', async ({
  page, isMobile,
}) => {
  test.slow();
  const editor = await EditorPage.open(page, Boolean(isMobile));
  await page.evaluate(k => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      const fault = document.documentElement.dataset.fault;
      if (name === k && fault === 'quota') throw new DOMException('Full', 'QuotaExceededError');
      if (name === k && fault === 'generic') throw new Error('Storage unavailable');
      write.call(this, name, value);
    };
  }, key);
  const fault = (value: string) => page.evaluate(v => { document.documentElement.dataset.fault = v; }, value);
  await fault('quota');
  await editor.addObject('Rectangle');
  await expect(status(page)).toContainText('storage full');
  await expect(status(page)).toContainText('No checkpoint');
  expect(await raw(page)).toBeNull();
  await fault('');
  await editor.setField('Name', 'Checkpoint A');
  await expect.poll(() => raw(page)).toContain('Checkpoint A');
  const a = await raw(page);
  await fault('generic');
  await editor.setField('Name', 'Failed edit');
  await expect(status(page)).toContainText('Browser draft failed · Last checkpoint');
  expect(await raw(page)).toBe(a);
  await fault('');
  await editor.setField('Name', 'Checkpoint B');
  await expect.poll(() => raw(page)).toContain('Checkpoint B');
  await expect(status(page)).toContainText('Browser draft saved');
  await fault('quota');
  await editor.openMinimalExample();
  await expect(status(page)).toContainText('No checkpoint');
  expect(await raw(page)).toBeNull();
  await editor.reload();
  await expect(status(page)).toHaveText('No browser draft');
});

test('an unreadable draft reports the problem without blocking a fresh edit', async ({ page, isMobile }) => {
  await page.addInitScript(k => localStorage.setItem(k, '{broken'), key);
  const editor = await EditorPage.open(page, Boolean(isMobile));
  await expect(status(page)).toContainText('Cannot read browser draft');
  await editor.addObject('Rectangle');
  await expect(status(page)).toContainText('Browser draft saved');
  expect(JSON.parse((await raw(page))!).name).toBe('Pad Run');
});

test('an older draft survives a blocked discard, and New cancels a pending edit', async ({
  page, isMobile,
}) => {
  test.slow();
  const editor = await EditorPage.open(page, Boolean(isMobile));
  await editor.openMinimalExample();
  await expect(status(page)).toContainText('Browser draft saved');
  await page.evaluate(k => {
    const draft = JSON.parse(localStorage.getItem(k)!);
    delete draft.draftSavedAt;
    localStorage.setItem(k, JSON.stringify(draft));
  }, key);
  await editor.reload();
  await expect(status(page)).toContainText('Recovered browser draft');
  const original = await raw(page);
  await page.evaluate(k => {
    const remove = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (name) {
      if (name === k) throw new Error('Blocked');
      remove.call(this, name);
    };
  }, key);
  await editor.newProject();
  await expect(editor.treeItems()).toHaveCount(3);
  expect(await raw(page)).toBe(original);
  await editor.reload();
  await page.evaluate(() => {
    const label = document.querySelector('.draft-status')!;
    new MutationObserver(() => {
      if (label.textContent === 'Browser draft pending') label.setAttribute('data-pending-seen', 'true');
    }).observe(label, { subtree: true, characterData: true, childList: true });
  });
  await editor.addObject('Rectangle');
  await expect(status(page)).toHaveAttribute('data-pending-seen', 'true');
  await editor.newProject();
  await expect(status(page)).toHaveText('No browser draft');
  expect(await raw(page)).toBeNull();
});
