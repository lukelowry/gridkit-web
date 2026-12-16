import { untrack } from 'svelte';
import { type StudyInput } from '../study/inputs.js';
import { basename, type Library } from 'library';
import {
  CaseDocument, Models, caseModels, caseFormat, caseStem, equal, freezeJson, withInputs, type ElementRecord, type Partition, type Solver,
  caseReader, studyFormat, type StudyFiles, type SolverFile,
} from 'solver';
import type { Solvers, SelectedSolver } from '../solvers.svelte.js';
import { fileName, inputDownload, type Download } from '../downloads.js';
import { errorMessage } from '../errors.js';
import type { LibraryCases } from '../library/cases.svelte.js';
import { inputName } from '../library/choices.js';
import { CaseMappings } from '../network/mappings.svelte.js';
import { paletteTokens } from '../network/defaults.js';
import { networkPlan, type NetworkPlan } from '../network/plan.js';
import type { Command, Submenu } from '../menu.js';
import type { Notices } from '../notices.svelte.js';
import type { TableName } from '../preferences/definitions.js';
import { monitorOptions, resultPolicy } from '../preferences/renderer.js';
import type { PreferencesState } from '../preferences/state.svelte.js';
import { partitionDescription } from '../network/partition.js';
import { Geography } from '../network/geography.svelte.js';
import { compilation, caseInputs, type ReadFile } from '../study/compile.js';
import { studyDownload } from '../study/files.js';
import type { RunSession } from '../simulation/run.svelte.js';
import { Simulation } from '../simulation/simulation.svelte.js';
import { modelColumns, monitorColumns, stateColumns } from '../table/columns.js';
import type { Columns } from '../table/rows.js';
import { TableSettings } from '../table/settings.svelte.js';
import type { Host } from '../workspace.svelte.js';
import { bindInput, choices } from './inputs.js';
import { caseFile, openCase, type OpenCase } from './open.svelte.js';
import { StudyEditor } from '../study/study.svelte.js';
import type { InspectedState } from './protocol.js';
import { summaryOf } from './worker.js';

type Input = StudyInput<'state'> | StudyInput<'partition'>;

/** What a session works with besides its case. */
export interface SessionOptions {
  readonly solvers: Pick<Solvers, 'selected' | 'adding'>;
  /** The library, whose geography a map draws on. */
  cases(): LibraryCases | null;
  readonly preferences: PreferencesState;
  readonly notices: Notices;
  /** The theme's colors, which the network draws with. */
  readonly colors: Host['colors'];
  /** Saves `item`, which `what` names, saying so or why not. */
  download(item: Download, what: string): Promise<void>;
  caseWorker(): Worker | MessagePort;
}

/** The study selects from the available inputs. */
interface Opening {
  readonly signal?: AbortSignal;
  readonly path?: string;
  readonly library?: Library;
  readonly partitions?: readonly StudyInput<'partition'>[];
  readonly states?: readonly StudyInput<'state'>[];
  readonly study?: SolverFile;
}

// What the views read while no case is open.

/**
 * Owns the open case, the states its runs may start from, its study and the runs of it, and what the views draw of them, in
 * memory; files are saved only by explicit download.
 */
export class CaseSession {
  #case = $state.raw<OpenCase | null>(null);
  #refreshing = $state(false);
  #preparing = $state(false);
  get solverBusy() { return this.simulation.busy || this.#preparing || this.#refreshing; }
  #modelError = $state.raw<{ solver: Solver; message: string } | null>(null);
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
  readonly study: StudyEditor;
  #readInput: ReadFile | undefined;
  #newMappings(): CaseMappings {
    return new CaseMappings(() => this.plan, () => this.run?.reference.outputsByTarget ?? null);
  }
  mappings = $state.raw(this.#newMappings());
  stateTable = $state.raw(new TableSettings());
  busy = $state(false);
  /** The runs of the case's studies. */
  readonly simulation: Simulation;
  /** The geography a map of the case draws on. */
  readonly geography: Geography;
  readonly #options: SessionOptions;
  readonly #closed: CaseDocument;
  readonly #closedSummary: ReturnType<typeof summaryOf>;
  readonly #stop: () => void;
  #request = new AbortController();

  constructor(options: SessionOptions) {
    this.#options = options;
    this.#closed = new CaseDocument(caseReader.network, caseReader.network.createCase());
    this.#closedSummary = summaryOf(this.#closed, new Map());
    const { cases, preferences, notices } = options;
    const inspection = () => options.solvers.selected[0]?.connection.value;
    this.study = new StudyEditor(() => this.#case, notices, (study, inspect) => this.#bindInputs(study, inspect));
    this.simulation = new Simulation(() => options.solvers.selected, () => resultPolicy(preferences.site));
    this.geography = new Geography(cases, preferences);
    this.#stop = $effect.root(() => {
      this.study.watch();
      // A case can precede its solver. Keep the same worker, selections and run when metadata arrives.
      $effect(() => {
        const opened = this.#case, client = inspection();
        if (!opened || !client || this.#refreshing || this.simulation.busy || this.#modelError?.solver === client) return;
        const models = client.formats.get(opened.format)?.models ?? Models.empty;
        if (opened.document.models.equals(models)) return;
        this.#modelError = null;
        this.#refreshing = true;
        opened.setModels(models).then(state => {
          if (client === inspection() && opened === this.#case && state?.id === this.#stateId) this.#inspected = state;
        }, (cause: unknown) => {
          if (client === inspection() && opened === this.#case) this.#modelError = { solver: client, message: errorMessage(cause, 'Could not load solver models.') };
        }).finally(() => { this.#refreshing = false; });
      });
      // Preload only endpoints with a resident case. Serialize changes within an endpoint.
      const loaded = new WeakMap<Solver, { opened: OpenCase; name: string; state: StudyInput<'state'> | null }>();
      const pending = new WeakMap<Solver, Promise<void>>();
      $effect(() => {
        const opened = this.#case;
        if (!opened || this.busy || this.#refreshing || this.simulation.busy) return;
        let current = true;
        const tasks = options.solvers.selected.flatMap(({ connection }) => {
          const client = connection.value, format = client?.formats.get(opened.format);
          if (!client?.loadCase || !format) return [];
          const state = format.states && client.loadState ? this.#state : null;
          if (state && !this.#inspected) void untrack(this.readState);
          const ready = this.#inspected ? state : null;
          const request = compilation(opened, client, this.runNetwork.wanted);
          const task = (pending.get(client) ?? Promise.resolve()).then(async () => {
            if (!current) return;
            const name = await opened.ask('input', request);
            if (!current) return;
            let last = loaded.get(client);
            if (last?.opened !== opened || last.name !== name) {
              await client.loadCase!(caseFile(opened, name));
              loaded.set(client, last = { opened, name, state: null });
            }
            if (current && ready && client.loadState && last.state !== ready) {
              last.state = null;
              await client.loadState({ name: await ready.name(), open: ready.open });
              last.state = ready;
            }
          }).catch(cause => { if (current) notices.notify(errorMessage(cause, 'Could not prepare the case.')); });
          pending.set(client, task);
          return [task];
        });
        if (!tasks.length) return;
        this.#preparing = true;
        void Promise.all(tasks).then(() => { if (current) this.#preparing = false; });
        return () => { current = false; this.#preparing = false; };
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
      notices.watch(() => this.#modelError && this.#modelError.solver === inspection() ? this.#modelError.message : '');
      notices.watch(() => this.#stateError);
      notices.watch(() => this.#partitionError);
      notices.watch(() => this.simulation.preparationError);
      // A failed run offers its log. Its log comes after its failure, so the notice takes the link when it does. A run that recorded
      // nothing leaves nothing to show, so its results close then, its log still offered here.
      $effect(() => {
        const run = this.simulation.run, message = run?.error;
        if (run && (!message || message === run.openingError)) { untrack(() => notices.clear('simulation')); return; }
        if (!run || !message) return;
        const log = run.executions.find(item => item.error)?.artifacts.find(artifact => artifact.name === 'log');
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
  get document() { return this.#case?.document ?? this.#closed; }
  /** What the open case's worker read of its every row; an empty case's while none is open. */
  get summary() { return this.#case?.summary ?? this.#closedSummary; }
  get caseName() { return this.document.details.name.trim() || 'Untitled'; }
  /** The open case, unchanged. */
  get caseDownload(): Download {
    const source = this.#source;
    if (!source) throw new Error('No case is open.');
    return { file: this.file, write: output => source.stream().pipeTo(output) };
  }

  destroy() {
    this.#stop();
    this.#request.abort();
    this.#readingPartition?.abort();
    this.study.cancelImport();
    this.simulation.close();
    this.#case?.close();
  }
  /** The open case's file name, as a solver file beside it names it. */
  get file() { return basename(this.#path); }
  /** That name without its kind: what the names of its states and solver files begin with. */
  readonly stem = $derived(caseStem(this.file));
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
    if (this.study.jsonError || (states?.length === 0 && partitions?.length === 0)) return;
    const changes: StudyFiles = {};
    if (states === null) changes.state = null;
    else if (states.length) {
      this.#states = choices(this.#path, this.#states, states);
      changes.state = states[0]!.reference;
      if (this.#stateError) this.#selectState(null);
    }
    if (partitions === null) changes.partition = null;
    else if (partitions.length) {
      this.#partitions = choices(this.#path, this.#partitions, partitions);
      changes.partition = partitions[0]!.reference;
      if (this.#partitionError) this.#selectPartition(null);
    }
    this.study.update(withInputs(this.study.value, changes), !!states?.length);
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
      this.#inspected ??= inspected;
      if (!this.#states.includes(state)) this.#states = [...this.#states, state];
    }, (cause: unknown) => {
      if (this.#stateId === id) this.#stateError = errorMessage(cause, 'The state could not be read.');
    });
  };
  #inputChoices(files: readonly Input[], selected: Input | null): Command[] {
    const choices = selected && !files.includes(selected) ? [...files, selected] : files;
    const disabled = !!this.study.jsonError;
    return choices.map(file => ({
      label: inputName(file, this.stem, file.kind === 'state' ? 'State' : 'Partition'),
      ...file.kind === 'partition' && { description: file.reference },
      checked: file === selected, disabled,
      run: () => this.selectInputs(file.kind === 'state' ? { states: [file] } : { partitions: [file] }),
    }));
  }
  /** The saved starting states to choose from, and the download of the one chosen. */
  stateCommands(): Submenu {
    const { state: chosen, stem, stateIssues } = this;
    return {
      label: 'State', icon: stateIssues.length ? 'warning' : 'state', ...chosen && { detail: inputName(chosen, stem, 'State') },
      description: this.study.jsonError ? 'Finish editing Solver JSON first.' : stateIssues.join('\n') || undefined,
      groups: [
        this.#inputChoices(this.#states, chosen),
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
    return data && index !== undefined ? partitionDescription(data, index) : '';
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
    const disabled = !!this.study.jsonError;
    const selected = file && inputName(file, this.stem, 'Partition');
    const detail = this.#partitionError ? 'Check file' : file && !membership ? 'Loading…' : selected ?? 'None';
    return {
      label: 'Partition', icon: this.#partitionError ? 'warning' : 'partition', detail,
      description: this.#partitionError || (disabled ? 'Finish editing Solver JSON first.' : undefined),
      groups: [
        [{ label: 'None', disabled, checked: !file && !this.#partitionError, run: () => this.selectInputs({ partitions: null }) },
          ...this.#inputChoices(this.#partitions, file)],
        [{ label: 'Download partition', icon: 'download', disabled: !file || !membership,
          run: () => { if (file) void this.#options.download(inputDownload(file), 'Partition'); } }],
      ],
    };
  }

  /** The study as Solver holds it, as a solver file to keep beside its case. */
  get solverDownload(): Download { return studyDownload(this.study.value, this.#path, this.#state, this.#partition); }
  /** Resolve inputs from the accepted study. Opening defers the state read until a view needs it. */
  #bindInputs(study: SolverFile, inspectState: boolean) {
    const state = bindInput('state', study, this.#path, this.#library, this.#states, this.#state);
    const partition = bindInput('partition', study, this.#path, this.#library, this.#partitions, this.#partition);
    if (state.file !== this.#state) this.#selectState(state.file);
    if (!state.file) this.#stateError = state.error;
    else if (inspectState) void this.readState();
    if (partition.file !== this.#partition) this.#selectPartition(partition.file);
    if (!partition.file) this.#partitionError = partition.error;
  }

  /**
   * What `row` can run alone, in place of whatever was scheduled: a fault at a bus, or an opening on a line. It runs at once, so
   * Solver shows what ran, or `edit` opens it first for further edits.
   */
  actionCommands(row: ElementRecord, edit: (study: SolverFile) => void): Command[] {
    const { schedule } = studyFormat;
    const type = schedule.quickAction(row);
    if (!type) return [];
    const next = schedule.add(this.study.value, type, row, 'replace').file;
    const action = schedule.actions[type];
    if (!action?.command) return [];
    return [
      { label: action.command, icon: action.icon, disabled: !!this.#blocker(next),
        run: () => { if (this.runStudy(next)) void this.#options.notices.announce('Simulation started.'); } },
      { label: 'More…', icon: 'solver', disabled: !!this.study.jsonError, run: () => edit(next) },
    ];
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

  #ofCase(run: RunSession | null) { return run?.opened === this.#case ? run : null; }
  /** The run whose results are shown, while it ran this case. */
  get shown() { return this.#ofCase(this.simulation.shown); }
  /** The run of this case whose results are shown, else the latest while none are. */
  get run() { return this.#ofCase(this.simulation.shown ?? this.simulation.run); }
  /** Which inputs differ between the displayed recording and the next study. */
  readonly runSource = $derived.by(() => {
    const run = this.run;
    if (!run?.recorded) return null;
    const solver = run.executions.filter(e => !this.#options.solvers.selected.some(s => s.choice.address === e.solver.address))
      .map(e => e.solver.name).join(', ');
    const settings = !equal(this.study.value, run.study) || this.#partition !== run.partition;
    const state = run.state === this.#state && !settings ? '' : run.state ? inputName(run.state, this.stem, 'State') : 'case initialization';
    return solver || state ? { solver, state, settings } : null;
  });
  readonly compatibility = $derived.by(() => this.#compatibility(this.study.value));

  #compatibility(study: SolverFile) {
    const { selected } = this.#options.solvers;
    for (const item of selected) {
      const issue = this.incompatibility(item, study);
      if (issue) return selected.length === 1 ? issue : item.choice.name + ' — ' + issue;
    }
    return '';
  }

  incompatibility(item: SelectedSolver, study = this.study.value) {
    const client = item.connection.value, opened = this.#case;
    if (!client || !opened) return '';
    const format = client.formats.get(opened.format);
    if (!format) return 'This solver cannot read this case format.';
    const classes = opened.document.targets.flatMap(t => t.collection === 'devices' && t.class ? [t.class] : []);
    const models = caseModels(opened.format, format.models);
    const missing = classes.filter(name => !models.get(name));
    if (missing.length) return `Unsupported models for this solver: ${missing.join(', ')}.`;
    if (!this.#state && classes.some(name => models.get(name)?.requiresState)) return 'Select a starting state to simulate this case.';
    if (this.#state && !format.states) return 'This solver cannot use a separate state file for this case.';
    if (this.#partition && !format.partitions) return 'Clear the partition to run this solver.';
    const event = studyFormat.events(study).find(e => !format.events.includes(e.type));
    return event ? `This solver does not support the ${event.type} event.` : '';
  }

  /** A quick action replaces the schedule. Check the events it will actually submit. */
  #blocker(next?: SolverFile): string {
    const { selected } = this.#options.solvers;
    const client = selected[0]?.connection.value;
    if (!this.#case) return 'Open a case.';
    if (this.busy || this.simulation.busy) return 'Busy.';
    if (this.#options.solvers.adding) return 'Connecting to solver…';
    if (this.#preparing) return 'Preparing case…';
    if (this.study.jsonError) return this.study.jsonError;
    if (this.#stateError) return this.#stateError;
    if (this.#state && !this.#inspected) return 'Reading the starting state…';
    if (this.#partitionError) return this.#partitionError;
    if (this.#partition && !this.#membership) return 'Reading the partition…';
    if (!next && this.study.eventScheduleError) return this.study.eventScheduleError;
    const issue = next ? studyFormat.validate(next)[0] : this.study.issues[0];
    if (issue) return studyFormat.issueLabel(issue);
    for (const { choice, connection } of selected)
      if (!connection.value) return connection.error || `Connecting to ${choice.name}…`;
    if (!client) return 'Select a solver.';
    if (this.#modelError?.solver === client) return this.#modelError.message;
    const issueWithSolver = next ? this.#compatibility(next) : this.compatibility;
    if (issueWithSolver) return issueWithSolver;
    const format = client.formats.get(this.#case.format);
    if (this.#refreshing || !format || !this.document.models.equals(format.models)) return 'Loading solver models…';
    return '';
  }
  readonly runBlocker = $derived(this.#blocker());
  get canRun() { return !this.runBlocker; }
  /** Runs the study as Solver holds it, or `next` in its place, from the session's state, recording what the network's mappings read. */
  runStudy(next?: SolverFile) {
    const opened = this.#case;
    if (!opened || (next ? this.#blocker(next) : this.runBlocker)) return false;
    if (next) this.study.update(next);
    if (!this.canRun) return false;
    const state = this.#state, inspected = this.#inspected;
    this.simulation.start({ opened, casePath: this.#path, initial: state && inspected ? { file: state, offline: inspected.offline } : null,
      partition: this.#partition, study: this.study.value, wanted: this.runNetwork.wanted, readInput: this.#readInput });
    return true;
  }

  open(file: File, opening: Opening = {}) { return this.#replace(file, opening); }
  close() { return this.#replace(); }

  async #replace(file?: File, { signal, path, partitions = [], states = [], study, library }: Opening = {}) {
    this.#request.abort();
    const request = this.#request = new AbortController();
    const active = signal ? AbortSignal.any([signal, request.signal]) : request.signal;
    this.busy = true;
    try {
      const supplied = study ? freezeJson($state.snapshot(study)) : undefined;
      const format = file && caseFormat(file.name);
      const sources = format === 'andes' && library ? await Promise.all(library.inventory.files
        .filter(item => /\.(csv|xlsx)$/i.test(item.path)).map(item => library.read(item.path, { signal: active }))) : [];
      active.throwIfAborted();
      const next = file && format ? await openCase(file, active, this.#options.caseWorker(),
        this.#options.solvers.selected[0]?.connection.value?.formats.get(format)?.models, sources) : null;
      if (active.aborted) { next?.close(); active.throwIfAborted(); }
      if (this.#case) this.simulation.close();
      this.#case?.close();
      this.#case = next;
      this.#modelError = null;
      this.mappings = this.#newMappings();
      this.stateTable = new TableSettings();
      this.#source = file ?? null;
      this.#path = next ? path ?? (file?.name || `${fileName(next.document.details.name)}.case.json`) : '';
      this.#library = library;
      this.#readInput = library ? caseInputs(library) : undefined;
      this.#selectState(null);
      this.#selectPartition(null);
      this.#states = states;
      this.#partitions = partitions;
      this.study.open(supplied ?? studyFormat.create({ case: this.file, state: states[0]?.reference }));
      return true;
    } finally { if (request === this.#request) this.busy = false; }
  }
}
