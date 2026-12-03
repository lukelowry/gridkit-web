import { tick } from 'svelte';
import {
  caseReadiness, fileOf, folderOf, serializeCase, targetKey, targetOf,
  type ElementRecord, type ElementRef, type Library, type LibraryCase, type LibraryFile, type Reading,
} from '@gridkit/library';
import { picked } from '@gridkit/library/file';
import { tableQuery } from '../table/rows.js';
import { entriesOf, entryOf, sameReference } from '../domain/entries.js';
import { representation } from '../domain/views.js';
import { errorMessage } from '../ui/errors.js';
import { fileName, save } from '../ui/files.js';
import { preload } from '../ui/latkit.js';
import { isGeographic } from '../rendering/data.js';
import type { ExportRequest } from '../rendering/export.js';
import type { Simulation } from '../simulation/simulation.svelte.js';
import type { NetworkLayers } from '../mappings/resolve.js';
import { mappedOutputs } from '../simulation/sampled.js';
import { openSolverFile, parseSolverFile, stateFile, withEvent, type EventType, type Study } from '@gridkit/library/gridkit';
import type { MenuItem } from '../ui/menu.js';
import { notify } from '../ui/toasts.svelte.js';
import { tableNames, type TableName } from '../preferences/definitions.js';
import { parameterColumns, simulationColumns, stateColumns } from '../table/columns.js';
import type { Columns } from '../table/rows.js';
import { Dialogs, type Shown } from './dialogs.svelte.js';
import { CaseSession } from './session.svelte.js';

export const elementViews = ['network', ...tableNames] as const;
export type ElementViewName = (typeof elementViews)[number];
export const views = [...elementViews, 'solver'] as const;
export type ViewName = (typeof views)[number];
export const viewLabels: Record<ViewName, string> = { network: 'Network', parameters: 'Parameters', state: 'State', solver: 'Solver' };
/** Whether `view` is a table of the case's elements. */
export const isTable = (view: ViewName): view is TableName => (tableNames as readonly ViewName[]).includes(view);
/** The class the tables show as a case opens, where it has plain buses. */
const buses = targetKey({ collection: 'buses', class: 'Bus' });
/** What to open of a library: a case, the state it starts from, and its study. */
interface Opening { readonly entry: LibraryCase; readonly state: LibraryFile | null; readonly study?: Study | undefined }

export interface WorkspaceOptions {
  readonly simulation: Simulation;
  /** The mappings every view of this browser starts from, under each case's own. */
  networkLayers(): NetworkLayers;
  /** Moves focus into the table shown. */
  focusTable(): void;
  /** Opens the Solver view at its form, without starting text entry. */
  focusSolver(): void;
  /** Moves focus to the page shown with no case open. */
  focusWelcome(): void;
  solverInvalid(): boolean;
}

/** The open workspace: its case, the view on it, what is selected there, and what acts on them. */
export class Workspace {
  readonly caseSession = new CaseSession({ confirmClose: () => this.confirmClose(), stopRun: () => this.simulation.stop() });
  readonly dialogs = new Dialogs();
  view = $state<ViewName>('parameters');
  selected = $state<ElementRef | null>(null);
  /** The class both tables show, by its key; '' shows every class. Selecting an element of another class turns them to its. */
  tableClass = $state('');
  hovered = $state.raw<ElementRef | null>(null);
  #hoverSource: 'network' | 'plot' | null = null;
  hover = (source: 'network' | 'plot', ref: ElementRef | null) => {
    if (ref && this.document.get(ref)) { this.#hoverSource = source; if (!sameReference(this.hovered, ref)) this.hovered = ref; }
    else if (this.#hoverSource === source) { this.#hoverSource = null; this.hovered = null; }
  };
  query = $state('');
  notice = $state('');
  solverVisited = $state(false);
  menu = $state.raw<{ at: { x: number; y: number }; label: string; groups: MenuItem[][] } | null>(null);
  #options: WorkspaceOptions;

  constructor(options: WorkspaceOptions) { this.#options = options; }

  get solverInvalid() { return this.#options.solverInvalid(); }
  get simulation() { return this.#options.simulation; }
  #reading = $state(false);
  get busy() { return this.#reading || this.caseSession.busy; }
  get canRun() { return !this.busy && this.simulation.available && !this.simulation.busy; }
  get document() { return this.caseSession.document; }
  get caseName() { return this.document.info.header.case_name.trim() || 'Untitled'; }
  readonly interactive = $derived(!this.busy && !this.dialogs.shown.length);
  /** Each element as the views find it. */
  readonly entries = $derived(entriesOf(this.document));
  /** The class both tables show, or null for every class. */
  readonly tableTarget = $derived(this.document.targets.find(target => targetKey(target) === this.tableClass) ?? null);
  /** The run of the open case, while its results are shown. */
  get run() { const run = this.simulation.run; return run?.document === this.document ? run : null; }
  readonly #parameters = $derived(parameterColumns(this.document));
  readonly #state = $derived(stateColumns(this.document, this.caseSession.values));
  /**
   * What each table shows of a class: Parameters, what the case gives it; State, what its state gives it, then what the run shown
   * records of it at the time shown.
   */
  readonly columns: Readonly<Record<TableName, Columns>> = $derived.by(() => {
    const state = this.#state, values = this.run?.values ?? null;
    return { parameters: this.#parameters, state: target => [...state(target), ...simulationColumns(values, target)] };
  });
  readonly issues = $derived(caseReadiness(this.document));
  readonly geographic = $derived(isGeographic(this.document));

  open = (dialog: Shown) => { this.menu = null; this.dialogs.open(dialog); };
  openPreferences = (page = 'appearance') => this.open({ kind: 'preferences', page });
  openSolver = (seed?: Study) => {
    if (seed) this.caseSession.updateStudy(seed);
    this.menu = null; this.changeView('solver');
  };
  /** Opens Export on what a view shows, `subject` naming it, saved under the case's name. */
  openExport = (request: ExportRequest, subject: string) =>
    this.open({ kind: 'export', request, name: `${this.caseName} ${subject}` });
  /** One element's entry, read from the document: interaction lookups never build the whole table. */
  lookup = (ref: ElementRef | null) => { const row = ref && this.document.get(ref); return row ? entryOf(this.document, row) : undefined; };
  /**
   * The study for `type` at `row` alone: it keeps the study's timing and integration, and its events become this action (a fault
   * with its clearing), never adding to the events an earlier run used.
   */
  actionStudy(type: EventType, row: ElementRecord) { return withEvent({ ...$state.snapshot(this.caseSession.study), events: [] }, type, row); }
  /** Runs the study as Solver holds it, from the session's state, recording what the network's mappings read. */
  runStudy = (next?: Study) => {
    if (!this.canRun || this.solverInvalid) return false;
    if (next) this.caseSession.updateStudy(next);
    const document = this.document;
    this.simulation.start(document, this.caseSession.file, this.caseSession.state, this.caseSession.study,
      mappedOutputs(document, { ...this.#options.networkLayers(), case: this.caseSession.mappings.network }));
    return true;
  };

  /** Selects `row`, or nothing; a table showing one class turns to the selected element's. */
  #select(row: ElementRecord | null | undefined) {
    this.selected = row ? row.ref : null;
    if (row && this.tableClass) this.tableClass = targetKey(targetOf(row));
  }
  /** Selects an element, using Parameters when the network cannot draw it. */
  choose = (ref: ElementRef | null) => {
    const row = ref && this.document.get(ref);
    this.#select(row);
    if (row && this.view === 'network' && !representation(targetOf(row))) this.view = 'parameters';
  };
  /** The canvas shows its selection visually; the status announces it. */
  chooseOnCanvas = (ref: ElementRef | null) => {
    const row = ref && this.document.get(ref), entry = row && entryOf(this.document, row);
    this.#select(row);
    this.notice = entry ? `${entry.class} ${entry.label} selected.` : '';
  };
  openElement = (ref: ElementRef) => {
    this.choose(ref);
    this.open({ kind: 'element', ref });
  };
  showInView = (next: ElementViewName, ref: ElementRef) => {
    const entry = this.lookup(ref);
    if (!entry) return;
    if (isTable(next) && this.query && !tableQuery(this.query)(entry)) this.query = '';
    this.choose(ref);
    this.changeView(next);
    void this.focusView();
  };
  changeView = (next: ViewName) => {
    this.view = next;
    if (next === 'solver') { this.solverVisited = true; void this.focusView(); }
  };
  focusView = async () => {
    await tick();
    if (isTable(this.view)) this.#options.focusTable();
    else if (this.view === 'solver') this.#options.focusSolver();
    else document.querySelector<HTMLCanvasElement>('canvas:not([hidden])')?.focus({ preventScroll: true });
  };

  /** Evaluated on exit so edits and simulation progress never scan the case or its results. */
  get closeWarnings(): string[] {
    const warnings: string[] = [];
    const run = this.simulation.run;
    if (run?.busy) warnings.push('The running simulation will stop.');
    if (run && (run.recorded || run.artifacts.length)) warnings.push('Simulation results will be cleared.');
    if (this.dialogs.pending.size || this.solverInvalid || this.caseSession.settingsChanged) warnings.push('Changes to settings will be discarded.');
    return warnings;
  }
  private confirmClose(): boolean | Promise<boolean> {
    const warnings = this.closeWarnings;
    if (!warnings.length) return true;
    return new Promise(resolve => {
      this.open({
        kind: 'leaveCase', warnings,
        answer: leave => { this.dialogs.close('leaveCase'); resolve(leave); },
      });
    });
  }
  #reset(next: ViewName) {
    this.dialogs.clear();
    this.selected = null; this.hovered = null; this.#hoverSource = null;
    this.tableClass = this.document.rows('buses').some(row => row.value.class === 'Bus') ? buses : '';
    this.solverVisited = false;
    this.query = '';
    this.view = next;
    this.notice = '';
  }
  closeCase = async () => {
    if (this.busy) return;
    try {
      if (!await this.caseSession.close()) return;
      this.#reset('parameters'); this.notice = 'Case closed.';
      await tick(); this.#options.focusWelcome();
    } catch (cause) { notify(errorMessage(cause)); }
  };
  /**
   * Opens `entry` from `library`: its case, offering the states beside it and starting from `state` (its first unless chosen),
   * under the study `solver` holds. Answers whether it opened, which closes the library; given up with `reading.signal`.
   */
  openCase = (library: Library, entry: LibraryCase, { state, solver, ...reading }: Reading & {
    readonly state?: LibraryFile | null | undefined; readonly solver?: LibraryFile | null | undefined;
  } = {}) => this.#open(library, async () => ({ entry, state: state === undefined ? entry.states[0] ?? null : state,
    study: solver ? parseSolverFile(await (await library.read(solver.path, { signal: reading.signal })).text()).study : undefined }), reading);
  /** Opens what the solver file `file` in `library` names: its case, from its state, under its study. */
  openSolverFile = (library: Library, file: LibraryFile, reading: Reading = {}) =>
    this.#open(library, async () => {
      const opened = await openSolverFile(library, file, reading.signal);
      return { entry: opened.case, state: opened.state, study: opened.study };
    }, reading);
  /**
   * Opens files picked or dropped together, as a library of them: a solver file opens what it names among them, else a case
   * opens with the states beside it; states alone are offered to the open case.
   */
  openFiles = async (files: readonly File[]) => {
    if (this.busy) return false;
    const library = picked(files), items = await library.list(''), { cases } = folderOf('', items);
    const named = items.flatMap(item => fileOf('', item) ?? []), solvers = named.filter(file => file.kind === 'solver');
    if (solvers.length === 1) return this.openSolverFile(library, solvers[0]!);
    if (cases.length === 1) return this.openCase(library, cases[0]!);
    if (!cases.length && !solvers.length && named.length && this.caseSession.opened) return this.offerStates(files);
    notify('Open one case at a time: a .case.json file, with its .state.json and .solver.json files if it has them.');
    return false;
  };
  /** Offers the state files among `files` to the open case, and starts its runs from the first. */
  offerStates = async (files: readonly File[]) => {
    const library = picked(files), states = (await library.list('')).flatMap(item => {
      const file = fileOf('', item);
      return file?.kind === 'state' ? [stateFile(library, file)] : [];
    });
    if (!states.length) { notify('Choose a state file: its name ends in .state.json.'); return false; }
    this.caseSession.offerStates(states);
    this.notice = `Runs start from ${states[0]!.stem}.`;
    return true;
  };
  async #open(library: Library, choose: () => Promise<Opening>, { signal, progress }: Reading) {
    if (this.busy) return false;
    this.#reading = true;
    // The network shows next: its GPU loads while the case is read.
    try {
      preload();
      const { entry, state, study } = await choose();
      const file = await library.read(entry.path, { signal, progress });
      signal?.throwIfAborted();
      const states = entry.states.map(item => stateFile(library, item, entry.path));
      // A solver file may start its case from a state kept elsewhere.
      const start = state && (states.find(item => item.path === state.path) ?? stateFile(library, state, entry.path));
      if (!await this.caseSession.open(file, { states: start && !states.includes(start) ? [...states, start] : states, state: start, study })) return false;
      this.#reset(this.document.size ? 'network' : 'parameters');
      this.notice = 'Case opened.';
      return true;
    } catch (cause) {
      if (!signal?.aborted) notify(errorMessage(cause, 'Could not open the case.'));
      return false;
    } finally { this.#reading = false; }
  }
  download = () => {
    if (this.issues.length) { this.dialogs.close('case'); this.open({ kind: 'issues' }); }
    else void this.downloadCaseFile();
  };
  /** Downloads the opened case without changing it. */
  downloadCaseFile = async (withViews = false) => {
    try {
      const value = this.document.export(withViews ? this.caseSession.mappings : undefined);
      if (!await save(`${fileName(value.header.case_name)}.case.json`, serializeCase(value))) return;
      this.notice = 'Case downloaded.';
    } catch (cause) {
      notify(errorMessage(cause, 'Could not download the case.'));
    }
  };
}
