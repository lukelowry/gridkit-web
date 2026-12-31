import { Views, type OpenCase } from 'case';
import type { ElementRef, SolverFile } from 'formats';
import type { CaseInput, LibraryCase } from 'library';
import { Monitor } from 'monitor';
import { Network } from 'network';
import { Simulation } from 'run';
import { MonitorPlan, prepare, runBlocker, StudyEditor, StudyInputs, type PreparedStudy } from 'study';
import { untrack } from 'svelte';
import { Tables } from 'table';
import { errorMessage } from 'ui';
import { announceInputs, announceRuns } from './announce.svelte.js';
import { inputName } from './library/choices.js';
import type { ReadCase } from './opening.svelte.js';
import type { Workspace } from './workspace.svelte.js';

/** The most bytes of a run that one read holds, and that wait to be drawn. */
const limits = { packetBytes: 8 << 20, pendingBytes: 256 << 20 };

/** The parts of an open case, and where one feeds another. Each keeps its own rules; this holds none. */
export class CaseSession {
  readonly opened: OpenCase;
  readonly file: File;
  readonly views: Views;
  readonly study: StudyEditor;
  readonly inputs: StudyInputs;
  /** What the next run records. */
  readonly plan: MonitorPlan;
  readonly simulation: Simulation;
  readonly network: Network;
  readonly monitor: Monitor;
  readonly tables: Tables;
  /** What the run shown was given. */
  ran = $state.raw<PreparedStudy>();
  #closed = false;
  readonly #stop: () => void;

  constructor(entry: LibraryCase, { file, opened }: ReadCase, study: SolverFile, private readonly workspace: Workspace) {
    const { appearance, notices, preferences, site, solver } = workspace;
    this.opened = opened;
    this.file = file;
    this.views = new Views(opened);
    this.study = new StudyEditor(opened, study);
    this.inputs = new StudyInputs(this.study, entry);
    this.simulation = new Simulation(() => solver.get(), { ...limits, ...site.results });
    const { inputs, simulation, views } = this, run = () => simulation.run;
    this.network = new Network({ opened, preferences, appearance, site: () => workspace.site, run,
      state: () => inputs.state.value, partition: () => inputs.partition.value });
    this.plan = new MonitorPlan(this.study, () => this.network.wanted);
    this.monitor = new Monitor({ run, preferences, appearance, palettes: () => this.network.look,
      planned: () => this.plan.groups.map(({ scope, signals }) => ({ scope, outputs: signals.filter(({ checked }) => checked).map(({ name }) => name) })) });
    this.tables = new Tables(opened, views, preferences, () => inputs.state, run);

    this.#stop = $effect.root(() => {
      $effect(() => simulation.handOver());
      // Each table reads what a run recorded of the elements it shows.
      $effect(() => { const { run } = simulation, { reads } = this.tables; run?.show(reads?.target ?? null, reads?.ids ?? null); });
      // Model shows the state, and a run starts from it. The network reads it once it has drawn.
      $effect(() => { if (this.tables.shown) void inputs.state.read(); });
      // A case can open before its solver answers. It keeps its worker, its inputs and its run as the models arrive.
      $effect(() => {
        const models = solver.value?.models;
        if (models && !simulation.busy) untrack(() => void opened.setModels(models));
      });
      // The mappings of one partition say nothing of the next.
      let partitioned = false;
      $effect(() => {
        const { value } = inputs.partition;
        if (partitioned && !value) untrack(() => this.network.clearPartition());
        partitioned = !!value;
      });
      notices.watch(() => opened.stopped ? 'The case stopped responding.' : opened.modelsIssue,
        () => opened.stopped ? { action: { label: 'Reopen case', run: workspace.reopenCase } } : {});
      announceRuns(simulation, notices, log => { void workspace.download('Log', log.file, log.blob); });
      announceInputs(inputs, notices);
    });
  }

  /** Why no run can start, or why none could with `next` as its solver file. */
  readonly blocker = (next?: SolverFile) => this.simulation.busy ? 'Busy.' : runBlocker(this.study, this.inputs, this.plan, next);
  /** Runs the study, or `next` in its place. */
  readonly run = (next?: SolverFile) => {
    if (this.blocker(next)) return;
    if (next) this.study.update(next);
    this.ran = prepare(this.study, this.inputs, this.plan);
    this.simulation.start(this.ran);
  };
  /** Closes the run shown, and what it recorded with it. */
  readonly discard = () => {
    this.simulation.close();
    this.ran = undefined;
    void this.workspace.notices.announce('Results discarded.');
    this.workspace.host.focus('network');
  };

  /** What the run shown started from, where the next would have it otherwise; '' while it would not. */
  readonly origin = $derived.by(() => {
    const ran = this.simulation.run?.recorded ? this.ran : undefined;
    if (!ran?.changed) return '';
    const from = ran.state ? inputName(ran.state, this.inputs.source.stem, 'state') : 'case initialization';
    return `Results from ${from}${ran.changed === 'settings' ? ' with earlier solver settings' : ''}.`;
  });
  /** Offers the states and partitions among `files`, or only those of one kind, and runs from the first of each. */
  offer(files: readonly File[], kind?: CaseInput) {
    if (!files.length) return;
    const { notices } = this.workspace;
    try {
      this.inputs.offer(files, kind);
      notices.clear('inputs');
      const states = files.filter(({ name }) => /\.state\.\w+$/.test(name)).length;
      if (states) void notices.announce(states === 1 ? 'State opened.' : 'States opened.');
    } catch (cause) { notices.notify(errorMessage(cause), { key: 'inputs' }); }
  }

  /** Selects an element drawn, which its glow alone shows, and says so. */
  readonly pick = (ref: ElementRef | null) => {
    this.views.select(ref);
    const { entry } = this.views;
    if (entry) void this.workspace.notices.announce(`${entry.class} ${entry.label} selected.`);
  };
  /** Selects an element and shows its properties. */
  readonly open = (ref: ElementRef) => {
    this.views.select(ref);
    this.workspace.dialogs.open({ kind: 'element', ref });
  };

  /** Saves the case, unchanged, or first shows why it is unfinished. */
  readonly download = async () => {
    const { dialogs, notices } = this.workspace;
    try {
      const issues = await this.opened.issues();
      if (this.#closed) return;
      if (!issues.length) return void this.saveCase();
      dialogs.close('case');
      dialogs.open({ kind: 'issues', issues });
    } catch (cause) { if (!this.#closed) notices.notify(errorMessage(cause)); }
  };
  readonly saveCase = () => this.workspace.download('Case', this.inputs.source.name, () => this.file);

  close() {
    this.#closed = true;
    this.#stop();
    this.inputs.close();
    this.monitor.close();
    this.simulation.close();
    this.opened.close();
    for (const key of ['simulation', 'inputs']) this.workspace.notices.clear(key);
  }
}
