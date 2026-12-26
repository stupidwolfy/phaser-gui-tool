import { expect, test, type Page } from '@playwright/test';
import { parseProjectArchive } from '../src/io/fileIO';

// The shared EditorPage fixture deliberately removes both picker APIs. Start
// the production editor directly and substitute only the browser's file system.
interface Disk {
  files: Record<string, number[]>;
  save: string;
  open: string;
  saves: number;
  opens: number;
  writes: string[];
  pause?: 'read' | 'close';
  resume?: () => void;
}
declare global {
  interface Window { testDisk: Disk }
}

test.beforeEach(async ({ page, isMobile }) => {
  test.skip(isMobile, 'Native file pickers are exercised on desktop.');
  await page.addInitScript(() => {
    const disk: Disk = window.testDisk = {
      files: { bad: [1, 2, 3] }, saves: 0, opens: 0, save: 'A', open: 'A', writes: [],
    };
    const wait = async (at: Disk['pause']) => {
      if (disk.pause === at) {
        await new Promise<void>(resolve => { disk.resume = resolve; });
        delete disk.resume;
        delete disk.pause;
      }
    };
    const handle = (id: string) => {
      if (!id) throw new DOMException('Cancelled', 'AbortError');
      const name = id === 'legacy' ? 'legacy.phaser.json' : id + '.phaser.zip';
      return {
        name,
        async getFile() {
          await wait('read');
          return new File([new Uint8Array(disk.files[id])], name);
        },
        async createWritable() {
          let bytes: number[];
          return {
            async write(data: Uint8Array) { bytes = Array.from(data); },
            async close() {
              await wait('close');
              disk.files[id] = bytes;
              disk.writes.push(id);
            },
          };
        },
      };
    };
    Object.assign(window, {
      async showSaveFilePicker() { disk.saves++; return handle(disk.save); },
      async showOpenFilePicker() { disk.opens++; return [handle(disk.open)]; },
    });
  });
  await page.goto('./');
  await expect(page.locator('.viewport canvas')).toBeVisible();
  await blank(page);
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function blank(page: Page) {
  await button(page, 'New').click();
  await expect(page.getByRole('radio', { name: 'Blank' })).toBeChecked();
  await button(page, 'Create project').click();
}
const title = (page: Page) => page.getByLabel('Project name', { exact: true });
const disk = (page: Page) => page.evaluate(() => {
  const { files, writes, saves, opens } = window.testDisk;
  return { files, writes, saves, opens };
});
async function rename(page: Page, name: string) {
  await title(page).fill(name);
  await title(page).blur();
}
async function save(page: Page, destination: string, as = false) {
  await page.evaluate(id => { window.testDisk.save = id; }, destination);
  const n = (await disk(page)).writes.length;
  await button(page, as ? 'Save As' : 'Save').click();
  await expect.poll(async () => (await disk(page)).writes.length).toBe(n + 1);
}
const nameIn = (bytes: number[]) => parseProjectArchive(new Uint8Array(bytes)).name;

test('confirmed New detaches A before plain Save, cancelled New keeps A', async ({ page }) => {
  await rename(page, 'First');
  await save(page, 'A');
  await button(page, '+ Rectangle').click();
  await rename(page, 'First edited');
  await expect.poll(() => draft(page)).toContain('First edited');
  const beforeCancel = await draft(page);
  await expect(page.locator('.draft-status')).toContainText('Browser draft saved');
  await expect(unsaved(page)).toBeVisible();
  await button(page, 'New').click();
  await page.getByRole('radio', { name: /Platformer/ }).check();
  await button(page, 'Cancel').click();
  expect(await draft(page)).toBe(beforeCancel);
  await expect(button(page, 'Undo')).toBeEnabled();
  page.once('dialog', dialog => dialog.dismiss());
  await blank(page);
  await expect(title(page)).toHaveValue('First edited');
  await save(page, 'unexpected');
  await expect(page.locator('.save-status')).toContainText('File saved');
  const before = await disk(page);
  expect(before.saves).toBe(1);
  expect(nameIn(before.files.A)).toBe('First edited');

  await rename(page, 'Discard me');
  page.once('dialog', dialog => dialog.accept());
  await blank(page);
  await expect(title(page)).toHaveValue('Untitled Project');
  await rename(page, 'Second');
  await save(page, 'B');
  const after = await disk(page);
  expect.soft(after.saves).toBe(2);
  expect.soft(Buffer.from(after.files.A).equals(Buffer.from(before.files.A))).toBe(true);
  expect(after.writes).toEqual(['A', 'A', 'B']);
  expect(nameIn(after.files.B)).toBe('Second');
});

const draft = (page: Page) => page.evaluate(() => localStorage.getItem('phaser-gui-tool:draft:v1'));
const unsaved = (page: Page) => page.getByTitle('Unsaved changes', { exact: true });

async function open(page: Page, id: string, discard?: boolean) {
  await page.evaluate(value => { window.testDisk.open = value; }, id);
  const prompt = discard === undefined ? null : page.waitForEvent('dialog');
  const click = button(page, 'Open').click();
  if (prompt) {
    const dialog = await prompt;
    expect(dialog.message()).toMatch(/discard unsaved changes.*open/i);
    if (discard) await dialog.accept();
    else await dialog.dismiss();
  }
  await click;
}

test('Open is atomic across dismissal, picker cancellation, bad bytes and successful replacement', async ({ page }) => {
  await rename(page, 'Third');
  await save(page, 'C');
  await rename(page, 'First');
  await save(page, 'A', true);
  await button(page, '+ Rectangle').click();
  await expect(unsaved(page)).toBeVisible();
  await expect.poll(async () => {
    const raw = await draft(page);
    return raw && JSON.parse(raw).scenes[0].children.length;
  }).toBe(1);
  const originalDraft = await draft(page);
  const before = await disk(page);
  await open(page, 'C', false);
  expect((await disk(page)).opens).toBe(0);
  await open(page, '', true);
  await open(page, 'bad', true);
  await expect(page.getByText(/not a valid ZIP/)).toBeVisible();
  expect((await disk(page)).opens).toBe(2);
  await expect(title(page)).toHaveValue('First');
  await expect(unsaved(page)).toBeVisible();
  expect(await draft(page)).toBe(originalDraft);
  await button(page, 'Undo').click();
  await expect(button(page, 'Redo')).toBeEnabled();
  await button(page, 'Redo').click();
  await save(page, 'unexpected');
  const edited = await disk(page);
  expect(edited.writes).toEqual(['C', 'A', 'A']);
  expect(parseProjectArchive(new Uint8Array(edited.files.A)).scenes[0].children).toHaveLength(1);
  expect(edited.files.C).toEqual(before.files.C);
  await rename(page, 'Replace this');
  await open(page, 'C', true);
  await expect(title(page)).toHaveValue('Third');
  await expect(button(page, 'Undo')).toBeDisabled();
  await rename(page, 'Third edited');
  await save(page, 'unexpected');
  const done = await disk(page);
  expect(done.writes).toEqual(['C', 'A', 'A', 'C']);
  expect(nameIn(done.files.C)).toBe('Third edited');
  expect(done.files.A).toEqual(edited.files.A);
  await blank(page);
  await save(page, 'B');
  expect((await disk(page)).files.C).toEqual(done.files.C);
  expect((await disk(page)).writes.at(-1)).toBe('B');
});

test('a recovered draft needs confirmation and has no inherited destination', async ({ page }) => {
  await rename(page, 'First');
  await save(page, 'A');
  await rename(page, 'Unsaved draft');
  await expect.poll(() => draft(page)).toContain('Unsaved draft');
  await page.reload();
  await expect(title(page)).toHaveValue('Unsaved draft');
  await expect(unsaved(page)).toBeVisible();
  await open(page, 'bad', false);
  expect((await disk(page)).opens).toBe(0);
  await expect(title(page)).toHaveValue('Unsaved draft');
  await save(page, 'Recovered');
  expect(nameIn((await disk(page)).files.Recovered)).toBe('Unsaved draft');
  await blank(page);
  await expect(title(page)).toHaveValue('Untitled Project');
  // Run the pending debounce deterministically, including the reset notification.
  await page.clock.install();
  await rename(page, 'Pending');
  page.once('dialog', dialog => dialog.accept());
  await blank(page);
  await page.clock.fastForward(1000);
  expect(await draft(page)).toBeNull();
});

test('edits during reads and writes remain unsaved and keep the right destination', async ({ page }) => {
  await rename(page, 'C');
  await save(page, 'C');
  await rename(page, 'A');
  await save(page, 'A', true);
  await page.evaluate(() => { window.testDisk.pause = 'read'; });
  await open(page, 'C');
  await page.waitForFunction(() => !!window.testDisk.resume);
  await rename(page, 'Edited during Open');
  await page.evaluate(() => window.testDisk.resume!());
  await expect(page.getByText(/Your edits were kept/)).toBeVisible();
  await expect(title(page)).toHaveValue('Edited during Open');
  await expect(unsaved(page)).toBeVisible();
  await page.evaluate(() => { window.testDisk.pause = 'close'; });
  await button(page, 'Save').click();
  await page.waitForFunction(() => !!window.testDisk.resume);
  await button(page, 'New').click();
  await expect(page.getByText(/Finish the current file operation/)).toBeVisible();
  await rename(page, 'Edited during Save');
  await page.evaluate(() => window.testDisk.resume!());
  await expect.poll(async () => (await disk(page)).writes.length).toBe(3);
  await expect(unsaved(page)).toBeVisible();
  await expect(page.getByText(/Newer edits are still unsaved/)).toBeVisible();
  expect(nameIn((await disk(page)).files.A)).toBe('Edited during Open');
  await page.evaluate(() => { window.testDisk.save = ''; });
  await button(page, 'Save As').click();
  await expect(unsaved(page)).toBeVisible();
  await save(page, 'unexpected');
  const result = await disk(page);
  expect(result.writes).toEqual(['C', 'A', 'A', 'A']);
  expect(nameIn(result.files.A)).toBe('Edited during Save');
  expect(nameIn(result.files.C)).toBe('C');
});

test('opening legacy JSON drops the previous handle and leaves migration input untouched', async ({ page }) => {
  await rename(page, 'Archive');
  await save(page, 'A');
  const before = await disk(page);
  const project = parseProjectArchive(new Uint8Array(before.files.A));
  project.name = 'Legacy';
  const legacy = Array.from(new TextEncoder().encode(JSON.stringify(project)));
  await page.evaluate(bytes => { window.testDisk.files.legacy = bytes; }, legacy);
  await open(page, 'legacy');
  await expect(title(page)).toHaveValue('Legacy');
  await save(page, 'Migrated');
  const after = await disk(page);
  expect(after.saves).toBe(2);
  expect(after.files.legacy).toEqual(legacy);
  expect(after.files.A).toEqual(before.files.A);
  expect(nameIn(after.files.Migrated)).toBe('Legacy');
});
