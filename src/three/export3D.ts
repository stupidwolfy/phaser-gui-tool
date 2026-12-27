import rendererSource from '../../node_modules/three/build/three.module.js?raw';
import license from '../../node_modules/three/LICENSE?raw';
import loaderSource from '../../node_modules/three/examples/jsm/loaders/GLTFLoader.js?raw';
import geometrySource from '../../node_modules/three/examples/jsm/utils/BufferGeometryUtils.js?raw';
import skeletonSource from '../../node_modules/three/examples/jsm/utils/SkeletonUtils.js?raw';
import glbSource from './glb.js?raw';
import runtimeSource from './runtime.js?raw';
import style from './game.css?raw';
import type { Project3D } from './model';
import { rapierSource } from './rapier3D';

// Load with the 3D editor so exporting needs no requests after the editor opens.
const { default: coreSource } = await import('../../node_modules/three/build/three.core.js?raw');

// Raw JSON strings inside a script must never give the HTML parser a closing tag.
function embed(value: unknown) {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

export async function offlineGame3D(project: Project3D, mixed = false) {
  const placedAssets = new Set(project.nodes.map((node) => node.assetId));
  const game = { ...project, assets: project.assets.filter((asset) => placedAssets.has(asset.id)) };
  const loadPhysics = project.gravityY === undefined ? 'const rapier = undefined;' : `
      const { default: rapier } = await import(moduleUrl(${embed(await rapierSource())}));
      await rapier.init();`;
  const loadModels = game.assets.length ? `
      const geometry = moduleUrl(withThree(${embed(geometrySource)}));
      const skeleton = moduleUrl(withThree(${embed(skeletonSource)}));
      const loader = moduleUrl(withThree(${embed(loaderSource)})
        .replace("'../utils/BufferGeometryUtils.js'", JSON.stringify(geometry))
        .replace("'../utils/SkeletonUtils.js'", JSON.stringify(skeleton)));
      const glb = moduleUrl(withThree(${embed(glbSource)})
        .replace("'three/addons/loaders/GLTFLoader.js'", JSON.stringify(loader)));
      const { loadAssetModel } = await import(glb);
      for (const asset of project.assets) models.set(asset.id, await loadAssetModel(asset));` : '';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Three.js Game</title>
  <link rel="icon" href="data:,">
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; background: #101a2b; color: white; font: 16px system-ui, sans-serif; }
    main { position: relative; height: 100vh; height: 100dvh; }
    p { margin: 0; padding: 20px; }
    ${style}
    ${mixed ? '@media (pointer: coarse) { .three-game-pad { display: none; } }' : ''}
  </style>
</head>
<body>
  <main aria-label="3D game"></main>
  <script type="module">
    const project = ${embed(game)};
    document.title = project.name || 'Three.js Game';
    const host = document.querySelector('main');
    const urls = [];
    const models = new Map();
    const moduleUrl = (source) => {
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      urls.push(url);
      return url;
    };
    try {
      const core = moduleUrl(${embed(`/*!\n${license}\n*/\n${coreSource}`)});
      const renderer = moduleUrl(${embed(rendererSource)}.replaceAll('./three.core.js', core));
      const withThree = (source) => source.replace("'three'", JSON.stringify(renderer));
      const runtime = moduleUrl(withThree(${embed(runtimeSource)}));
      ${loadModels}
      ${loadPhysics}
      const { mountGame } = await import(runtime);
      ${mixed
        ? "const dispose = mountGame(host, project, models, rapier, (score) => window.mixedRun.send('pickups', score));\n      window.addEventListener('pagehide', dispose, { once: true });"
        : 'mountGame(host, project, models, rapier);'}
    } catch (error) {
      for (const model of models.values()) model.dispose();
      const message = document.createElement('p');
      message.setAttribute('role', 'alert');
      message.textContent = error instanceof Error ? error.message : 'Could not start the 3D game.';
      host.append(message);
    } finally {
      for (const url of urls) URL.revokeObjectURL(url);
    }
  </script>
</body>
</html>`;
}
