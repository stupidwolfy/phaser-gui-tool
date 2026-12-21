import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { Locator } from '@playwright/test';
import { defaultPhysicsBody, newProject } from '../src/core/defaults';
import { rulesOf, type SceneRule } from '../src/core/schema';
import { generateScene } from '../src/io/exportPhaser';
import { expect, test } from './helpers/fixtures';

test('contact cooldowns are optional, independent and gated by conditions', () => {
  const project = newProject();
  const scene = project.scenes[0];
  const [a, b] = scene.children;
  a.physics = defaultPhysicsBody('dynamic');
  b.physics = defaultPhysicsBody('dynamic');
  const pair = { aId: a.id, bId: b.id };
  scene.colliders = [{ id: 'pair', kind: 'overlap', ...pair }];
  project.variables = [{ id: 'hp', name: 'Health', value: 3 }];
  const hit: SceneRule = {
    id: 'hit', name: 'Hit', when: { kind: 'collide', ...pair },
    conditions: [{ variableId: 'hp', op: 'gt', value: 0 }],
    do: [{ kind: 'addVar', variableId: 'hp', by: -1 }],
  };
  scene.rules = [hit];
  const legacy = generateScene(project, 'js');
  expect(legacy).not.toContain('delayedCall');
  for (const cooldownMs of [0, -1, NaN, Infinity]) {
    hit.when = { kind: 'collide', ...pair, cooldownMs };
    expect(generateScene(project, 'js')).toBe(legacy);
  }
  hit.when = { kind: 'collide', ...pair, cooldownMs: 500 };
  scene.rules.push({ ...hit, id: 'other', when: { ...hit.when, cooldownMs: 800 } });
  for (const engine of ['arcade', 'matter'] as const) {
    scene.physics = { engine, gravityX: 0, gravityY: 0 };
    expect(rulesOf(project, scene)).toHaveLength(2);
    const code = generateScene(project, 'ts');
    expect(code).toContain('if (!contactCooldown && this.registry.get("health") > 0)');
    expect(code).toContain('this.time.delayedCall(500, () => { contactCooldown = false; });');
    expect(code).toContain('this.time.delayedCall(800, () => { contactCooldown2 = false; });');
  }
});

test('a sustained overlap drains health in steps and retry immediately starts a fresh run', async ({
  editor, page, context, isMobile,
}, info) => {
  test.slow();
  await editor.clearScene();
  await editor.deselect();
  await editor.setChoice('Renderer', 'Canvas');
  await editor.addVariable();
  await editor.setVariable(1, 'Health', 2);
  await editor.addObject('Rectangle');
  await editor.setField('Name', 'Player');
  await editor.setField('X', 420);
  await editor.setField('Y', 270);
  await editor.setField('Width', 400);
  await editor.setChoice('Progress variable', 'Health');
  await editor.setField('Bar maximum', 2);
  await editor.setPhysics(true);
  await editor.setPhysicsFlag('Affected by gravity', false);
  await editor.addObject('Ellipse');
  await editor.setField('Name', 'Hazard');
  await editor.setField('X', 640);
  await editor.setField('Y', 270);
  await editor.setPhysics(true);
  await editor.setPhysicsFlag('Affected by gravity', false);
  await editor.addCollider('Player', 'Hazard', 'Overlap');

  const damage = await editor.addRule();
  await editor.setRuleTrigger(damage, 1, 'two objects touch');
  await editor.openRule(damage);
  await editor.setField('Rule 1 cooldown (ms)', 2000);
  await editor.setChoice('Rule 1 do 1', 'Add to a variable');
  await editor.setField('Rule 1 do 1 by', -1);

  const retry = await editor.addRule();
  await editor.setRuleTrigger(retry, 2, 'an object is tapped');
  await editor.openRule(retry);
  await editor.setChoice('Rule 2 tap on', 'Hazard');
  await editor.setChoice('Rule 2 do 1', 'Reset unsaved variables');
  await editor.panel('inspect').getByTitle('Add an action to rule 2').click();
  await editor.setChoice('Rule 2 do 2', 'Restart this scene');

  const saved = await editor.saveToFile();
  const path = info.outputPath(saved.name);
  await writeFile(path, saved.archive);
  await editor.openFile(path);
  const ts = (await editor.exportCode('ts')).contents;
  expect(ts).toContain('this.time.delayedCall(2000,');
  await writeFile(info.outputPath('scene.ts'), ts);

  async function play(canvas: Locator) {
    // Canvas mode lets us read two points in the actual painted bar without
    // screenshot encoding consuming the short window between hits.
    const health = () => canvas.evaluate((element: HTMLCanvasElement) => {
      const ctx = element.getContext('2d')!;
      const filled = (x: number) => {
        const [r, g, b] = ctx.getImageData(x, 270, 1, 1).data;
        return r === 79 && g === 140 && b === 255;
      };
      return Number(filled(320)) + Number(filled(520));
    });
    await expect.poll(health).toBe(1);
    await expect.poll(health, { timeout: 30000 }).toBe(0);
    const box = await canvas.boundingBox();
    if (!box) throw new Error('Missing game canvas');
    const position = { x: box.width * 640 / 960, y: box.height / 2 };
    if (isMobile) await canvas.tap({ position });
    else await canvas.click({ position });
    await expect.poll(health).toBe(1);
  }

  await editor.play();
  await play(page.frameLocator('.play__frame').locator('canvas'));
  await editor.stopPlay();
  await editor.openPanel('file');
  const download = page.waitForEvent('download');
  await editor.panel('file').getByRole('button', {
    name: isMobile ? 'Offline game (.html)' : 'Export offline HTML game', exact: true,
  }).click();
  const file = info.outputPath('game.html');
  await (await download).saveAs(file);
  const game = await context.newPage();
  await context.setOffline(true);
  await game.goto(pathToFileURL(file).href);
  await play(game.locator('canvas'));
});
