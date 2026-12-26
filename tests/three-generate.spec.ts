import { test, expect, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { EditorPage } from './helpers/editor';
import { files } from '../src/three/generate/artifacts';
import { gridPoints, gridSide, polygonize, samplePlanes } from '../src/three/generate/surface';
import type { Project3D } from '../src/three/model';

const modelHost = 'https://huggingface.co/cgb/triposr-onnx-webgpu/resolve/';
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Generate 3D Asset' });
const button = (page: Page, name: string) => page.locator('.three-editor').getByRole('button', { name, exact: true });

async function enter(page: Page, mobile: boolean) {
  const editor = await EditorPage.open(page, mobile);
  await editor.newProject('3D · Pad Run (Three.js)');
  await button(page, 'Assets').click();
}

async function openGenerator(page: Page) {
  await button(page, 'Generate 3D Asset').click();
  await expect(dialog(page)).toBeVisible();
}

async function cutout(page: Page) {
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 384;
    const ctx = canvas.getContext('2d')!;
    ctx.lineCap = 'round';
    ctx.lineWidth = 29;
    ctx.strokeStyle = '#397da2';
    ctx.beginPath();
    ctx.ellipse(267, 197, 59, 50, 0, 0, Math.PI * 2);
    ctx.stroke();
    const sides = ctx.createLinearGradient(70, 0, 260, 0);
    sides.addColorStop(0, '#84d5e6');
    sides.addColorStop(0.7, '#3a83a9');
    sides.addColorStop(1, '#225671');
    ctx.fillStyle = sides;
    ctx.fill(new Path2D('M76 125 L93 263 Q100 295 175 296 Q245 293 254 263 L270 125 Z'));
    ctx.fillStyle = '#addde8';
    ctx.beginPath();
    ctx.ellipse(173, 126, 97, 39, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#234760';
    ctx.beginPath();
    ctx.ellipse(173, 130, 81, 27, 0, 0, Math.PI * 2);
    ctx.fill();
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return Buffer.from(png, 'base64');
}

async function selectPNG(page: Page, buffer: Buffer) {
  await dialog(page).getByLabel('PNG cutout').setInputFiles({ name: 'Blue mug.png', mimeType: 'image/png', buffer });
}

test('TripoSR plane sampling uses XY, XZ and YZ with zero padding; the density surface is outward-facing', () => {
  const planes = new Float32Array(3 * 40 * 64 * 64);
  for (let plane = 0; plane < 3; plane += 1) {
    for (let y = 0; y < 64; y += 1) {
      for (let x = 0; x < 64; x += 1) {
        planes[(plane * 40 * 64 + y) * 64 + x] = 100 * (plane + 1) + x + 2 * y;
      }
    }
  }
  const coordinate = (pixel: number) => (pixel + 0.5) / 32 - 1;
  const samples = samplePlanes(planes, new Float32Array([coordinate(2), coordinate(6), coordinate(10), -1, -1, -1]));
  expect([samples[0], samples[40], samples[80]]).toEqual([114, 222, 326]);
  expect([samples[120], samples[160], samples[200]]).toEqual([25, 50, 75]);
  const points = gridPoints(0, gridSide ** 3);
  const density = new Float32Array(gridSide ** 3);
  for (let i = 0; i < density.length; i += 1) {
    density[i] = 25 + (0.5 - Math.hypot(...points.subarray(i * 3, i * 3 + 3))) * 8;
  }
  const mesh = polygonize(density);
  let minDirection = Infinity;
  let maxRadiusError = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.positions.subarray(mesh.indices[i] * 3, mesh.indices[i] * 3 + 3);
    const b = mesh.positions.subarray(mesh.indices[i + 1] * 3, mesh.indices[i + 1] * 3 + 3);
    const c = mesh.positions.subarray(mesh.indices[i + 2] * 3, mesh.indices[i + 2] * 3 + 3);
    const [ux, uy, uz] = b.map((value, axis) => value - a[axis]);
    const [vx, vy, vz] = c.map((value, axis) => value - a[axis]);
    const direction = (uy * vz - uz * vy) * a[0] + (uz * vx - ux * vz) * a[1] + (ux * vy - uy * vx) * a[2];
    minDirection = Math.min(minDirection, direction);
    maxRadiusError = Math.max(maxRadiusError, Math.abs(Math.hypot(...a) - 0.5));
  }
  expect(minDirection).toBeGreaterThan(0);
  expect(maxRadiusError).toBeLessThan(0.005);
});

test('the generator stays unloaded until opened and model downloads require consent', async ({ page, context, isMobile }) => {
  const urls: string[] = [];
  context.on('request', (request) => urls.push(request.url()));
  await enter(page, isMobile);
  expect(urls.filter((url) => /GenerateModelDialog|ort-wasm|triposr-onnx-webgpu/.test(url))).toEqual([]);
  await openGenerator(page);
  await selectPNG(page, await cutout(page));
  await expect(dialog(page).getByRole('button', { name: 'Generate locally' })).toBeDisabled();
  await expect(dialog(page).getByRole('checkbox')).not.toBeChecked();
  await dialog(page).getByRole('button', { name: 'Close', exact: true }).click();
  expect(urls.filter((url) => /ort-wasm|triposr-onnx-webgpu/.test(url))).toEqual([]);
});

test('3D generator requires download consent and rejects corrupt or canceled downloads without adding an asset', async ({
  page, context, isMobile,
}) => {
  test.skip(isMobile || process.env.TRIPOSR_REAL_TEST !== '1', 'Opt in to the hardware WebGPU checks.');
  await enter(page, isMobile);
  await openGenerator(page);
  const png = await cutout(page);
  await selectPNG(page, png);
  const generate = dialog(page).getByRole('button', { name: 'Generate locally' });
  await expect(generate).toBeDisabled();
  const consent = dialog(page).getByRole('checkbox', { name: /Allow downloading/ });
  const encoder = new RegExp(`^https://huggingface\\.co/cgb/triposr-onnx-webgpu/resolve/[^/]+/${files.encoder[0]}$`);
  const corrupt = Buffer.alloc(files.encoder[1]);
  await context.route(encoder, (route) => route.fulfill({ body: corrupt, contentType: 'application/octet-stream' }), { times: 1 });
  await consent.check();
  await generate.click();
  await expect(dialog(page).getByRole('alert')).toHaveText('triplane_q8.onnx failed size or SHA-256 verification.');
  await expect(consent).not.toBeChecked();
  await expect(dialog(page).getByText(/Allow downloading 484\.8 MB/)).toBeVisible();
  await selectPNG(page, Buffer.from('bad PNG'));
  await consent.check();
  await generate.click();
  await expect(dialog(page).getByRole('alert')).toContainText('Choose a PNG with a transparent background');
  await selectPNG(page, png);
  await consent.check();
  let stopRequest!: () => void;
  const requested = new Promise<void>((resolve) => { stopRequest = resolve; });
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  await context.route(encoder, async (route) => {
    stopRequest();
    await waiting;
    await route.abort().catch(() => {});
  });
  await generate.click();
  try {
    await requested;
    await dialog(page).getByRole('button', { name: 'Cancel generation' }).click();
    await expect(dialog(page).getByRole('status')).toHaveText('Generation canceled.');
    await expect(consent).not.toBeChecked();
  } finally {
    release();
  }
  await dialog(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('list', { name: 'GLB assets' }).getByRole('listitem')).toHaveCount(0);
});

test('real TripoSR WebGPU generation and cached offline generation produce playable GLBs', async ({
  page, context, isMobile,
}, info) => {
  test.skip(isMobile || process.env.TRIPOSR_REAL_TEST !== '1', 'Opt in to the 485 MB model download and hardware test.');
  test.setTimeout(260_000);
  const requests: { url: string; method: string }[] = [];
  context.on('request', (request) => requests.push({ url: request.url(), method: request.method() }));
  await enter(page, isMobile);
  await openGenerator(page);
  const png = await cutout(page);
  await selectPNG(page, png);
  await dialog(page).getByRole('checkbox', { name: /Allow downloading/ }).check();
  const started = performance.now();
  await dialog(page).getByRole('button', { name: 'Generate locally' }).click();
  const preview = dialog(page).getByLabel('Generated model preview');
  const error = dialog(page).getByRole('alert');
  await expect(preview.or(error)).toBeVisible({ timeout: 190_000 });
  if (await error.isVisible()) throw new Error((await error.textContent()) ?? 'Local generation failed.');
  console.log('Cold run:', await dialog(page).getByText(/triangles.*WebGPU/).textContent(),
    `· ${((performance.now() - started) / 1000).toFixed(1)} s including download and preview`);
  await preview.screenshot({ path: info.outputPath('generated-mug.png') });
  await dialog(page).getByRole('button', { name: 'Add to Asset Library' }).click();
  await expect(button(page, 'Place Blue mug')).toBeEnabled();
  const downloaded = requests.filter(({ url }) => url.startsWith(modelHost));
  expect(downloaded.map(({ url }) => new URL(url).pathname.split('/').at(-1)).sort()).toEqual(
    Object.values(files).map(([name]) => name).sort(),
  );

  await context.setOffline(true);
  const endOfNetwork = requests.length;
  await openGenerator(page);
  await expect(dialog(page).getByText('Model files cached.')).toBeVisible();
  await selectPNG(page, png);
  await dialog(page).getByRole('button', { name: 'Generate locally' }).click();
  await expect(preview.or(error)).toBeVisible({ timeout: 90_000 });
  if (await error.isVisible()) throw new Error((await error.textContent()) ?? 'Cached generation failed.');
  console.log('Warm offline run:', await dialog(page).getByText(/triangles.*WebGPU/).textContent());
  await dialog(page).getByRole('button', { name: 'Close', exact: true }).click();
  await button(page, 'Place Blue mug').click();
  await button(page, 'Undo').click();
  await expect(page.getByRole('button', { name: 'Blue mug Model' })).toHaveCount(0);
  await button(page, 'Redo').click();
  await expect(page.getByRole('button', { name: 'Blue mug Model' })).toBeVisible();

  const pending = page.waitForEvent('download');
  await button(page, 'Save project').click();
  const saved = await pending;
  const raw = await readFile((await saved.path())!);
  const project = JSON.parse(raw.toString()) as Project3D;
  expect(project.assets).toHaveLength(1);
  const [asset] = project.assets;
  const bytes = Buffer.from(asset.glb, 'base64');
  expect(bytes.subarray(0, 4).toString()).toBe('glTF');
  expect(project.nodes.find((node) => node.kind === 'model')?.assetId).toBe(asset.id);
  console.log('Saved GLB bytes:', bytes.length);
  await writeFile(info.outputPath('generated-mug.glb'), bytes);
  const chooser = page.waitForEvent('filechooser');
  page.once('dialog', (prompt) => void prompt.accept());
  await button(page, 'Open project').click();
  await (await chooser).setFiles({ name: 'Generated scene.scene3d.json', mimeType: 'application/json', buffer: raw });
  await expect(page.locator('.three-status')).toContainText('Opened Generated scene');

  const exported = page.waitForEvent('download');
  await button(page, 'Export offline HTML').click();
  const path = info.outputPath('generated.offline.html');
  await (await exported).saveAs(path);
  const html = await readFile(path, 'utf8');
  expect(html).toContain(asset.glb);
  expect(html).not.toMatch(/triplane_q8|onnxruntime-web/);
  const offline = await context.newPage();
  await offline.goto(pathToFileURL(path).href);
  await expect(offline.getByLabel('3D game viewport')).toBeVisible();
  await expect(offline.getByText('Score 0 / 5')).toBeVisible();
  expect(requests.slice(endOfNetwork).filter(({ url }) => /^https?:/.test(url))).toEqual([]);
  expect(requests.filter(({ method }) => method !== 'GET')).toEqual([]);
  expect(requests.filter(({ url }) => {
    if (!url.startsWith('https:')) return false;
    return !url.startsWith(modelHost) && !new URL(url).hostname.endsWith('.hf.co');
  })).toEqual([]);
});
