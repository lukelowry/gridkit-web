import { tick } from 'svelte';
import {
  caseReadiness, fileOf, folderOf, named, serializeCase, targetKey, targetOf,
  type ElementRecord, type ElementRef, type Library, type LibraryCase, type LibraryFile, type Reading,
} from '@gridkit/library';
import { picked } from '@gridkit/library/file';
import { tableQuery } from '../table/rows.js';
import { entriesOf, entryOf, sameReference } from '../domain/entries.js';
import { representation } from '../domain/views.js';
import { errorMessage } from '../ui/errors.js';
import { save } from '../ui/files.js';
import { preload } from '../ui/latkit.js';
import { isGeographic } from '../rendering/data.js';
import type { ExportRequest } from '../rendering/export.js';
import type { Simulation } from '../simulation/simulation.svelte.js';
import { networkPlan } from '../mappings/plan.js';
import { paletteTokens } from '../mappings/defaults.js';
import { themeColors } from '../ui/color.js';
import type { PreferencesState } from '../preferences/state.svelte.js';
import { openSolverFile, stateFile, withEvent, type EventType, type Study } from '@gridkit/library/gridkit';
import type { MenuGroups } from '../ui/menu.js';
import { notify } from '../ui/toasts.svelte.js';
import { tableNames, type TableName } from '../preferences/definitions.js';
import { modelColumns, simulationColumns, stateColumns } from '../table/columns.js';
import type { Columns } from '../table/rows.js';
import type { Dialogs, Shown } from './dialogs.svelte.js';
import { CaseSession } from './session.svelte.js';

export const elementViews = ['network', ...tableNames] as const;
export type ElementViewName = (typeof elementViews)[number];
export const views = [...elementViews, 'solver'] as const;
export type ViewName = (typeof views)[number];
export const viewLabels: Record<ViewName, string> = { network: 'Network', model: 'Model', state: 'State', solver: 'Solver' };
/** Whether `view` is a table of the case's elements. */
export const isTable = (view: ViewName): view is TableName => (tableNames as readonly ViewName[]).includes(view);
/** The class the tables show as a case opens, where it has plain buses. */
const buses = targetKey({ collection: 'buses', class: 'Bus' });
/** A case and starting state, with settings when the user opens a local solver file. */
interface Opening { readonly entry: LibraryCase; readonly state: LibraryFile | null; readonly study?: Study | undefined }

export interface WorkspaceOptions {
  readonly simulation: Simulation;
  readonly preferences: PreferencesState;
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
  readonly caseSession = new CaseSession({ models: () => this.simulation.solver.value?.models ?? null, confirmClose: next => this.confirmClose(next), stopRun: () => this.simulation.stop() });
  view = $state<ViewName>('model');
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
  menu = $state.raw<{ at: { x: number; y: number }; label: string; groups: MenuGroups } | null>(null);
  #options: WorkspaceOptions;

  constructor(options: WorkspaceOptions, readonly dialogs: Dialogs) { this.#options = options; }

  readonly #palette = $derived.by(() => {
    void this.#options.preferences.theme;
    void this.#options.preferences.contrast;
    return themeColors(paletteTokens);
  });
  readonly #network = $derived.by(() => ({ document: this.document, state: this.caseSession.values, preferences: this.#options.preferences,
    palette: this.#palette, geographic: this.geographic, layers: { ...this.#options.preferences.appearance, mappings: this.caseSession.mappings.options } }));
  readonly caseNetwork = $derived(networkPlan(this.#network));
  readonly runNetwork = $derived(networkPlan({ ...this.#network, simulation: true }));

  get solverInvalid() { return this.#options.solverInvalid(); }
  get simulation() { return this.#options.simulation; }
  #reading = $state(false);
  get busy() { return this.#reading || this.caseSession.busy; }
  get canRun() {
    return !this.busy && this.simulation.available && !this.simulation.busy && (!this.caseSession.state || !!this.caseSession.values);
  }
  get document() { return this.caseSession.document; }
  get caseName() { return this.document.info.header.case_name.trim() || 'Untitled'; }
  get interactive() { return !this.busy && !this.dialogs.shown.length; }
  /** Each element as the views find it. */
  readonly entries = $derived(entriesOf(this.document));
  /** The class both tables show, or null for every class. */
  readonly tableTarget = $derived(this.document.targets.find(target => targetKey(target) === this.tableClass) ?? null);
  /** The run of the open case, while its results are shown. */
  get run() { const run = this.simulation.shown ?? this.simulation.run; return run?.document === this.document ? run : null; }
  readonly #model = $derived(modelColumns(this.document));
  readonly #state = $derived(stateColumns(this.document, this.caseSession.values));
  /**
   * What each table shows of a class: Model, what the case gives it; State, what its state gives it, then what the run shown
   * records of it at the time shown.
   */
  readonly columns: Readonly<Record<TableName, Columns>> = $derived.by(() => {
    const state = this.#state, values = this.run?.values ?? null;
    return { model: this.#model, state: target => [...state(target), ...simulationColumns(this.document, values, target)] };
  });
  readonly issues = $derived(caseReadiness(this.document));
  readonly geographic = $derived(isGeographic(this.document));

  open = (dialog: Shown) => { this.menu = null; this.dialogs.open(dialog); };
  openPreferences = () => this.open({ kind: 'preferences' });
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
      this.runNetwork.wanted);
    return true;
  };

  /** Selects `row`, or nothing; a table showing one class turns to the selected element's. */
  #select(row: ElementRecord | null | undefined) {
    this.selected = row ? row.ref : null;
    if (row && this.tableClass) this.tableClass = targetKey(targetOf(row));
  }
  /** Selects an element, using Model when the network cannot draw it. */
  choose = (ref: ElementRef | null) => {
    const row = ref && this.document.get(ref);
    this.#select(row);
    if (row && this.view === 'network' && !representation(targetOf(row))) this.view = 'model';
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
    if (this.simulation.busy) warnings.push('The running simulation will stop.');
    if (this.simulation.shown || run?.recorded || run?.artifacts.length) warnings.push('Simulation results will be cleared.');
    if (this.dialogs.pending.size || this.solverInvalid || this.caseSession.settingsChanged) warnings.push('Changes to settings will be discarded.');
    return warnings;
  }
  private confirmClose(next?: string): boolean | Promise<boolean> {
    const warnings = this.closeWarnings;
    if (!warnings.length) return true;
    return new Promise(resolve => {
      this.open({
        kind: 'leaveCase', next, warnings,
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
      this.#reset('model'); this.notice = 'Case closed.';
      await tick(); this.#options.focusWelcome();
    } catch (cause) { notify(errorMessage(cause)); }
  };
  openCase = (library: Library, entry: LibraryCase, state: LibraryFile | null = entry.states[0] ?? null, reading: Reading = {}) =>
    this.#open(library, () => ({ entry, state }), reading);
  /**
   * Opens files picked or dropped together, as a library of them: a solver file opens what it names among them, else a case
   * opens with the states beside it; states alone are offered to the open case.
   */
  openFiles = async (files: readonly File[]) => {
    if (this.busy) return false;
    const library = picked(files), items = await library.list('');
    const solvers = files.filter(file => named(file.name)?.kind === 'solver');
    if (solvers.length > 1) {
      notify('Choose one solver file with the case and state it names.');
      return false;
    }
    if (solvers.length === 1) return this.#open(library, () => openSolverFile(solvers[0]!, items), {});
    const { cases } = folderOf('', items);
    if (cases.length === 1) return this.openCase(library, cases[0]!);
    const states = items.flatMap(item => { const file = fileOf('', item); return file?.kind === 'state' ? [stateFile(library, file)] : []; });
    if (!cases.length && states.length && this.caseSession.opened) {
      this.caseSession.offerStates(states);
      this.notice = states.length === 1 ? 'State opened.' : 'States opened.';
      return true;
    }
    notify('Open one case at a time: a .case.json file, with its .state.json and .solver.json files if it has them.');
    return false;
  };
  async #open(library: Library, choose: () => Opening | Promise<Opening>, { signal, progress }: Reading) {
    if (this.busy) return false;
    this.#reading = true;
    // The network shows next: its GPU loads while the case is read.
    try {
      preload();
      const { entry, state, study } = await choose();
      const file = await library.read(entry.path, { signal, progress });
      signal?.throwIfAborted();
      const states = entry.states.map(item => stateFile(library, item, entry.path));
      // An uploaded solver file may name a state with a different stem.
      const start = state && (states.find(item => item.path === state.path) ?? stateFile(library, state, entry.path));
      if (!await this.caseSession.open(file, { states: start && !states.includes(start) ? [...states, start] : states, state: start, study })) return false;
      this.#reset(this.document.size ? 'network' : 'model');
      this.notice = 'Case opened.';
      return true;
    } catch (cause) {
      if (!signal?.aborted) notify(errorMessage(cause, 'Could not open the case.'));
      return false;
    } finally { this.#reading = false; }
  }
  /** Downloads the case, or shows why it is not ready to run. */
  downloadCase = () => {
    if (this.issues.length) { this.dialogs.close('case'); this.open({ kind: 'issues' }); }
    else void this.downloadCaseFile();
  };
  /** Downloads the state the open case's runs start from. */
  downloadState = async () => {
    const state = this.caseSession.state;
    if (!state) return;
    try {
      if (!await save(`${state.stem}.state.json`, async output => { await (await state.open()).stream().pipeTo(output); })) return;
      this.notice = 'State downloaded.';
    } catch (cause) {
      notify(errorMessage(cause, 'Could not download the state.'));
    }
  };
  /** Downloads the opened case without changing it. */
  downloadCaseFile = async () => {
    try {
      const value = this.document.export();
      if (!await save(this.caseSession.file as `${string}.case.json`, serializeCase(value))) return;
      this.notice = 'Case downloaded.';
    } catch (cause) {
      notify(errorMessage(cause, 'Could not download the case.'));
    }
  };
}
