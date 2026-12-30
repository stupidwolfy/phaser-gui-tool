import phaserUrl from '../../node_modules/phaser/dist/phaser.min.js?url';
import license from '../../node_modules/phaser/LICENSE.md?raw';
import { generateMixedPhaserHtml } from '../io/exportPhaser';
import { encodeDataUrl } from '../io/fileIO';
import { offlineGame3D } from '../three/export3D';
import touchStyle from '../three/game.css?raw';
import { mixedIssue, sharedVariableIds, type MixedProject } from './model';
import sessionSource from './session.js?raw';

let phaserRuntime: Promise<string> | undefined;
function localPhaser() {
  phaserRuntime ??= (async () => {
    const response = await fetch(phaserUrl);
    if (!response.ok) throw new Error('The bundled Phaser runtime could not load.');
    const bytes = await new Blob([`/*! ${license} */\n`, await response.blob()]).arrayBuffer();
    return encodeDataUrl('text/javascript', new Uint8Array(bytes));
  })().catch((error: unknown) => {
    phaserRuntime = undefined;
    throw error;
  });
  return phaserRuntime;
}

const embed = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c');

export async function mixedGameHtml(project: MixedProject, debugSession?: string) {
  const issue = mixedIssue(project);
  if (issue) throw new Error(issue);
  const { phaser, worlds, scoreId, hpId, stages } = project;
  const ids = sharedVariableIds(project);
  const initial = ids.map(id => [id, phaser.variables.find(v => v.id === id)!.value]);
  const labels = ids.map(id => [id, id === scoreId ? 'Score' : id === hpId ? 'HP' : phaser.variables.find(v => v.id === id)!.name]);
  const phaserStage = (id: string) =>
    generateMixedPhaserHtml({ ...phaser, settings: { ...phaser.settings, startSceneId: id } }, '__MIXED_PHASER__', ids);
  // Store a renderer document once per distinct entry scene, even on revisits.
  const scenes = [...new Set(stages.flatMap(s => s.dimension === '2d' ? [s.sceneId] : []))];
  const worldIds = [...new Set(stages.flatMap(s => s.dimension === '3d' ? [s.worldId] : []))];
  const worldProjects = worldIds.map(id => worlds.find(world => world.id === id)!.project);
  const [runtime, worldHtml] = await Promise.all([
    localPhaser(), Promise.all(worldProjects.map(world => offlineGame3D(world, true))),
  ]);
  const documents = [...worldHtml, ...scenes.map(phaserStage)];
  const visits = stages.map(stage => stage.dimension === '3d'
    ? { ...stage, name: worldProjects[worldIds.indexOf(stage.worldId)].name, documentIndex: worldIds.indexOf(stage.worldId),
        pickupCount: worldProjects[worldIds.indexOf(stage.worldId)].nodes.filter(node => node.role === 'collectible').length }
    : { ...stage, name: phaser.scenes.find(s => s.id === stage.sceneId)!.name,
        documentIndex: scenes.indexOf(stage.sceneId) + worldHtml.length });
  const report = debugSession ? `, event => parent.postMessage({
    mixedRouteDebug: ${embed(debugSession)}, event
  }, ${embed(location.origin === 'null' ? '*' : location.origin)})` : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mixed game</title><link rel="icon" href="data:,">
<style>
*{box-sizing:border-box} body{margin:0;height:100vh;height:100dvh;display:flex;flex-direction:column;background:#161e2b;color:#fff;font:15px system-ui}
header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 12px}
header strong{min-width:0;overflow-wrap:anywhere;max-height:25dvh;overflow:auto} header button{flex-shrink:0}
button{min-height:44px;padding:0 14px} main{position:relative;flex:1;min-height:0} iframe{display:block;width:100%;height:100%;border:0}
${touchStyle}
.three-game-hud{z-index:1;justify-content:flex-end} .three-game-hud[hidden]{display:none}
@media(pointer:fine){.three-game-hud{display:none}}
</style></head><body><header><strong role="status"></strong><button>Restart game</button></header>
<main><div class="three-game-hud" hidden><div class="three-game-pad" role="group" aria-label="Touch movement">
<button data-key="ArrowUp" aria-label="Move up">↑</button><button data-key="ArrowLeft" aria-label="Move left">←</button>
<button data-key="ArrowDown" aria-label="Move down">↓</button><button data-key="ArrowRight" aria-label="Move right">→</button>
</div></div></main>
<script type="module">
${sessionSource.replaceAll('</script', '<\\/script')}
const restart = mountMixed(document.querySelector('main'), document.querySelector('strong'),
  ${embed(documents)}, ${embed({ labels, visits })}, ${embed(initial)}, ${embed(runtime)}${report});
document.querySelector('button').addEventListener('click', restart);
</script></body></html>`;
}
