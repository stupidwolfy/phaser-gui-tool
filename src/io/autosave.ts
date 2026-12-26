import type { Project } from '../core/schema';
import { parseProject, serializeProject } from './fileIO';

const DRAFT_KEY = 'phaser-gui-tool:draft:v1';
const DEBOUNCE_MS = 800;

export interface DraftStatus {
  state: 'empty' | 'pending' | 'saved' | 'recovered' | 'failed';
  message: string;
}

export const emptyDraft: DraftStatus = { state: 'empty', message: 'No browser draft' };

function time(at: number) {
  return new Date(at).toLocaleTimeString([], { hour12: false });
}

/** One debounced writer for this editor. New and successful Open are the
 * only document boundaries. Undo and file saves stay in the same document. */
export class DraftCheckpoint<T extends object> {
  private timer?: ReturnType<typeof setTimeout>;
  private checkpoint: string | null = null;
  private pending = false;

  constructor(
    private report: (status: DraftStatus) => void,
    private key: string,
    private parse: (raw: string) => T,
    private serialize: (draft: T & { draftSavedAt: number }) => string,
  ) {}

  restore(): T | null {
    try {
      const raw = localStorage.getItem(this.key);
      if (raw === null) return null;
      const project = this.parse(raw);
      // Old v1 drafts have no timestamp. parseProject strips browser-only
      // metadata, so it never enters history, downloads or generated games.
      const at = JSON.parse(raw).draftSavedAt;
      this.checkpoint = Number.isFinite(at) ? time(at) : '';
      this.report({
        state: 'recovered',
        message: `Recovered browser draft ${this.checkpoint} · Newer edits may be missing`,
      });
      return project;
    } catch {
      this.report({ state: 'failed', message: 'Cannot read browser draft · Save to a file' });
      return null;
    }
  }

  cancel() {
    clearTimeout(this.timer);
    this.pending = false;
  }

  /** If a known checkpoint cannot be retired, keep the current document
   * and its pending write rather than letting it reappear after replacement. */
  discard(): boolean {
    try {
      localStorage.removeItem(this.key);
    } catch {
      if (this.checkpoint !== null) return false;
    }
    this.cancel();
    this.checkpoint = null;
    this.report(emptyDraft);
    return true;
  }

  schedule(project: T) {
    clearTimeout(this.timer);
    if (!this.pending) this.report({ state: 'pending', message: 'Browser draft pending' });
    this.pending = true;
    this.timer = setTimeout(() => {
      this.pending = false;
      const draftSavedAt = Date.now();
      const draft = { ...project, draftSavedAt };
      try {
        // One atomic replacement. A failed setItem leaves the previous
        // snapshot and its timestamp intact, even when no more keys fit.
        localStorage.setItem(this.key, this.serialize(draft));
      } catch (error) {
        const full = error instanceof DOMException && error.name === 'QuotaExceededError';
        const last = this.checkpoint === null ? 'No checkpoint' : `Last checkpoint ${this.checkpoint}`;
        this.report({
          state: 'failed',
          message: `Browser draft failed${full ? ' (storage full)' : ''} · ${last} · Save to a file`,
        });
        return;
      }
      this.checkpoint = time(draftSavedAt);
      this.report({ state: 'saved', message: `Browser draft saved ${this.checkpoint}` });
    }, DEBOUNCE_MS);
  }
}

export class BrowserDraft extends DraftCheckpoint<Project> {
  constructor(report: (status: DraftStatus) => void) {
    super(report, DRAFT_KEY, parseProject, serializeProject);
  }
}
