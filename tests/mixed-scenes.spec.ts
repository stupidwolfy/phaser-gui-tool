import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { test, expect, type FrameLocator, type Page } from '@playwright/test';
import { EditorPage } from './helpers/editor';
import { texturedGlb } from './helpers/glb';
import type { MixedProject } from '../src/mixed/model';

const legacyDrafts = ['phaser-gui-tool:draft:v1', 'phaser-gui-tool:three:draft:v1'];

function legacyStages(project: MixedProject, keepWorldId: boolean) {
  return project.stages.map(stage => stage.dimension === '2d'
    ? { id: stage.id, dimension: stage.dimension, sceneId: stage.sceneId, goal: stage.goal,
        watch: stage.watchId === project.hpId ? 'hp' : 'score' }
    : { id: stage.id, dimension: stage.dimension, pickupGoal: stage.pickupGoal, hpChange: stage.delta,
        ...(keepWorldId && { worldId: stage.worldId }) });
}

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
  expect(exported.worlds[0].project.nodes.some((node: { name: string }) => node.name === 'Relay cube')).toBe(true);
  expect(exported.phaser.scenes).toHaveLength(2);
  expect(exported.phaser.scenes[0].children.some((node: { name: string }) => node.name === 'Rectangle')).toBe(true);
  expect(exported.version).toBe(4);
  expect(exported.stages[1].delta).toBe(-2);
  expect(exported.stages[1].changeId).toBe(exported.hpId);

  await health.fill('-4');
  await health.press('Enter');
  page.once('dialog', (dialog) => void dialog.accept());
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open mixed project' }).click();
  await (await choosing).setFiles(file);
  await expect(health).toHaveValue('-2');
  await expect(page.getByRole('button', { name: 'Undo mixed edit' })).toBeDisabled();
  await expect(page.getByText('Browser draft saved', { exact: false })).toBeVisible();
  // Recover a v2 checkpoint with actual GLB bytes and references in the old
  // storage slot, then verify the recovered project is written as v4.
  const { worlds, ...base } = exported;
  const bytes = texturedGlb().toString('base64');
  const legacy = { ...base, version: 2,
    stages: legacyStages(exported, false),
    three: { ...worlds[0].project, assets: [{ id: 'test-glb', name: 'Checkpoint GLB', glb: bytes }] },
  };
  legacy.three.nodes = legacy.three.nodes.map((node: { name: string }) =>
    node.name === 'Relay cube' ? { ...node, kind: 'model', assetId: 'test-glb' } : node);
  await page.evaluate(draft => localStorage.setItem('phaser-gui-tool:mixed:draft:v1', JSON.stringify(draft)),
    { ...legacy, draftSavedAt: Date.now() });
  await page.reload();
  await openMixed(page, isMobile);
  await expect(page.getByText('Recovered browser draft', { exact: false })).toBeVisible();
  await expect(health).toHaveValue('-2');
  await page.getByRole('button', { name: 'Edit 3D scene' }).click();
  await expect(three.getByText('Relay cube', { exact: true })).toBeVisible();
  await expect(three.getByText('Loading models…')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to route' }).click();
  const migratedDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save mixed project' }).click();
  const migrated = JSON.parse(await readFile(await (await migratedDownload).path(), 'utf8'));
  expect(migrated.version).toBe(4);
  expect(migrated.stages[1].worldId).toBe(migrated.worlds[0].id);
  expect(migrated.worlds[0].project).toEqual(legacy.three);
  expect(await drafts()).toEqual(before);
});

for (const mode of ['v1', 'v2 repeat', 'distinct worlds', 'additional variable', 'pickup rule']) test(`real mixed Play and offline HTML hand off shared variables and restart (${mode})`, async ({ page, context, isMobile }, info) => {
  const distinct = mode === 'distinct worlds';
  const revisit = mode === 'v2 repeat' || distinct;
  const pickup = mode === 'pickup rule';
  const extra = mode === 'additional variable' || pickup;
  test.slow();
  await context.addInitScript(() => {
    const hud: Record<string, number> = {};
    Object.assign(window, { hud });
    const pickupUpdates: number[] = [];
    Object.assign(window, { pickupUpdates });
    window.addEventListener('message', ({ data }) => {
      if (data?.kind === 'pickups') pickupUpdates.push(data.value);
    });
    const inputs: string[] = [];
    Object.assign(window, { inputs });
    for (const type of ['keydown', 'keyup', 'touchstart', 'touchend', 'touchcancel', 'pointerdown', 'pointerup', 'pointercancel', 'blur', 'focus']) {
      window.addEventListener(type, (event) => {
        const node = event.target as HTMLElement;
        const point = event instanceof TouchEvent ? event.changedTouches[0] : event instanceof PointerEvent ? event : undefined;
        const target = (event as KeyboardEvent).key ?? node.getAttribute?.('aria-label') ?? node.tagName;
        const coordinates = point ? ` (${point.clientX}, ${point.clientY})` : '';
        inputs.push(`${Math.round(performance.now())} ${event.type} ${(event as PointerEvent).pointerType ?? ''} ${target}${coordinates}`);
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
  if (extra) {
    const boosts = page.getByRole('checkbox', { name: 'Boosts', exact: true });
    await boosts.check();
    await button('Undo mixed edit').click();
    await expect(boosts).not.toBeChecked();
    await button('Redo mixed edit').click();
    await expect(boosts).toBeChecked();
    await group(1).getByLabel('Advance when').selectOption({ label: 'Boosts' });
    const threshold = group(1).getByLabel('At least');
    await threshold.fill('1');
    await threshold.press('Enter');
    await group(2).getByLabel('Variable to change on completion').selectOption({ label: 'Boosts' });
    const change = group(2).getByLabel('Change by');
    await change.fill('2');
    await change.press('Enter');
    await button('Edit 2D scenes').click();
    const author = page.frameLocator('[title="2D scene editor"]');
    if (isMobile) await author.getByRole('button', { name: 'Scene', exact: true }).click();
    await author.getByRole('button', { name: 'Switch to Home' }).click();
    if (isMobile) await author.getByRole('button', { name: 'Properties', exact: true }).click();
    const variables = author.getByRole('button', { name: 'Variables', exact: true });
    if (await variables.getAttribute('aria-expanded') === 'false') await variables.click();
    const score = author.getByLabel('Variable 1 starts at', { exact: true });
    await score.fill('-10');
    await score.press('Enter');
    const rules = author.getByRole('button', { name: 'Rules', exact: true });
    if (await rules.getAttribute('aria-expanded') === 'false') await rules.click();
    const rule = author.getByTitle('Edit Home bonus');
    await rule.click();
    await author.getByTitle('Add a check to rule 1').click();
    await author.locator('label.field:has(> .field__label:text-is("Rule 1 check 1")) select')
      .selectOption({ label: 'Boosts' });
    const value = author.getByLabel('Rule 1 check 1 value', { exact: true });
    await value.fill(pickup ? '9' : '3');
    await value.press('Enter');
    await button('Back to route').click();
  }
  if (pickup) {
    await button('Edit 3D scene').click();
    const world = page.frameLocator('[title="3D scene editor"]');
    const coins = world.getByRole('list', { name: 'Scene objects' }).getByRole('button', { name: /^Collectible/ });
    const position = async (axis: string, value: string) => {
      const field = world.getByRole('spinbutton', { name: 'Position ' + axis });
      await field.fill(value);
      await field.press('Enter');
    };
    // Two pickups on the northbound path, then turn east along the wall.
    await coins.nth(1).click();
    if (isMobile) await world.getByRole('button', { name: 'Inspector', exact: true }).click();
    await position('X', '-4.5');
    await position('Z', '-4.2');
    if (isMobile) await world.getByRole('button', { name: 'Scene', exact: true }).click();
    await coins.nth(2).click();
    if (isMobile) await world.getByRole('button', { name: 'Inspector', exact: true }).click();
    await position('Z', '-4');
    await button('Back to route').click();
    const visit = group(2);
    await visit.getByLabel('Pickups to advance').selectOption('3');
    await button('Add pickup rule').click();
    await visit.getByLabel('Pickup target').selectOption({ label: 'Boosts' });
    await visit.getByLabel('Apply when').selectOption({ label: 'HP' });
    await visit.getByLabel('Pickup minimum').fill('4');
    await visit.getByLabel('Pickup minimum').press('Enter');
    await visit.getByLabel('Pickup amount').fill('2');
    await visit.getByLabel('Pickup amount').press('Enter');
    await button('Undo mixed edit').click();
    await expect(visit.getByLabel('Pickup amount')).toHaveValue('1');
    await button('Redo mixed edit').click();
    await expect(visit.getByLabel('Pickup amount')).toHaveValue('2');
  }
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
    await group(3).getByLabel('Advance when').selectOption({ label: 'HP' });
    const goal = group(3).getByLabel('At least');
    await goal.fill('3');
    await goal.press('Enter');
    const change = group(4).getByLabel('HP change on return');
    await change.fill('2');
    await change.press('Enter');
    if (distinct) {
      await button('Add 3D world').click();
      await button('Edit 3D scene').click();
      const author = page.frameLocator('[title="3D scene editor"]');
      await author.getByRole('textbox', { name: 'Project name' }).fill('North Yard');
      await author.getByRole('list', { name: 'Scene objects' }).getByRole('button', { name: /^Collectible/ }).nth(1).click();
      if (isMobile) await author.getByRole('button', { name: 'Inspector', exact: true }).click();
      const x = author.getByRole('spinbutton', { name: 'Position X' });
      await x.fill('-4.5');
      await x.press('Enter');
      await button('Back to route').click();
      await group(4).getByLabel('3D world').selectOption({ label: 'North Yard' });
      await group(4).getByLabel('Pickups to advance').selectOption('2');
    }
  }
  const saving = page.waitForEvent('download');
  await button('Save mixed project').click();
  const archive = JSON.parse(await readFile(await (await saving).path(), 'utf8'));
  const { stages, worlds, ...base } = archive;
  expect(new Set(stages.map((stage: { id: string }) => stage.id)).size).toBe(revisit ? 5 : 3);
  const legacy = { ...base, three: worlds[0].project };
  const data = extra ? archive : distinct ? { ...archive, version: 3, stages: legacyStages(archive, true) } : revisit
    ? { ...legacy, version: 2, stages: legacyStages(archive, false) }
    : { ...legacy, version: 1, firstScene: stages[0].sceneId,
        returnScene: stages[2].sceneId, scoreGoal: 10, pickupGoal: 1, hpChange: -1 };
  if (distinct) {
    expect(stages[1].worldId).toBe(worlds[0].id);
    expect(stages[3].worldId).toBe(worlds[1].id);
    expect(worlds[0].project.nodes.find((n: { id: string }) => n.id === 'coin-b').position[0]).toBe(-2);
    expect(worlds[1].project.nodes.find((n: { id: string }) => n.id === 'coin-b').position[0]).toBe(-4.5);
  }
  if (revisit || extra) {
    if (revisit) await group(5).getByText('Remove stage').click();
    page.once('dialog', dialog => void dialog.accept());
  }
  const opening = page.waitForEvent('filechooser');
  await button('Open mixed project').click();
  await (await opening).setFiles({ name: 'relay.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.getByText('Opened relay.json')).toBeVisible();
  if (extra) {
    await expect(group(1).getByLabel('Advance when').locator('option:checked')).toHaveText('Boosts');
    await expect(group(2).getByLabel('Change by')).toHaveValue('2');
  }
  if (pickup) {
    await expect(group(2).getByLabel('Pickup target').locator('option:checked')).toHaveText('Boosts');
    await expect(group(2).getByLabel('Pickup minimum')).toHaveValue('4');
  }
  if (distinct) {
    await expect(page.getByText('Browser draft saved', { exact: false })).toBeVisible();
    await page.reload();
    await openMixed(page, isMobile);
    await expect(page.getByText('Recovered browser draft', { exact: false })).toBeVisible();
    await expect(group(4).getByLabel('3D world')).toHaveValue(worlds[1].id);
    await expect(group(4).getByLabel('Pickups to advance')).toHaveValue('2');
  }
  await button('Play mixed game').click();

  async function roundTrip(host: Page, game: Page | FrameLocator) {
    const stage = game.frameLocator('main > iframe');
    const status = game.getByRole('status');
    const cdp = isMobile ? await context.newCDPSession(host) : null;
    const hud = () => stage.locator('canvas').evaluate(() => (window as Window & { hud?: object }).hud);
    const startScore = extra ? -10 : 0;
    const startingStatus = `PadRun · Score ${startScore} · HP 3` + (extra ? ' · Boosts 0' : '');
    await expect(status).toHaveText(startingStatus);
    await expect.poll(hud).toEqual({ Score: startScore, HP: 3 });
    const first = await game.locator('main > iframe').elementHandle();
    const canvas = stage.locator('canvas');
    const box = (await canvas.boundingBox())!;
    const { x, y, width, height } = box;
    const touchPoint = { x: x + width * 243 / 960, y: y + height * 378 / 540 };
    if (cdp) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart', touchPoints: [touchPoint],
      });
    } else {
      await canvas.click({ position: { x: width / 2, y: height / 2 } });
      await host.keyboard.down('ArrowRight');
    }
    try {
      await expect(status).toHaveText(`Pad Run 3D · Score ${startScore + 10} · HP 4` + (extra ? ' · Boosts 1' : ''), { timeout: 20_000 });
      expect(await first?.evaluate((node) => node.isConnected)).toBe(false);
      await expect(game.locator('main > iframe')).toHaveCount(1);
    } catch (error) {
      const frames = await Promise.allSettled([canvas, status, host.locator('body')].map(target => target.evaluate(el => ({
        inputs: (window as Window & { inputs?: string[] }).inputs,
        rect: el.getBoundingClientRect().toJSON(),
        viewport: { width: innerWidth, height: innerHeight, scale: visualViewport?.scale },
        touchSupport: {
          maxTouchPoints: navigator.maxTouchPoints,
          touchHandler: 'ontouchstart' in document.documentElement,
        },
      }))));
      await info.attach('Phaser input', {
        body: JSON.stringify({ box, touchPoint, frames }, null, 2), contentType: 'application/json',
      });
      throw error;
    } finally {
      if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await host.keyboard.up('ArrowRight');
    }
    for (let visit = 0; visit < (revisit ? 2 : 1); visit++) {
      const second = await game.locator('main > iframe').elementHandle();
      await expect(stage.getByText('Score 0 / 5', { exact: true })).toBeVisible();
      const pickupUpdates = () => status.evaluate(() => (window as Window & { pickupUpdates?: number[] }).pickupUpdates ?? []);
      const updatesBeforeMove = distinct && visit === 1 ? (await pickupUpdates()).length : 0;
      if (pickup) await status.evaluate(el => {
        const history: string[] = [];
        Object.assign(window, { historyOfValues: history });
        new MutationObserver(() => history.push(el.textContent ?? '')).observe(el, { childList: true });
        // Replay the actual second report, a late first report and a duplicate
        // initial zero with the original sender, token and attempt.
        window.addEventListener('message', event => {
          if (!event.isTrusted || event.data?.kind !== 'pickups' || event.data.value !== 2) return;
          for (const value of [2, 1, 0, 2]) window.dispatchEvent(new MessageEvent('message', {
            source: event.source, data: { ...event.data, value },
          }));
        });
      });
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
        if (pickup) {
          await expect(status).toHaveText('Pad Run 3D · Score 0 · HP 4 · Boosts 5', { timeout: 20_000 });
          expect(await status.evaluate(() => (window as Window & { historyOfValues?: string[] }).historyOfValues))
            .toContain('Pad Run 3D · Score 0 · HP 4 · Boosts 3');
          await expect(stage.getByText('Score 2 / 5', { exact: true })).toBeVisible();
          if (cdp) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            const right = game.getByRole('button', { name: 'Move right', exact: true });
            await right.click({ trial: true });
            const rect = (await right.boundingBox())!;
            await cdp.send('Input.dispatchTouchEvent', {
              type: 'touchStart', touchPoints: [{ id: 3, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }],
            });
          } else {
            await host.keyboard.up('ArrowUp');
            await host.keyboard.down('ArrowRight');
          }
        }
        const next = pickup ? 'Home · Score 1 · HP 4 · Boosts 9' : extra ? 'Home · Score 1 · HP 4 · Boosts 3' : !revisit ? 'Home · Score 11 · HP 3' :
          visit === 0 ? `${distinct ? 'North Yard' : 'Pad Run 3D'} · Score 11 · HP 3` : 'Home · Score 12 · HP 5';
        await expect(status).toHaveText(next, { timeout: 20_000 });
        if (distinct && visit === 1)
          expect((await pickupUpdates()).slice(updatesBeforeMove).filter(count => count > 0)).toEqual([1, 2]);
        expect(await second?.evaluate((node) => node.isConnected)).toBe(false);
        await expect(game.locator('main > iframe')).toHaveCount(1);
        if (!revisit) await expect.poll(hud).toEqual({ Score: startScore + 11, HP: extra ? 4 : 3 });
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
        else {
          await host.keyboard.up('ArrowUp');
          if (pickup) await host.keyboard.up('ArrowRight');
        }
      }
    }
    await cdp?.detach();
    await game.getByRole('button', { name: 'Restart game' }).click();
    await expect(status).toHaveText(startingStatus);
    await expect.poll(hud).toEqual({ Score: startScore, HP: 3 });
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
  archive.stages[1].pickupRule = { variableId: archive.scoreId, action: 'add', amount: null };
  await open();
  await expect(page.getByRole('status').filter({ hasText: 'finite numbers' })).toBeVisible();
  await expect(play).toBeEnabled();
  delete archive.stages[1].pickupRule;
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

  await page.getByRole('button', { name: 'Duplicate 3D world' }).click();
  await expect(page.getByLabel('World to edit').locator('option:checked')).toHaveText('Pad Run 3D copy');
  await page.getByLabel('World to edit').selectOption({ label: 'Pad Run 3D' });
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Remove 3D world' }).click();
  await expect(page.getByRole('alert')).toContainText('Stage 2 needs a 3D world');
  await page.getByRole('button', { name: 'Undo mixed edit' }).click();
  await expect(play).toBeEnabled();
  await page.getByRole('button', { name: 'Redo mixed edit' }).click();
  await expect(play).toBeDisabled();
  await page.getByRole('group', { name: /Stage 2/ }).getByLabel('3D world').selectOption({ label: 'Pad Run 3D copy' });
  await expect(play).toBeEnabled();

  const boosts = archive.phaser.variables.find((variable: { name: string }) => variable.name === 'Boosts');
  archive.stages[0].sceneId = archive.phaser.scenes[0].id;
  archive.stages[1].pickupGoal = 1;
  archive.sharedIds = [boosts.id, boosts.id];
  page.once('dialog', dialog => void dialog.accept());
  await open();
  await expect(page.getByRole('alert')).toContainText('duplicate selection');
  await expect(play).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Boosts', exact: true }).uncheck();
  await expect(play).toBeEnabled();

  archive.sharedIds = [boosts.id];
  archive.stages[0].watchId = boosts.id;
  boosts.value = 'text';
  page.once('dialog', dialog => void dialog.accept());
  await open();
  await expect(page.getByRole('alert')).toContainText('missing or non-numeric');
  await expect(page.getByRole('checkbox', { name: 'Boosts (unavailable)' })).toBeChecked();
  await page.getByRole('checkbox', { name: 'Boosts (unavailable)' }).click();
  await expect(page.getByRole('alert')).toContainText('Stage 1 needs a shared numeric variable');
  await page.getByRole('group', { name: /Stage 1/ }).getByLabel('Advance when').selectOption({ label: 'Score' });
  await expect(play).toBeEnabled();

  archive.sharedIds = ['deleted-variable'];
  archive.stages[0].watchId = archive.scoreId;
  archive.stages[1].changeId = 'deleted-variable';
  page.once('dialog', dialog => void dialog.accept());
  await open();
  await expect(page.getByRole('checkbox', { name: 'deleted-variable (unavailable)' })).toBeChecked();
  await expect(play).toBeDisabled();
  await page.getByRole('checkbox', { name: 'deleted-variable (unavailable)' }).click();
  await expect(page.getByRole('alert')).toContainText('Stage 2 needs a shared numeric variable');
  await page.getByRole('group', { name: /Stage 2/ }).getByLabel('Variable to change on completion').selectOption({ label: 'HP' });
  await expect(play).toBeEnabled();
});

test('pickup target and check can be repaired independently after unsharing', async ({ page, isMobile }) => {
  await openMixed(page, isMobile);
  const boosts = page.getByRole('checkbox', { name: 'Boosts', exact: true });
  await boosts.check();
  await page.getByRole('button', { name: 'Add pickup rule' }).click();
  await page.getByLabel('Pickup action').selectOption('set');
  await page.getByLabel('Pickup target').selectOption({ label: 'Boosts' });
  await page.getByLabel('Apply when').selectOption({ label: 'Boosts' });
  await boosts.uncheck();
  await expect(page.getByRole('alert')).toContainText('shared pickup target');
  await expect(page.getByRole('button', { name: 'Play mixed game' })).toBeDisabled();
  await page.getByLabel('Pickup target').selectOption({ label: 'Score' });
  await expect(page.getByRole('alert')).toContainText('shared pickup check');
  await expect(page.getByRole('button', { name: 'Export mixed HTML' })).toBeDisabled();
  await page.getByLabel('Apply when').selectOption({ label: 'Always' });
  await expect(page.getByRole('button', { name: 'Play mixed game' })).toBeEnabled();
  await expect(page.getByText('Browser draft saved', { exact: false })).toBeVisible();
  await page.reload();
  await openMixed(page, isMobile);
  await expect(page.getByLabel('Pickup action')).toHaveValue('set');
  await page.getByRole('button', { name: 'Remove pickup rule' }).click();
  await expect(page.getByRole('button', { name: 'Add pickup rule' })).toBeVisible();
});

test('pickup snapshots handle gaps, a local restart, conditions and final Set before completion', async ({ page }) => {
  // Exercise the real session bridge with small scripted senders to force
  // reports that are difficult to produce with the normal renderer.
  const session = await readFile('src/mixed/session.js', 'utf8');
  const visit = { dimension: '3d', pickupGoal: 3, pickupCount: 5, changeId: 'n', delta: 1 };
  const route = { labels: [['n', 'Count']], visits: [
    { ...visit, documentIndex: 0, name: 'First', pickupRule: { action: 'add', amount: 2, variableId: 'n' } },
    { ...visit, documentIndex: 1, name: 'Second', pickupRule: {
      action: 'set', amount: 42, variableId: 'n', check: { variableId: 'n', minimum: 11 },
    } },
    { ...visit, documentIndex: 1, name: 'Third', pickupRule: {
      action: 'set', amount: -1, variableId: 'n', check: { variableId: 'n', minimum: 44 },
    } },
    { dimension: '2d', documentIndex: 2, name: 'End' },
  ] };
  const sender = (counts: number[]) => '<head><script>' +
    JSON.stringify(counts) + '.forEach(n => window.mixedRun.send("pickups", n))</script></head>';
  const docs = [sender([0, 2, 0, 1, 1, 5]), sender([0, 3]), '<head></head>'];
  const script = session +
    `\nmountMixed(document.querySelector('main'), document.querySelector('strong'), ${JSON.stringify(docs)},
      ${JSON.stringify(route)}, [['n',0]], '');`;
  await page.route('**/mixed-pickup-fixture', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><main><div class="three-game-hud"></div></main><strong></strong>
      <script type="module">${script.replaceAll('</script', '<\\/script')}</script>`,
  }));
  await page.goto('mixed-pickup-fixture');
  // 2 + 3 actual pickups, then +1, then Set 42 and +1. The last check fails, leaving only +1.
  await expect(page.locator('strong')).toHaveText('End · Count 44');
  await expect(page.locator('main > iframe')).toHaveCount(1);
});
