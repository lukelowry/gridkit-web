import { untrack } from 'svelte';
import { basename, CaseDocument, caseReadiness, createCase, equal, freezeJson, named, record, type ElementRecord, type Library } from '@gridkit/library';
import type { Models } from '@gridkit/library/models';
import {
  actionTime, defaultStudy, editableEvent, eventFor, withEvent, faultable, parseSolverFile, studyDownload, switchable, withOnlyEvent,
  type EventType, type Partition, type SolverFile, type StudyInput,
} from '@gridkit/library/gridkit';
import type { Solver } from '@gridkit/solver';
import type { Connection } from '../connection.svelte.js';
import { fileName, inputDownload, type Download } from '../downloads.js';
import { errorMessage } from '../errors.js';
import { inputName } from '../library/choices.js';
import { readsAt } from '../mappings/mappings.js';
import { paletteTokens } from '../mappings/defaults.js';
import { networkPlan, type NetworkPlan } from '../mappings/plan.js';
import { changedOption, type MarkOptions } from '../mappings/resolve.js';
import type { Command, Submenu } from '../menu.js';
import type { Notices } from '../notices.svelte.js';
import type { TableName } from '../preferences/definitions.js';
import { monitorOptions, resultPolicy } from '../preferences/renderer.js';
import type { PreferencesState } from '../preferences/state.svelte.js';
import { Geography } from '../rendering/geography.svelte.js';
import { caseInputs, type ReadInput } from '../simulation/compile.js';
import { eventActions } from '../simulation/solver-fields.js';
import type { RunSession } from '../simulation/run.svelte.js';
import { Simulation } from '../simulation/simulation.svelte.js';
import { modelColumns, monitorColumns, stateColumns } from '../table/columns.js';
import type { Columns } from '../table/rows.js';
import { TableSettings } from '../table/settings.svelte.js';
import type { Host } from '../workspace.svelte.js';
import { bindInput, choices } from './inputs.js';
import { openCase, type OpenCase } from './open-case.js';
import type { InspectedState, StudyCheck } from './protocol.js';
import { summaryOf } from './serve.js';

/** The open case owns its mapping edits, including explicit null overrides. */
class CaseMappings {
  options = $state.raw<MarkOptions>({});
  set(mark: string, path: string, value: unknown) { this.options = changedOption(this.options, mark, path, value); }
  clearPartition() {
    for (const [mark, options] of Object.entries(this.options)) for (const [path, value] of Object.entries(options))
      if (readsAt(path, value).some(read => read.output.startsWith('partition.'))) this.set(mark, path, undefined);
  }
  reset() { this.options = {}; }
}

/** What a session works with besides its case. */
export interface SessionOptions {
  readonly solver: Connection<Solver>;
  /** The library, whose geography a map draws on. */
  readonly library: Connection<Library>;
  readonly preferences: PreferencesState;
  readonly notices: Notices;
  /** The theme's colors, which the network draws with. */
  readonly colors: Host['colors'];
  /** Saves `item`, which `what` names, saying so or why not. */
  download(item: Download, what: string): Promise<void>;
  /** Opens a case in its worker; tests open it beside them. */
  readonly read?: typeof openCase;
}

/** What a case opens with: the states its runs may start from, the one they start from (the first by default), and its study. */
export interface Opening {
  readonly signal?: AbortSignal;
  readonly path?: string;
  readonly library?: Library;
  readonly partitions?: readonly StudyInput<'partition'>[];
  readonly partition?: StudyInput<'partition'> | null;
  readonly states?: readonly StudyInput<'state'>[];
  readonly state?: StudyInput<'state'> | null;
  readonly study?: SolverFile | undefined;
}

// What the views read while no case is open.
const closed = new CaseDocument(createCase()), closedSummary = summaryOf(closed);

/**
 * Owns the open case, the states its runs may start from, its study and the runs of it, and what the views draw of them, in
 * memory; files are saved only by explicit download.
 */
export class CaseSession {
  #case = $state.raw<OpenCase | null>(null);
  #path = $state('');
  #library: Library | undefined;
  #source = $state.raw<File | null>(null);
  #partitions = $state.raw<readonly StudyInput<'partition'>[]>([]);
  #partition = $state.raw<StudyInput<'partition'> | null>(null);
  #readingPartition: AbortController | undefined;
  #membership = $state.raw<Partition | null>(null);
  #partitionError = $state('');
  #states = $state.raw<readonly StudyInput<'state'>[]>([]);
  #state = $state.raw<StudyInput<'state'> | null>(null);
  #inspected = $state.raw<InspectedState | null>(null);
  #stateError = $state('');
  #loading: Promise<void> | undefined;
  #stateId = 0;
  #original = freezeJson(defaultStudy());
  #readInput: ReadInput | undefined;
  #study = $state.raw<SolverFile>(this.#original);
  mappings = $state.raw(new CaseMappings());
  stateTable = $state.raw(new TableSettings());
  busy = $state(false);
  /** The runs of the case's studies. */
  readonly simulation: Simulation;
  /** The geography a map of the case draws on. */
  readonly geography: Geography;
  readonly #options: SessionOptions;
  readonly #stop: () => void;
  #asking = 0;
  #askedModels: Models | null = null;
  #request = new AbortController();
  #importing: AbortController | undefined;

  constructor(options: SessionOptions) {
    this.#options = options;
    const { solver, library, preferences, notices } = options;
    this.simulation = new Simulation(solver, () => resultPolicy(preferences.site));
    this.geography = new Geography(library, preferences);
    this.#stop = $effect.root(() => {
      // The case follows the solver's models as it connects and reconnects.
      $effect(() => {
        const models = solver.value?.models ?? null;
        if (this.#source) untrack(() => this.#useModels(models).catch(error => notices.notify(errorMessage(error))));
      });
      // The engine checks the study wherever it changes: Solver's fields, its JSON, or an action on an element.
      $effect(() => {
        const request = this.#check;
        if (!request.opened) return;
        const abort = new AbortController();
        request.opened.ask('study', { study: request.study }, abort.signal).then(result => {
          if (!abort.signal.aborted) this.#checked = { request, result };
        }, (error: unknown) => {
          if (!abort.signal.aborted) this.#checked = { request, result: { selected: [], issues: [
            { path: [], message: errorMessage(error, 'Could not validate solver settings.') },
          ] } };
        });
        return () => abort.abort();
      });
      // A run records what the network's marks read of it, and draws them once its network is ready.
      $effect.pre(() => {
        const submitted = this.#ofCase(this.simulation.run);
        if (!submitted) { this.#installed = undefined; return; }
        const requested = this.runNetwork, fields = requested.sampled;
        untrack(() => submitted.sample(fields));
        if (submitted === this.shown && submitted.networkReady) this.#installed = { run: submitted, plan: requested };
      });
      $effect(() => {
        const run = this.simulation.run, monitor = this.monitor;
        untrack(() => run?.configureMonitor(monitor));
      });
      notices.watch(() => this.#stateError);
      notices.watch(() => this.#partitionError);
      notices.watch(() => this.simulation.preparationError);
      // A failed run offers its log. Its log comes after its failure, so the notice takes the link when it does. A run that recorded
      // nothing leaves nothing to show, so its results close then, its log still offered here.
      $effect(() => {
        const run = this.simulation.run, message = run?.error;
        if (run && (!message || message === run.openingError)) { untrack(() => notices.clear('simulation')); return; }
        if (!run || !message) return;
        const log = run.artifacts.find(artifact => artifact.name === 'log');
        untrack(() => {
          notices.notify(message, { key: 'simulation', ...log && 'href' in log && { link: { label: 'Download log', href: log.href, file: log.file } } });
          if (run.failed && !run.recorded && log && !this.simulation.shown && this.simulation.run === run) this.simulation.close();
        });
      });
    });
  }

  /** The open case; null while none is. */
  get case() { return this.#case; }
  /** The open case's document; an empty one while none is open. */
  get document() { return this.#case?.document ?? closed; }
  /** What the open case's worker read of its every row; an empty case's while none is open. */
  get summary() { return this.#case?.summary ?? closedSummary; }
  get caseName() { return this.document.info.header.case_name.trim() || 'Untitled'; }
  /** Why the case is unfinished, which downloading it shows first. */
  readonly issues = $derived(caseReadiness(this.document));
  /** The open case, unchanged. */
  get caseDownload(): Download {
    const source = this.#source;
    if (!source) throw new Error('No case is open.');
    return { file: this.file, write: output => source.stream().pipeTo(output) };
  }

  async #useModels(models: Models | null) {
    const open = this.#case;
    if (!open || this.#askedModels === models) return;
    this.#askedModels = models;
    const version = ++this.#asking;
    let next: OpenCase;
    try { next = await open.withModels(models); }
    catch (error) {
      if (open !== this.#case || version !== this.#asking) return;
      this.#askedModels = open.document.models;
      throw error;
    }
    if (open !== this.#case || version !== this.#asking) return;
    this.#case = next;
    if (this.#readingPartition) this.#selectPartition(this.#partition);
    if (this.#loading) { this.#selectState(this.#state); void this.readState(); }
  }

  destroy() {
    this.#stop();
    this.#request.abort();
    this.#readingPartition?.abort();
    this.#importing?.abort();
    this.simulation.close();
    this.#case?.close();
  }
  /** The open case's file name, as a solver file beside it names it. */
  get file() { return basename(this.#path); }
  /** That name without its kind: what the names of its states and solver files begin with. */
  readonly stem = $derived(named(this.file)?.stem ?? '');
  /** The states its runs may start from: those kept beside it, and any given since. */
  get states() { return this.#states; }
  /** The state its runs start from; null starts them flat. */
  get state() { return this.#state; }
  /** That state as the case's worker read it; null without one, and until it is read. */
  get inspected() { return this.#inspected; }
  /** Why that state could not be read. */
  get stateError() { return this.#stateError; }
  /** What is wrong with that state: why it could not be read, or where it would not start the case as it says. */
  readonly stateIssues = $derived(this.#stateError ? [this.#stateError] : this.#inspected?.issues ?? []);
  /** Offer each list and select its first file. Null clears an input. An absent or empty list leaves it alone. */
  selectInputs({ states = [], partitions = [] }: {
    states?: readonly StudyInput<'state'>[] | null;
    partitions?: readonly StudyInput<'partition'>[] | null;
  }) {
    if (this.studyJsonError || (states?.length === 0 && partitions?.length === 0)) return;
    const study = { ...this.#study };
    if (states === null) delete study.state_file;
    else if (states.length) {
      this.#states = choices(this.#path, this.#states, states);
      study.state_file = states[0]!.reference;
      if (this.#stateError) this.#selectState(null);
    }
    if (partitions === null) delete study.partition_file;
    else if (partitions.length) {
      this.#partitions = choices(this.#path, this.#partitions, partitions);
      study.partition_file = partitions[0]!.reference;
      if (this.#partitionError) this.#selectPartition(null);
    }
    this.#applyStudy(study, !!states?.length);
  }
  #selectState(state: StudyInput<'state'> | null) {
    this.#stateId++;
    this.#state = state;
    this.#inspected = null;
    this.#stateError = '';
    this.#loading = undefined;
  }
  readState = () => {
    const state = this.#state, open = this.#case;
    if (!state || !open) return;
    const id = this.#stateId;
    return this.#loading ??= (async () => open.ask('state', { file: await state.open(), id }))().then(inspected => {
      if (this.#stateId !== id) return;
      this.#inspected = inspected;
      if (!this.#states.includes(state)) this.#states = [...this.#states, state];
    }, (cause: unknown) => {
      if (this.#stateId === id) this.#stateError = errorMessage(cause, 'The state could not be read.');
    });
  };
  /** The saved starting states to choose from, and the download of the one chosen. */
  stateCommands(): Submenu {
    const { state: chosen, stem, stateIssues } = this;
    const choose = (state: StudyInput<'state'>): Command =>
      ({ label: inputName(state, stem, 'State'), checked: state === chosen, disabled: !!this.studyJsonError, run: () => this.selectInputs({ states: [state] }) });
    return {
      label: 'State', icon: stateIssues.length ? 'warning' : 'state', ...chosen && { detail: inputName(chosen, stem, 'State') },
      description: this.studyJsonError ? 'Finish editing Solver JSON first.' : stateIssues.join('\n') || undefined,
      groups: [
        this.#states.map(choose),
        [{ label: 'Download state', icon: 'download', disabled: !chosen,
          run: () => { if (chosen) void this.#options.download(inputDownload(chosen), 'State'); } }],
      ],
    };
  }

  get partitions() { return this.#partitions; }
  get partition() { return this.#partition; }
  get partitionError() { return this.#partitionError; }
  get membership() { return this.#membership; }
  readonly #busIndex = $derived(this.#membership && new Map(this.#membership.ids.map((id, i) => [id, i])));
  partitionOf(id: string) {
    const data = this.#membership, index = this.#busIndex?.get(id);
    if (!data || index === undefined) return '';
    const members = data.external.get(id);
    return members ? 'External, ' + members.map(i => data.leaves[i]!.label).join(', ')
      : 'Internal, ' + data.leaves[data.group[index]!]!.label;
  }
  #selectPartition(file: StudyInput<'partition'> | null) {
    this.#readingPartition?.abort();
    this.#readingPartition = undefined;
    if (this.#membership) this.mappings.clearPartition();
    this.#partition = file;
    this.#membership = null;
    this.#partitionError = '';
    const opened = this.#case;
    if (!file || !opened) return;
    const request = this.#readingPartition = new AbortController(), { signal } = request;
    void (async () => {
      try {
        const source = await file.open();
        signal.throwIfAborted();
        const result = await opened.ask('partition', { file: source }, signal);
        if (signal.aborted) return;
        this.#membership = result;
        if (!this.#partitions.includes(file)) this.#partitions = [...this.#partitions, file];
        void this.#options.notices.announce(`Partition loaded. ${result.leaves.length} partitions, ${result.external.size} external buses.`);
      } catch (cause) {
        if (!signal.aborted) this.#partitionError = `${basename(file.path)}. ${errorMessage(cause, 'The partition could not be read.')}`;
      } finally { if (request === this.#readingPartition) this.#readingPartition = undefined; }
    })();
  }
  partitionCommands(): Submenu {
    const file = this.#partition, membership = this.#membership;
    const name = (item: StudyInput<'partition'>) => inputName(item, this.stem, 'Partition');
    const disabled = !!this.studyJsonError;
    const choices = file && !this.#partitions.includes(file) ? [...this.#partitions, file] : this.#partitions;
    const selected = file && name(file);
    const detail = this.#partitionError ? 'Check file' : file && !membership ? 'Loading…' : selected ?? 'None';
    return {
      label: 'Partition', icon: this.#partitionError ? 'warning' : 'partition', detail,
      description: this.#partitionError || (disabled ? 'Finish editing Solver JSON first.' : undefined),
      groups: [
        [{ label: 'None', disabled, checked: !file && !this.#partitionError, run: () => this.selectInputs({ partitions: null }) },
          ...choices.map(item => ({ label: name(item), description: item.reference, disabled, checked: item === file,
            run: () => this.selectInputs({ partitions: [item] }) }))],
        [{ label: 'Download partition', icon: 'download', disabled: !file || !membership,
          run: () => { if (file) void this.#options.download(inputDownload(file), 'Partition'); } }],
      ],
    };
  }

  /** The study Solver edits, which a run takes as it starts. */
  get study(): Readonly<SolverFile> { return this.#study; }
  /** The study as Solver holds it, as a solver file to keep beside its case. */
  get solverDownload(): Download { return studyDownload(this.#study, this.#path, this.#state, this.#partition); }
  /** Resolve inputs from the accepted study. Opening defers the state read until a view needs it. */
  #applyStudy(study: SolverFile, inspectState = true) {
    const state = bindInput('state', study, this.#path, this.#library, this.#states, this.#state);
    const partition = bindInput('partition', study, this.#path, this.#library, this.#partitions, this.#partition);
    this.#study = freezeJson(study);
    this.#typed = null;
    if (state.file !== this.#state) this.#selectState(state.file);
    if (!state.file) this.#stateError = state.error;
    else if (inspectState) void this.readState();
    if (partition.file !== this.#partition) this.#selectPartition(partition.file);
    if (!partition.file) this.#partitionError = partition.error;
  }
  updateStudy(study: SolverFile) {
    if (!this.studyJsonError) this.#applyStudy($state.snapshot(study));
  }
  /** Copy the edited object and its parents. All other values are already frozen. */
  #edit(index: number | undefined, change: (target: Record<string, unknown>) => void) {
    if (this.studyJsonError) return;
    const next = { ...this.#study };
    if (index === undefined) change(next);
    else {
      if (!Array.isArray(next.events)) return;
      const event = record(next.events[index]);
      if (!event) return;
      const events = next.events.slice(), edited = { ...event };
      change(edited);
      events[index] = edited;
      next.events = events;
    }
    this.#applyStudy(next);
  }

  setStudyField(key: string, value: number | string | null | undefined, index?: number) {
    this.#edit(index, target => {
      if (value == null || value === '') delete target[key];
      else target[key] = value;
    });
  }
  addEvent(type: EventType) {
    const key = type.startsWith('fault') ? this.studyCheck?.bus : this.studyCheck?.branch;
    const row = key && this.document.get(key);
    if (!row || this.studyJsonError) return;
    const time = actionTime(this.#study), next = withEvent(this.#study, type, row);
    this.#applyStudy(next);
    return next.events.findLastIndex(event => editableEvent(event) && event.type === type && event.time === time);
  }
  removeEvent(index: number) {
    const { events } = this.#study;
    if (this.studyJsonError || !Array.isArray(events) || index < 0 || index >= events.length) return;
    this.#applyStudy({ ...this.#study, events: events.filter((_, i) => i !== index) });
  }
  sortEvents() {
    const { events } = this.#study;
    if (this.studyJsonError || !Array.isArray(events) || !events.every(editableEvent)) return;
    this.#applyStudy({ ...this.#study, events: [...events].sort((a, b) => a.time - b.time) });
  }
  chooseEventElement(index: number, id: string) {
    const row = this.document.get(id);
    if (!row) return;
    if (row.ref.collection === 'buses') this.setStudyField('bus', Number(row.value.number), index);
    else this.setStudyField('device', String(row.value.id), index);
  }
  changeEventType(index: number, oldType: EventType, type: EventType) {
    this.#edit(index, event => {
      const result = this.studyCheck, fault = type.startsWith('fault');
      const key = (fault === oldType.startsWith('fault') ? result?.selected[index] : undefined)
        ?? (fault ? result?.bus : result?.branch);
      const changed = eventFor(type, 0, key ? this.document.get(key) : undefined);
      for (const name of Object.keys(eventFor(oldType, 0))) if (!(name in changed)) delete event[name];
      for (const [name, value] of Object.entries(changed)) if (name !== 'time') event[name] = value;
    });
  }

  /** The study as Solver holds it, running `type` at `row` alone. */
  #actionStudy(type: EventType, row: ElementRecord) { return withOnlyEvent(this.#study, type, row); }
  /**
   * What `row` can run alone, in place of whatever was scheduled: a fault at a bus, or an opening on a line. It runs at once, so
   * Solver shows what ran, or `edit` opens it first for further edits.
   */
  actionCommands(row: ElementRecord, edit: (study: SolverFile) => void): Command[] {
    const type = faultable(row) ? 'fault_on' : switchable(row) ? 'out_of_service' : null;
    if (!type) return [];
    return [
      { label: type === 'fault_on' ? 'Simulate fault' : 'Simulate line opening', icon: eventActions[type].icon, disabled: !this.canRun,
        run: () => { if (this.runStudy(this.#actionStudy(type, row))) void this.#options.notices.announce('Simulation started.'); } },
      { label: 'More…', icon: 'solver', disabled: !!this.studyJsonError, run: () => edit(this.#actionStudy(type, row)) },
    ];
  }
  /** Reads a solver file into Solver: its study is also what Reset restores. */
  async importStudy(file: File) {
    this.#importing?.abort();
    const importing = this.#importing = new AbortController(), opened = this.#case, { notices } = this.#options;
    try {
      if (file.size > 1 << 20) throw new Error('A solver file must be smaller than 1 MiB.');
      const study = parseSolverFile(await file.text());
      if (importing.signal.aborted || opened !== this.#case) return;
      this.#original = freezeJson(study);
      this.#applyStudy(this.#original);
      notices.clear('solver-settings'); void notices.announce('Solver file imported.');
    } catch (cause) {
      if (!importing.signal.aborted && opened === this.#case) notices.notify(errorMessage(cause), { key: 'solver-settings' });
    }
  }
  /** Restores the study the case opened with, or the solver file imported since. */
  resetStudy() {
    this.#importing?.abort();
    this.#applyStudy(this.#original);
    this.#options.notices.clear('solver-settings'); void this.#options.notices.announce('Solver settings reset.');
  }
  // The study as the engine last checked it, and what it found.
  readonly #check = $derived({ opened: this.#case, study: this.#study });
  #checked = $state.raw<{ request: { opened: OpenCase | null; study: SolverFile }; result: StudyCheck }>();
  /** What the engine finds of the study as it stands: its issues by path, and the elements its events name. Undefined until read. */
  get studyCheck() { const checked = this.#checked; return checked?.request === this.#check ? checked.result : undefined; }

  /** Keep typed formatting and invalid drafts separate from the last accepted study. */
  #typed = $state.raw<{ text: string; error: string } | null>(null);

  get studyJson() { return this.#typed?.text ?? JSON.stringify(this.#study, null, 2); }
  get studyJsonError() { return this.#typed?.error ?? ''; }
  set studyJson(text: string) {
    try {
      this.#applyStudy(parseSolverFile(text));
      this.#typed = { text, error: '' };
    } catch (error) {
      this.#typed = { text, error: error instanceof SyntaxError
        ? 'Enter valid JSON. Check quotes, commas, and braces.' : errorMessage(error) };
    }
  }
  formatStudy() {
    if (!this.studyJsonError) this.#typed = null;
  }

  readonly #palette = $derived.by(() => {
    const { preferences, colors } = this.#options;
    void preferences.theme; void preferences.contrast;
    return colors(paletteTokens);
  });
  readonly #network = $derived.by(() => ({ document: this.document, summary: this.summary, state: this.#inspected, partition: this.#membership,
    preferences: this.#options.preferences, palette: this.#palette,
    layers: { ...this.#options.preferences.appearance, mappings: this.mappings.options } }));
  /** What the network draws of the case alone. */
  readonly caseNetwork = $derived(networkPlan(this.#network));
  /** What the network draws of the case as a run records it. */
  readonly runNetwork = $derived(networkPlan({ ...this.#network, simulation: true }));
  /** The plan mappings edit: the run's while one is shown, else the case's. */
  get plan(): NetworkPlan { return this.run ? this.runNetwork : this.caseNetwork; }
  #installed = $state.raw<{ run: RunSession; plan: NetworkPlan }>();
  /** What the network draws: the run's plan once the shown run's network has recorded it, else the case's. */
  get drawnPlan(): NetworkPlan {
    const shown = this.shown, installed = this.#installed;
    return shown && installed?.run === shown ? installed.plan : this.caseNetwork;
  }
  /** How the results plot draws: the site's settings, then the browser's. */
  readonly monitor = $derived.by(() => monitorOptions(this.#options.preferences.site.plot, this.#options.preferences.plot));

  readonly #model = $derived(modelColumns(this.document));
  readonly #stateColumns = $derived(stateColumns(this.#inspected));
  /**
   * What each table shows of a class: Model, what the case gives it; State, what its state gives it, then what the run shown
   * records of it at the time shown.
   */
  readonly columns: Readonly<Record<TableName, Columns>> = $derived.by(() => {
    const state = this.#stateColumns, values = this.run?.values ?? null;
    return { model: this.#model, state: target => [...state(target), ...monitorColumns(this.document, values, target)] };
  });

  #ofCase(run: RunSession | null) { return run?.document === this.document ? run : null; }
  /** The run whose results are shown, while it ran this case. */
  get shown() { return this.#ofCase(this.simulation.shown); }
  /** The run of this case whose results are shown, else the latest while none are. */
  get run() { return this.#ofCase(this.simulation.shown ?? this.simulation.run); }
  /** Where the results shown ran from, while a run would now start elsewhere: their state's name, and whether solver settings changed since. */
  readonly runSource = $derived.by(() => {
    const run = this.run;
    if (!run?.recorded) return null;
    const settings = !equal(this.#study, run.study) || this.#partition !== run.partition;
    return run.state === this.#state && !settings ? null : { state: run.state ? inputName(run.state, this.stem, 'State') : 'case initialization', settings };
  });
  /** An empty message means the current study can run. */
  get runBlocker(): string {
    const solver = this.#options.solver;
    if (!this.#case) return 'Open a case.';
    if (this.busy || this.simulation.busy) return 'Busy.';
    if (this.studyJsonError) return this.studyJsonError;
    if (this.#stateError) return this.#stateError;
    if (this.#state && !this.#inspected) return 'Reading the starting state…';
    if (this.#partitionError) return this.#partitionError;
    if (this.#partition && !this.#membership) return 'Reading the partition…';
    if (!solver.value) return solver.error || (solver.status === 'connecting' ? 'Connecting to solver…' : 'Simulation unavailable.');
    if (this.document.models !== solver.value.models) return 'Loading solver models…';
    return '';
  }
  get canRun() { return !this.runBlocker; }
  /** Runs the study as Solver holds it, or `next` in its place, from the session's state, recording what the network's mappings read. */
  runStudy(next?: SolverFile) {
    const opened = this.#case;
    if (!opened || !this.canRun) return false;
    if (next) this.updateStudy(next);
    if (!this.canRun) return false;
    const state = this.#state, inspected = this.#inspected;
    this.simulation.start({ opened, casePath: this.#path, initial: state && inspected ? { file: state, offline: inspected.offline } : null,
      partition: this.#partition, study: this.study, wanted: this.runNetwork.wanted, readInput: this.#readInput });
    return true;
  }

  open(file: File, opening: Opening = {}) { return this.#replace(file, opening); }
  close() { return this.#replace(); }

  async #replace(file?: File, { signal, path, partitions = [], partition = null, states = [], state = states[0] ?? null, study, library }: Opening = {}) {
    this.#request.abort();
    const request = this.#request = new AbortController();
    const active = signal ? AbortSignal.any([signal, request.signal]) : request.signal;
    this.busy = true;
    try {
      const supplied = study ? freezeJson($state.snapshot(study)) : undefined;
      const models = this.#options.solver.value?.models ?? null;
      const next = file ? await (this.#options.read ?? openCase)(file, models, active) : null;
      if (active.aborted) { next?.close(); active.throwIfAborted(); }
      if (this.#case) this.simulation.close();
      this.#importing?.abort();
      this.#case?.close();
      this.#case = next;
      this.#askedModels = models;
      this.mappings = new CaseMappings();
      this.stateTable = new TableSettings();
      this.#source = file ?? null;
      this.#path = next ? path ?? (file?.name || `${fileName(next.document.info.header.case_name)}.case.json`) : '';
      this.#library = library;
      this.#readInput = library ? caseInputs(library) : undefined;
      this.#selectState(null);
      this.#selectPartition(null);
      this.#states = choices(this.#path, states, state ? [state] : []);
      this.#partitions = choices(this.#path, partitions, partition ? [partition] : []);
      this.#original = supplied ?? defaultStudy(this.file, state?.reference, partition?.reference);
      this.#applyStudy(this.#original, false);
      return true;
    } finally { if (request === this.#request) this.busy = false; }
  }
}
