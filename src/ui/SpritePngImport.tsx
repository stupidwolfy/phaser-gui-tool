import { useEffect, useRef, useState } from 'react';
import { ImageImportError, reviewSpritePng } from '../core/assets';
import type { ImageAsset } from '../core/schema';
import { useEditorStore } from '../core/store';
import './SpritePngImport.css';

export function SpritePngImport({ spriteId }: { spriteId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn btn--block" onClick={() => setOpen(true)}>Review sprite PNG…</button>
      {open && <SpritePngReview key={spriteId} spriteId={spriteId} onClose={() => setOpen(false)} />}
    </>
  );
}

function SpritePngReview({ spriteId, onClose }: { spriteId: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef(0);
  const [project] = useState(() => useEditorStore.getState().project);
  const [asset, setAsset] = useState<ImageAsset | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { dialog.current?.showModal(); }, []);

  async function stage(file: File) {
    const attempt = ++request.current;
    const current = () => request.current === attempt && dialog.current?.open;
    setAsset(null);
    setError('');
    setBusy(true);
    try {
      const reviewed = await reviewSpritePng(file);
      if (current()) {
        setAsset(reviewed);
        setName(reviewed.name);
      }
    } catch (failure) {
      if (current()) setError(failure instanceof ImageImportError ? failure.message : 'The PNG could not be read.');
    } finally {
      if (current()) setBusy(false);
    }
  }

  function commit(useOnImage: boolean) {
    if (!asset || !name.trim()) return;
    const editor = useEditorStore.getState();
    if (editor.project !== project) {
      setError('The project changed while you were reviewing. Close and reopen the review to add the PNG.');
      return;
    }
    editor.addAsset({ ...asset, name: name.trim() }, useOnImage ? spriteId : undefined);
    dialog.current?.close();
  }

  return (
    <dialog className="templates sprite-png-review" ref={dialog} aria-label="Review pixel sprite"
      onClose={onClose} onKeyDown={event => event.stopPropagation()}
      onPaste={event => {
        const image = Array.from(event.clipboardData.files).find(file => file.type.startsWith('image/'));
        if (!image) return;
        event.preventDefault();
        void stage(image);
      }}>
      <h2>Review pixel sprite</h2>
      <p>Choose or paste a still PNG up to 256×256 pixels and 512 KiB. The file stays on this device.</p>
      <label className="sprite-png-review__field">Choose PNG file
        <input type="file" accept="image/png,.png" onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void stage(file);
        }} />
      </label>
      {busy && <p role="status">Reading PNG…</p>}
      {error && <p className="hint--error" role="alert">{error}</p>}
      {asset && <>
        <figure className="sprite-png-review__figure">
          <img src={asset.dataUrl} alt="Sprite preview" />
          <figcaption>{asset.width}×{asset.height} native pixels</figcaption>
        </figure>
        <label className="sprite-png-review__field">Asset name
          <input type="text" value={name} onChange={event => setName(event.target.value)} />
        </label>
      </>}
      <button className="btn btn--primary" disabled={!asset || !name.trim()} onClick={() => commit(true)}>
        Use on this image
      </button>
      <button className="btn" disabled={!asset || !name.trim()} onClick={() => commit(false)}>Add to Assets</button>
      <button className="btn" onClick={() => dialog.current?.close()}>Cancel</button>
    </dialog>
  );
}
