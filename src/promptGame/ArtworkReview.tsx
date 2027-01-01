import { useEffect, useRef, useState } from 'react';
import { ImageImportError, reviewSpritePng } from '../core/assets';
import { runArtworkRoles, type RunArtwork, type RunArtworkRole } from '../core/padRun';
import type { ImageAsset } from '../core/schema';

export function ArtworkReview({ artwork, onChange, onBusy }: {
  artwork: RunArtwork;
  onChange: (role: RunArtworkRole, asset?: ImageAsset) => void;
  onBusy: (role: RunArtworkRole, busy: boolean) => void;
}) {
  return (
    <details className="prompt-game__artwork">
      <summary>Optional sprite images</summary>
      <p>Choose your own still PNGs up to 256×256 pixels and 512 KiB. They stay on this device and are never sent to the text model.</p>
      {Object.entries(runArtworkRoles).map(([key, label]) => {
        const role = key as RunArtworkRole;
        return <RoleImage key={role} label={label} asset={artwork[role]}
          onChange={asset => onChange(role, asset)} onBusy={busy => onBusy(role, busy)} />;
      })}
    </details>
  );
}

function RoleImage({ label, asset, onChange, onBusy }: {
  label: string;
  asset?: ImageAsset;
  onChange: (asset?: ImageAsset) => void;
  onBusy: (busy: boolean) => void;
}) {
  const request = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => { request.current += 1; }, []);

  async function stage(file: File) {
    const attempt = ++request.current;
    setBusy(true);
    onBusy(true);
    setError('');
    try {
      const next = await reviewSpritePng(file);
      if (attempt === request.current) onChange(next);
    } catch (failure) {
      if (attempt === request.current)
        setError(failure instanceof ImageImportError ? failure.message : 'The PNG could not be read.');
    } finally {
      if (attempt === request.current) {
        setBusy(false);
        onBusy(false);
      }
    }
  }

  return (
    <fieldset className="prompt-game__role">
      <legend>{label}</legend>
      <div className="prompt-game__sprite">
        {asset && <img src={asset.dataUrl} alt={`${label} sprite preview`} />}
        <span>{asset ? `${asset.name} · ${asset.width}×${asset.height}` : 'Default shape'}</span>
      </div>
      <label className="prompt-game__sprite-file">{label} PNG
        <input type="file" accept="image/png,.png" onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void stage(file);
        }} />
      </label>
      {(asset || busy) && <button className="btn" onClick={() => {
        request.current += 1;
        setBusy(false);
        onBusy(false);
        setError('');
        onChange();
      }}>Clear {label.toLowerCase()} image</button>}
      {busy && <p role="status">Reading {label.toLowerCase()} PNG…</p>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
