import { useEffect, useRef, useState } from 'react';
import webLLMLicense from '../../node_modules/@mlc-ai/web-llm/LICENSE?url';
import { layoutDescriptions, type RunProfile } from '../core/padRun';
import { examplePrompts, parseBlueprint, promptLimit, suggestRunGenre } from './blueprint';
import { runGenreLabels, type GenerationMessage, type GenerationRequest, type RunGenre } from './protocol';
import './promptGame.css';

const consentKey = 'phaser-gui-tool:prompt-game:download:qwen-32ff081';

export default function PromptGameDialog({ onClose, onApply }: {
  onClose: () => void;
  onApply: (profile: RunProfile, genre: RunGenre) => boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const worker = useRef<Worker | null>(null);
  const deadline = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [prompt, setPrompt] = useState('');
  const [genreOverride, setGenreOverride] = useState<RunGenre>();
  const genre = genreOverride ?? suggestRunGenre(prompt);
  const [consent, setConsent] = useState(() => {
    try { return localStorage.getItem(consentKey) === 'yes'; }
    catch { return false; }
  });
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState('');
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState('');
  const [blueprint, setBlueprint] = useState<RunProfile | null>(null);

  function stopWorker() {
    clearTimeout(deadline.current);
    worker.current?.terminate();
    worker.current = null;
  }

  useEffect(() => {
    dialog.current?.showModal();
    return stopWorker;
  }, []);

  function fail(message: string) {
    stopWorker();
    setRunning(false);
    setProgress(undefined);
    setStatus('');
    setError(message);
  }

  function generate() {
    if (running || !prompt.trim()) return;
    setError('');
    setBlueprint(null);
    if (!navigator.gpu) {
      setError('WebGPU is unavailable. Open the editor in a current desktop browser with hardware acceleration enabled.');
      return;
    }
    if (!consent) {
      setConsent(true);
      try { localStorage.setItem(consentKey, 'yes'); } catch { /* Consent still applies to this dialog. */ }
    }
    setRunning(true);
    setStatus('Preparing the local model…');
    try {
      const active = worker.current ?? new Worker(new URL('./prompt-game.worker.ts', import.meta.url), { type: 'module' });
      worker.current = active;
      active.onerror = () => {
        if (worker.current === active) fail('The model worker could not start. Reload the editor and try again.');
      };
      active.onmessage = ({ data }: MessageEvent<GenerationMessage>) => {
        if (worker.current !== active) return;
        if (data.kind === 'progress') {
          setProgress(data.progress);
          setStatus(data.text);
        } else if (data.kind === 'generating') {
          setProgress(undefined);
          setStatus('Generating your blueprint on this device…');
        } else if (data.kind === 'error') {
          fail(data.message);
        } else {
          clearTimeout(deadline.current);
          setRunning(false);
          setProgress(undefined);
          try {
            setBlueprint(parseBlueprint(data.output));
            setStatus('Blueprint ready for review.');
          } catch (error) {
            setStatus('');
            setError((error as Error).message);
          }
        }
      };
      deadline.current = setTimeout(() => fail('Local generation timed out. Check the connection if downloading, or try a shorter prompt.'), 240_000);
      const request: GenerationRequest = { prompt: prompt.trim(), genre };
      active.postMessage(request);
    } catch {
      fail('The model worker could not start. Reload the editor and try again.');
    }
  }

  return (
    <dialog className="templates prompt-game" ref={dialog} aria-labelledby="prompt-game-title" onClose={onClose}
      onKeyDown={event => event.stopPropagation()}>
      <h2 id="prompt-game-title">Generate a 2D game from a prompt</h2>
      <p>Describe a small game in English. Request a top-down arena, lanes or pillars layout, or a side-view platformer with jumping. Qwen2.5 0.5B runs in your browser over WebGPU.</p>
      <p>The first generation downloads about 291 MB and caches the model in this browser. The model can download again if the cache is cleared. Your prompt stays on this device.</p>
      <a href={webLLMLicense} target="_blank" rel="noopener noreferrer">WebLLM license</a>
      <label htmlFor="prompt-game-text">Game prompt</label>
      <textarea id="prompt-game-text" rows={3} maxLength={promptLimit} value={prompt} disabled={running}
        onChange={event => { setPrompt(event.target.value); setBlueprint(null); setError(''); setStatus(''); }} />
      <div className="prompt-game__actions">
        {Object.entries(examplePrompts).map(([name, example]) => <button key={name} className="btn" disabled={running}
          onClick={() => { setPrompt(example); setGenreOverride(undefined); setBlueprint(null); setError(''); setStatus(''); }}>
          Try {name} example
        </button>)}
      </div>
      <label htmlFor="prompt-game-genre">Game genre</label>
      <select id="prompt-game-genre" value={genre} disabled={running}
        onChange={event => setGenreOverride(event.target.value as RunGenre)}>
        {Object.entries(runGenreLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      {status && <p role="status">{status}</p>}
      {progress !== undefined && <progress aria-label="Model load progress" max={1} value={progress} />}
      {error && <p role="alert">{error}</p>}
      {blueprint && <section aria-label="Blueprint preview">
        <h3>{blueprint.title}</h3>
        <p>{genre === 'platformer' ? 'Steps — use the jump button to climb platforms.' : layoutDescriptions[blueprint.layout ?? 'arena']}</p>
        <p>Collect {blueprint.pickups} · {blueprint.collectible} · {blueprint.points} points each</p>
        <p>Avoid {blueprint.hazard} · {blueprint.health} starting HP</p>
        <p>Palette {blueprint.palette} · Movement {blueprint.speed}</p>
      </section>}
      <div className="prompt-game__actions">
        {running ? <button className="btn" onClick={() => {
          stopWorker(); setRunning(false); setProgress(undefined); setStatus('Generation canceled.');
        }}>Cancel generation</button> : (
          <button className="btn btn--primary" disabled={!prompt.trim()} onClick={generate}>
            {consent ? 'Generate locally' : 'Download model and generate'}
          </button>
        )}
        {blueprint && <button className="btn" onClick={() => {
          if (onApply(blueprint, genre)) dialog.current?.close();
        }}>Apply to new project</button>}
        <button className="btn" onClick={() => dialog.current?.close()}>Close</button>
      </div>
    </dialog>
  );
}
