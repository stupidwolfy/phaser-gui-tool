import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { Locator, Page } from '@playwright/test';
import { createNode, createScene, newProject } from '../src/core/defaults';
import type { SceneRule } from '../src/core/schema';
import { expect, test } from './helpers/fixtures';
import { findColor } from './helpers/pixels';

const start = '#10cdea', coin = '#ffd009', trap = '#ba28fc', win = '#20ee41', lose = '#fa193a';

// Only editor objects and rules. The second win needs both taps again after a retry.
function coinGame() {
  const project = newProject();
  const button = (name: string, fill: string, x = 480) => {
    const node = createNode('rectangle', x, 270, name);
    if (node.type === 'rectangle') node.props.fill = fill;
    return node;
  };
  const title = createScene('Start', [button('Play', start)]);
  const score = createNode('text', 480, 100);
  if (score.type === 'text') {
    score.props.text = 'Score: ';
    score.props.label = { variableId: 'score', decimals: 0, pad: 0 };
  }
  const game = createScene('Collect', [button('Coin', coin, 270), button('Trap', trap, 690), score]);
  const victory = createScene('Won', [button('Again', win)]);
  const defeat = createScene('Lost', [button('Retry', lose)]);
  const tap = (nodeId: string, ...actions: SceneRule['do']): SceneRule => ({
    id: nodeId + '-tap', name: 'Tap', when: { kind: 'tap', nodeId }, conditions: [], do: actions,
  });
  const go = (sceneId: string) => ({ kind: 'startScene' as const, sceneId });
  title.rules = [tap(title.children[0].id, go(game.id))];
  game.rules = [
    tap(game.children[0].id, { kind: 'addVar', variableId: 'score', by: 1 }),
    tap(game.children[1].id, go(defeat.id)),
    {
      id: 'won', name: 'Two coins', when: { kind: 'varChange', variableId: 'score' },
      conditions: [{ variableId: 'score', op: 'gte', value: 2 }], do: [go(victory.id)],
    },
  ];
  for (const end of [victory, defeat]) {
    end.rules = [tap(end.children[0].id, { kind: 'resetRun' }, go(game.id))];
  }
  project.variables = [{ id: 'score', name: 'Score', value: 0 }];
  project.scenes = [title, game, victory, defeat];
  project.activeSceneId = title.id;
  return project;
}

async function playRound(page: Page, surface: Locator, mobile: boolean) {
  for (const color of [start, coin, trap, lose, coin, coin, win, coin]) {
    const locate = async () => findColor(page, await surface.screenshot(), color, 8);
    await expect.poll(async () => (await locate()).count).toBeGreaterThan(20);
    const { x, y } = await locate();
    if (mobile) await surface.tap({ position: { x, y } });
    else await surface.click({ position: { x, y } });
  }
}

test('offline HTML plays the same tap game as Play without network access', async ({
  page, editor, isMobile, context,
}, info) => {
  test.slow();
  const input = info.outputPath('coins.json');
  await writeFile(input, JSON.stringify(coinGame()));
  await editor.openFile(input);
  await editor.play();
  await playRound(page, editor.playFrame(), isMobile);
  await editor.stopPlay();

  await editor.openPanel('file');
  const download = page.waitForEvent('download');
  await editor.panel('file').getByRole('button', {
    name: isMobile ? 'Offline game (.html)' : 'Export offline HTML game', exact: true,
  }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.offline\.html$/);
  const path = info.outputPath('offline.html');
  await file.saveAs(path);
  const game = await context.newPage();
  const requests: string[] = [];
  game.on('request', request => {
    if (/^https?:/.test(request.url())) requests.push(request.url());
  });
  await context.setOffline(true);
  await game.goto(pathToFileURL(path).href);
  await playRound(game, game.locator('canvas'), isMobile);
  expect(requests).toEqual([]);
});
