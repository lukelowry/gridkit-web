import { CaseDocument, createCase, equal, parseCase, readSavedViews, type SavedViews } from '@gridkit/library';
import { defaultStudy, type Study } from '@gridkit/library/gridkit';
import type { NamedFile } from '@gridkit/solver';
import { json } from '../domain/views.js';
import { hasSolverChanges } from '../simulation/solver-fields.js';

interface SessionOptions {
  confirmReplace(next?: CaseDocument): boolean;
  stopRun(): Promise<void>;
}

/** Owns the open case, the state its runs start from, and its study, in memory; files are saved only by explicit export. */
export class CaseSession {
  #document = $state.raw(new CaseDocument(createCase()));
  #state = $state.raw<NamedFile | null>(null);
  #study = $state<Study>(defaultStudy());
  #mappings = $state.raw<SavedViews>({});
  opened = $state(false);
  busy = $state(false);

  constructor(private options: SessionOptions) {}
  get document() { return this.#document; }
  /** The state file runs of the open case start from; null starts them from what the case itself holds. */
  get state() { return this.#state; }
  get study() { return this.#study; }
  get mappings() { return this.#mappings; }
  get settingsChanged() {
    return this.#state !== null || hasSolverChanges(this.#study) || !equal(this.#mappings, this.#document.views);
  }
  /** Visual choices belong to this open view; the source case and its exports stay unchanged. */
  updateMappings(value: SavedViews) { this.#mappings = readSavedViews(json(value)); }

  updateStudy(study: Study) { this.#study = study; }
  /**
   * Starts the open case's runs from `file`, a state file, or from the case itself without one. The file is named for this use
   * of it and goes to the solver as it was given: it is neither read nor written here.
   */
  useState(file: Blob | null) { this.#state = file && { name: `${crypto.randomUUID()}.state.json`, open: () => file }; }

  open(file: File) { return this.#replace(file); }
  close() { return this.#replace(); }

  async #replace(file?: File) {
    if (this.busy) return false;
    this.busy = true;
    try {
      const document = new CaseDocument(file ? parseCase(await file.text()) : createCase());
      if (this.opened) {
        if (!this.options.confirmReplace(file ? document : undefined)) return false;
        await this.options.stopRun();
      }
      this.#document = document;
      this.#state = null;
      this.#mappings = document.views;
      this.#study = defaultStudy();
      this.opened = !!file;
      return true;
    } finally { this.busy = false; }
  }
}
