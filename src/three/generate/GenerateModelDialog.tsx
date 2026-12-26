import { useEffect, useRef, useState } from 'react';
import { Box3, MathUtils, Sphere, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createStage } from '../runtime.js';
import { loadGLB, type LoadedModel } from '../glb.js';
import { makeNode } from '../model';
import { clearModelFiles, missingModelBytes, modelSize } from './artifacts';
import type { GenerateRequest, GenerateUpdate } from './protocol';
import GenerateWorker from './generate.worker?worker&inline';
import './generate.css';

type Result = Extract<GenerateUpdate, { kind: 'done' }>;
const mb = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

function ModelPreview({ model }: { model: LoadedModel }) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!host.current) return;
    try {
      const stage = createStage(host.current);
      stage.canvas.setAttribute('aria-label', 'Generated model preview');
      stage.setNodes([
        { ...makeNode('model', 'preview'), assetId: 'preview', position: [0, 0, 0] },
        { ...makeNode('light', 'light'), position: [2, 4, 3] },
      ], new Map([['preview', model]]));
      const sphere = new Box3().setFromObject(stage.objects.get('preview')!).getBoundingSphere(new Sphere());
      const distance = sphere.radius * 1.2 / Math.sin(MathUtils.degToRad(stage.camera.fov / 2));
      stage.camera.position.copy(new Vector3(1, 0.7, -1.7).normalize().multiplyScalar(distance).add(sphere.center));
      stage.scene.traverse((object) => { object.castShadow = false; });
      const orbit = new OrbitControls(stage.camera, stage.canvas);
      orbit.target.copy(sphere.center);
      orbit.minDistance = sphere.radius * 0.8;
      orbit.maxDistance = sphere.radius * 12;
      orbit.update();
      orbit.addEventListener('change', stage.render);
      stage.render();
      return () => { orbit.dispose(); stage.dispose(); };
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not display the model preview.');
    }
  }, [model]);
  return <div className="model-generation__preview" ref={host}>{error && <p role="alert">{error}</p>}</div>;
}

export function GenerateModelDialog({ onClose, onAdd }: {
  onClose: () => void;
  onAdd: (name: string, bytes: ArrayBuffer) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const job = useRef<Worker | null>(null);
  const preview = useRef<LoadedModel | null>(null);
  const [result, setResult] = useState<{ mesh: Result; model: LoadedModel }>();
  const [image, setImage] = useState<File>();
  const [remaining, setRemaining] = useState<number>();
  const [consent, setConsent] = useState(false);
  const [running, setRunning] = useState(false);
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState('');
  const [received, setReceived] = useState<number>();
  const [error, setError] = useState('');

  function checkCache() {
    void missingModelBytes().then(setRemaining, () => setError('Browser model storage is unavailable.'));
  }

  useEffect(() => {
    dialog.current?.showModal();
    checkCache();
    return () => {
      job.current?.terminate();
      job.current = null;
      preview.current?.dispose();
      preview.current = null;
    };
  }, []);

  function cancel() {
    job.current?.terminate();
    job.current = null;
    setRunning(false);
    setReceived(undefined);
    setMessage('Generation canceled.');
    setConsent(false);
    checkCache();
  }

  function failure(detail: string) {
    job.current?.terminate();
    job.current = null;
    setError(detail);
    setMessage('');
    setReceived(undefined);
    setRunning(false);
    setConsent(false);
    checkCache();
  }

  function start() {
    if (!image || remaining === undefined || (remaining > 0 && !consent)) return;
    setError('');
    setMessage('Checking WebGPU and the image…');
    setReceived(undefined);
    setRunning(true);
    let instance: Worker;
    try {
      instance = new GenerateWorker();
    } catch {
      failure('The local generator worker could not start.');
      return;
    }
    job.current = instance;
    instance.onerror = (event) => failure(event.message || 'The local generator worker stopped unexpectedly.');
    instance.onmessage = ({ data }: MessageEvent<GenerateUpdate>) => {
      if (job.current !== instance) return;
      if (data.kind === 'status') {
        setReceived(undefined);
        setMessage(data.message);
      } else if (data.kind === 'download') {
        setReceived(data.received);
        setMessage(`Model files ready: ${mb(data.received)} of ${mb(modelSize)}`);
      } else if (data.kind === 'error') {
        failure(data.message);
      } else {
        instance.terminate();
        void loadGLB(data.glb).then((model) => {
          if (job.current !== instance) {
            model.dispose();
            return;
          }
          job.current = null;
          preview.current = model;
          setResult({ mesh: data, model });
          setRunning(false);
          setReceived(undefined);
          setMessage('');
          checkCache();
        }, (problem: unknown) => {
          if (job.current === instance) failure(problem instanceof Error ? problem.message : 'Could not read the generated GLB.');
        });
      }
    };
    const request: GenerateRequest = { image, download: consent };
    instance.postMessage(request);
  }

  async function add() {
    if (!result || adding) return;
    setAdding(true);
    setError('');
    try {
      const name = image?.name.replace(/\.png$/i, '').slice(0, 90) || 'Generated model';
      await onAdd(name, result.mesh.glb);
      onClose();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not add the generated model.');
      setAdding(false);
    }
  }

  async function removeDownload() {
    try {
      await clearModelFiles();
      setRemaining(modelSize);
      setConsent(false);
      setMessage('Model files removed.');
    } catch {
      setError('Could not clear the model cache.');
    }
  }

  return (
    <dialog ref={dialog} className="templates model-generation" aria-labelledby="model-generation-title"
      onCancel={(event) => { event.preventDefault(); if (!adding) onClose(); }}>
      <h2 id="model-generation-title">Generate 3D Asset</h2>
      {result ? (
        <>
          <ModelPreview model={result.model} />
          <p>{result.mesh.triangles.toLocaleString()} triangles · {result.mesh.seconds.toFixed(1)} s · WebGPU ({result.mesh.adapter})</p>
          <button type="button" className="btn btn--primary" disabled={adding} onClick={() => void add()}>Add to Asset Library</button>
        </>
      ) : (
        <>
          <p>Use a transparent PNG cutout of a single object. TripoSR generates a colored mesh on this device.</p>
          <label>
            PNG cutout
            <input type="file" accept=".png,image/png" disabled={running} onChange={(event) => {
              setImage(event.target.files?.[0]);
              setError('');
            }} />
          </label>
          {remaining === 0 && <p>Model files cached.</p>}
          {!!remaining && (
            <label>
              <input type="checkbox" checked={consent} disabled={running} onChange={(event) => setConsent(event.target.checked)} />
              Allow downloading {mb(remaining)} of model files from Hugging Face.
            </label>
          )}
          <p>The first run can also load the 28.7 MB ONNX runtime from the editor. Your image stays on this device.</p>
          {running ? <button type="button" className="btn" onClick={cancel}>Cancel generation</button>
            : <button type="button" className="btn btn--primary" disabled={!image || remaining === undefined || (!!remaining && !consent)}
                onClick={start}>Generate locally</button>}
        </>
      )}
      {message && <p role="status">{message}</p>}
      {received !== undefined && <progress aria-label="Model download" max={modelSize} value={received} />}
      {error && <p role="alert">{error}</p>}
      {remaining !== undefined && remaining < modelSize && !running && !adding &&
        <button type="button" className="btn" onClick={() => void removeDownload()}>Remove cached model</button>}
      <button type="button" className="btn" disabled={adding} onClick={onClose}>Close</button>
    </dialog>
  );
}
