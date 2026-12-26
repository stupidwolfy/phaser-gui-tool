import { loadAssetModel, type LoadedModel, type LoadedModels } from './glb.js';
import type { Asset3D } from './model';

interface Entry {
  users: number;
  model: Promise<LoadedModel>;
}

/** Scene instances borrow shared geometry, materials and textures. Undo keeps
 * original bytes in history and reloads a model if its last user released it. */
export class ModelCache {
  private entries = new Map<Asset3D, Entry>();

  acquire(assets: Asset3D[]) {
    const held = assets.map((asset) => {
      let entry = this.entries.get(asset);
      if (!entry) {
        entry = { users: 0, model: loadAssetModel(asset) };
        this.entries.set(asset, entry);
      }
      entry.users += 1;
      return { asset, entry };
    });
    const ready = Promise.allSettled(held.map(({ entry }) => entry.model)).then((results) => {
      const models = new Map<string, LoadedModel>();
      let error = '';
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') models.set(held[index].asset.id, result.value);
        else if (!error) error = result.reason instanceof Error ? result.reason.message : 'Could not load a GLB asset.';
      });
      return { models: models as LoadedModels, error };
    });
    return {
      ready,
      release: () => {
        for (const { asset, entry } of held) {
          entry.users -= 1;
          if (entry.users !== 0) continue;
          this.entries.delete(asset);
          void entry.model.then((model) => model.dispose(), () => {});
        }
      },
    };
  }
}

export function encodeGLB(bytes: ArrayBuffer) {
  const data = new Uint8Array(bytes);
  const chunks: string[] = [];
  for (let start = 0; start < data.length; start += 32_768) {
    chunks.push(String.fromCharCode(...data.subarray(start, start + 32_768)));
  }
  return btoa(chunks.join(''));
}
