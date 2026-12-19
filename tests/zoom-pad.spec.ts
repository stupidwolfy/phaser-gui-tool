import { expect, test } from './helpers/fixtures';

test('on-screen controls keep their hit areas when a rule zooms the camera', async ({
  editor, page, isMobile,
}) => {
  test.slow();
  await editor.clearScene();
  await editor.addObject('Rectangle');
  await editor.setField('X', 480);
  await editor.setField('Y', 270);
  await editor.setPhysics(true);
  await editor.setPhysicsFlag('Affected by gravity', false);
  await editor.setControls(true);
  await editor.setTouchControls(true);
  await editor.setCamera({ zoom: 0.75 });
  const rule = await editor.addRule();
  await editor.setRuleTrigger(rule, 1, 'the scene starts');
  await editor.openRule(rule);
  await editor.setChoice('Rule 1 do 1', 'Zoom the camera');
  await editor.setField('Rule 1 do 1 duration', 150);
  await editor.setField('Rule 1 do 1 zoom', 2);
  await editor.play();

  // Wait for the 160 × 100 rectangle to grow to twice its original size.
  const canvas = page.frameLocator('.play__frame').locator('canvas');
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Play has no canvas');
  const scale = box.width / 960;
  const player = () => editor.findInPlay('#4f8cff');
  await expect.poll(async () => (await player()).count).toBeGreaterThan(50000 * scale ** 2);
  const before = await player();

  // The centre of Right in screen space, independent of the world camera.
  const x = box.x + 243 * scale;
  const y = box.y + 378 * scale;
  const touch = isMobile ? await page.context().newCDPSession(page) : null;
  if (touch) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
  }
  try {
    await expect.poll(async () => (await player()).x).toBeGreaterThan(before.x + 20 * scale);
  } finally {
    if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    else await page.mouse.up();
  }
  await editor.stopPlay();
});
