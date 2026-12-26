import type { Asset3D, Node3D } from './model';
import { MAX_NODES, modelByteLength } from './model';
import type { LoadedModels } from './glb.js';

export function AssetLibrary3D({ assets, nodes, models, importing, onImport, onGenerate, onPlace, onRemove }: {
  assets: Asset3D[];
  nodes: Node3D[];
  models: LoadedModels;
  importing: boolean;
  onImport: () => void;
  onGenerate: () => void;
  onPlace: (asset: Asset3D) => void;
  onRemove: (asset: Asset3D) => void;
}) {
  return (
    <section className="three-library" aria-labelledby="three-assets-heading">
      <h2 id="three-assets-heading">Asset Library</h2>
      <div className="three-add">
        <button type="button" className="btn" disabled={importing} onClick={onImport}>Import GLB</button>
        <button type="button" className="btn" disabled={importing} onClick={onGenerate}>Generate 3D Asset</button>
      </div>
      <p>Self-contained GLB · Up to 8 MiB per file</p>
      {assets.length === 0 && <p>Import a model to place it in the scene.</p>}
      <ul aria-label="GLB assets">
        {assets.map((asset) => {
          const count = nodes.filter((node) => node.assetId === asset.id).length;
          return (
            <li key={asset.id}>
              <strong>{asset.name}</strong>
              <small>{Math.ceil(modelByteLength(asset.glb) / 1024)} KiB · {count} {count === 1 ? 'instance' : 'instances'}</small>
              <div className="three-add">
                <button type="button" className="btn" aria-label={`Place ${asset.name}`}
                  disabled={!models.has(asset.id) || nodes.length >= MAX_NODES}
                  onClick={() => onPlace(asset)}>Place</button>
                <button type="button" className="btn" aria-label={`Remove ${asset.name}`} disabled={count > 0}
                  onClick={() => onRemove(asset)}>Remove</button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
