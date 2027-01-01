import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { templateScene } from '../src/core/padRun';
import { blueprintSchema, parseBlueprint, suggestRunGenre } from '../src/promptGame/blueprint';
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
    { ...profile, genre: 'racing' },
    { ...profile, genre: null },
    { ...profile, genre: 'platformer', jump: 900 },
    { ...profile, ['__proto__']: {} },
    ...['maze', null, ['arena'], { x: 638, y: 310 }, '__proto__'].map(layout => ({ ...profile, layout })),
    { ...profile, layout: 'arena', walls: [] },
    [profile], null,
  ]) expect(() => parseBlueprint(JSON.stringify(value))).toThrow();
  expect(() => parseBlueprint('{')).toThrow(/complete JSON/);
  expect(() => parseBlueprint(' '.repeat(2049))).toThrow(/limit/);
});

test('platformer blueprints select Step Up controls and a bounded pickup goal', () => {
  expect(suggestRunGenre('Make a platformer where I jump for gems.')).toBe('platformer');
  expect(suggestRunGenre('Can I collect stars in a side-view game?')).toBe('platformer');
  expect(suggestRunGenre('A top-down game with jumping frogs.')).toBe('topDown');
  expect(suggestRunGenre('Make Reef Run with a pillars layout.')).toBe('topDown');
  for (const pickups of [1, 2, 3]) {
    const data = parseBlueprint(JSON.stringify({ ...profile, pickups }));
    const { scene, variables } = templateScene('platformer', data);
    expect(scene.physics).toMatchObject({ engine: 'arcade', gravityY: 920 });
    expect(scene.children.find(node => node.name === 'Player')?.controls)
      .toMatchObject({ mode: 'platformer', jump: 430, speed: 300, touch: true });
    expect(scene.children.filter(node => /^Star \d$/.test(node.name))).toHaveLength(pickups);
    expect(scene.rules?.find(rule => rule.name === 'All boosts collected')?.conditions)
      .toEqual([{ variableId: variables[2].id, op: 'eq', value: pickups }]);
  }
});

test('every allowed layout has separate bodies and safe paths to every pickup', () => {
  const schema = JSON.parse(blueprintSchema);
  expect(schema.required).toContain('layout');
  expect(schema.properties.layout.enum).toEqual(['arena', 'lanes', 'pillars']);
  for (const layout of schema.properties.layout.enum) {
    for (const pickups of [1, 2, 3]) {
      const data = parseBlueprint(JSON.stringify({ ...profile, layout, pickups }));
      const { scene } = templateScene('topDown', data);
      const bodies = scene.children.flatMap(node => {
        if (!node.physics || (node.type !== 'rectangle' && node.type !== 'ellipse')) return [];
        const { x, y } = node.transform;
        const { width, height } = node.props;
        return [{ x, y, name: node.name, w: width / 2, h: height / 2 }];
      });
      for (const [index, a] of bodies.entries()) {
        expect(a.x >= a.w && a.x + a.w <= 960 && a.y >= a.h && a.y + a.h <= 540).toBe(true);
        for (const b of bodies.slice(index + 1))
          expect(Math.abs(a.x - b.x) >= a.w + b.w || Math.abs(a.y - b.y) >= a.h + b.h,
            layout + ' ' + a.name + ' vs ' + b.name).toBe(true);
      }
      const player = bodies.find(body => body.name === 'Player')!;
      const targets = bodies.filter(body => body.name.startsWith('Star '));
      expect(targets).toHaveLength(pickups);
      // Flood fill with a conservative box around the circle. Treat hazards as solid.
      const obstacles = bodies.filter(body => body !== player && !targets.includes(body));
      const queue = [[player.x, player.y]];
      const seen = new Set<number>();
      for (const [x, y] of queue) {
        const key = y * 960 + x;
        if (seen.has(key) || x < player.w || x > 960 - player.w || y < player.h || y > 540 - player.h) continue;
        if (obstacles.some(b => Math.abs(x - b.x) <= player.w + b.w && Math.abs(y - b.y) <= player.h + b.h)) continue;
        seen.add(key);
        queue.push([x + 8, y], [x - 8, y], [x, y + 8], [x, y - 8]);
      }
      for (const target of targets)
        expect(queue.some(([x, y]) => seen.has(y * 960 + x) &&
          Math.abs(x - target.x) <= 4 && Math.abs(y - target.y) <= 4), layout + ' ' + target.name).toBe(true);
    }
  }
});

async function openGenerator(editor: EditorPage, page: Page, mobile: boolean) {
  await editor.openPanel('file');
  await editor.panel('file').getByRole('button', { name: mobile ? 'New project' : 'New', exact: true }).click();
  await page.getByRole('button', { name: 'Generate 2D game from prompt', exact: true }).click();
  return page.getByRole('dialog', { name: 'Generate a 2D game from a prompt' });
}

for (const [layout, label, wallName, starX, genre] of [
  [undefined, 'Arena', 'West wall', 788],
  ['lanes', 'Lanes', 'Upper divider', 756],
  ['pillars', 'Pillars', 'Northwest pillar', 864],
  ['arena', 'Steps', 'Lower step', 220, 'platformer'],
] as const) test(label + ' prompt review, cancellation and errors keep the editor intact and the applied game plays offline', async ({ page, context, isMobile }, info) => {
  test.slow();
  const side = genre === 'platformer';
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: {} });
    const hud: Record<string, number> = {};
    const painted = new Set<string>();
    Object.assign(window, { hud, painted });
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, width?) {
      const match = /^(Score|HP)\s+(-?\d+)$/.exec(text);
      if (match) {
        hud[match[1]] = Number(match[2]);
        painted.add(`${hud.Score}:${hud.HP}`);
      }
      if (text === 'All items found!') painted.add(text);
      if (width === undefined) draw.call(this, text, x, y);
      else draw.call(this, text, x, y, width);
    };
  });
  let workerLoads = 0;
  // Serve deterministic responses at the worker boundary. This does not run a model.
  await page.route(/\/assets\/prompt-game\.worker-[^/]+\.js$/, route => {
    workerLoads++;
    return route.fulfill({ contentType: 'text/javascript', body: `
      self.onmessage = ({data: {prompt: data, genre}}) => {
        if (data === 'Wait') self.postMessage({kind:'progress',progress:0.25,text:'Fixture loading'});
        else if (data === 'Fail') self.postMessage({kind:'error',message:'Fixture model could not load.'});
        else if (data === 'Bad layout') self.postMessage({kind:'result',output:JSON.stringify(${JSON.stringify({ ...profile, layout: 'unsafe' })})});
        else if (genre !== ${JSON.stringify(side ? 'platformer' : 'topDown')}) self.postMessage({kind:'error',message:'Unexpected generation genre.'});
        else self.postMessage({kind:'result',output:data.startsWith('Invalid') ? '{"script":"alert(1)"}' : JSON.stringify(${JSON.stringify({ ...profile, layout })})});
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
  await prompt.fill(side ? 'Invalid platformer' : 'Invalid');
  await generate.click();
  await expect(dialog.getByRole('alert')).toContainText('unsupported blueprint');
  expect(await draft()).toBe(before);
  await prompt.fill('Bad layout');
  await generate.click();
  await expect(dialog.getByRole('alert')).toContainText('Unsupported layout');
  await expect(dialog.getByText('Apply to new project')).toHaveCount(0);
  expect(await draft()).toBe(before);
  await dialog.getByRole('button', { name: side ? 'Try platformer example' : 'Try space example' }).click();
  if (layout && !side) await prompt.fill('Make Nebula Run with layout ' + layout);
  await generate.click();
  const preview = dialog.getByRole('region', { name: 'Blueprint preview' });
  await expect(preview).toContainText(label + ' —');
  await expect(preview).toContainText('Nebula Run');
  await expect(preview).toContainText('7 points each');
  if (side) {
    const genreSelect = dialog.getByLabel('Game genre');
    await expect(genreSelect).toHaveValue('platformer');
    await genreSelect.selectOption('topDown');
    await expect(preview).toContainText('Arena —');
    await expect(preview).toContainText('7 points each');
    await genreSelect.selectOption('platformer');
    await expect(preview).toContainText('Steps —');
  }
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
  await editor.undo();
  await editor.selectInTree('Star 1');
  await editor.closePanels();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  const saved = await editor.saveToFile();
  expect(saved.contents).toContain('Edited star');
  const archivePath = info.outputPath(saved.name);
  await writeFile(archivePath, saved.archive);
  await editor.newProject('Blank');
  await editor.openFile(archivePath);
  const reopened = JSON.parse((await editor.saveToFile()).contents);
  expect(reopened.name).toBe('Nebula Run');
  expect(reopened.scenes[0].children.some((node: { name: string }) => node.name === 'Edited star')).toBe(true);

  const star = reopened.scenes[0].children.find((node: { name: string }) => node.name === 'Edited star');
  expect(star.transform.x).toBe(starX);
  expect(reopened.scenes[0].children).toContainEqual(expect.objectContaining({ name: wallName, type: 'rectangle' }));

  async function play(canvas: Locator) {
    const state = (y = 310) => canvas.evaluate((el, y) => {
      const row = (el as HTMLCanvasElement).getContext('2d')!.getImageData(0, y, 960, 1).data;
      const player = [];
      for (let i = 0; i < row.length; i += 4) {
        if (row[i] === 255 && row[i + 1] === 224 && row[i + 2] === 145) player.push(i / 4);
      }
      return {
        x: Math.round((player[0] + player[player.length - 1]) / 2),
        ...(window as Window & { hud?: object }).hud,
      };
    }, y);
    const start = { x: side ? 100 : 638, Score: 0, HP: 3 };
    await expect.poll(() => state()).toEqual(start);
    await canvas.screenshot();
    const { x, y, width, height } = (await canvas.boundingBox())!;
    const host = canvas.page();
    const touch = isMobile ? await context.newCDPSession(host) : null;
    if (!touch) await canvas.click({ position: { x: width / 2, y: height / 2 } });
    async function move(key: string, pad: number, wall: number, Score: number, HP: number, row = 310) {
      if (touch) await touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart', touchPoints: [{ x: x + width * pad / 960, y: y + height * 378 / 540 }],
      });
      else await host.keyboard.down(key);
      try { await expect.poll(() => state(row)).toEqual({ x: wall, Score, HP }); }
      finally {
        if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        else await host.keyboard.up(key);
      }
    }
    if (side) {
      await move('ArrowRight', 243, 446, 2, 3);
      const painted = () => canvas.evaluate(() => [...((window as Window & { painted?: Set<string> }).painted ?? [])]);
      expect(await painted()).toContain('7:4');
      await move('ArrowUp', 879, 446, 2, 3, 220);
      await expect.poll(() => state()).toEqual({ x: 446, Score: 2, HP: 3 });
      if (touch) await touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [243, 879].map((pad, id) => ({ x: x + width * pad / 960, y: y + height * 378 / 540, id })),
      });
      else {
        await host.keyboard.down('ArrowRight');
        await host.keyboard.down('ArrowUp');
      }
      try {
        await expect.poll(painted).toEqual(expect.arrayContaining(['9:4', 'All items found!']));
      } finally {
        if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        else {
          await host.keyboard.up('ArrowUp');
          await host.keyboard.up('ArrowRight');
        }
      }
    } else {
      await move('ArrowRight', 243, layout ? 936 : 888, 7, 4);
      await move('ArrowLeft', 81, layout ? 340 : 388, 2, 3);
    }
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
    try { await expect.poll(() => state()).toEqual(start); }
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
