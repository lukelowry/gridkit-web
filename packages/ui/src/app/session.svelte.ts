import { CaseDocument, createCase, named, parseCase, stateIssues, type State } from '@gridkit/library';
import type { Models } from '@gridkit/library/models';
import { defaultStudy, type StateFile, type Study } from '@gridkit/library/gridkit';
import { hasSolverChanges } from '../simulation/solver-fields.js';
import { fileName } from '../ui/files.js';
import { errorMessage } from '../ui/errors.js';
import { changedOption, type MarkOptions } from '../mappings/resolve.js';
import { TableSettings } from '../table/settings.svelte.js';

/** The open case owns its mapping edits, including explicit null overrides. */
export class CaseMappings {
  options = $state.raw<MarkOptions>({});
  set(mark: string, path: string, value: unknown) { this.options = changedOption(this.options, mark, path, value); }
  reset() { this.options = {}; }
}

interface SessionOptions {
  models(): Models | null;
  confirmClose(next?: string): boolean | Promise<boolean>;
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
  /** What the case opened with, which Solver's changes are measured from. */
  #opened: { readonly state: StateFile | null; readonly study: Study } = { state: null, study: defaultStudy() };
  mappings = $state.raw(new CaseMappings());
  stateTable = $state.raw(new TableSettings());
  opened = $state(false);
  busy = $state(false);

  constructor(private options: SessionOptions) {}
  // Rebinding restores the same case identities and leaves the active state and study alone.
  readonly document = $derived.by(() => {
    const current = this.#document, models = this.options.models();
    return current.models === models ? current : new CaseDocument(current.export(), models);
  });
  /** The open case's file name, as a solver file beside it names it. */
  get file() { return this.#file; }
  /** That name without its kind: what the names of its states and solver files begin with. */
  readonly stem = $derived(named(this.#file)?.stem ?? '');
  /** The states its runs may start from: those kept beside it, and any given since. */
  get states() { return this.#states; }
  /** The state its runs start from; null starts them flat. */
  get state() { return this.#state; }
  /** What that state holds, once read; null without one, and until it is read. */
  get values() { return this.#values; }
  /** Why that state could not be read. */
  get stateError() { return this.#stateError; }
  /** What is wrong with that state: why it could not be read, or where it would not start the case as it says. */
  readonly stateIssues = $derived(this.#stateError ? [this.#stateError]
    : this.#values ? stateIssues(this.document, this.#values).map(issue => issue.message) : []);
  get study() { return this.#study; }
  get settingsChanged() {
    return this.#state !== this.#opened.state || hasSolverChanges(this.#study, this.#opened.study);
  }

  updateStudy(study: Study) { this.#study = study; }
  /** Chooses the state the open case's runs start from; null starts them flat. Its values are read behind it, for the views. */
  chooseState(state: StateFile | null) {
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
    this.chooseState(choices.get(first.reference)!);
  }

  open(file: File, opening: Opening = {}) { return this.#replace(file, opening); }
  close() { return this.#replace(); }

  async #replace(file?: File, { states = [], state = states[0] ?? null, study = defaultStudy() }: Opening = {}) {
    if (this.busy) return false;
    this.busy = true;
    try {
      const document = new CaseDocument(file ? parseCase(await file.text()) : createCase(), this.options.models());
      const initialStudy = $state.snapshot(study);
      const activeStudy = structuredClone(initialStudy);
      if (this.opened) {
        if (!await this.options.confirmClose(file?.name)) return false;
        await this.options.stopRun();
      }
      this.#document = document;
      this.mappings = new CaseMappings();
      this.stateTable = new TableSettings();
      this.#file = file ? file.name || `${fileName(document.info.header.case_name)}.case.json` : '';
      this.#states = states;
      this.chooseState(state);
      this.#study = activeStudy;
      this.#opened = { state, study: initialStudy };
      this.opened = !!file;
      return true;
    } finally { this.busy = false; }
  }
}
