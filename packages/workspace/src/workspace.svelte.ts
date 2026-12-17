import {
  targetKey, targetOf, type ElementRecord, type ElementRef, studyFormat, type SolverFile,
} from 'solver';
import { openSolverFile } from './study/files.js';
import { studyInput, studyInputKinds, type StudyInput, type StudyInputKind } from './study/inputs.js';
import { basename, fileOf, named, pickedCases, pickedFiles, relative, type Library, type LibraryCase,
  type LibraryFile, type Reading, } from 'library';
import type { CaseSession } from './case/session.svelte.js';
import { Solvers, type SolverChoice } from './solvers.svelte.js';
import { Connection } from './connection.svelte.js';
import { Dialogs, type ExportRequest, type Shown } from './dialogs.svelte.js';
import { entryOf, sameReference } from './domain/entries.js';
import { representation } from './network/marks.js';
import type { Download } from './downloads.js';
import { errorMessage } from './errors.js';
import { shortcutHint, type Command, type MenuGroups, type MenuItem, type Submenu } from './menu.js';
import { LibraryCases } from './library/cases.svelte.js';
import { Notices } from './notices.svelte.js';
import { tableNames, type TableName } from './preferences/definitions.js';
import { setRenderDeadline, type RendererSettings } from './preferences/renderer.js';
import { createPreferences } from './preferences/state.svelte.js';
import { tableQuery } from './table/rows.js';

export const elementViews = ['network', ...tableNames] as const;
export type ElementViewName = (typeof elementViews)[number];
export const views = [...elementViews, 'solver'] as const;
export type ViewName = (typeof views)[number];
export const viewLabels: Record<ViewName, string> = { network: 'Network', model: 'Model', state: 'State', solver: 'Solver' };
/** Whether `view` is a table of the case's elements. */
export const isTable = (view: ViewName): view is TableName => (tableNames as readonly ViewName[]).includes(view);
/** Where a menu opens: a view of the case's elements, or the results' monitor. */
export type MenuOrigin = ElementViewName | 'monitor';
/** The class the tables show as a case opens, where it has plain buses. */
const buses = targetKey({ collection: 'buses', class: 'Bus' });
type Opening = { entry: LibraryCase; study: SolverFile };

export type Connect<T> = (signal: AbortSignal) => Promise<T>;
/** What the workspace works with besides the case it shows. It shows without waiting for any of them. */
export interface Services {
  caseWorker(): Worker | MessagePort;
  /** Solvers in display and submission order. */
  solvers(): Promise<readonly SolverChoice[]>;
  httpSolver(name: string, address: string): SolverChoice;
  /** Cases to open. */
  readonly library: Connect<Library | null>;
  /** The deployment's renderer settings, under each browser's own. */
  readonly renderer?: () => Promise<RendererSettings>;
}
/** What takes focus as the workspace moves it: a view, or the page shown with no case open. */
export type Focus = ViewName | 'welcome';
/** What the page the workspace shows in does for it. */
export interface Host {
  /** The theme's colors, as a canvas draws them, under the names `tokens` gives them. */
  colors<Role extends string>(tokens: Readonly<Record<Role, string>>): Record<Role, string>;
  /** Moves focus to `target` once it shows. */
  focus(target: Focus): void;
  /** Saves `item` where the user chooses; false once they cancel. */
  save(item: Download): Promise<boolean>;
}

/** The workspace: the services it reaches, the case open in it, the view on that case, what is selected there, and what acts on them. */
export class Workspace {
  readonly preferences = createPreferences();
  readonly notices = new Notices();
  readonly dialogs = new Dialogs();
  readonly solvers: Solvers;
  readonly library: Connection<Library>;
  /** The deployment's settings, once read; undefined where it has none. */
  readonly configured: Promise<void> | undefined;
  #session = $state.raw<CaseSession | null>(null);
  #code: Promise<typeof import('./case/session.svelte.js')> | undefined;
  #loading: Promise<CaseSession> | undefined;
  #opening = $state(false);
  view = $state<ViewName>('model');
  selected = $state<ElementRef | null>(null);
  /** The class both tables show, by its key; '' shows every class. Selecting an element of another class turns them to its. */
  tableClass = $state('');
  hovered = $state.raw<ElementRef | null>(null);
  query = $state('');
  solverVisited = $state(false);
  menu = $state.raw<{ at: { x: number; y: number }; label: string; groups: MenuGroups } | null>(null);
  #hoverSource: 'network' | 'plot' | null = null;
  #siteRead = false;
  #disposed = false;
  readonly #services: Services;
  readonly #host: Host;
  readonly #stop: () => void;

  constructor(services: Services, host: Host) {
    this.#services = services; this.#host = host;
    this.solvers = new Solvers(services, () => this.busy || !!this.#session?.simulation.busy);
    this.library = new Connection(services.library);
    this.configured = this.#configure();
    this.#stop = $effect.root(() => { this.notices.watch(() => this.preferences.issue); });
    // Each service's first verdict is marked, for what waits on the workspace to settle: its browser tests.
    const connections = { solver: this.solvers, library: this.library };
    void Promise.all(Object.values(connections).map(service => service.connect())).then(() => {
      if (this.#disposed) return;
      performance.mark('gridkit:services', {
        detail: Object.fromEntries(Object.entries(connections).map(([name, service]) => [name, { status: service.status, error: service.error }])),
      });
    });
  }

  // The deployment's settings never change while the page is open: they are taken once, and asked again only until they answer.
  #configure() {
    const { renderer } = this.#services;
    if (this.#siteRead || !renderer) return;
    return renderer().then(site => {
      if (this.#disposed) return;
      this.#siteRead = true;
      this.preferences.configure(site);
      setRenderDeadline(site.deadlineMs);
    }).catch((cause: unknown) => { if (!this.#disposed) this.preferences.reportSiteIssue(errorMessage(cause)); });
  }
  /** Asks again whatever is not answering, as when the page is shown again or comes back online. */
  recover() {
    void this.#configure();
    this.solvers.recover();
    this.library.recover();
  }
  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#stop();
    this.#session?.destroy();
    this.solvers.dispose();
    this.library.dispose();
  }

  /** The library's cases, once it answers. */
  readonly cases = $derived.by(() => {
    const library = this.library.value;
    return library ? new LibraryCases(library) : null;
  });
  /** The case session, from the first case opened on; null until then. */
  get session() { return this.#session; }
  /** Loads the case session's code before any case is chosen, so opening the first waits only for its file. */
  prepare() { void this.#sessionCode().catch(() => {}); }
  #sessionCode() {
    return this.#code ??= import('./case/session.svelte.js').catch((cause: unknown) => { this.#code = undefined; throw cause; });
  }
  // The session is made with the first case, beside its file; a workspace disposed meanwhile makes none.
  #load() {
    return this.#loading ??= this.#sessionCode().then(({ CaseSession }) => {
      if (this.#disposed) throw new Error('The workspace was closed.');
      return this.#session = new CaseSession({
        caseWorker: this.#services.caseWorker,
        solvers: this.solvers, cases: () => this.cases, preferences: this.preferences, notices: this.notices,
        colors: tokens => this.#host.colors(tokens),
        download: (item, what) => this.download(item, what),
      });
    }, (cause: unknown) => { this.#loading = undefined; throw cause; });
  }
  /** Whether a case is being opened. */
  get opening() { return this.#opening; }
  get busy() { return this.#opening || !!this.#session?.busy; }
  get interactive() { return !this.busy && !this.dialogs.shown.length; }
  /** The class both tables show, or null for every class. */
  readonly tableTarget = $derived(this.#session?.document.targets.find(target => targetKey(target) === this.tableClass) ?? null);

  #row(ref: ElementRef | null) { return ref ? this.#session?.document.get(ref) : undefined; }
  /** One element's entry, read from the document: interaction lookups never build the whole table. */
  lookup = (ref: ElementRef | null) => { const row = this.#row(ref), session = this.#session; return row && session ? entryOf(session.document, row) : undefined; };
  hover = (source: 'network' | 'plot', ref: ElementRef | null) => {
    if (this.#row(ref)) { this.#hoverSource = source; if (!sameReference(this.hovered, ref)) this.hovered = ref; }
    else if (this.#hoverSource === source) { this.#hoverSource = null; this.hovered = null; }
  };
  /** Selects `row`, or nothing; a table showing one class turns to the selected element's. */
  #select(row: ElementRecord | null | undefined) {
    this.selected = row ? row.ref : null;
    if (row && this.tableClass) this.tableClass = targetKey(targetOf(row));
  }
  /** Selects an element, using Model when the network cannot draw it. */
  choose = (ref: ElementRef | null) => {
    const row = this.#row(ref);
    this.#select(row);
    if (row && this.view === 'network' && !representation(targetOf(row))) this.view = 'model';
  };
  /** The canvas shows its selection visually; the status announces it. */
  chooseOnCanvas = (ref: ElementRef | null) => {
    const entry = this.lookup(ref);
    this.#select(this.#row(ref));
    if (entry) void this.notices.announce(`${entry.class} ${entry.label} selected.`);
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
    this.focusView();
  };
  changeView = (next: ViewName) => {
    this.view = next;
    if (next === 'state' || next === 'solver') void this.#session?.readState();
    if (next === 'solver') { this.solverVisited = true; this.focusView(); }
  };
  focusView = () => this.#host.focus(this.view);

  open = (dialog: Shown) => { this.menu = null; this.dialogs.open(dialog); };
  openPreferences = () => this.open({ kind: 'preferences' });
  /** Opens Solver, on `seed` in place of the study it holds. */
  openSolver = (seed?: SolverFile) => {
    if (seed) this.#session?.study.update(seed);
    this.menu = null; this.changeView('solver');
  };
  /** Opens Export on what a view shows, `subject` naming it, saved under the case's name. */
  openExport = (request: ExportRequest, subject: string) =>
    this.open({ kind: 'export', request, name: `${this.#session?.caseName ?? 'Untitled'} ${subject}` });

  /** Selects what a menu is about, as a click would, and offers its commands; a menu about nothing offers the view's own. */
  openMenu = (ref: ElementRef | null, at: { x: number; y: number }, from: MenuOrigin, local: readonly Command[] = []) => {
    if (!this.interactive) return;
    if (from !== 'monitor' && isTable(from)) this.choose(ref);
    else this.chooseOnCanvas(ref);
    const entry = this.lookup(this.selected), groups = entry ? this.#elementCommands(entry, from) : [local];
    if (groups.some(group => group.length))
      this.menu = { at, label: entry ? `${entry.class} ${entry.label}` : from === 'monitor' ? 'Monitor' : viewLabels[from], groups };
  };
  /** An element's commands: what it runs alone, the other views that show it, and its properties. */
  #elementCommands(ref: ElementRef, from: MenuOrigin): readonly (readonly Command[])[] {
    const row = this.#row(ref)!;
    const draws: Record<ElementViewName, unknown> = { network: representation(targetOf(row)), model: true, state: row.ref.collection !== 'signals' };
    return [
      this.#session!.actionCommands(row, this.openSolver),
      elementViews.filter(other => other !== from && draws[other]).map(other => ({ label: `Show in ${viewLabels[other]}`, icon: other, run: () => this.showInView(other, ref) })),
      [{ label: 'Properties', icon: 'settings', keys: shortcutHint('open'), run: () => this.openElement(ref) }],
    ];
  }
  #solverCommands(session: CaseSession): Submenu {
    const { solvers } = this;
    const choices = solvers.all.map(target => ({
      label: target.choice.name,
      description: session.unsupported.get(target) || target.connection.error || target.choice.address,
      checked: session.included(target), toggles: true, disabled: session.unsupported.has(target),
      run: () => session.include(target, !session.included(target)),
    }));
    const actions: MenuItem[] = [{
      label: 'Add solver…', icon: 'add', popup: 'dialog', run: () => {
        this.notices.clear('solver');
        this.open({ kind: 'solver' });
      },
    }];
    if (solvers.added.length) actions.push({
      label: 'Remove solver', icon: 'remove',
      groups: [solvers.added.map(target => ({
        label: target.choice.name, description: target.choice.address, run: () => solvers.remove(target),
      }))],
    });
    return { label: 'Solvers', icon: 'solver', disabled: solvers.disabled, groups: [choices, actions] };
  }

  /** The open case's menu, including its solvers and study inputs. */
  caseCommands(opening: readonly Command[], pickInput: (kind: StudyInputKind) => void): MenuGroups {
    const disabled = this.busy, session = this.#session;
    return [
      opening,
      [
        { label: 'Case information', icon: 'info', popup: 'dialog', disabled, run: () => this.open({ kind: 'case' }) },
        { label: 'Download case', icon: 'download', disabled, run: this.downloadCase },
        ...session ? [
          this.#solverCommands(session),
          ...studyInputKinds.map(kind => ({ ...session.inputCommands(kind, pickInput), disabled })),
        ] : [],
      ],
      [{ label: 'Close case', icon: 'close', disabled, run: this.closeCase }],
    ];
  }

  #reset(next: ViewName) {
    this.dialogs.clear();
    this.selected = null; this.hovered = null; this.#hoverSource = null;
    this.tableClass = this.#session?.document.targets.some(target => target.collection === 'buses' && target.class === 'Bus') ? buses : '';
    this.solverVisited = false;
    this.query = '';
    this.view = next;
  }
  closeCase = async () => {
    const session = this.#session;
    if (this.busy || !session) return;
    try {
      if (!await session.close()) return;
      this.#reset('model'); void this.notices.announce('Case closed.');
      this.#host.focus('welcome');
    } catch (cause) { this.notices.notify(errorMessage(cause)); }
  };
  /** An ordinary open uses the first state. A partition changes the study only by explicit choice. */
  openCase = (library: Library, entry: LibraryCase, {
    state = entry.states[0] ?? null, partition = null, ...reading
  }: Reading & { state?: LibraryFile | null; partition?: LibraryFile | null } = {}) =>
    this.#open(library, () => ({
      entry, study: studyFormat.create({
        case: basename(entry.path), state: state ? relative(entry.path, state.path) : undefined,
        partition: partition ? relative(entry.path, partition.path) : undefined,
      }),
    }), reading);
  /**
   * Opens files picked or dropped together, as a library of them: a solver file opens what it names among them, else a case
   * opens with the states beside it; states or partitions alone are offered to the open case.
   * A submenu accepts only inputs of the requested kind.
   */
  openFiles = async (files: readonly File[], expected?: StudyInputKind) => {
    if (this.busy || !files.length) return false;
    this.notices.clear('open');
    try {
      // Check the entire selection before a plain JSON file can be interpreted as a case.
      if (expected && files.some(file => named(file.name)?.kind !== expected))
        throw new Error(`Choose only .${expected}.json files.`);
      const library = pickedFiles(files), items = library.inventory.files;
      const solvers = files.filter(file => named(file.name)?.kind === 'solver');
      if (solvers.length > 1) {
        this.notices.notify('Choose one solver file.', { key: 'open' });
        return false;
      }
      if (solvers.length === 1) return await this.#open(library, () => openSolverFile(solvers[0]!, items), {});
      const cases = pickedCases(items);
      if (cases.length === 1) return await this.openCase(library, cases[0]!);
      const states: StudyInput<'state'>[] = [], partitions: StudyInput<'partition'>[] = [];
      for (const item of items) {
        const file = fileOf(item);
        if (file?.kind === 'state') states.push(studyInput('state', library, file.path));
        if (file?.kind === 'partition') partitions.push(studyInput('partition', library, file.path));
      }
      if (!cases.length && (states.length || partitions.length) && this.#session?.case) {
        if (this.#session.study.jsonError) throw new Error('Finish editing Solver JSON before opening inputs.');
        this.#session.selectInputs({ states, partitions });
        if (states.length) void this.notices.announce(states.length === 1 ? 'State opened.' : 'States opened.');
        return true;
      }
      this.notices.notify(cases.length ? 'Choose one case.' : 'Choose a GridKit case or ANDES JSON file.', { key: 'open' });
    } catch (cause) { this.notices.notify(errorMessage(cause, 'Could not open the case.'), { key: 'open' }); }
    return false;
  };
  async #open(library: Library, choose: () => Opening | Promise<Opening>, { signal, progress }: Reading) {
    if (this.busy) return false;
    this.#opening = true;
    this.notices.clear('open');
    void this.notices.announce('Opening case…');
    try {
      // The session loads while the case is read.
      const read = (async () => {
        const opening = await choose();
        return { ...opening, file: await library.read(opening.entry.path, { signal, progress }) };
      })();
      const [session, { entry, study, file }] = await Promise.all([this.#load(), read]);
      signal?.throwIfAborted();
      if (!await session.open(file, {
        ...signal && { signal }, study, path: entry.path, library,
        states: entry.states.map(item => studyInput('state', library, item.path, entry.path)),
        partitions: entry.partitions.map(item => studyInput('partition', library, item.path, entry.path)),
      })) return false;
      this.#reset(session.document.size ? 'network' : 'model');
      void this.notices.announce('Case opened.');
      this.focusView();
      return true;
    } catch (cause) {
      if (!signal?.aborted) this.notices.notify(errorMessage(cause, 'Could not open the case.'), { key: 'open' });
      return false;
    } finally { this.#opening = false; }
  }

  /**
   * Downloads `item`, which `what` names: says so once it is saved, and why not when it fails. Call it from the click that asks,
   * before any other await: the save picker needs that click.
   */
  async download(item: Download, what: string) {
    try {
      if (!await this.#host.save(item)) return;
      void this.notices.announce(`${what} downloaded.`);
    } catch (cause) {
      this.notices.notify(errorMessage(cause, `Could not download the ${what.toLowerCase()}.`));
    }
  }
  /** Downloads the case, unchanged, or first shows why it is unfinished. */
  downloadCase = async () => {
    const session = this.#session, opened = session?.case;
    if (!session || !opened) return;
    try {
      const issues = await opened.ask('issues', {});
      if (session !== this.#session || session.case !== opened) return;
      if (issues.length) { this.dialogs.close('case'); this.open({ kind: 'issues', issues }); }
      else await this.download(session.caseDownload, 'Case');
    } catch (cause) {
      if (session === this.#session && session.case === opened) this.notices.notify(errorMessage(cause));
    }
  };
}
