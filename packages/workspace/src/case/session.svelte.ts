import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { studyInput, type StudyInput, type StudyInputKind } from '../study/inputs.js';
import { basename, named, pickedFiles, type Library } from 'library';
import {
  caseFormat, caseStem, equal, withInputs, type ElementRecord, type Partition, type Solver,
  studyFormat, type StudyFiles, type SolverFile,
} from 'solver';
import { handleSolverFailure, type SolverTarget, type Solvers } from '../solvers.svelte.js';
import { fileName, inputDownload, type Download } from '../downloads.js';
import { errorMessage } from '../errors.js';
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
import { caseInputs, unsupportedReason, type ReadFile } from '../study/compile.js';
import { studyDownload } from '../study/files.js';
import { prepare, type RunRequest } from '../study/prepare.js';
import type { RunSession } from '../simulation/run.svelte.js';
import { Simulation } from '../simulation/simulation.svelte.js';
import { modelColumns, monitorColumns, stateColumns } from '../table/columns.js';
import type { Columns } from '../table/rows.js';
import { TableSettings } from '../table/settings.svelte.js';
import type { Host } from '../workspace.svelte.js';
import { bindInput, choices } from './inputs.js';
import { openCase, type OpenCase } from './open.svelte.js';
import { StudyEditor } from '../study/study.svelte.js';
import type { InspectedState } from './protocol.js';

type Input = StudyInput<'state'> | StudyInput<'partition'>;

/** What a session works with besides its case. */
export interface SessionOptions {
  readonly solvers: Pick<Solvers, 'all' | 'added' | 'adding'>;
  readonly preferences: PreferencesState;
  readonly notices: Notices;
  /** The theme's colors, which the network draws with. */
  readonly colors: Host['colors'];
  /** Saves `item`, which `what` names, saying so or why not. */
  download(item: Download, what: string): Promise<void>;
  caseWorker(): Worker | MessagePort;
}

/** The study selects from the available inputs. */
export interface Opening {
  readonly signal?: AbortSignal;
  readonly path?: string;
  readonly library?: Library;
  readonly partitions?: readonly StudyInput<'partition'>[];
  readonly states?: readonly StudyInput<'state'>[];
  readonly study?: SolverFile;
}

// A translator may support only a subset of the models in a case.
function inspection(solvers: SessionOptions['solvers'], format: string) {
  for (const { connection } of solvers.all) {
    const client = connection.value;
    if (client?.formats.get(format)?.native) return client;
  }
}

/**
 * Owns the open case, the states its runs may start from, its study and the runs of it, and what the views draw of them, in
 * memory; files are saved only by explicit download.
 */
export class CaseSession {
  readonly case: OpenCase;
  #refreshing = $state(false);
  #modelError = $state.raw<{ solver: Solver; message: string } | null>(null);
  readonly #path: string;
  readonly #library: Library | undefined;
  readonly #source: File;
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
  readonly #readInput: ReadFile | undefined;
  readonly mappings = new CaseMappings(() => this.plan, () => this.simulation.run?.reference.outputsByTarget ?? null);
  readonly stateTable = new TableSettings();
  readonly simulation: Simulation;
  readonly #options: SessionOptions;
  readonly #stop: () => void;

  static async create(file: File, options: SessionOptions, opening: Opening = {}) {
    const { signal = new AbortController().signal, library } = opening;
    signal.throwIfAborted();
    const format = caseFormat(file.name);
    const sources = format === 'andes' && library ? await Promise.all(library.inventory.files
      .filter(item => /\.(csv|xlsx)$/i.test(item.path)).map(item => library.read(item.path, { signal }))) : [];
    signal.throwIfAborted();
    const models = inspection(options.solvers, format)?.formats.get(format)?.models;
    const opened = await openCase(file, signal, options.caseWorker(), models, sources);
    try {
      signal.throwIfAborted();
      return new CaseSession(opened, file, options, opening);
    } catch (cause) {
      opened.close();
      throw cause;
    }
  }

  private constructor(opened: OpenCase, file: File, options: SessionOptions, { library, path, states = [], partitions = [], study }: Opening) {
    this.case = opened;
    this.#options = options;
    this.#source = file;
    this.#path = path ?? (file.name || `${fileName(opened.document.details.name)}.case.json`);
    this.#library = library;
    this.#readInput = library ? caseInputs(library) : undefined;
    this.#states = states;
    this.#partitions = partitions;
    const { preferences, notices, solvers } = options;
    const clientForCase = () => inspection(solvers, opened.format);
    this.study = new StudyEditor(opened, this.#path, study ?? studyFormat.create({ case: this.file, state: states[0]?.reference }),
      notices, (study, inspect) => this.#bindInputs(study, inspect));
    this.simulation = new Simulation(() => this.#solvers, () => resultPolicy(preferences.site));
    this.#stop = $effect.root(() => {
      this.study.watch();
      $effect(() => {
        for (const target of this.#selection.keys()) if (!solvers.all.includes(target)) this.#selection.delete(target);
      });
      // A case can precede its solver. Keep the same worker, selections and run when metadata arrives.
      $effect(() => {
        const client = clientForCase();
        if (!client || this.#refreshing || this.simulation.busy || this.#modelError?.solver === client) return;
        const models = client.formats.get(opened.format)!.models;
        if (opened.document.models.equals(models)) return;
        this.#modelError = null;
        this.#refreshing = true;
        opened.setModels(models).then(state => {
          if (client === clientForCase() && state?.id === this.#stateId) this.#inspected = state;
        }, (cause: unknown) => {
          if (client === clientForCase()) this.#modelError = { solver: client, message: errorMessage(cause, 'Could not load solver models.') };
        }).finally(() => { this.#refreshing = false; });
      });
      // Coalesce edits while an endpoint is busy. A foreground run waits only for its own active preparation.
      const prepared = new WeakMap<Solver, string>();
      $effect(() => {
        if (this.#refreshing || this.simulation.busy || this.study.jsonError) return;
        const targets = this.#solvers.filter(item => item.connection.value?.prepare);
        if (!targets.length) return;
        if (this.#state && !this.#inspected) { void untrack(this.readState); return; }
        const request = this.#runRequest();
        let current = true;
        const timer = setTimeout(() => {
          for (const target of targets) {
            const client = target.connection.value;
            if (!client?.prepare) continue;
            const load = async () => {
              if (!current) return;
              const { settings, files } = await prepare(client, target.choice.address, request);
              if (!current) return;
              const selection = client.formats.get(opened.format)?.states && !request.initial
                ? { system_model_file: settings.system_model_file } : settings;
              const key = JSON.stringify(selection);
              if (prepared.get(client) === key) return;
              prepared.delete(client);
              await client.prepare!(selection, files);
              prepared.set(client, key);
            };
            // Only a lost session or a changed manifest invalidates the client during preparation.
            target.loading = (target.loading ?? Promise.resolve()).then(load).catch(cause => {
              prepared.delete(client);
              handleSolverFailure(target, client, cause);
            });
          }
        }, 100);
        return () => { current = false; clearTimeout(timer); };
      });
      // A run records what the network's marks read of it, and draws them once its network is ready.
      $effect.pre(() => {
        const shown = this.simulation.shown, views = this.simulation.views;
        if (!views.length) { this.#installed = undefined; return; }
        const requested = this.runNetwork, fields = requested.sampled;
        untrack(() => { for (const run of views) run.sample(fields); });
        if (shown?.networkReady) this.#installed = { run: shown, plan: requested };
      });
      $effect(() => {
        const views = this.simulation.views, monitor = this.monitor;
        untrack(() => { for (const run of views) run.configureMonitor(monitor); });
      });
      notices.watch(() => this.#modelError && this.#modelError.solver === clientForCase() ? this.#modelError.message : '');
      notices.watch(() => this.#stateError);
      notices.watch(() => this.#partitionError);
      // Show the latest failure independently of the recordings still available for analysis.
      $effect(() => {
        const run = this.simulation.latest, message = run?.error;
        if (run && (!message || message === run.openingError)) { untrack(() => notices.clear('simulation')); return; }
        if (!run || !message) return;
        const log = run.recordings.attempts.find(item => item.error)?.artifacts.find(artifact => artifact.name === 'log');
        untrack(() => {
          notices.notify(message, { key: 'simulation', ...log && 'href' in log && { link: { label: 'Download log', href: log.href, file: log.file } } });
        });
      });
    });
  }

  get document() { return this.case.document; }
  get summary() { return this.case.summary; }
  get caseName() { return this.document.details.name.trim() || 'Untitled'; }
  /** The open case, unchanged. */
  get caseDownload(): Download {
    const source = this.#source;
    return { file: this.file, write: output => source.stream().pipeTo(output) };
  }

  destroy() {
    this.#stop();
    this.#readingPartition?.abort();
    this.study.cancelImport();
    this.simulation.close();
    this.case.close();
    for (const key of ['simulation', 'solver-settings', 'inputs']) this.#options.notices.clear(key);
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
  /** Pickers require the requested kind. Ignore drops containing anything other than study inputs. */
  importInputs(files: readonly File[], expected?: StudyInputKind) {
    if (!files.length) return;
    const { notices } = this.#options;
    try {
      const library = pickedFiles(files);
      const states: StudyInput<'state'>[] = [], partitions: StudyInput<'partition'>[] = [];
      for (const { path } of library.inventory.files) {
        const kind = named(path)?.kind;
        if (expected && kind !== expected) throw new Error(`Choose only .${expected}.json files.`);
        if (kind === 'state') states.push(studyInput(kind, library, path));
        else if (kind === 'partition') partitions.push(studyInput(kind, library, path));
        else return;
      }
      if (this.study.jsonError) throw new Error('Finish editing Solver JSON before opening inputs.');
      notices.clear('inputs');
      this.selectInputs({ states, partitions });
      if (states.length) void notices.announce(states.length === 1 ? 'State opened.' : 'States opened.');
    } catch (cause) { notices.notify(errorMessage(cause), { key: 'inputs' }); }
  }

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
    const state = this.#state;
    if (!state) return;
    const id = this.#stateId;
    return this.#loading ??= (async () => this.case.ask('state', { file: await state.open(), id }))().then(inspected => {
      if (this.#stateId !== id) return;
      this.#inspected ??= inspected;
      if (!this.#states.includes(state)) this.#states = [...this.#states, state];
    }, (cause: unknown) => {
      if (this.#stateId === id) this.#stateError = errorMessage(cause, 'The state could not be read.');
    });
  };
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
    if (!file) return;
    const request = this.#readingPartition = new AbortController(), { signal } = request;
    void (async () => {
      try {
        const source = await file.open();
        signal.throwIfAborted();
        const result = await this.case.ask('partition', { file: source }, signal);
        if (signal.aborted) return;
        this.#membership = result;
        if (!this.#partitions.includes(file)) this.#partitions = [...this.#partitions, file];
        void this.#options.notices.announce(`Partition loaded. ${result.leaves.length} partitions, ${result.external.size} external buses.`);
      } catch (cause) {
        if (!signal.aborted) this.#partitionError = `${basename(file.path)}. ${errorMessage(cause, 'The partition could not be read.')}`;
      } finally { if (request === this.#readingPartition) this.#readingPartition = undefined; }
    })();
  }
  /** The inputs offered for this case and the one the study currently names. */
  inputCommands(kind: StudyInputKind, pick: (kind: StudyInputKind) => void): Submenu {
    const state = kind === 'state', label = state ? 'State' : 'Partition';
    const selected = state ? this.#state : this.#partition;
    const known: readonly Input[] = state ? this.#states : this.#partitions;
    const files = selected && !known.includes(selected) ? [...known, selected] : known;
    const error = state ? this.#stateError : this.#partitionError;
    const warning = state ? this.stateIssues.join('\n') : error;
    const loading = !state && !!selected && !this.#membership;
    const disabled = !!this.study.jsonError;

    // A picked file and a library file may have the same short name but distinct study references.
    const counts = new Map<string, number>([['None', 1]]);
    const named = files.map(file => {
      const name = inputName(file, this.stem, label);
      counts.set(name, (counts.get(name) ?? 0) + 1);
      return { file, name };
    });
    const options: Command[] = named.map(({ file, name }) => ({
      label: counts.get(name) === 1 ? name : file.reference, description: file.reference,
      checked: file === selected, disabled,
      run: () => this.selectInputs(file.kind === 'state' ? { states: [file] } : { partitions: [file] }),
    }));
    const detail = error ? 'Check file' : loading ? 'Loading…' : options.find(item => item.checked)?.label ?? 'None';
    return {
      label, icon: warning ? 'warning' : kind, detail,
      description: warning || (disabled ? 'Finish editing Solver JSON first.' : undefined),
      groups: [
        [{ label: 'None', disabled, checked: !selected && !error,
          run: () => this.selectInputs(state ? { states: null } : { partitions: null }) }, ...options],
        [
          { label: `Open ${kind}…`, icon: 'open', disabled, run: () => pick(kind) },
          { label: `Download ${kind}`, icon: 'download', disabled: !selected || !!error || loading,
            run: () => { if (selected) void this.#options.download(inputDownload(selected), label); } },
        ],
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
      { label: action.command, icon: action.icon, disabled: !!this.#blocker(next) || !this.#solvers.length,
        run: () => { if (this.runStudy({ study: next })) void this.#options.notices.announce('Simulation started.'); } },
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
  readonly runNetwork = $derived.by(() => networkPlan({ ...this.#network, simulation: true, signals: this.simulation.run?.signals }));
  /** The plan mappings edit: the run's while one is shown, else the case's. */
  get plan(): NetworkPlan { return this.simulation.run ? this.runNetwork : this.caseNetwork; }
  #installed = $state.raw<{ run: RunSession; plan: NetworkPlan }>();
  /** What the network draws: the run's plan once the shown run's network has recorded it, else the case's. */
  get drawnPlan(): NetworkPlan {
    const shown = this.simulation.shown, installed = this.#installed;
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
    const state = this.#stateColumns, values = this.simulation.run?.values ?? null, signals = this.simulation.run?.signals;
    return { model: this.#model, state: target => [...state(target), ...monitorColumns(this.document, values, target, signals?.(target))] };
  });

  /** Which inputs differ between the displayed recording and the next study. */
  readonly runSource = $derived.by(() => {
    const run = this.simulation.run;
    if (!run?.recorded) return null;
    const solver = run.recordings.current.filter(e => !this.#options.solvers.all.some(s => s.choice.address === e.solver.address))
      .map(e => e.solver.name).join(', ');
    const settings = !equal(this.study.value, run.study) || this.#partition !== run.partition;
    const state = run.state === this.#state && !settings ? '' : run.state ? inputName(run.state, this.stem, 'State') : 'case initialization';
    return solver || state ? { solver, state, settings } : null;
  });
  /** The solvers that cannot simulate the open case's models, and why. */
  readonly unsupported: ReadonlyMap<SolverTarget, string> = $derived.by(() => {
    return new Map(this.#options.solvers.all.flatMap(target => {
      const { connection } = target, client = connection.value;
      const reason = connection.status === 'ended' ? connection.error : client && unsupportedReason(this.case, client);
      return reason ? [[target, reason] as const] : [];
    }));
  });
  // Deployment solvers participate by default. Adding an endpoint only discovers its manifest.
  #selection = new SvelteMap<SolverTarget, boolean>();
  included(target: SolverTarget) {
    return target.connection.status !== 'ended' && (this.#selection.get(target) ?? !this.#options.solvers.added.includes(target));
  }
  include(target: SolverTarget, enabled: boolean) {
    if (this.#options.solvers.all.includes(target)) this.#selection.set(target, enabled);
  }
  readonly #solvers = $derived.by(() => this.#options.solvers.all.filter(target =>
    this.included(target) && !this.unsupported.has(target)));
  /** A quick action replaces the schedule. Check the events it will actually submit. */
  #blocker(next?: SolverFile): string {
    if (this.simulation.busy && (next || !this.simulation.latest?.matches(this.#runRequest()))) return 'Busy.';
    if (!this.#options.solvers.all.length || this.#options.solvers.adding) return 'Connecting to solver…';
    if (this.unsupported.size === this.#options.solvers.all.length) return 'No solver supports this case.';
    if (this.study.jsonError) return this.study.jsonError;
    if (this.#stateError) return this.#stateError;
    if (this.#state && !this.#inspected) return 'Reading the starting state…';
    if (this.#partitionError) return this.#partitionError;
    if (this.#partition && !this.#membership) return 'Reading the partition…';
    if (!next && this.study.eventScheduleError) return this.study.eventScheduleError;
    const issue = next ? studyFormat.validate(next)[0] : this.study.issues[0];
    if (issue) return studyFormat.issueLabel(issue);
    if (this.#refreshing) return 'Loading solver models…';
    return '';
  }
  readonly studyBlocker = $derived(this.#blocker());
  get runBlocker() {
    return this.simulation.busy ? 'Busy.' : this.studyBlocker || (this.#solvers.length ? '' : 'Select a solver in Validation.');
  }
  get canRun() { return !this.runBlocker; }
  #runRequest(): RunRequest {
    const state = this.#state, inspected = this.#inspected, { wanted } = this.runNetwork;
    return { opened: this.case, casePath: this.#path, initial: state && inspected ? { file: state, offline: inspected.offline } : null,
      partition: this.#partition, study: this.study.value, wanted, readInput: this.#readInput };
  }

  /** The toolbar and quick actions run the selection. A row explicitly submits just that solver. */
  runStudy({ study, solver }: { study?: SolverFile; solver?: SolverTarget } = {}) {
    if (solver ? !this.#options.solvers.all.includes(solver) || this.unsupported.has(solver) : !this.#solvers.length) return false;
    if (study) {
      if (this.#blocker(study)) return false;
      this.study.update(study);
    }
    if (this.studyBlocker) return false;
    return !!this.simulation.start(this.#runRequest(), solver);
  }
}
