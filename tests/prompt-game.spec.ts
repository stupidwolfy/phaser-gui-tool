import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { parseBlueprint } from '../src/promptGame/blueprint';
import { EditorPage } from './helpers/editor';

const profile = {
  title: 'Nebula Run', collectible: 'Star', hazard: 'Comet', palette: 'space',
  pickups: 2, points: 7, health: 3, speed: 'fast',
};

test('prompt blueprints accept only bounded game data', () => {
  expect(parseBlueprint(JSON.stringify(profile))).toEqual(profile);
  for (const value of [
    { ...profile, title: '<script>alert(1)</script>' },
    { ...profile, title: 'A'.repeat(25) },
    { ...profile, hazard: '' },
    { ...profile, pickups: 4 },
    { ...profile, points: '7' },
    { ...profile, points: 1.5 },
    { ...profile, health: 0 },
    { ...profile, palette: 'javascript:alert(1)' },
    { ...profile, code: 'alert(1)' },
    { ...profile, ['__proto__']: {} },
    [profile], null,
  ]) expect(() => parseBlueprint(JSON.stringify(value))).toThrow();
  expect(() => parseBlueprint('{')).toThrow(/complete JSON/);
  expect(() => parseBlueprint(' '.repeat(2049))).toThrow(/limit/);
});

async function openGenerator(editor: EditorPage, page: Page, mobile: boolean) {
  await editor.openPanel('file');
  await editor.panel('file').getByRole('button', { name: mobile ? 'New project' : 'New', exact: true }).click();
  await page.getByRole('button', { name: 'Generate 2D game from prompt', exact: true }).click();
  return page.getByRole('dialog', { name: 'Generate a 2D game from a prompt' });
}

test('prompt review, cancellation and errors keep the editor intact and the applied game plays offline', async ({ page, context, isMobile }, info) => {
  test.slow();
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: {} });
    const hud: Record<string, number> = {};
    Object.assign(window, { hud });
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, width?) {
      const match = /^(Score|HP)\s+(-?\d+)$/.exec(text);
      if (match) hud[match[1]] = Number(match[2]);
      if (width === undefined) draw.call(this, text, x, y);
      else draw.call(this, text, x, y, width);
    };
  });
  let workerLoads = 0;
  // Serve deterministic responses at the worker boundary. This does not run a model.
  await page.route(/\/assets\/prompt-game\.worker-[^/]+\.js$/, route => {
    workerLoads++;
    return route.fulfill({ contentType: 'text/javascript', body: `
      self.onmessage = ({data}) => {
        if (data === 'Wait') self.postMessage({kind:'progress',progress:0.25,text:'Fixture loading'});
        else if (data === 'Fail') self.postMessage({kind:'error',message:'Fixture model could not load.'});
        else self.postMessage({kind:'result',output:data === 'Invalid' ? '{"script":"alert(1)"}' : JSON.stringify(${JSON.stringify(profile)})});
      };
    ` });
  });
  const editor = await EditorPage.open(page, isMobile);
  await editor.addObject('Rectangle');
  await editor.setField('Name', 'Keep me until Apply');
  await editor.closePanels();
  const draft = () => page.evaluate(() => localStorage.getItem('phaser-gui-tool:draft:v1'));
  await expect.poll(draft).toContain('Keep me until Apply');
  const before = await draft();
  const dialog = await openGenerator(editor, page, isMobile);
  const prompt = dialog.getByLabel('Game prompt');
  await expect(dialog.getByText(/291 MB/)).toBeVisible();
  expect(workerLoads).toBe(0);
  await prompt.fill('Wait');
  await dialog.getByRole('button', { name: 'Download model and generate' }).click();
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('value', '0.25');
  await dialog.getByRole('button', { name: 'Cancel generation' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Generation canceled.');
  const generate = dialog.getByRole('button', { name: 'Generate locally' });
  await prompt.fill('Fail');
  await generate.click();
  await expect(dialog.getByRole('alert')).toHaveText('Fixture model could not load.');
  expect(workerLoads).toBe(2);
  await prompt.fill('Invalid');
  await generate.click();
  await expect(dialog.getByRole('alert')).toContainText('unsupported blueprint');
  expect(await draft()).toBe(before);
  await dialog.getByRole('button', { name: 'Try space example' }).click();
  await generate.click();
  const preview = dialog.getByRole('region', { name: 'Blueprint preview' });
  await expect(preview).toContainText('Nebula Run');
  await expect(preview).toContainText('7 points each');
  const apply = dialog.getByRole('button', { name: 'Apply to new project' });
  page.once('dialog', confirmation => void confirmation.dismiss());
  await apply.click();
  await expect(preview).toBeVisible();
  expect(await draft()).toBe(before);
  page.once('dialog', confirmation => void confirmation.accept());
  await apply.click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(draft).toContain('Nebula Run');
  expect(await draft()).not.toContain('Keep me until Apply');
  await editor.reload();
  await expect(page.getByText(/Recovered browser draft/)).toBeVisible();
  await editor.selectInTree('Star 1');
  await editor.setField('Name', 'Edited star');
  await editor.closePanels();
  const saved = await editor.saveToFile();
  expect(saved.contents).toContain('Edited star');
  const archivePath = info.outputPath(saved.name);
  await writeFile(archivePath, saved.archive);
  await editor.newProject('Blank');
  await editor.openFile(archivePath);
  const reopened = JSON.parse((await editor.saveToFile()).contents);
  expect(reopened.name).toBe('Nebula Run');
  expect(reopened.scenes[0].children.some((node: { name: string }) => node.name === 'Edited star')).toBe(true);

  async function play(canvas: Locator) {
    const state = () => canvas.evaluate(el => {
      const row = (el as HTMLCanvasElement).getContext('2d')!.getImageData(0, 310, 960, 1).data;
      const player = [];
      for (let i = 0; i < row.length; i += 4) {
        if (row[i] === 255 && row[i + 1] === 224 && row[i + 2] === 145) player.push(i / 4);
      }
      return {
        x: Math.round((player[0] + player[player.length - 1]) / 2),
        ...(window as Window & { hud?: object }).hud,
      };
    });
    await expect.poll(state).toEqual({ x: 638, Score: 0, HP: 3 });
    await canvas.screenshot();
    const { x, y, width, height } = (await canvas.boundingBox())!;
    const host = canvas.page();
    const touch = isMobile ? await context.newCDPSession(host) : null;
    if (!touch) await canvas.click({ position: { x: width / 2, y: height / 2 } });
    async function move(key: string, pad: number, wall: number, Score: number, HP: number) {
      if (touch) await touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart', touchPoints: [{ x: x + width * pad / 960, y: y + height * 378 / 540 }],
      });
      else await host.keyboard.down(key);
      try { await expect.poll(state).toEqual({ x: wall, Score, HP }); }
      finally {
        if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        else await host.keyboard.up(key);
      }
    }
    await move('ArrowRight', 243, 888, 7, 4);
    await move('ArrowLeft', 81, 388, 2, 3);
    const restartAt = { x: 916, y: 43 };
    // Use the visible plate outside the caption and confirm the iframe's
    // browser hit target before dispatching a real mouse or touch press.
    await expect.poll(() => canvas.evaluate((el, point) => {
      const surface = el as HTMLCanvasElement;
      const rect = surface.getBoundingClientRect();
      const hit = document.elementFromPoint(
        rect.x + rect.width * point.x / surface.width, rect.y + rect.height * point.y / surface.height,
      );
      const pixel = surface.getContext('2d')!.getImageData(point.x, point.y, 1, 1).data;
      return { hit: hit === surface, pixel: [...pixel] };
    }, restartAt)).toEqual({ hit: true, pixel: [54, 86, 116, 255] });
    const restartBox = (await canvas.boundingBox())!;
    const restart = { x: restartBox.x + restartBox.width * restartAt.x / 960, y: restartBox.y + restartBox.height * restartAt.y / 540 };
    if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [restart] });
    else {
      await host.mouse.move(restart.x, restart.y);
      await host.mouse.down();
    }
    try { await expect.poll(state).toEqual({ x: 638, Score: 0, HP: 3 }); }
    finally {
      if (touch) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await touch.detach();
      } else await host.mouse.up();
    }
  }
  await editor.play();
  await play(page.frameLocator('.play__frame').locator('canvas'));
  await editor.stopPlay();
  await editor.openPanel('file');
  const download = page.waitForEvent('download');
  await editor.panel('file').getByRole('button', {
    name: isMobile ? 'Offline game (.html)' : 'Export offline HTML game', exact: true,
  }).click();
  const file = info.outputPath('nebula.html');
  await (await download).saveAs(file);
  const exported = await readFile(file, 'utf8');
  expect(exported).toContain('input: { touch: true }');
  expect(exported).not.toContain('prompt-game.worker');
  expect(exported).not.toContain('Qwen2.5');
  const offline = await context.newPage();
  const network: string[] = [];
  offline.on('request', request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
  await context.setOffline(true);
  await offline.goto(pathToFileURL(file).href);
  await play(offline.locator('canvas'));
  expect(network).toEqual([]);
});

test('unsupported WebGPU reports an error before starting the model worker', async ({ page, isMobile }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined }));
  let workerLoads = 0;
  page.on('request', request => { if (request.url().includes('prompt-game.worker-')) workerLoads++; });
  const editor = await EditorPage.open(page, isMobile);
  const dialog = await openGenerator(editor, page, isMobile);
  await dialog.getByRole('button', { name: 'Try forest example' }).click();
  await dialog.getByRole('button', { name: 'Download model and generate' }).click();
  await expect(dialog.getByRole('alert')).toContainText('WebGPU is unavailable');
  expect(workerLoads).toBe(0);
});
