import { readSnapshot, reference, retireSnapshot, stageSnapshot } from './largeDraft';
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
  private revision = 0;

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
      return this.recover(raw);
    } catch {
      this.report({ state: 'failed', message: 'Cannot read browser draft · Save to a file' });
      return null;
    }
  }

  protected recover(raw: string) {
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
  }

  protected commit(raw: string, _current: () => boolean): void | Promise<void> {
    localStorage.setItem(this.key, raw);
  }

  cancel() {
    this.revision++;
    clearTimeout(this.timer);
    this.pending = false;
  }

  /** If a known checkpoint cannot be retired, keep the current document
   * and its pending write rather than letting it reappear after replacement. */
  discard(requireRemoval = false): boolean {
    try {
      localStorage.removeItem(this.key);
    } catch {
      if (this.checkpoint !== null || requireRemoval) return false;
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
    const revision = ++this.revision;
    const current = () => this.revision === revision;
    this.timer = setTimeout(async () => {
      const draftSavedAt = Date.now();
      const draft = { ...project, draftSavedAt };
      try {
        const writing = this.commit(this.serialize(draft), current);
        if (writing) await writing;
        if (!current()) return;
        this.pending = false;
      } catch (error) {
        if (!current()) return;
        this.pending = false;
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
  private snapshot: string | null = null;

  constructor(report: (status: DraftStatus) => void) {
    super(report, DRAFT_KEY, parseProject, serializeProject);
  }

  async open() {
    try {
      this.snapshot = reference(localStorage.getItem(DRAFT_KEY));
    } catch {
      return super.restore();
    }
    const id = this.snapshot;
    if (!id) return super.restore();
    const raw = await readSnapshot(id);
    if (localStorage.getItem(DRAFT_KEY) !== id) throw new Error('Draft changed during recovery');
    return this.recover(raw);
  }

  override discard() {
    // Also guard a failed recovery, where there is no parsed checkpoint yet.
    if (this.snapshot) {
      try {
        if (localStorage.getItem(DRAFT_KEY) !== this.snapshot) return false;
      } catch { return false; }
    }
    if (!super.discard(this.snapshot !== null)) return false;
    retireSnapshot(this.snapshot);
    this.snapshot = null;
    return true;
  }

  protected override commit(raw: string, current: () => boolean) {
    try {
      localStorage.setItem(DRAFT_KEY, raw);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'QuotaExceededError')) throw error;
      return this.spill(raw, current);
    }
    retireSnapshot(this.snapshot);
    this.snapshot = null;
  }

  private async spill(raw: string, current: () => boolean) {
    const before = localStorage.getItem(DRAFT_KEY);
    const id = await stageSnapshot(raw);
    try {
      // No await between checking the document and publishing its reference.
      // New/Open/Apply and subsequent edits invalidate this revision.
      if (!current()) return;
      if (localStorage.getItem(DRAFT_KEY) !== before) throw new Error('Draft changed during save');
      localStorage.setItem(DRAFT_KEY, id);
      retireSnapshot(this.snapshot);
      this.snapshot = id;
    } finally {
      if (this.snapshot !== id) retireSnapshot(id);
    }
  }
}
