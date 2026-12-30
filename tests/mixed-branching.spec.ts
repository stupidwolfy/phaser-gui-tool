import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { EditorPage } from './helpers/editor';
import { recordRouteEvent } from '../src/mixed/routeTrace';

async function openMixed(page: Page, mobile: boolean) {
  const editor = await EditorPage.open(page, mobile);
  await editor.openPanel('file');
  await editor.panel('file').getByRole('button', { name: mobile ? 'New project' : 'New', exact: true }).click();
  await page.getByRole('button', { name: 'Open or resume mixed scenes' }).click();
  await expect(page.getByRole('heading', { name: 'Mixed scenes' })).toBeVisible();
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const stage = (page: Page, n: number) => page.getByRole('group', { name: new RegExp('^Stage ' + n) });

async function example(page: Page, mobile: boolean) {
  await openMixed(page, mobile);
  page.once('dialog', dialog => void dialog.accept());
  await button(page, 'Load branching example').click();
  await expect(stage(page, 5)).toBeVisible();
}

async function author(page: Page) {
  // Rebuild both decision points using the visual controls.
  const start = stage(page, 1);
  const first = start.getByRole('group', { name: 'Choice 1' });
  const second = start.getByRole('group', { name: 'Choice 2' });
  await start.getByLabel('Exit').selectOption('auto');
  await start.getByLabel('Exit').selectOption('choose');
  await start.getByLabel('Otherwise').selectOption({ label: '3 · 3D · Twilight' });
  await start.getByText('Add choice').click();
  await first.getByLabel('Go to').selectOption({ label: '2 · 3D · Sunrise' });
  await start.getByText('Add choice').click();
  await second.getByLabel('Go to').selectOption({ label: '3 · 3D · Twilight' });
  await second.getByLabel('Value').fill('0');
  await second.getByLabel('Value').press('Enter');
  await second.getByText('Higher priority').click();
  await expect(first.getByLabel('Value')).toHaveValue('0');
  await button(page, 'Undo mixed edit').click();
  await expect(first.getByLabel('Value')).toHaveValue('10');
  await button(page, 'Redo mixed edit').click();
  await first.getByText('Lower priority').click();

  const sunrise = stage(page, 2);
  await sunrise.getByText('Remove choice').click();
  await sunrise.getByText('Add choice').click();
  await sunrise.getByLabel('Go to').selectOption({ label: '5 · 2D · Summit' });
  await sunrise.getByLabel('Value', { exact: true }).fill('15');
  await sunrise.getByLabel('Value', { exact: true }).press('Enter');
  await expect(button(page, 'Play mixed game')).toBeEnabled();
}

for (const offline of [false, true]) test(`mixed branches take both paths in ${offline ? 'offline HTML' : 'Play'}`, async ({ page, context, isMobile }, info) => {
  test.slow();
  await example(page, isMobile);
  await author(page);
  const saving = page.waitForEvent('download');
  await button(page, 'Save mixed project').click();
  const file = await (await saving).path();
  const data = JSON.parse(await readFile(file, 'utf8'));
  expect(data.version).toBe(5);
  expect(data.stages[0].flow.branches[0].target).toBe(data.stages[1].id);
  await stage(page, 1).getByLabel('Exit').selectOption('auto');
  page.once('dialog', dialog => void dialog.accept());
  const opening = page.waitForEvent('filechooser');
  await button(page, 'Open mixed project').click();
  await (await opening).setFiles({ name: 'fork.json', mimeType: 'application/json', buffer: await readFile(file) });
  await expect(page.getByText('Opened fork.json')).toBeVisible();
  await expect(stage(page, 1).getByLabel('Exit')).toHaveValue('choose');

  let host = page;
  let game: Page | FrameLocator;
  const requests: string[] = [];
  if (offline) {
    const downloading = page.waitForEvent('download');
    await button(page, 'Export mixed HTML').click();
    const html = info.outputPath('fork.html');
    await (await downloading).saveAs(html);
    expect(await readFile(html, 'utf8')).not.toContain('mixedRouteDebug');
    host = await context.newPage();
    host.on('request', request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
    await context.setOffline(true);
    await host.goto(pathToFileURL(html).href);
    game = host;
  } else {
    await button(page, 'Play mixed game').click();
    await button(page, 'Route debugger').click();
    game = page.frameLocator('[title="Mixed game"]');
  }
  const cdp = isMobile ? await context.newCDPSession(host) : null;
  const active = game.frameLocator('main > iframe');
  const status = game.getByRole('status');
  const canvas = active.locator('canvas');
  const debuggerPanel = page.getByRole('complementary', { name: 'Route debugger' });
  const decisions = debuggerPanel.getByRole('list', { name: 'Recent decisions' }).locator(':scope > li');
  async function hold(key: string, x: number, y: number, outcome: string) {
    const previous = await game.locator('main > iframe').elementHandle();
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    else await host.keyboard.down(key);
    try {
      await expect(status).toHaveText(outcome, { timeout: 20_000 });
      await expect(game.locator('main > iframe')).toHaveCount(1);
      expect(await previous?.evaluate(el => el.isConnected)).toBe(false);
    } finally {
      if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await host.keyboard.up(key);
    }
  }
  for (const east of [true, false]) {
    await expect(status).toHaveText('PadRun · Score 0 · HP 3');
    if (!offline) {
      await expect(debuggerPanel).toContainText('Current stage 1 · 2D · PadRun');
      await expect(decisions).toHaveCount(0);
    }
    await expect(canvas).toBeVisible();
    const box = (await canvas.boundingBox())!;
    if (!cdp) await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
    await hold(east ? 'ArrowRight' : 'ArrowLeft', box.x + box.width * (east ? 243 : 81) / 960,
      box.y + box.height * 378 / 540, east ? 'Sunrise · Score 10 · HP 4' : 'Twilight · Score -5 · HP 2');
    if (!offline) {
      await expect(decisions).toHaveCount(1);
      await expect(decisions.first()).toContainText(east ? 'First match → 2 · 3D · Sunrise' : 'Fallback → 3 · 3D · Twilight');
      await expect(decisions.first()).toContainText(east ? 'Committed values · Score 10 · HP 4' : 'Committed values · Score -5 · HP 2');
      const checks = decisions.first().getByRole('list', { name: 'Choices in priority order' }).getByRole('listitem');
      await expect(checks.nth(0)).toContainText(east ? 'True' : 'False');
      await expect(checks.nth(1)).toContainText(east ? 'Not evaluated' : 'False');
    }
    await expect(active.getByText('Score 0 / 5', { exact: true })).toBeVisible();
    const up = (cdp ? game : active).getByRole('button', { name: 'Move up', exact: true });
    if (cdp) await up.click({ trial: true });
    const pad = await up.boundingBox();
    await hold('ArrowUp', pad ? pad.x + pad.width / 2 : 0, pad ? pad.y + pad.height / 2 : 0,
      east ? 'Summit · Score 15 · HP 4' : 'Home · Score 1 · HP 2');
    if (!offline) {
      await expect(decisions).toHaveCount(3);
      await expect(decisions.nth(0)).toContainText(east ? 'End of route' : 'Explicit ending');
      await expect(decisions.nth(1)).toContainText(east ? 'First match → 5 · 2D · Summit' : 'Fallback → 4 · 2D · Home');
      await expect(decisions.nth(1)).toContainText(east ? 'Committed values · Score 15 · HP 4' : 'Committed values · Score 0 · HP 2');
    }
    await expect(canvas).toBeVisible();
    await game.getByRole('button', { name: 'Restart game' }).click();
  }
  await expect(status).toHaveText('PadRun · Score 0 · HP 3');
  if (!offline) {
    await expect(decisions).toHaveCount(0);
    await button(page, 'Stop mixed game').click();
    await stage(page, 1).getByRole('group', { name: 'Choice 2' }).getByText('Higher priority').click();
    await button(page, 'Play mixed game').click();
    await button(page, 'Route debugger').click();
    await expect(canvas).toBeVisible();
    const box = (await canvas.boundingBox())!;
    if (!cdp) await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
    await hold('ArrowRight', box.x + box.width * 243 / 960, box.y + box.height * 378 / 540,
      'Twilight · Score 10 · HP 4');
    await expect(decisions.first()).toContainText('First match → 3 · 3D · Twilight');
    const checks = decisions.first().getByRole('list', { name: 'Choices in priority order' }).getByRole('listitem');
    await expect(checks.nth(0)).toContainText('True');
    await expect(checks.nth(1)).toContainText('Not evaluated');
  }
  await cdp?.detach();
  expect(requests).toEqual([]);
});

test('branch bindings survive a draft and report missing, backward and disconnected destinations', async ({ page, isMobile }) => {
  await example(page, isMobile);
  const start = stage(page, 1);
  const alert = page.getByRole('alert');
  const play = button(page, 'Play mixed game');
  const boosts = page.getByRole('checkbox', { name: 'Boosts', exact: true });
  await boosts.check();
  const choice = start.getByRole('group', { name: 'Choice 1' });
  await choice.getByRole('combobox', { name: 'Variable', exact: true }).selectOption({ label: 'Boosts' });
  await boosts.uncheck();
  await expect(alert).toContainText('shared numeric variable');
  await expect(play).toBeDisabled();
  await choice.getByRole('combobox', { name: 'Variable', exact: true }).selectOption({ label: 'Score' });
  await expect(play).toBeEnabled();
  await stage(page, 3).getByText('Remove stage').click();
  await expect(alert).toContainText('fallback needs a later destination');
  await button(page, 'Undo mixed edit').click();
  await stage(page, 2).getByText('Move up').click();
  await expect(alert).toContainText('later destination');
  await button(page, 'Undo mixed edit').click();
  await stage(page, 2).getByText('Remove stage').click();
  await expect(alert).toContainText('choice 1 needs a later destination');
  await expect(button(page, 'Export mixed HTML')).toBeDisabled();
  await expect(page.getByText('Browser draft saved', { exact: false })).toBeVisible();
  await page.reload();
  await openMixed(page, isMobile);
  await expect(page.getByText('Recovered browser draft', { exact: false })).toBeVisible();
  await expect(alert).toContainText('choice 1 needs a later destination');
  await choice.getByLabel('Go to').selectOption({ label: '4 · 2D · Summit' });
  await expect(play).toBeEnabled();
  await start.getByLabel('Exit').selectOption('end');
  await expect(alert).toContainText('unreachable');
  await button(page, 'Undo mixed edit').click();
  await expect(play).toBeEnabled();
  await stage(page, 2).getByText('Remove stage').click();
  await expect(alert).toContainText('Add a 3D visit');
});

test('pure branch decisions respect priority, equality, fallback and forward-only references', async () => {
  const { nextVisit } = await import(pathToFileURL('src/mixed/session.js').href);
  const branches = [
    { variableId: 'n', op: 'lt', value: 0, target: 'cold' },
    { variableId: 'n', op: 'eq', value: 1, target: 'one' },
    { variableId: 'n', op: 'gte', value: 1, target: 'many' },
  ];
  const visits = [{ id: 'origin', flow: { kind: 'choose', branches, fallback: 'zero' } },
    { id: 'zero' }, { id: 'one' }, { id: 'many' }, { id: 'cold', flow: { kind: 'end' } }];
  expect([-1, 0, 1, 2].map(n => nextVisit(visits, 0, { n }))).toEqual([4, 1, 2, 3]);
  expect(nextVisit(visits, 4, {})).toBeNull();
  const report = (decision: unknown) => decisions.push(decision);
  const decisions: unknown[] = [];
  expect(nextVisit(visits, 0, { n: 1 }, report)).toBe(2);
  expect(nextVisit(visits, 0, { n: 0 }, report)).toBe(1);
  expect(nextVisit(visits, 4, {}, report)).toBeNull();
  expect(decisions).toEqual([
    { reason: 'first-match', destination: 2, evaluated: [false, true] },
    { reason: 'fallback', destination: 1, evaluated: [false, false, false] },
    { reason: 'explicit-end', destination: null, evaluated: undefined },
  ]);
  branches[0].target = 'origin';
  expect(() => nextVisit(visits, 0, { n: -1 })).toThrow('later destination');
});

test('route debugger retains only the latest decisions and resets the visit', () => {
  let history = recordRouteEvent({ index: 6, history: [] }, { kind: 'visit', index: 7 });
  for (let n = 0; n < 24; n++)
    history = recordRouteEvent(history, {
      kind: 'decision', source: 7, destination: null, reason: 'explicit-end', trigger: 'arrival', values: { n },
    });
  expect(history.index).toBe(7);
  expect(history.history.map(event => event.values.n)).toEqual(Array.from({ length: 20 }, (_, i) => 23 - i));
  expect(recordRouteEvent(history, { kind: 'reset' })).toEqual({ index: 0, history: [] });
});

test('terminal 3D commits once, retires the sandbox and ignores stale reports after restart', async ({ page }) => {
  const session = await readFile('src/mixed/session.js', 'utf8');
  const visit = { id: 'end', dimension: '3d', name: 'Finish', documentIndex: 0, flow: { kind: 'end' },
    pickupGoal: 1, pickupCount: 1, changeId: 'n', delta: 3, pickupRule: { variableId: 'n', action: 'add', amount: 2 } };
  // The renderer can retire in the same task as its final report. Request
  // that report from the parent so the test holds no handle in the old frame.
  const doc = `<head><script>
    mixedRun.send('pickups', 0);
    window.addEventListener('message', e => {
      if (e.source === parent && e.data === 'collect') mixedRun.send('pickups', 1);
    });
  </script></head><body>Ready</body>`;
  const script = session + `
    let old;
    window.addEventListener('message', e => { if (e.data?.kind === 'pickups' && e.data.value === 1) old = e; });
    const output = document.querySelector('output');
    const restart = mountMixed(document.querySelector('main'), document.querySelector('strong'),
      [${JSON.stringify(doc)}], { labels: [['n', 'Count']], visits: [${JSON.stringify(visit)}] }, [['n',0]], '',
      event => {
        if (event.kind === 'reset') output.textContent = '';
        if (event.kind === 'decision') output.textContent = event.reason + ' · ' + event.values.n;
      });
    document.querySelector('button').onclick = () => {
      restart();
      window.dispatchEvent(new MessageEvent('message', { source: old.source, data: old.data }));
      window.dispatchEvent(new MessageEvent('message', { source: document.querySelector('iframe').contentWindow, data: old.data }));
    };
  `;
  await page.route('**/mixed-terminal-fixture', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><main><div class="three-game-hud"></div></main><strong></strong><output></output>
      <button>Restart game</button><script type="module">${script.replaceAll('</script', '<\\/script')}</script>`,
  }));
  await page.goto('mixed-terminal-fixture');
  await expect(page.frameLocator('iframe').getByText('Ready')).toBeVisible();
  await page.locator('iframe').evaluate(frame => (frame as HTMLIFrameElement).contentWindow!.postMessage('collect', '*'));
  await expect(page.locator('strong')).toHaveText('Finish · Count 5');
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(page.getByRole('heading')).toHaveText('Finish complete');
  await expect(page.locator('output')).toHaveText('explicit-end · 5');
  await button(page, 'Restart game').click();
  await expect(page.locator('strong')).toHaveText('Finish · Count 0');
  await expect(page.locator('iframe')).toHaveCount(1);
  await expect(page.getByRole('heading')).toHaveCount(0);
  await expect(page.locator('output')).toBeEmpty();
});

test('a visually authored final 3D world finishes on the actual pickup and restarts', async ({ page, context, isMobile }) => {
  await openMixed(page, isMobile);
  await stage(page, 3).getByText('Remove stage').click();
  await expect(button(page, 'Play mixed game')).toBeDisabled();
  await stage(page, 2).getByLabel('Exit').selectOption('end');
  await stage(page, 1).getByText('Remove stage').click();
  await button(page, 'Add pickup rule').click();
  await button(page, 'Play mixed game').click();
  const game = page.frameLocator('[title="Mixed game"]');
  const world = game.frameLocator('main > iframe');
  const score = world.getByText('Score 0 / 5', { exact: true });
  await expect(score).toBeVisible();
  const cdp = isMobile ? await context.newCDPSession(page) : null;
  if (cdp) {
    const up = game.getByRole('button', { name: 'Move up' });
    await up.click({ trial: true });
    const rect = (await up.boundingBox())!;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }],
    });
  } else {
    await world.getByLabel('3D game viewport').click();
    await page.keyboard.down('ArrowUp');
  }
  try {
    await expect(game.getByRole('heading')).toHaveText('Pad Run 3D complete');
    await expect(game.getByRole('status')).toHaveText('Pad Run 3D · Score 1 · HP 2');
    await expect(game.locator('iframe')).toHaveCount(0);
  } finally {
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    else await page.keyboard.up('ArrowUp');
    await cdp?.detach();
  }
  await game.getByRole('button', { name: 'Restart game' }).click();
  await expect(score).toBeVisible();
  await expect(game.getByRole('status')).toHaveText('Pad Run 3D · Score 0 · HP 3');
});
