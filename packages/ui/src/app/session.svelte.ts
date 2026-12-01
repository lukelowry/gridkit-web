import { parseCase, readSavedViews, type SavedViews } from '@gridkit/library';
import { defaultStudy, type Study } from '@gridkit/library/gridkit';
import type { NamedFile } from '@gridkit/solver';
import { openCase } from './open-case.svelte.js';
import { json } from '../domain/views.js';

interface SessionOptions {
  confirmReplace(): boolean;
  stopRun(): Promise<void>;
}

/** Owns the open case, the state its runs start from, and its study, in memory; files are saved only by explicit export. */
export class CaseSession {
  #current = $state.raw(openCase());
  #state = $state.raw<NamedFile | null>(null);
  #study = $state<Study>(defaultStudy());
  #mappings = $state.raw<SavedViews>({});
  opened = $state(false);
  busy = $state(false);

  constructor(private options: SessionOptions) {}
  get current() { return this.#current; }
  /** The state file runs of the open case start from; null starts them from what the case itself holds. */
  get state() { return this.#state; }
  get study() { return this.#study; }
  get mappings() { return this.#mappings; }
  /** Visual choices belong to this open view; the source case and its exports stay unchanged. */
  updateMappings(value: SavedViews) { this.#mappings = readSavedViews(json(value)); }

  updateStudy(study: Study) { this.#study = study; }
  /**
   * Starts the open case's runs from `file`, a state file, or from the case itself without one. The file is named for this use
   * of it and goes to the solver as it was given: it is neither read nor written here.
   */
  useState(file: Blob | null) { this.#state = file && { name: `${crypto.randomUUID()}.state.json`, open: () => file }; }

  async open(file: File) {
    if (this.busy) return false;
    this.busy = true;
    try {
      const opened = openCase(parseCase(await file.text()));
      if (!this.options.confirmReplace()) return false;
      await this.options.stopRun();
      this.#current = opened;
      this.#state = null;
      this.#mappings = opened.document.views;
      this.#study = defaultStudy();
      this.opened = true;
      return true;
    } finally { this.busy = false; }
  }

  async close() {
    if (this.busy) return false;
    this.busy = true;
    try {
      await this.options.stopRun();
      this.#current = openCase();
      this.#state = null;
      this.#mappings = {};
      this.#study = defaultStudy();
      this.opened = false;
      return true;
    } finally { this.busy = false; }
  }
}
