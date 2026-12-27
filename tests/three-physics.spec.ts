import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { EditorPage } from './helpers/editor';
import { padRun3D, parseProject3D } from '../src/three/model';

const bar = (page: Page) => page.locator('.three-editor');
const button = (page: Page, name: string) => bar(page).getByRole('button', { name, exact: true });

async function colorCenter(page: Page, bytes: string, color: 'pink' | 'orange') {
  return page.evaluate(async ({ bytes, color }) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: 'image/png' }));
    const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, image.width, image.height);
    let x = 0, y = 0, count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = data.subarray(i, i + 3);
      if (r < 100 || r < g * 1.45 || (color === 'pink' ? b < g * 1.28 : g < b * 1.45)) continue;
      x += (i / 4) % image.width;
      y += Math.floor(i / 4 / image.width);
      count += 1;
    }
    image.close();
    return { x: count ? x / count : -1, y: count ? y / count : -1, count };
  }, { bytes, color });
}

async function center(page: Page, canvas: Locator, color: 'pink' | 'orange') {
  return colorCenter(page, (await canvas.screenshot()).toString('base64'), color);
}

type RestartButton = HTMLButtonElement & { resetFrame?: string };

async function restartFrame(page: Page) {
  const restart = page.getByRole('button', { name: 'Restart', exact: true });
  await restart.evaluate((button: RestartButton) => {
    const canvas = button.closest('.three-game-hud')?.parentElement?.querySelector('canvas');
    if (!canvas) throw new Error('Missing game canvas for Restart');
    // The game already registered its listener. Read the pose it rendered in
    // the same click, before the next physics step or WebGL buffer clear.
    button.addEventListener('click', () => {
      button.resetFrame = canvas.toDataURL('image/png');
    }, { once: true });
  });
  await restart.click();
  const frame = await restart.evaluate((button: RestartButton) => {
    const captured = button.resetFrame;
    delete button.resetFrame;
    return captured;
  });
  expect(frame).toMatch(/^data:image\/png;base64,/);
  return frame!.split(',')[1];
}

async function pushBox(page: Page, context: BrowserContext, canvas: Locator, mobile: boolean) {
  const orange = await center(page, canvas, 'orange');
  expect(orange.count).toBeGreaterThan(20);
  const push = () => expect.poll(async () => (await center(page, canvas, 'orange')).x).toBeGreaterThan(orange.x + 18);
  if (mobile) {
    const control = page.getByRole('button', { name: 'Move right', exact: true });
    const { x, y, width, height } = (await control.boundingBox())!;
    const cdp = await context.newCDPSession(page);
    try {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart', touchPoints: [{ x: x + width / 2, y: y + height / 2 }],
      });
      await push();
    } finally {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    }
  } else {
    await page.keyboard.down('ArrowRight');
    try {
      await push();
    } finally {
      await page.keyboard.up('ArrowRight');
    }
  }
  return orange.x;
}

test('legacy 3D projects keep Pad Run physics and invalid body settings fail validation', () => {
  const project = padRun3D();
  const { assets: _assets, ...v1 } = project;
  expect(parseProject3D(JSON.stringify({ ...v1, version: 1 }))).toEqual(project);
  expect(parseProject3D(JSON.stringify(project))).toEqual(project);
  const invalid = { ...project, nodes: [{ ...project.nodes[0], body: { type: 'dynamic', density: -1, friction: 0, restitution: 0 } }] };
  expect(() => parseProject3D(JSON.stringify(invalid))).toThrow('invalid rigid body');
});

test('Rapier floor, falling and pushing, restart, authored pose and offline export', async ({ page, context, isMobile }, info) => {
  test.slow();
  const editor = await EditorPage.open(page, isMobile);
  await editor.newProject('3D · Pad Run (Three.js)');
  page.once('dialog', (prompt) => void prompt.accept());
  await button(page, 'New physics demo').click();
  await expect(bar(page).getByRole('checkbox', { name: 'Enable 3D physics' })).toBeChecked();
  const falling = bar(page).getByRole('button', { name: 'Falling box Cube', exact: true });
  await falling.click();
  if (isMobile) await button(page, 'Inspector').click();
  const inspector = bar(page).getByRole('region', { name: 'Inspector' });
  await expect(inspector.getByRole('combobox', { name: 'Rigid body' })).toHaveValue('dynamic');
  const density = inspector.getByRole('spinbutton', { name: 'Density' });
  await density.fill('2');
  await density.press('Enter');
  await button(page, 'Undo').click();
  await expect(density).toHaveValue('1');
  await button(page, 'Redo').click();
  await expect(density).toHaveValue('2');

  async function save() {
    const pending = page.waitForEvent('download');
    await button(page, 'Save project').click();
    return readFile((await (await pending).path())!);
  }
  const authored = await save();
  expect(parseProject3D(authored.toString()).nodes.find(({ id }) => id === 'fall-box')?.body?.density).toBe(2);
  await expect(bar(page).locator('.draft-status')).toContainText('Browser draft saved');
  await button(page, 'Play').click();
  const canvas = page.getByLabel('3D game viewport');
  await expect(canvas).toBeVisible();
  const settle = async (targetPage: Page, targetCanvas: Locator, expectedY?: number) => {
    let previous = -100;
    await expect.poll(async () => {
      const { y, count } = await center(targetPage, targetCanvas, 'pink');
      const stable = count > 20 && Math.abs(y - previous) < 0.5 &&
        (expectedY === undefined || Math.abs(y - expectedY) < 2);
      previous = y;
      return stable;
    }, { intervals: [300, 220, 240] }).toBe(true);
    return previous;
  };
  async function verifyRestart(target: Page, targetCanvas: Locator) {
    const landed = await settle(target, targetCanvas);
    const orangeX = await pushBox(target, context, targetCanvas, isMobile);
    const reset = await colorCenter(target, await restartFrame(target), 'pink');
    expect(reset.count).toBeGreaterThan(20);
    expect(reset.y).toBeLessThan(landed - 9);
    await settle(target, targetCanvas, landed);
    // A visual-only reset would let the old physics body put the box back at
    // its pushed position as soon as simulation resumed.
    expect(Math.abs((await center(target, targetCanvas, 'orange')).x - orangeX)).toBeLessThan(2);
  }
  await verifyRestart(page, canvas);
  await button(page, 'Stop').click();
  expect(JSON.parse((await save()).toString())).toEqual(JSON.parse(authored.toString()));

  const picker = page.waitForEvent('filechooser');
  page.once('dialog', (prompt) => void prompt.accept());
  await button(page, 'Open project').click();
  await (await picker).setFiles({ name: 'Physics Lab.scene3d.json', mimeType: 'application/json', buffer: authored });
  await expect(bar(page).locator('.three-status')).toContainText('Opened Physics Lab');
  expect(parseProject3D((await save()).toString())).toEqual(parseProject3D(authored.toString()));

  await context.setOffline(true);
  const pending = page.waitForEvent('download');
  await button(page, 'Export offline HTML').click();
  const path = info.outputPath('physics.offline.html');
  await (await pending).saveAs(path);
  const game = await context.newPage();
  const remote: string[] = [];
  game.on('request', (request) => { if (/^https?:/.test(request.url())) remote.push(request.url()); });
  await game.goto(pathToFileURL(path).href);
  const exported = game.getByLabel('3D game viewport');
  await expect(exported).toBeVisible();
  await verifyRestart(game, exported);
  expect(remote).toEqual([]);
});
