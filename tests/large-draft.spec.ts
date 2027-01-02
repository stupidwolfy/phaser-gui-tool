import { expect, test, type Page } from '@playwright/test';
import { EditorPage } from './helpers/editor';

const key = 'phaser-gui-tool:draft:v1';
const slot = (page: Page) => page.evaluate(k => localStorage.getItem(k), key);
const status = (page: Page) => page.locator('.draft-status');
const fault = (page: Page, mode: string) => page.evaluate(value => {
  document.documentElement.dataset.mode = value;
}, mode);

// Exercise the real browser transactions with small documents. The separate
// checkpoint test also fills Chromium localStorage using real imported PNGs.
async function spill(page: Page) {
  await page.evaluate(k => {
    const mode = () => document.documentElement.dataset.mode;
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === k && mode() !== 'small') {
        if (!value.startsWith('idb:')) throw new DOMException('Full', 'QuotaExceededError');
        if (mode() === 'publish') throw new Error('Cannot publish');
      }
      write.call(this, name, value);
    };
    const remove = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (name) {
      if (name === k && mode() === 'remove') throw new Error('Cannot retire');
      remove.call(this, name);
    };
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (value, id) {
      const request = add.call(this, value, id);
      const tx = this.transaction;
      if (mode() === 'abort') request.onsuccess = () => tx.abort();
      if (mode() === 'delay') tx.addEventListener('complete', event => {
        event.stopImmediatePropagation();
        Object.assign(window, { finishDraft: () => tx.oncomplete?.call(tx, event) });
      });
      return request;
    };
  }, key);
}

test('IndexedDB abort and publication failure keep the last good checkpoint until a successful edit', async ({ page, isMobile }) => {
  test.slow();
  const editor = await EditorPage.open(page, isMobile);
  await spill(page);
  await fault(page, 'abort');
  await editor.addObject('Rectangle');
  await expect(status(page)).toContainText('No checkpoint');
  expect(await slot(page)).toBeNull();
  await fault(page, '');
  await editor.setField('Name', 'First snapshot');
  await expect(status(page)).toContainText('Browser draft saved');
  const first = await slot(page);
  expect(first).toMatch(/^idb:v1:/);
  for (const mode of ['abort', 'publish']) {
    await fault(page, mode);
    await editor.setField('Name', mode);
    await expect(status(page)).toContainText('Last checkpoint');
    expect(await slot(page)).toBe(first);
  }
  await editor.reload();
  await expect(status(page)).toContainText('Newer edits may be missing');
  await editor.selectInTree('First snapshot');
  await spill(page);
  await editor.setField('Name', 'Second snapshot');
  await expect(status(page)).toContainText('Browser draft saved');
  expect(await slot(page)).not.toBe(first);
  await fault(page, 'small');
  await editor.undo();
  await expect.poll(() => slot(page)).toContain('First snapshot');
  await editor.reload();
  await editor.selectInTree('First snapshot');
});

test('a late IndexedDB completion cannot undo New or Open, and a blocked retirement keeps edits', async ({ page, isMobile }) => {
  test.slow();
  const editor = await EditorPage.open(page, isMobile);
  await spill(page);
  await editor.addObject('Rectangle');
  await editor.setField('Name', 'Keep on failure');
  await expect(status(page)).toContainText('Browser draft saved');
  const first = await slot(page);
  await fault(page, 'remove');
  await editor.newProject();
  await editor.selectInTree('Keep on failure');
  expect(await slot(page)).toBe(first);
  for (const action of ['open', 'new']) {
    await fault(page, 'delay');
    await editor.setField('Name', 'Late ' + action);
    await page.waitForFunction(() => 'finishDraft' in window);
    await expect(status(page)).toContainText('Browser draft pending');
    await fault(page, 'small');
    if (action === 'open') await editor.openMinimalExample();
    else await editor.newProject();
    await page.evaluate(() => {
      const state = window as Window & { finishDraft?: () => void };
      state.finishDraft!();
      delete state.finishDraft;
    });
    if (action === 'open') {
      await expect(status(page)).toContainText('Browser draft saved');
      expect(await slot(page)).not.toContain('Late open');
      await editor.addObject('Rectangle');
    } else {
      await expect(status(page)).toHaveText('No browser draft');
      expect(await slot(page)).toBeNull();
    }
  }
  await editor.reload();
  await expect(status(page)).toHaveText('No browser draft');
});

test('missing or malformed IndexedDB references require explicit recovery or discard', async ({ page, isMobile }) => {
  const editor = await EditorPage.open(page, isMobile);
  for (const id of ['idb:v1:broken', 'idb:v1:' + '0'.repeat(32)]) {
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, id]);
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('Cannot recover');
    await expect(page.locator('canvas')).toHaveCount(0);
    await page.keyboard.press('Control+o');
    page.once('dialog', dialog => void dialog.dismiss());
    await page.getByText('Discard draft', { exact: true }).click();
    expect(await slot(page)).toBe(id);
  }
  page.once('dialog', dialog => void dialog.accept());
  await page.getByText('Discard draft', { exact: true }).click();
  await editor.waitForCanvas();
  expect(await slot(page)).toBeNull();
});

test('recovery gates input and cancelled Open, New and prompt Apply keep the IndexedDB draft', async ({ page, isMobile }) => {
  test.slow();
  const editor = await EditorPage.open(page, isMobile);
  await spill(page);
  await editor.addObject('Rectangle');
  await editor.setField('Name', 'Original work');
  await expect(status(page)).toContainText('Browser draft saved');
  const original = await slot(page);
  expect(original).toMatch(/^idb:v1:/);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: {} });
    const read = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (id) {
      if (this.name === 'snapshots') {
        const tx = this.transaction;
        tx.addEventListener('complete', event => {
          event.stopImmediatePropagation();
          Object.assign(window, { finishRead: () => tx.oncomplete?.call(tx, event) });
        });
      }
      return read.call(this, id);
    };
  });
  await page.reload();
  await page.waitForFunction(() => 'finishRead' in window);
  await expect(page.getByText('Checking browser draft…')).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0);
  await page.keyboard.press('Control+o');
  await page.evaluate(() => (window as Window & { finishRead?: () => void }).finishRead!());
  await editor.waitForCanvas();
  await expect(status(page)).toContainText('Recovered browser draft');
  await editor.selectInTree('Original work');
  await editor.closePanels();
  const fileButton = async (name: string) => {
    await editor.openPanel('file');
    await editor.panel('file').getByRole('button', { name, exact: true }).click();
  };
  page.once('dialog', d => void d.dismiss());
  await fileButton(isMobile ? 'Open project…' : 'Open');
  expect(await slot(page)).toBe(original);
  const create = isMobile ? 'New project' : 'New';
  await fileButton(create);
  page.once('dialog', d => void d.dismiss());
  await page.getByRole('button', { name: 'Create project', exact: true }).click();
  expect(await slot(page)).toBe(original);
  await page.route(/\/assets\/prompt-game\.worker-[^/]+\.js$/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `self.onmessage = () => self.postMessage({kind:'result',output:JSON.stringify({
      title:'Replacement', collectible:'Gem', hazard:'Rock', palette:'desert',
      pickups:2, points:5, health:3, speed:'normal'
    })})`,
  }));
  await fileButton(create);
  await page.getByRole('button', { name: 'Generate 2D game from prompt', exact: true }).click();
  await page.getByLabel('Game prompt').fill('Make a desert game');
  await page.getByRole('button', { name: 'Download model and generate' }).click();
  const apply = page.getByRole('button', { name: 'Apply to new project' });
  page.once('dialog', d => void d.dismiss());
  await apply.click();
  await expect(apply).toBeVisible();
  expect(await slot(page)).toBe(original);
  page.once('dialog', d => void d.accept());
  await apply.click();
  await expect.poll(() => slot(page)).toContain('Replacement');
  await editor.reload();
  await expect(status(page)).toContainText('Recovered browser draft');
  await editor.selectInTree('Gem 1');
});
