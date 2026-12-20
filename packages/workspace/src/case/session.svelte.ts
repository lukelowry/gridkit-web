import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { studyInput, type StudyInput, type StudyInputKind } from '../study/inputs.js';
import {
  monitorClasses, outputIds, targetKey, portableFile, type CompiledFile, caseStem, named, equal, withInputs, type ElementRecord, type ElementTarget, type Partition, studyFormat, type StudyFiles,
  type SolverFile,
} from 'formats';
import type { Solver } from 'solver';
import { basename, selectedFiles, type FileSource } from 'library';
import { type SolverTarget, type Solvers } from '../solvers.svelte.js';
import { fileName, inputDownload, type Download } from '../downloads.js';
import { errorMessage } from '../errors.js';
import { inputName } from '../library/choices.js';
import { CaseMappings } from '../network/mappings.svelte.js';
import { paletteTokens } from '../network/defaults.js';
import { networkPlan, type NetworkPlan } from '../network/plan.js';
import type { Command, IconCommand, Submenu } from '../menu.js';
import type { Notices } from '../notices.svelte.js';
import type { TableName } from '../preferences/definitions.js';
import { monitorOptions, resultPolicy } from '../preferences/renderer.js';
import type { PreferencesState } from '../preferences/state.svelte.js';
import { partitionDescription } from '../network/partition.js';
import { studyDownload } from '../study/files.js';
import { caseInputs, type ReadFile, type RunRequest } from '../study/prepare.js';
import { derivedOutputs } from '../domain/derived.js';
import { quantityKey } from '../simulation/channels.js';
import { Simulation } from '../simulation/simulation.svelte.js';
import { modelColumns, monitorColumns, stateColumns } from '../table/columns.js';
import type { Columns } from '../table/rows.js';
import { TableSettings } from '../table/settings.svelte.js';
import type { Host } from '../workspace.svelte.js';
import { InputSelection } from './inputs.svelte.js';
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
  resultsWorker(): Worker;
}

/** The study selects from the available inputs. */
export interface Opening {
  readonly signal?: AbortSignal;
  readonly path?: string;
  readonly files?: FileSource;
  readonly partitions?: readonly StudyInput<'partition'>[];
  readonly states?: readonly StudyInput<'state'>[];
  readonly study?: SolverFile;
}

function connectedSolver(solvers: SessionOptions['solvers']) {
  return solvers.all.find(target => target.connection.value)?.connection.value;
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
  readonly #files: FileSource | undefined;
  readonly #source: CompiledFile;
  readonly #states = new InputSelection<'state', InspectedState>('state');
  readonly #partitions = new InputSelection<'partition', Partition>('partition');
  readonly #life = new AbortController();
  // The worker uses this ID to match cached state data with the selected file.
  #stateId = 0;
  readonly study: StudyEditor;
  readonly #readInput: ReadFile | undefined;
  readonly mappings = new CaseMappings(() => this.plan, () => this.simulation.run?.reference.outputsByTarget ?? null);
  readonly stateTable = new TableSettings();
  readonly simulation: Simulation;
  readonly #options: SessionOptions;
  readonly #stop: () => void;

  static async create(file: CompiledFile, options: SessionOptions, opening: Opening = {}) {
    const { signal = new AbortController().signal } = opening;
    signal.throwIfAborted();
    const opened = await openCase(file, signal, options.caseWorker(), connectedSolver(options.solvers)?.models);
    try {
      signal.throwIfAborted();
      return new CaseSession(opened, file, options, opening);
    } catch (cause) {
      opened.close();
      throw cause;
    }
  }

  private constructor(opened: OpenCase, file: CompiledFile, options: SessionOptions, { files, path, states = [], partitions = [], study }: Opening) {
    this.case = opened;
    this.#options = options;
    this.#source = file;
    this.#path = path ?? (file.name || `${fileName(opened.document.details.name)}.case.msgpack`);
    this.#files = files;
    this.#readInput = files ? caseInputs(files, this.#life.signal) : undefined;
    this.#states.files = states;
    this.#partitions.files = partitions;
    const { preferences, notices, solvers } = options;
    const clientForCase = () => connectedSolver(solvers);
    this.study = new StudyEditor(opened, this.#path, study ?? studyFormat.create({ case: this.file, state: states[0]?.reference }),
      notices, (study, inspect) => this.#bindInputs(study, inspect));
    this.simulation = new Simulation(() => this.#solvers, () => resultPolicy(preferences.site), options.resultsWorker);
    this.#stop = $effect.root(() => {
      this.study.watch();
      $effect(() => {
        for (const target of this.#selection.keys()) if (!solvers.all.includes(target)) this.#selection.delete(target);
      });
      // A case can precede its solver. Keep the same worker, selections and run when metadata arrives.
      $effect(() => {
        const client = clientForCase();
        if (!client || this.#refreshing || this.simulation.busy || this.#modelError?.solver === client) return;
        const models = client.models;
        if (opened.document.models.equals(models)) return;
        this.#modelError = null;
        this.#refreshing = true;
        opened.setModels(models).then(state => {
          if (!this.#life.signal.aborted && client === clientForCase() && state?.id === this.#stateId) this.#states.value = state;
        }, (cause: unknown) => {
          if (client === clientForCase()) this.#modelError = { solver: client, message: errorMessage(cause, 'Could not load solver models.') };
        }).finally(() => { this.#refreshing = false; });
      });
      $effect(() => {
        const run = this.simulation.run, monitor = this.monitor;
        untrack(() => run?.configureMonitor(monitor));
      });
      $effect(() => this.simulation.handOver());
      // A run says when it starts and when it ends, however it was started; one that failed says why instead.
      let running = false;
      $effect(() => {
        const run = this.simulation.run, busy = !!run?.busy;
        untrack(() => {
          if (busy !== running && (busy || run && !run.error))
            void notices.announce(busy ? 'Simulation started.' : run!.cancelled ? 'Simulation stopped.' : 'Simulation completed.');
          running = busy;
        });
      });
      notices.watch(() => this.#modelError && this.#modelError.solver === clientForCase() ? this.#modelError.message : '');
      notices.watch(() => this.stateError);
      notices.watch(() => this.partitionError);
      $effect(() => {
        const run = this.simulation.run, message = run?.error;
        if (run && !message) { untrack(() => notices.clear('simulation')); return; }
        if (!run || !message) return;
        const log = run.executions.find(item => item.error)?.artifacts.find(artifact => artifact.name === 'log');
        untrack(() => {
          notices.notify(message, { key: 'simulation',
            ...run.executions.some(e => e.openingError) && { action: { label: 'Retry opening results', run: () => run.retryOpening() } },
            ...log && 'href' in log && { link: { label: 'Download log', href: log.href, file: log.file } } });
        });
      });
    });
  }

  get document() { return this.case.document; }
  get summary() { return this.case.summary; }
  get caseName() { return this.document.details.name.trim() || 'Untitled'; }
  /** The open case, unchanged. */
  get caseDownload(): Download {
    return { file: this.file, blob: portableFile(this.#source) };
  }

  destroy() {
    this.#stop();
    this.#life.abort();
    this.#states.cancel();
    this.#partitions.cancel();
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
  get states() { return this.#states.files; }
  /** The state its runs start from; null starts them flat. */
  get state() { return this.#states.file; }
  /** That state as the case's worker read it; null without one, and until it is read. */
  get inspected() { return this.#states.value; }
  /** Why that state could not be read. */
  get stateError() { return this.#states.error; }
  /** What is wrong with that state: why it could not be read, or where it would not start the case as it says. */
  readonly stateIssues = $derived(this.stateError ? [this.stateError] : this.inspected?.issues ?? []);
  /** Offers the states and partitions among `files`, all of them or none: a picker takes only its own kind, a drop either. */
  importInputs(files: readonly File[], expected?: StudyInputKind) {
    if (!files.length) return;
    const { notices } = this.#options;
    try {
      const source = selectedFiles(files);
      const states: StudyInput<'state'>[] = [], partitions: StudyInput<'partition'>[] = [];
      for (const { name: path } of files) {
        const kind = named(path)?.kind;
        if (expected && kind !== expected) throw new Error(`Choose compiled .${expected}.msgpack files.`);
        if (kind === 'state') states.push(studyInput(kind, source, path));
        else if (kind === 'partition') partitions.push(studyInput(kind, source, path));
        else throw new Error('Choose compiled .state.msgpack or .partition.msgpack files.');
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
      this.#states.offer(this.#path, states);
      changes.state = states[0]!.reference;
    }
    if (partitions === null) changes.partition = null;
    else if (partitions.length) {
      this.#partitions.offer(this.#path, partitions);
      changes.partition = partitions[0]!.reference;
    }
    this.study.update(withInputs(this.study.value, changes), !!states?.length);
  }

  readState = () => {
    const id = this.#stateId;
    return this.#states.read((file, signal) => this.case.ask('state', { file, id }, signal));
  };

  get partitions() { return this.#partitions.files; }
  get partition() { return this.#partitions.file; }
  get partitionError() { return this.#partitions.error; }
  get membership() { return this.#partitions.value; }
  readonly #busIndex = $derived(this.membership && new Map(this.membership.ids.map((id, i) => [id, i])));
  partitionOf(id: string) {
    const data = this.membership, index = this.#busIndex?.get(id);
    return data && index !== undefined ? partitionDescription(data, index) : '';
  }

  /** The inputs offered for this case and the one the study currently names. */
  inputCommands(kind: StudyInputKind, pick: (kind: StudyInputKind) => void): Submenu {
    const state = kind === 'state', label = state ? 'State' : 'Partition';
    const selected = state ? this.state : this.partition;
    const known: readonly Input[] = state ? this.states : this.partitions;
    const files = selected && !known.includes(selected) ? [...known, selected] : known;
    const error = state ? this.stateError : this.partitionError;
    const warning = state ? this.stateIssues.join('\n') : error;
    const loading = !state && !!selected && !this.membership;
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
  get solverDownload(): Download { return studyDownload(this.study.value, this.#path, this.state, this.partition); }
  /** Resolve inputs from the accepted study. Opening defers the state read until a view needs it. */
  #bindInputs(study: SolverFile, inspectState: boolean) {
    if (this.#states.bind(study, this.#path, this.#files)) this.#stateId++;
    if (inspectState) void this.readState();
    const previous = this.membership;
    if (this.#partitions.bind(study, this.#path, this.#files)) {
      if (previous) this.mappings.clearPartition();
      void this.#partitions.read((file, signal) => this.case.ask('partition', { file }, signal), result => {
        void this.#options.notices.announce(`Partition loaded. ${result.leaves.length} partitions, ${result.external.size} external buses.`);
      });
    }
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
        run: () => { this.runStudy({ study: next }); } },
      { label: 'More…', icon: 'solver', disabled: !!this.study.jsonError, run: () => edit(next) },
    ];
  }

  readonly #palette = $derived.by(() => {
    const { preferences, colors } = this.#options;
    void preferences.theme; void preferences.contrast;
    return colors(paletteTokens);
  });
  readonly #network = $derived.by(() => ({ document: this.document, summary: this.summary, state: this.inspected, partition: this.membership,
    preferences: this.#options.preferences, palette: this.#palette,
    layers: { ...this.#options.preferences.appearance, mappings: this.mappings.options } }));
  /** What the network draws of the case alone. */
  readonly caseNetwork = $derived(networkPlan(this.#network));
  /** What the network draws of the case as a run records it. */
  readonly runNetwork = $derived.by(() => networkPlan({ ...this.#network, simulation: true, signals: this.simulation.run?.signals }));
  /** The plan mappings edit: the run's while one is shown, else the case's. */
  get plan(): NetworkPlan { return this.simulation.run ? this.runNetwork : this.caseNetwork; }
  /** How the results plot draws: the site's settings, then the browser's. */
  readonly monitor = $derived.by(() => monitorOptions(this.#options.preferences.site.plot, this.#options.preferences.plot));

  readonly #monitorClasses = $derived.by(() => {
    const selection = this.study.value.monitored_variables;
    return monitorClasses(this.document, selection === undefined ? this.runNetwork.wanted() : [], selection);
  });
  /** Showing a signal reads the current recording. Queue changes only edit the solver file. */
  readonly monitorCommands = $derived.by<Submenu[]>(() => {
    const { study, simulation: { run } } = this;
    const classes = this.#monitorClasses ?? [];
    const quantities = new Map(run?.quantities.map(q => [q.key, q]));
    const menus: Submenu[] = [];
    for (const { scope, variables } of classes) {
      const target: ElementTarget = scope === 'Bus' ? { collection: 'buses' } : { collection: 'devices', class: scope };
      const key = targetKey(target);
      const angle = scope === 'Bus' && variables.find(variable => variable.name === outputIds.angle);
      const recorded = run?.executions.map(execution => execution.outputsByTarget.get(key));
      function signal(variable: typeof variables[number], derived?: typeof derivedOutputs[number]) {
        const { name, checked, toggle } = variable;
        const output = derived?.output ?? name, label = derived?.label ?? name, unit = derived?.unit ?? variable.units;
        const quantity = recorded?.some(outputs => outputs?.has(output)) && quantities.get(quantityKey(target.collection, output, unit));
        const actions: IconCommand[] = [];
        if (run && quantity) actions.push({
          label: 'Show ' + label, icon: 'visible', checked: !run.trace.axes.x && run.trace.axes.y === quantity,
          run: () => run.trace.selectAxes({ x: null, y: quantity }),
        });
        const verb = checked === true ? 'Dequeue ' : 'Queue ';
        const subject = variable === angle ? 'Va and both frequency signals' : label;
        actions.push({
          label: verb + label, icon: checked === true ? 'remove' : 'add', checked, toggles: true, keepOpen: true,
          description: study.jsonError || verb + subject + (checked === 'mixed' ? ' for all' : ''), disabled: !!study.jsonError,
          run: () => study.update({ ...study.value, monitored_variables: toggle() }, false),
        });
        return { label, detail: unit, description: derived?.calculation ?? variable.description, actions };
      }
      const count = variables.filter(variable => variable.checked).length;
      menus.push({
        label: scope, count, disabled: !variables.length,
        description: variables.length ? `${count} of ${variables.length} queued` : 'No signals available',
        groups: [variables.map(variable => signal(variable))],
      });
      if (angle) menus.push({
        label: 'Derived', count: angle.checked ? derivedOutputs.length : 0,
        description: 'Calculated from bus voltage angle (Va)',
        groups: [derivedOutputs.map(derived => signal(angle, derived))],
      });
    }
    return menus;
  });

  readonly #model = $derived(modelColumns(this.document));
  readonly #stateColumns = $derived(stateColumns(this.inspected));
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
    const solver = run.executions.filter(e => !this.#options.solvers.all.some(s => s.choice.address === e.solver.address))
      .map(e => e.solver.name).join(', ');
    const settings = !equal(this.study.value, run.study) || this.partition !== run.partition;
    const state = run.state === this.state && !settings ? '' : run.state ? inputName(run.state, this.stem, 'State') : 'case initialization';
    return solver || state ? { solver, state, settings } : null;
  });
  // Deployment solvers participate by default. Adding an endpoint only discovers its manifest.
  #selection = new SvelteMap<SolverTarget, boolean>();
  included(target: SolverTarget) {
    return target.connection.status !== 'ended' && (this.#selection.get(target) ?? !this.#options.solvers.added.includes(target));
  }
  include(target: SolverTarget, enabled: boolean) {
    if (this.#options.solvers.all.includes(target)) this.#selection.set(target, enabled);
  }
  readonly #solvers = $derived.by(() => this.#options.solvers.all.filter(target => this.included(target)));
  /** A quick action replaces the schedule. Check the events it will actually submit. */
  #blocker(next?: SolverFile): string {
    if (this.simulation.busy && (next || !this.simulation.run?.matches(this.#runRequest()))) return 'Busy.';
    if (!this.#options.solvers.all.length || this.#options.solvers.adding) return 'Connecting to solver…';
    if (this.#options.solvers.all.every(target => target.connection.status === 'ended')) return 'No solver connected.';
    if (this.study.jsonError) return this.study.jsonError;
    if (this.stateError) return this.stateError;
    if (this.state && !this.inspected) return 'Reading the starting state…';
    if (this.partitionError) return this.partitionError;
    if (this.partition && !this.membership) return 'Reading the partition…';
    if (!next && this.study.eventScheduleError) return this.study.eventScheduleError;
    const issue = next ? studyFormat.validate(next)[0] : this.study.issues[0];
    if (issue) return studyFormat.issueLabel(issue);
    if (this.#refreshing) return 'Loading solver models…';
    if (this.study.value.monitored_variables !== undefined) {
      if (!this.#monitorClasses) return 'Check the monitored variables in Solver JSON.';
      if (!this.#monitorClasses.some(group => group.variables.some(variable => variable.checked)))
        return 'Select at least one output to record.';
    }
    return '';
  }
  readonly studyBlocker = $derived(this.#blocker());
  get runBlocker() {
    return this.simulation.busy ? 'Busy.' : this.studyBlocker || (this.#solvers.length ? '' : 'Select a solver in Validation.');
  }
  get canRun() { return !this.runBlocker; }
  #runRequest(): RunRequest {
    const state = this.state, inspected = this.inspected, { wanted } = this.runNetwork;
    return { opened: this.case, casePath: this.#path, initial: state && inspected ? { file: state, offline: inspected.offline } : null,
      partition: this.partition, study: this.study.value, wanted, readInput: this.#readInput };
  }

  /** The toolbar and quick actions run the selection. A row explicitly submits just that solver. */
  runStudy({ study, solver }: { study?: SolverFile; solver?: SolverTarget } = {}) {
    if (solver ? !this.#options.solvers.all.includes(solver) || solver.connection.status === 'ended' : !this.#solvers.length) return false;
    if (study) {
      if (this.#blocker(study)) return false;
      this.study.update(study);
    }
    if (this.studyBlocker) return false;
    return !!this.simulation.start(this.#runRequest(), solver);
  }
}
