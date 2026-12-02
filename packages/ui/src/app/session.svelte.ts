import { CaseDocument, createCase, equal, parseCase, readSavedViews, type SavedViews, type State } from '@gridkit/library';
import { defaultStudy, type StateFile, type Study } from '@gridkit/library/gridkit';
import { json } from '../domain/views.js';
import { hasSolverChanges } from '../simulation/solver-fields.js';
import { fileName } from '../ui/files.js';
import { errorMessage } from '../ui/errors.js';

interface SessionOptions {
  confirmClose(): boolean | Promise<boolean>;
  stopRun(): Promise<void>;
}

/** What a case opens with: the states its runs may start from, the one they start from (the first by default), and its study. */
export interface Opening {
  readonly states?: readonly StateFile[];
  readonly state?: StateFile | null;
  readonly study?: Study | undefined;
}

/** Owns the open case, the states its runs may start from, and its study, in memory; files are saved only by explicit export. */
export class CaseSession {
  #document = $state.raw(new CaseDocument(createCase()));
  #file = $state('');
  #states = $state.raw<readonly StateFile[]>([]);
  #state = $state.raw<StateFile | null>(null);
  #values = $state.raw<State | null>(null);
  #stateError = $state('');
  #study = $state<Study>(defaultStudy());
  #mappings = $state.raw<SavedViews>({});
  /** What the case opened with, which Solver's changes are measured from. */
  #opened: { readonly state: StateFile | null; readonly study: Study } = { state: null, study: defaultStudy() };
  opened = $state(false);
  busy = $state(false);

  constructor(private options: SessionOptions) {}
  get document() { return this.#document; }
  /** The open case's file name, as a solver file beside it names it. */
  get file() { return this.#file; }
  /** The states its runs may start from: those kept beside it, and any given since. */
  get states() { return this.#states; }
  /** The state its runs start from; null starts them flat. */
  get state() { return this.#state; }
  /** What that state holds, once read; null without one, and until it is read. */
  get values() { return this.#values; }
  /** Why that state could not be read. */
  get stateError() { return this.#stateError; }
  get study() { return this.#study; }
  get mappings() { return this.#mappings; }
  get settingsChanged() {
    return this.#state !== this.#opened.state || hasSolverChanges(this.#study, this.#opened.study) || !equal(this.#mappings, this.#document.views);
  }
  /** Visual choices belong to the open case and can be exported explicitly. */
  updateMappings(value: SavedViews) { this.#mappings = readSavedViews(json(value)); }

  updateStudy(study: Study) { this.#study = study; }
  /** Starts the open case's runs from `state`, or flat without one. Its values are read behind it, for the views. */
  useState(state: StateFile | null) {
    this.#state = state; this.#values = null; this.#stateError = '';
    state?.values().then(values => { if (this.#state === state) this.#values = values; },
      (cause: unknown) => { if (this.#state === state) this.#stateError = errorMessage(cause, 'The state could not be read.'); });
  }
  /** Offers `states` beside those already offered, and starts from the first. */
  offerStates(states: readonly StateFile[]) {
    const first = states[0];
    if (!first) return;
    const choices = new Map(this.#states.map(state => [state.reference, state]));
    for (const state of states) choices.set(state.reference, state);
    this.#states = [...choices.values()];
    this.useState(choices.get(first.reference)!);
  }

  open(file: File, opening: Opening = {}) { return this.#replace(file, opening); }
  close() { return this.#replace(); }

  async #replace(file?: File, { states = [], state = states[0] ?? null, study = defaultStudy() }: Opening = {}) {
    if (this.busy) return false;
    this.busy = true;
    try {
      const document = new CaseDocument(file ? parseCase(await file.text()) : createCase());
      if (this.opened) {
        if (!file && !await this.options.confirmClose()) return false;
        await this.options.stopRun();
      }
      this.#document = document;
      this.#file = file ? file.name || `${fileName(document.info.header.case_name)}.case.json` : '';
      this.#states = states;
      this.useState(state);
      this.#mappings = document.views;
      this.#study = structuredClone(study);
      this.#opened = { state, study: structuredClone(study) };
      this.opened = !!file;
      return true;
    } finally { this.busy = false; }
  }
}
