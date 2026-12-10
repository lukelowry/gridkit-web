import { caseInputs, type ReadInput } from '../simulation/compile.js';
import { inspectedStates, queries } from './case-queries.js';
import { CaseDocument, createCase, named, resolve, stateIssues, type Library, type State } from '@gridkit/library';
import type { Models } from '@gridkit/library/models';
import { defaultStudy, stateFile, type StateFile, type SolverFile } from '@gridkit/library/gridkit';
import { fileName } from '../ui/files.js';
import { errorMessage } from '../ui/errors.js';
import { changedOption, type MarkOptions } from '../mappings/resolve.js';
import { openCase, type OpenCase } from './open-case.js';
import { TableSettings } from '../table/settings.svelte.js';

/** The open case owns its mapping edits, including explicit null overrides. */
export class CaseMappings {
  options = $state.raw<MarkOptions>({});
  set(mark: string, path: string, value: unknown) { this.options = changedOption(this.options, mark, path, value); }
  reset() { this.options = {}; }
}

interface SessionOptions {
  models(): Models | null;
  closeRun(): void;
  read?: typeof openCase;
}

/** What a case opens with: the states its runs may start from, the one they start from (the first by default), and its study. */
export interface Opening {
  readonly signal?: AbortSignal;
  readonly path?: string;
  readonly library?: Library;
  readonly states?: readonly StateFile[];
  readonly state?: StateFile | null;
  readonly study?: SolverFile | undefined;
}

/** Owns the open case, the states its runs may start from, and its study, in memory; files are saved only by explicit export. */
export class CaseSession {
  #document = $state.raw(new CaseDocument(createCase()));
  #file = $state('');
  #path = '';
  #library: Library | undefined;
  #source = $state.raw<File | null>(null);
  get source() { return this.#source; }
  #states = $state.raw<readonly StateFile[]>([]);
  #state = $state.raw<StateFile | null>(null);
  #values = $state.raw<State | null>(null);
  #stateError = $state('');
  #loading: Promise<void> | undefined;
  #stateId = 0;
  #original: SolverFile = defaultStudy();
  readInput: ReadInput | undefined;
  #study = $state<SolverFile>(defaultStudy());
  mappings = $state.raw(new CaseMappings());
  stateTable = $state.raw(new TableSettings());
  opened = $state(false);
  busy = $state(false);

  constructor(private options: SessionOptions) {}
  #owner: OpenCase | undefined;
  #binding = 0;
  #askedModels: Models | null = null;
  #request = new AbortController();
  get document() { return this.#document; }

  async bindModels(models: Models | null) {
    const owner = this.#owner;
    if (!owner || this.#askedModels === models) return;
    this.#askedModels = models;
    const version = ++this.#binding;
    let next: CaseDocument;
    try { next = await owner.bind(models); }
    catch (error) {
      if (owner !== this.#owner || version !== this.#binding) return;
      this.#askedModels = this.#document.models;
      throw error;
    }
    if (owner !== this.#owner || version !== this.#binding) return;
    this.#document = next;
    if (this.#loading) { this.#selectState(this.#state); void this.readState(); }
  }

  destroy() { this.#request.abort(); this.#owner?.close(); }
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
    : this.#values ? inspectedStates.get(this.#values)?.issues ?? stateIssues(this.document, this.#values).map(issue => issue.message) : []);
  get study() { return this.#study; }

  updateStudy(study: SolverFile) {
    this.#study = study;
    const reference = study.state_file;
    const path = typeof reference === 'string' && reference ? resolve(this.#path, reference) : undefined;
    if (path && this.#state?.path === path) return;
    let next = path ? this.#states.find(file => resolve(this.#path, file.reference) === path) ?? null : null;
    if (path && !next && this.#library) next = stateFile(this.#library, path, this.#path);
    if (next !== this.#state) { this.#selectState(next); void this.readState(); }
  }
  importStudy = (study: SolverFile) => {
    this.#original = structuredClone($state.snapshot(study));
    this.resetStudy();
  };
  resetStudy = () => this.updateStudy(structuredClone(this.#original));
  /** Chooses the state the open case's runs start from; null starts them flat. Its values are read behind it, for the views. */
  chooseState(state: StateFile | null) {
    if (state) this.#study.state_file = state.reference;
    else delete this.#study.state_file;
    this.#selectState(state);
    void this.readState();
  }
  #selectState(state: StateFile | null) {
    this.#stateId++;
    this.#state = state;
    this.#values = null;
    this.#stateError = '';
    this.#loading = undefined;
  }
  readState = () => {
    const state = this.#state;
    if (!state) return;
    const id = this.#stateId, document = this.document, owner = queries.get(document);
    return this.#loading ??= (async () => {
      if (!owner) return state.values();
      const result = await owner.ask('state', { file: await state.open(), id });
      inspectedStates.set(result.state, { document, id, fields: result.fields, issues: result.issues });
      return result.state;
    })().then(values => {
      if (this.#stateId !== id) return;
      this.#values = values;
      if (!this.#states.includes(state)) this.#states = [...this.#states, state];
    }, (cause: unknown) => {
      if (this.#stateId === id) this.#stateError = errorMessage(cause, 'The state could not be read.');
    });
  };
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

  async #replace(file?: File, { signal, path, states = [], state = states[0] ?? null, study, library }: Opening = {}) {
    this.#request.abort();
    const request = this.#request = new AbortController();
    const active = signal ? AbortSignal.any([signal, request.signal]) : request.signal;
    this.busy = true;
    try {
      const models = this.options.models();
      const owner = file && await (this.options.read ?? openCase)(file, models, active);
      if (active.aborted) { owner?.close(); active.throwIfAborted(); }
      const document = owner?.document ?? new CaseDocument(createCase(), models);
      if (this.opened) this.options.closeRun();
      this.#owner?.close();
      this.#owner = owner;
      this.#askedModels = models;
      this.#document = document;
      this.mappings = new CaseMappings();
      this.stateTable = new TableSettings();
      this.#source = file ?? null;
      this.#file = file ? file.name || `${fileName(document.info.header.case_name)}.case.json` : '';
      this.#path = path ?? this.#file;
      this.#states = states;
      this.#selectState(state);
      this.#library = library;
      this.readInput = library ? caseInputs(library, this.#path) : undefined;
      this.#original = study ? structuredClone($state.snapshot(study)) : defaultStudy(this.#file, state?.reference);
      this.#study = structuredClone(this.#original);
      this.opened = !!file;
      return true;
    } finally { if (request === this.#request) this.busy = false; }
  }
}
