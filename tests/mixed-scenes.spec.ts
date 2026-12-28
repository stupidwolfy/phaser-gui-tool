import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { test, expect, type FrameLocator, type Page } from '@playwright/test';
import { EditorPage } from './helpers/editor';

const legacyDrafts = ['phaser-gui-tool:draft:v1', 'phaser-gui-tool:three:draft:v1'];

async function openMixed(page: Page, mobile: boolean) {
  const editor = await EditorPage.open(page, mobile);
  await editor.openPanel('file');
  await editor.panel('file').getByRole('button', { name: mobile ? 'New project' : 'New', exact: true }).click();
  await page.getByRole('button', { name: 'Open or resume mixed scenes' }).click();
  await expect(page.getByRole('heading', { name: 'Mixed scenes' })).toBeVisible();
}

test('mixed editors save and reopen a single draft and project, with undo', async ({ page, isMobile }, info) => {
  await openMixed(page, isMobile);
  const drafts = () => page.evaluate((keys) => keys.map((key) => localStorage.getItem(key)), legacyDrafts);
  const before = await drafts();
  await page.getByRole('button', { name: 'Edit 2D scenes' }).click();
  const two = page.frameLocator('[title="2D scene editor"]');
  await expect(two.getByTestId('viewport')).toBeVisible();
  if (isMobile) await two.getByRole('button', { name: 'Scene', exact: true }).click();
  const rectangles = two.locator('.tree__item').filter({ hasText: 'Rectangle' });
  const rectangleCount = await rectangles.count();
  await two.getByRole('button', { name: '+ Rectangle', exact: true }).click();
  await expect(rectangles).toHaveCount(rectangleCount + 1);
  await page.getByRole('button', { name: 'Back to route' }).click();
  await page.getByRole('button', { name: 'Edit 3D scene' }).click();
  const three = page.frameLocator('[title="3D scene editor"]');
  await three.getByRole('button', { name: 'Add cube' }).click();
  if (isMobile) await three.getByRole('button', { name: 'Inspector', exact: true }).click();
  await three.getByRole('textbox', { name: 'Object name' }).fill('Relay cube');
  await page.getByRole('button', { name: 'Back to route' }).click();
  const health = page.getByRole('spinbutton', { name: 'HP change on return' });
  await health.fill('-2');
  await health.press('Enter');
  await expect(health).toHaveValue('-2');
  await page.getByRole('button', { name: 'Undo mixed edit' }).click();
  await expect(health).toHaveValue('-1');
  await page.getByRole('button', { name: 'Redo mixed edit' }).click();
  await expect(health).toHaveValue('-2');
  await expect(page.getByText('Browser draft saved', { exact: false })).toBeVisible();
  expect(await drafts()).toEqual(before);

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save mixed project' }).click();
  const file = info.outputPath('project.mixed.json');
  await (await downloading).saveAs(file);
  const exported = JSON.parse(await readFile(file, 'utf8'));
  expect(exported.format).toBe('phaser-gui-tool-mixed');
  expect(exported.three.nodes.some((node: { name: string }) => node.name === 'Relay cube')).toBe(true);
  expect(exported.phaser.scenes).toHaveLength(2);
  expect(exported.phaser.scenes[0].children.some((node: { name: string }) => node.name === 'Rectangle')).toBe(true);
  expect(exported.version).toBe(2);
  expect(exported.stages[1].hpChange).toBe(-2);

  await health.fill('-4');
  await health.press('Enter');
  page.once('dialog', (dialog) => void dialog.accept());
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open mixed project' }).click();
  await (await choosing).setFiles(file);
  await expect(health).toHaveValue('-2');
  await expect(page.getByRole('button', { name: 'Undo mixed edit' })).toBeDisabled();
  await expect(page.getByText('Browser draft saved', { exact: false })).toBeVisible();
  await page.reload();
  await openMixed(page, isMobile);
  await expect(page.getByText('Recovered browser draft', { exact: false })).toBeVisible();
  await expect(health).toHaveValue('-2');
  await page.getByRole('button', { name: 'Edit 3D scene' }).click();
  await expect(three.getByText('Relay cube', { exact: true })).toBeVisible();
  expect(await drafts()).toEqual(before);
});

for (const revisit of [false, true]) test(`real mixed Play and offline HTML hand off Score and HP and restart (${revisit ? 'five stages' : 'legacy'})`, async ({ page, context, isMobile }, info) => {
  test.slow();
  await context.addInitScript(() => {
    const hud: Record<string, number> = {};
    Object.assign(window, { hud });
    const inputs: string[] = [];
    Object.assign(window, { inputs });
    for (const type of ['keydown', 'keyup', 'touchstart', 'touchend', 'touchcancel', 'pointerdown', 'pointerup', 'pointercancel', 'blur', 'focus']) {
      window.addEventListener(type, (event) => {
        const node = event.target as HTMLElement;
        inputs.push(`${Math.round(performance.now())} ${event.type} ${(event as PointerEvent).pointerType ?? ''} ${(event as KeyboardEvent).key ?? node.getAttribute?.('aria-label') ?? node.tagName}`);
      }, true);
    }
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args: [number, number, number?]) {
      const match = /^(Score|HP)\s+(-?\d+)$/.exec(text);
      if (match) hud[match[1]] = Number(match[2]);
      if (args[2] === undefined) draw.call(this, text, args[0], args[1]);
      else draw.call(this, text, args[0], args[1], args[2]);
    };
  });
  await openMixed(page, isMobile);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const group = (i: number) => page.getByRole('group', { name: new RegExp('Stage ' + i) });
  if (revisit) {
    await button('Add 2D stage').click();
    await group(4).getByLabel('Scene').selectOption({ index: 1 });
    await expect(page.getByRole('alert')).toContainText('different scene');
    await button('Add 3D visit').click();
    await expect(button('Play mixed game')).toBeDisabled();
    await group(5).getByText('Move up').click();
    await button('Undo mixed edit').click();
    await expect(button('Play mixed game')).toBeDisabled();
    await button('Redo mixed edit').click();
    await group(3).getByLabel('Advance when').selectOption('hp');
    const goal = group(3).getByLabel('At least');
    await goal.fill('3');
    await goal.press('Enter');
    const change = group(4).getByLabel('HP change on return');
    await change.fill('2');
    await change.press('Enter');
  }
  const saving = page.waitForEvent('download');
  await button('Save mixed project').click();
  const archive = JSON.parse(await readFile(await (await saving).path(), 'utf8'));
  const { stages, ...base } = archive;
  expect(new Set(stages.map((stage: { id: string }) => stage.id)).size).toBe(revisit ? 5 : 3);
  const data = revisit ? archive : { ...base, version: 1, firstScene: stages[0].sceneId,
    returnScene: stages[2].sceneId, scoreGoal: 10, pickupGoal: 1, hpChange: -1 };
  if (revisit) {
    await group(5).getByText('Remove stage').click();
    page.once('dialog', dialog => void dialog.accept());
  }
  const opening = page.waitForEvent('filechooser');
  await button('Open mixed project').click();
  await (await opening).setFiles({ name: 'relay.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.getByText('Opened relay.json')).toBeVisible();
  await button('Play mixed game').click();

  async function roundTrip(host: Page, game: Page | FrameLocator) {
    const stage = game.frameLocator('main > iframe');
    const status = game.getByRole('status');
    const cdp = isMobile ? await context.newCDPSession(host) : null;
    const hud = () => stage.locator('canvas').evaluate(() => (window as Window & { hud?: object }).hud);
    await expect(status).toHaveText('PadRun · Score 0 · HP 3');
    await expect.poll(hud).toEqual({ Score: 0, HP: 3 });
    const first = await game.locator('main > iframe').elementHandle();
    const canvas = stage.locator('canvas');
    const { x, y, width, height } = (await canvas.boundingBox())!;
    if (cdp) await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: x + width * 243 / 960, y: y + height * 378 / 540 }],
    });
    else {
      await canvas.click({ position: { x: width / 2, y: height / 2 } });
      await host.keyboard.down('ArrowRight');
    }
    try {
      await expect(status).toHaveText('Pad Run 3D · Score 10 · HP 4', { timeout: 20_000 });
      expect(await first?.evaluate((node) => node.isConnected)).toBe(false);
      await expect(game.locator('main > iframe')).toHaveCount(1);
    } finally {
      if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await host.keyboard.up('ArrowRight');
    }
    for (let visit = 0; visit < (revisit ? 2 : 1); visit++) {
      const second = await game.locator('main > iframe').elementHandle();
      await expect(stage.getByText('Score 0 / 5', { exact: true })).toBeVisible();
      const up = (cdp ? game : stage).getByRole('button', { name: 'Move up', exact: true });
      if (cdp) {
        // Wait for Chromium's hit target to be actionable before sending a
        // raw CDP touch to the new out-of-process frame.
        await up.click({ trial: true });
        const box = (await up.boundingBox())!;
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart', touchPoints: [{ id: 2, x: box.x + box.width / 2, y: box.y + box.height / 2 }],
        });
      } else await host.keyboard.down('ArrowUp');
      try {
        const next = !revisit ? 'Home · Score 11 · HP 3' :
          visit === 0 ? 'Pad Run 3D · Score 11 · HP 3' : 'Home · Score 12 · HP 5';
        await expect(status).toHaveText(next, { timeout: 20_000 });
        expect(await second?.evaluate((node) => node.isConnected)).toBe(false);
        await expect(game.locator('main > iframe')).toHaveCount(1);
        if (!revisit) await expect.poll(hud).toEqual({ Score: 11, HP: 3 });
        else if (visit === 1) await expect.poll(hud).toEqual({ Score: 12, HP: 5 });
      } catch (error) {
        const events = (selector: Element) => ({
          focused: document.hasFocus(), active: document.activeElement?.outerHTML.slice(0, 200),
          inputs: (window as Window & { inputs?: string[] }).inputs,
          rect: selector.getBoundingClientRect().toJSON(),
        });
        const output = await Promise.allSettled([stage.locator('canvas').evaluate(events), status.evaluate(events), host.locator('body').evaluate(events)]);
        await info.attach('input events', { body: JSON.stringify(output, null, 2), contentType: 'application/json' });
        throw error;
      } finally {
        if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        else await host.keyboard.up('ArrowUp');
      }
    }
    await cdp?.detach();
    await game.getByRole('button', { name: 'Restart game' }).click();
    await expect(status).toHaveText('PadRun · Score 0 · HP 3');
    await expect.poll(hud).toEqual({ Score: 0, HP: 3 });
  }

  await roundTrip(page, page.frameLocator('[title="Mixed game"]'));
  await page.getByRole('button', { name: 'Stop mixed game' }).click();
  await expect(page.locator('[title="Mixed game"]')).toHaveCount(0);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export mixed HTML' }).click();
  const file = info.outputPath('mixed-game.html');
  await (await downloading).saveAs(file);
  const offline = await context.newPage();
  const requests: string[] = [];
  offline.on('request', (request) => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  await context.setOffline(true);
  await offline.goto(pathToFileURL(file).href);
  await roundTrip(offline, offline);
  expect(requests).toEqual([]);
});

test('mixed route rejects duplicate stage IDs and lets authors repair missing bindings', async ({ page, isMobile }) => {
  await openMixed(page, isMobile);
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save mixed project' }).click();
  const archive = JSON.parse(await readFile(await (await saving).path(), 'utf8'));
  const open = async () => {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Open mixed project' }).click();
    await (await chooser).setFiles({ name: 'route.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(archive)) });
  };
  const play = page.getByRole('button', { name: 'Play mixed game' });
  const original = archive.stages[0].id;
  archive.stages[0].id = archive.stages[1].id;
  await open();
  await expect(page.getByRole('status').filter({ hasText: 'unique IDs' })).toBeVisible();
  await expect(play).toBeEnabled();

  archive.stages[0].id = original;
  archive.stages[0].sceneId = 'deleted';
  archive.stages[1].pickupGoal = 99;
  await open();
  await expect(page.getByRole('alert')).toContainText('Stage 1');
  await expect(play).toBeDisabled();
  await page.getByRole('group', { name: /Stage 1/ }).getByLabel('Scene').selectOption(archive.phaser.scenes[0].id);
  await expect(page.getByRole('alert')).toContainText('Stage 2');
  await expect(page.getByRole('button', { name: 'Export mixed HTML' })).toBeDisabled();
  await page.getByLabel('Pickups to advance').selectOption('1');
  await expect(play).toBeEnabled();
});
