import { readFile, writeFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { pathToFileURL } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { runActorBox, templateScene } from '../src/core/padRun';
import { asksForRules, baseBlueprintSchema, blueprintIssue, blueprintSchema, parseBlueprint, suggestRunGenre } from '../src/promptGame/blueprint';
import { EditorPage } from './helpers/editor';
import { solidPng } from './helpers/png';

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
    { ...profile, hazardDamage: 9 },
    { ...profile, winScore: -1 },
    { ...profile, loseAtZero: 'false' },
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

test('blueprint review catches unreachable win and loss settings while keeping legacy defaults', () => {
  expect(asksForRules('Make a lanes game with coral to avoid and 4 starting HP.')).toBe(false);
  expect(asksForRules('Hazards cost two HP.')).toBe(true);
  expect(asksForRules('Win at 14 points.')).toBe(true);
  expect(asksForRules('Lose at 0 HP.')).toBe(true);
  expect(JSON.parse(baseBlueprintSchema).properties).not.toHaveProperty('winScore');
  expect(JSON.parse(blueprintSchema).properties).toHaveProperty('winScore');
  const data = parseBlueprint(JSON.stringify(profile));
  const correction = parseBlueprint(JSON.stringify({ ...data, collectible: 'Pearl 1, Pearl 2' }), { allowCorrections: true });
  expect(blueprintIssue(correction, 'topDown')).toContain('Pickup name');
  expect(blueprintIssue(data, 'topDown')).toBe('');
  expect(blueprintIssue({ ...data, winScore: 15 }, 'topDown')).toContain('at most 14');
  expect(blueprintIssue({ ...data, loseAtZero: true, hazardDamage: 1 }, 'topDown')).toContain('two hazards');
  expect(blueprintIssue({ ...data, loseAtZero: true, hazardDamage: 3 }, 'platformer')).toContain('first pickup');
  expect(blueprintIssue({ ...data, winScore: 14, loseAtZero: true, hazardDamage: 4 }, 'platformer')).toBe('');
  const { scene } = templateScene('topDown', data);
  expect(scene.rules?.map(rule => rule.name)).not.toContain('Health depleted');
  expect(scene.rules?.map(rule => rule.name)).toContain('All boosts collected');
});

test('platformer blueprints select Step Up controls and a bounded pickup goal', () => {
  expect(runActorBox('platformer', 'player', true)).toEqual({ width: 48, height: 48 });
  expect(runActorBox('platformer', 'pickup', true)).toEqual({ width: 54, height: 54 });
  expect(runActorBox('platformer', 'hazard', true)).toEqual({ width: 28, height: 54 });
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

for (const withArt of [false, true]) test(
  `corrected blueprint ${withArt ? 'with role images ' : ''}ends the game on win or loss and restarts in Play and offline`,
  async ({ page, context, isMobile }, info) => {
  test.slow();
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: {} });
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      if (this.name !== 'slow-role.png') return read.call(this);
      return new Promise<void>(resolve => Object.assign(window, { finishSlowPng: resolve }))
        .then(() => read.call(this));
    };
    const hud: Record<string, number | string> = {};
    Object.assign(window, { hud });
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, width?) {
      const match = /^(Score|HP)\s+(-?\d+)$/.exec(text);
      if (match) hud[match[1]] = Number(match[2]);
      if (/^(Score 7 to win|You win!|Game over · 0 HP)$/.test(text)) hud.goal = text;
      if (width === undefined) draw.call(this, text, x, y);
      else draw.call(this, text, x, y, width);
    };
  });
  await page.route(/\/assets\/prompt-game\.worker-[^/]+\.js$/, route => route.fulfill({
    contentType: 'text/javascript', body: `self.onmessage = ({data}) => {
      if (Object.keys(data).sort().join() !== 'genre,prompt') throw new Error('Unexpected model input');
      self.postMessage({kind: 'result', output: JSON.stringify(${JSON.stringify({
        ...profile, collectible: 'Pearl 1, Pearl 2', layout: 'arena', health: 1, hazardDamage: 2, winScore: 50, loseAtZero: true,
      })})});
    };`,
  }));
  const editor = await EditorPage.open(page, isMobile);
  await editor.addObject('Rectangle');
  await editor.setField('Name', 'Keep until Apply');
  await editor.closePanels();
  const draft = () => page.evaluate(() => localStorage.getItem('phaser-gui-tool:draft:v1'));
  await expect.poll(draft).toContain('Keep until Apply');
  const original = await draft();
  const dialog = await openGenerator(editor, page, isMobile);
  const prompt = dialog.getByLabel('Game prompt');
  await prompt.fill('A timed test of the score goal');
  await dialog.getByRole('button', { name: 'Download model and generate' }).click();
  const preview = dialog.getByRole('region', { name: 'Blueprint preview' });
  const apply = dialog.getByRole('button', { name: 'Apply to new project' });
  await expect(preview.getByRole('alert')).toContainText('Pickup name');
  await expect(apply).toBeDisabled();
  const title = preview.getByLabel('Game title');
  const target = preview.getByLabel(/Winning score/);
  const imageFile = (name: string, width: number, height: number, color: string) =>
    ({ name, mimeType: 'image/png', buffer: solidPng(width, height, color) });
  const artwork = dialog.locator('details', { hasText: 'Optional sprite images' });
  async function choose(role: string, file: ReturnType<typeof imageFile>) {
    const input = artwork.getByLabel(`${role} PNG`, { exact: true });
    await input.setInputFiles(file);
    await expect(artwork.getByAltText(`${role} sprite preview`)).toBeVisible();
    await expect(artwork.getByText(file.name, { exact: false })).toBeVisible();
  }
  if (withArt) {
    await artwork.getByText('Optional sprite images', { exact: true }).click();
    await choose('Player', imageFile('runner.png', 18, 6, '#d5206a'));
  }
  await preview.getByLabel('Pickup name').fill('Pearl');
  await expect(preview.getByRole('alert')).toContainText('at most 14');
  await title.fill('Manual title');
  await prompt.fill('A revised prompt');
  await expect(title).toHaveValue('Manual title');
  await dialog.getByRole('button', { name: 'Regenerate blueprint' }).click();
  await expect(title).toHaveValue('Nebula Run');
  await expect(target).toHaveValue('50');
  if (withArt) {
    await artwork.getByText('Optional sprite images', { exact: true }).click();
    await expect(artwork.getByText('runner.png', { exact: false })).toBeVisible();
    await artwork.getByLabel('Player PNG', { exact: true }).setInputFiles({
      name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.from('not a PNG'),
    });
    await expect(artwork.getByRole('alert')).toContainText('complete PNG');
    await expect(artwork.getByText('runner.png', { exact: false })).toBeVisible();
    await choose('Pickup', imageFile('discard.png', 9, 21, '#8253d1'));
    await artwork.getByRole('button', { name: 'Clear pickup image' }).click();
    await expect(artwork.getByAltText('Pickup sprite preview')).toHaveCount(0);
    await choose('Pickup', imageFile('pearl.png', 8, 24, '#18fe5a'));
    await choose('Hazard', imageFile('coral.png', 25, 5, '#fa230b'));
  }
  await title.fill('Edited Reef');
  await preview.getByLabel('Pickup name').fill('Pearl');
  await preview.getByLabel('Layout').selectOption('lanes');
  await target.fill('7');
  await expect(preview).toContainText('Win at 7 points. Lose at zero HP.');
  await expect(preview).toContainText('Hazards cost 2 HP');
  if (withArt) {
    await artwork.getByLabel('Player PNG', { exact: true }).setInputFiles(imageFile('slow-role.png', 19, 11, '#333333'));
    await expect(artwork.getByRole('status')).toHaveText('Reading player PNG…');
    await expect(apply).toBeDisabled();
    await artwork.getByRole('button', { name: 'Clear player image' }).click();
    await expect(artwork.getByAltText('Player sprite preview')).toHaveCount(0);
    await choose('Player', imageFile('runner.png', 18, 6, '#d5206a'));
    await page.evaluate(() => (window as Window & { finishSlowPng?: () => void }).finishSlowPng?.());
  }
  await expect(apply).toBeEnabled();
  const dismissed = page.waitForEvent('dialog').then(confirmation => confirmation.dismiss());
  await apply.click();
  await dismissed;
  await expect(apply).toBeEnabled();
  await expect(preview.getByLabel('Game title')).toHaveValue('Edited Reef');
  expect(await draft()).toBe(original);
  const accepted = page.waitForEvent('dialog').then(confirmation => confirmation.accept());
  await apply.click();
  await accepted;
  await expect(dialog).toHaveCount(0);

  await editor.selectInTree('Pearl 1');
  await editor.setField('Name', 'Gold Pearl');
  await editor.closePanels();
  await editor.undo();
  await editor.selectInTree('Pearl 1');
  await editor.closePanels();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  const saved = await editor.saveToFile();
  expect(saved.contents).toContain('Gold Pearl');
  const archive = info.outputPath(saved.name);
  await writeFile(archive, saved.archive);
  await editor.newProject('Blank');
  await editor.openFile(archive);
  const reopenedFile = await editor.saveToFile();
  const reopened = JSON.parse(reopenedFile.contents);
  expect(reopened.name).toBe('Edited Reef');
  expect(reopened.scenes[0].rules.map((rule: { name: string }) => rule.name))
    .toEqual(expect.arrayContaining(['Winning score reached', 'Pickups exhausted', 'Health depleted', 'Restart run']));
  const savedEntries = unzipSync(saved.archive);
  const reopenedEntries = unzipSync(reopenedFile.archive);
  const manifest = JSON.parse(strFromU8(savedEntries['project.json']));
  const imageBytes: string[] = [];
  if (withArt) {
    expect(manifest.assets.map(({ name, width, height }: { name: string; width: number; height: number }) =>
      [name, width, height])).toEqual([
      ['runner.png', 48, 48], ['pearl.png', 76, 76], ['coral.png', 76, 76],
    ]);
    const nodes = reopened.scenes[0].children;
    for (const [index, names] of [['Player'], ['Gold Pearl', 'Pearl 2'], ['Comet 1', 'Comet 2']].entries()) {
      const asset = manifest.assets[index];
      expect(reopenedEntries[asset.path]).toEqual(savedEntries[asset.path]);
      imageBytes.push(Buffer.from(savedEntries[asset.path]).toString('base64'));
      for (const name of names) expect(nodes.find((node: { name: string }) => node.name === name)).toMatchObject({
        type: 'sprite', props: { assetId: asset.id },
      });
    }
  } else expect(manifest.assets).toEqual([]);

  async function play(canvas: Locator) {
    const state = () => canvas.evaluate((el, withArt) => {
      const data = (el as HTMLCanvasElement).getContext('2d')!.getImageData(0, 310, 960, 1).data;
      const has = ([r, g, b]: number[]) =>
        data.some((value, index) => index % 4 === 0 && value === r && data[index + 1] === g && data[index + 2] === b);
      return {
        player: has(withArt ? [213, 32, 106] : [255, 224, 145]),
        ...(withArt ? { pickup: has([24, 254, 90]), hazard: has([250, 35, 11]) } : {}),
        ...(window as Window & { hud?: object }).hud,
      };
    }, withArt);
    const artState = (pickup: boolean, hazard: boolean) => withArt ? { pickup, hazard } : {};
    const start = { player: true, Score: 0, HP: 1, goal: 'Score 7 to win', ...artState(true, true) };
    const won = { player: false, Score: 7, HP: 2, goal: 'You win!', ...artState(false, true) };
    const lost = { player: false, Score: -5, HP: 0, goal: 'Game over · 0 HP', ...artState(true, false) };
    await expect.poll(state).toEqual(start);
    await canvas.screenshot();
    const host = canvas.page();
    const touch = isMobile ? await context.newCDPSession(host) : null;
    if (!touch) {
      await canvas.click();
      // The canvas can render before Chromium has routed focus to its iframe.
      await expect.poll(() => canvas.evaluate(() => document.hasFocus())).toBe(true);
    }
    let touchId = 0;
    async function hold(x: number, y: number, key: string | null, check: () => Promise<void>) {
      let box = (await canvas.boundingBox())!;
      if (touch) {
        // A raw CDP event needs the current hit target in the embedded frame.
        await canvas.click({ trial: true, position: { x: box.width * x / 960, y: box.height * y / 540 } });
        box = (await canvas.boundingBox())!;
      }
      const point = { x: box.x + box.width * x / 960, y: box.y + box.height * y / 540 };
      if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point, id: ++touchId }] });
      else if (key) await host.keyboard.down(key);
      else {
        await host.mouse.move(point.x, point.y);
        await host.mouse.down();
      }
      try { await check(); }
      finally {
        if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        else if (key) await host.keyboard.up(key);
        else await host.mouse.up();
      }
    }
    const check = (expected: typeof start) => async () => { await expect.poll(state).toEqual(expected); };
    const stillEnded = (expected: typeof start) => async () => {
      await canvas.evaluate(() => new Promise<void>(done =>
        requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      expect(await state()).toEqual(expected);
    };
    try {
      await hold(243, 378, 'ArrowRight', check(won));
      await hold(81, 378, 'ArrowLeft', stillEnded(won));
      await hold(916, 43, null, check(start));
      await hold(81, 378, 'ArrowLeft', check(lost));
      await hold(243, 378, 'ArrowRight', stillEnded(lost));
      await hold(916, 43, null, check(start));
      await hold(243, 378, 'ArrowRight', check(won));
    } finally { await touch?.detach(); }
  }
  await editor.play();
  await play(page.frameLocator('.play__frame').locator('canvas'));
  await editor.stopPlay();
  await editor.openPanel('file');
  const download = page.waitForEvent('download');
  await editor.panel('file').getByRole('button', {
    name: isMobile ? 'Offline game (.html)' : 'Export offline HTML game', exact: true,
  }).click();
  const file = info.outputPath('reef.html');
  await (await download).saveAs(file);
  const html = await readFile(file, 'utf8');
  expect(html).not.toMatch(/prompt-game\.worker|Qwen2\.5/);
  for (const image of imageBytes) expect(html).toContain(image);
  const offline = await context.newPage();
  const requests: string[] = [];
  offline.on('request', request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  await context.setOffline(true);
  await offline.goto(pathToFileURL(file).href);
  await play(offline.locator('canvas'));
  expect(requests).toEqual([]);
});
