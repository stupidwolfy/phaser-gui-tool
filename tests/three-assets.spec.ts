import { expect, test, type Dialog, type Locator, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { PerspectiveCamera, Vector3 } from 'three';
import { MAX_MODEL_BYTES, type Project3D } from '../src/three/model';
import { EditorPage } from './helpers/editor';
import { modelCenter, modelColor, texturedGlb } from './helpers/glb';
import { findColor } from './helpers/pixels';

const three = (page: Page) => page.locator('.three-editor');
const status = (page: Page) => three(page).locator('.three-status');
const button = (page: Page, name: string) => three(page).getByRole('button', { name, exact: true });
const assets = (page: Page) => three(page).getByRole('list', { name: 'GLB assets' });
const draftKey = 'phaser-gui-tool:three:draft:v1';
const accept = (dialog: Dialog) => void dialog.accept();
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

async function choose(page: Page, label: string, name: string, buffer: Buffer) {
  const chooser = page.waitForEvent('filechooser');
  await button(page, label).click();
  await (await chooser).setFiles({ name, mimeType: label === 'Import GLB' ? 'model/gltf-binary' : 'application/json', buffer });
}

async function enter(page: Page, mobile: boolean) {
  const editor = await EditorPage.open(page, mobile);
  await editor.newProject('3D · Pad Run (Three.js)');
  await expect(page.getByLabel('3D scene viewport')).toBeVisible();
}

async function saveProject(page: Page) {
  const download = page.waitForEvent('download');
  await button(page, 'Save project').click();
  const file = await download;
  const raw = await readFile((await file.path())!);
  return { raw, project: JSON.parse(raw.toString()) as Project3D };
}

async function locateModel(page: Page, canvas: Locator) {
  const locate = async () => findColor(page, await canvas.screenshot(), modelColor, 8);
  await expect.poll(async () => (await locate()).count).toBeGreaterThan(40);
  return locate();
}

async function number(page: Page, name: string, value: string) {
  const field = three(page).getByRole('spinbutton', { name, exact: true });
  await field.fill(value);
  await field.press('Enter');
  await expect(field).toHaveValue(value);
}

test('textured GLB transforms, repeated instances, save and reopen, play and standalone offline export', async ({
  page, isMobile, context,
}, info) => {
  test.slow();
  await enter(page, isMobile);
  const external: string[] = [];
  context.on('request', (request) => {
    if (/^https?:/.test(request.url())) external.push(request.url());
  });
  await context.setOffline(true);
  await button(page, 'Assets').click();
  const source = texturedGlb();
  await choose(page, 'Import GLB', 'Painted tile.glb', source);
  await expect(status(page)).toContainText('Imported Painted tile');
  await expect(assets(page).getByRole('listitem')).toHaveCount(1);
  await choose(page, 'Import GLB', 'Same bytes.glb', source);
  await expect(status(page)).toContainText('already in the Asset Library');
  await expect(assets(page).getByRole('listitem')).toHaveCount(1);
  await button(page, 'Place Painted tile').click();

  const canvas = page.getByLabel('3D scene viewport');
  const model = await locateModel(page, canvas);
  const { width, height } = (await canvas.boundingBox())!;
  const fov = 2 * Math.atan(Math.tan(55 * Math.PI / 360) / Math.min(width / height, 1)) * 180 / Math.PI;
  const orbit = new PerspectiveCamera(fov, width / height, 0.05, 700);
  orbit.position.set(12, 12, 14);
  orbit.lookAt(0, 0, 0);
  orbit.updateMatrixWorld();
  const projected = new Vector3(...modelCenter).project(orbit);
  expect(Math.abs(model.x - (projected.x + 1) * width / 2)).toBeLessThan(8);
  expect(Math.abs(model.y - (1 - projected.y) * height / 2)).toBeLessThan(8);
  const scene = three(page).getByRole('list', { name: 'Scene objects' });
  const item = scene.getByRole('button', { name: 'Painted tile Model', exact: true });
  await scene.getByRole('button', { name: 'Runner player', exact: true }).click();
  await expect(item).toHaveAttribute('aria-pressed', 'false');
  if (isMobile) await canvas.tap({ position: { x: model.x, y: model.y } });
  else await canvas.click({ position: { x: model.x, y: model.y } });
  await expect(item).toHaveAttribute('aria-pressed', 'true');
  if (isMobile) await button(page, 'Inspector').click();
  await number(page, 'Position X', '2');
  await number(page, 'Rotation (degrees) Y', '20');
  await number(page, 'Scale X', '1.25');
  if (!isMobile) {
    await button(page, 'Scale').click();
    const red = await findColor(page, await canvas.screenshot(), '#ff0000', 10);
    expect(red.count).toBeGreaterThan(5);
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + red.x, box.y + red.y);
    await page.mouse.down();
    await page.mouse.move(box.x + red.x + 38, box.y + red.y + 12, { steps: 6 });
    await page.mouse.up();
    const scale = three(page).getByRole('spinbutton', { name: 'Scale X', exact: true });
    await expect(scale).not.toHaveValue('1.25');
    await button(page, 'Undo').click();
    await expect(scale).toHaveValue('1.25');
    await button(page, 'Orbit').click();
  }
  await button(page, 'Duplicate model').click();
  await number(page, 'Position X', '6');
  await button(page, 'Undo').click();
  await expect(three(page).getByRole('spinbutton', { name: 'Position X' })).toHaveValue('2.5');
  await button(page, 'Redo').click();
  await expect(three(page).getByRole('spinbutton', { name: 'Position X' })).toHaveValue('6');
  const twoModels = await locateModel(page, canvas);
  expect(twoModels.count).toBeGreaterThan(model.count * 1.3);
  await button(page, 'Assets').click();
  await expect(assets(page)).toContainText('2 instances');
  await expect(button(page, 'Remove Painted tile')).toBeDisabled();

  const saved = await saveProject(page);
  expect(saved.project.version).toBe(2);
  expect(saved.project.assets).toHaveLength(1);
  const [asset] = saved.project.assets;
  expect(sha(Buffer.from(asset.glb, 'base64'))).toBe(sha(source));
  expect(saved.project.nodes.filter((node) => node.kind === 'model')).toMatchObject([
    { assetId: asset.id, position: [2, 0, 0], rotation: [0, 20, 0], scale: [1.25, 1, 1] },
    { assetId: asset.id, position: [6, 0, 0], rotation: [0, 20, 0], scale: [1.25, 1, 1] },
  ]);

  // The original GLB was supplied only as an in-memory file input. Rebuild
  // the scene from the downloaded project with network access disabled.
  page.on('dialog', accept);
  try {
    await button(page, 'New 3D project').click();
    await expect(assets(page).getByRole('listitem')).toHaveCount(0);
    await choose(page, 'Open project', 'Playable.scene3d.json', saved.raw);
    await expect(status(page)).toContainText('Opened Playable.scene3d.json');
  } finally {
    page.off('dialog', accept);
  }
  const reopened = await locateModel(page, canvas);
  expect(reopened.count).toBeCloseTo(twoModels.count, -1);
  expect((await saveProject(page)).project).toEqual(saved.project);
  // On mobile the draft status can wrap and resize the game canvas. Compare
  // the before/after Restart pixels after the reopen checkpoint has settled.
  await expect(status(page).locator('.draft-status')).toContainText('Browser draft saved');
  await button(page, 'Play').click();
  const game = page.getByLabel('3D game viewport');
  await expect(game).toBeVisible();
  const played = await locateModel(page, game);
  await page.getByRole('button', { name: 'Restart', exact: true }).click();
  await expect(page.locator('.three-game-score strong')).toHaveText('Score 0 / 5');
  expect((await locateModel(page, game)).count).toBe(played.count);
  await button(page, 'Stop').click();

  const download = page.waitForEvent('download');
  await button(page, 'Export offline HTML').click();
  const output = info.outputPath('models.offline.html');
  await (await download).saveAs(output);
  const offline = await context.newPage();
  await offline.goto(pathToFileURL(output).href);
  await expect(offline.locator('.three-game-score strong')).toHaveText('Score 0 / 5');
  const exported = await locateModel(offline, offline.getByLabel('3D game viewport'));
  expect(exported.count).toBeGreaterThan(50);
  await offline.getByRole('button', { name: 'Restart', exact: true }).click();
  expect((await locateModel(offline, offline.getByLabel('3D game viewport'))).count).toBe(exported.count);
  expect(external).toEqual([]);
});

test('invalid GLBs and project references keep the scene intact; unused assets are removable and undoable', async ({ page, isMobile, context }) => {
  test.slow();
  await enter(page, isMobile);
  const http: string[] = [];
  context.on('request', (request) => { if (request.url().includes('models.invalid')) http.push(request.url()); });
  await button(page, 'Assets').click();
  for (const [name, bytes, error] of [
    ['Broken.glb', Buffer.alloc(40), 'Invalid or malformed GLB'],
    ['Huge.glb', Buffer.alloc(MAX_MODEL_BYTES + 1), '8 MiB or smaller'],
    ['Linked.glb', texturedGlb({ uri: 'https://models.invalid/bad.png' }), 'has URI resources'],
    ['Packed.glb', texturedGlb({ extension: 'KHR_draco_mesh_compression' }), 'unavailable decoder'],
    ['Bad texture.glb', texturedGlb({ invalidTexture: true }), 'Could not decode an embedded GLB texture'],
  ] as const) {
    await choose(page, 'Import GLB', name, bytes);
    await expect(status(page)).toContainText(error);
    await expect(assets(page).getByRole('listitem')).toHaveCount(0);
  }
  expect(http).toEqual([]);
  const source = texturedGlb();
  await choose(page, 'Import GLB', 'Valid.glb', source);
  await expect(status(page)).toContainText('Imported Valid');
  await button(page, 'Remove Valid').click();
  await expect(assets(page).getByRole('listitem')).toHaveCount(0);
  await button(page, 'Undo').click();
  await expect(button(page, 'Place Valid')).toBeEnabled();
  await button(page, 'Redo').click();
  await expect(assets(page).getByRole('listitem')).toHaveCount(0);
  await button(page, 'Undo').click();
  await button(page, 'Place Valid').click();
  const before = await saveProject(page);
  await choose(page, 'Open project', 'Missing.scene3d.json', Buffer.from(JSON.stringify({ ...before.project, assets: [] })));
  await expect(status(page)).toContainText('refers to a missing GLB asset');
  const corrupt = { ...before.project, assets: [{ ...before.project.assets[0], glb: Buffer.alloc(44).toString('base64') }] };
  await choose(page, 'Open project', 'Corrupt.scene3d.json', Buffer.from(JSON.stringify(corrupt)));
  await expect(status(page)).toContainText('Valid: Invalid or malformed GLB');
  expect((await saveProject(page)).project).toEqual(before.project);
});

test('real GLB quota failure preserves the same-document checkpoint and original bytes remain saveable', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Exercise the real origin quota once.');
  test.slow();
  const editor = await EditorPage.open(page, false);
  await editor.addObject('Rectangle');
  await editor.setField('Name', 'Keep my 2D draft');
  const phaserKey = 'phaser-gui-tool:draft:v1';
  const snapshot = (key: string) => page.evaluate((k) => localStorage.getItem(k), key);
  await expect.poll(() => snapshot(phaserKey)).toContain('Keep my 2D draft');
  const phaser = await snapshot(phaserKey);
  await editor.newProject('3D · Pad Run (Three.js)');
  await button(page, 'Assets').click();
  await choose(page, 'Import GLB', 'Checkpoint.glb', texturedGlb());
  await expect(status(page)).toContainText('Browser draft saved');
  const checkpoint = await snapshot(draftKey);
  expect(checkpoint).toContain('Checkpoint');

  const large = texturedGlb({ padding: 5 * 1024 * 1024 });
  await choose(page, 'Import GLB', 'Large.glb', large);
  await expect(status(page)).toContainText('Browser draft failed (storage full) · Last checkpoint');
  expect(await snapshot(draftKey)).toBe(checkpoint);
  expect(await snapshot(phaserKey)).toBe(phaser);
  const saved = await saveProject(page);
  expect(saved.project.assets.map((asset) => asset.name)).toEqual(['Checkpoint', 'Large']);
  expect(sha(Buffer.from(saved.project.assets[1].glb, 'base64'))).toBe(sha(large));

  await page.reload();
  await expect(status(page)).toContainText('Recovered browser draft');
  await button(page, 'Assets').click();
  await expect(assets(page).getByRole('listitem')).toHaveCount(1);
  await expect(button(page, 'Place Checkpoint')).toBeEnabled();
  await expect(button(page, 'Place Large')).toHaveCount(0);
});
