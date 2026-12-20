import { targetKey, targetOf, type ElementRecord, type ElementRef, studyFormat, type SolverFile, named } from 'formats';
import { openSolverFile } from './study/files.js';
import { studyInput, studyInputKinds, type StudyInputKind } from './study/inputs.js';
import { basename, selectedCases, selectedFiles, relative, type Library, type LibraryCase,
  type LibraryFile, type Reading } from 'library';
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
import { createPreferences, type PreferencesState } from './preferences/state.svelte.js';
import { tableQuery } from './table/rows.js';
import { Tutorial, tutorialCase } from './tutorial.svelte.js';

const elementViews = ['network', ...tableNames] as const;
type ElementViewName = (typeof elementViews)[number];
export const views = [...elementViews, 'solver'] as const;
type ViewName = (typeof views)[number];
export const viewLabels: Record<ViewName, string> = { network: 'Network', model: 'Model', state: 'State', solver: 'Solver' };
/** Whether `view` is a table of the case's elements. */
export const isTable = (view: ViewName): view is TableName => (tableNames as readonly ViewName[]).includes(view);
/** Where a menu opens: a view of the case's elements, or the results' monitor. */
type MenuOrigin = ElementViewName | 'monitor';
/** The class the tables show as a case opens, where it has plain buses. */
const buses = targetKey({ collection: 'buses', class: 'Bus' });
type CaseSource =
  | { kind: 'library'; entry: LibraryCase; state?: LibraryFile | null }
  | { kind: 'files'; files: readonly File[] };

/** A solver file names its own case and inputs. Otherwise use the first state unless explicitly selected. */
async function chooseCase(source: CaseSource) {
  let entry: LibraryCase;
  if (source.kind === 'files') {
    const items = source.files;
    if (items.some(file => /\.(case|state|partition)\.json$/i.test(file.name))) throw new Error('Compile these files with gconnect first.');
    const solvers = items.filter(file => named(file.name)?.kind === 'solver');
    if (solvers.length > 1) throw new Error('Choose one solver file.');
    if (solvers.length) return openSolverFile(solvers[0]!, items);
    const cases = selectedCases(items);
    if (cases.length !== 1) throw new Error(cases.length ? 'Choose one case.' : 'Choose a compiled .case.msgpack file.');
    entry = cases[0]!;
    // A state belongs to the case it is named for: one named for another is not opened as this one's, nor passed over.
    const own = new Set([entry.path, ...entry.states.map(file => file.path), ...entry.partitions.map(file => file.path)]);
    const other = items.find(file => !own.has(file.name));
    if (other) throw new Error(`${other.name} is not named for ${basename(entry.path)}.`);
  } else entry = source.entry;
  const state = source.kind === 'library' && source.state !== undefined ? source.state : entry.states[0];
  return { entry, study: studyFormat.create({
    case: basename(entry.path), state: state ? relative(entry.path, state.path) : undefined,
  }) };
}

export type Connect<T> = (signal: AbortSignal) => Promise<T>;
/** What the workspace works with besides the case it shows. It shows without waiting for any of them. */
export interface Services {
  /** Starts a worker that `serveCase` serves: it reads the case. */
  caseWorker(): Worker | MessagePort;
  /** Starts a worker that `serveResults` serves: it reads a run's results. */
  resultsWorker(): Worker;
  /** Solvers in display and submission order. */
  solvers(): Promise<readonly SolverChoice[]>;
  /** The solver at `address`. `approval` hears the code of one whose operator must allow this browser before it opens. */
  httpSolver(address: string, approval: (code: string) => void): Omit<SolverChoice, 'name'>;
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
  download(item: Download): Promise<void>;
  /** Where the browser keeps what its user set, by key. */
  readonly storage: Pick<Storage, 'getItem' | 'setItem'>;
  /** Whether the media query `query` matches, as that changes. */
  media(query: string): { readonly current: boolean };
}

/** The workspace: the services it reaches, the case open in it, the view on that case, what is selected there, and what acts on them. */
export class Workspace {
  readonly preferences: PreferencesState;
  readonly notices = new Notices();
  readonly dialogs = new Dialogs();
  readonly tutorial = new Tutorial(this);
  readonly solvers: Solvers;
  readonly library: Connection<Library>;
  /** The deployment's settings, once read; undefined where it has none. */
  readonly configured: Promise<void> | undefined;
  #session = $state.raw<CaseSession | null>(null);
  #code: Promise<typeof import('./case/session.svelte.js')> | undefined;
  #opening = $state.raw<AbortController | null>(null);
  /** Whether the tutorial is finding its case in the library. */
  #starting = $state(false);
  view =$state<ViewName>('model');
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
    this.preferences = createPreferences(host);
    this.solvers = new Solvers(services, () => this.opening || !!this.#session?.simulation.busy);
    this.library = new Connection(services.library);
    this.configured = this.#configure();
    this.#stop = $effect.root(() => {
      this.notices.watch(() => this.preferences.issue);
      this.tutorial.watch();
    });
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
    this.#opening?.abort();
    this.#session?.destroy();
    this.#session = null;
    this.solvers.dispose();
    this.library.dispose();
  }

  /** Browse cases only while the library is open. */
  readonly cases = $derived.by(() => {
    const library = this.library.value;
    return library ? new LibraryCases(library) : null;
  });
  /** One session per open case. The landing page has none. */
  get session() { return this.#session; }
  /** Loads the case session's code before any case is chosen, so opening the first waits only for its file. */
  prepare() { void this.#sessionCode().catch(() => {}); }
  #sessionCode() {
    return this.#code ??= import('./case/session.svelte.js').catch((cause: unknown) => { this.#code = undefined; throw cause; });
  }
  get opening() { return this.#opening !== null || this.#starting; }
  get interactive() { return !!this.#session && !this.dialogs.shown.length; }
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
      description: target.connection.error || target.choice.address,
      checked: session.included(target), toggles: true, disabled: target.connection.status === 'ended',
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
  caseCommands(pickInput: (kind: StudyInputKind) => void): MenuGroups {
    const session = this.#session;
    if (!session) return [];
    return [
      [
        this.#solverCommands(session),
        ...studyInputKinds.map(kind => session.inputCommands(kind, pickInput)),
      ],
      [
        { label: 'Case information', icon: 'info', popup: 'dialog', run: () => this.open({ kind: 'case' }) },
        { label: 'Download case', icon: 'download', run: this.downloadCase },
        { label: 'Close case', icon: 'close', run: this.closeCase },
      ],
    ];
  }

  #setSession(session: CaseSession | null) {
    this.#session = session;
    this.menu = null;
    this.dialogs.clear();
    this.selected = null; this.hovered = null; this.#hoverSource = null;
    this.tableClass = session?.document.targets.some(target => target.collection === 'buses' && target.class === 'Bus') ? buses : '';
    this.solverVisited = false;
    this.query = '';
    this.view = session?.document.size ? 'network' : 'model';
  }

  closeCase = () => {
    const session = this.#session;
    if (!session) return;
    this.#setSession(null);
    session.destroy();
    void this.notices.announce('Case closed.');
    this.#host.focus('welcome');
  };

  async openCase(source: CaseSource, reading: Reading = {}) {
    if (this.#disposed || this.#opening || this.#session || (source.kind === 'files' && !source.files.length)) return false;
    const request = this.#opening = new AbortController();
    const signal = reading.signal ? AbortSignal.any([request.signal, reading.signal]) : request.signal;
    this.notices.clear('open');
    void this.notices.announce('Opening case…');
    let opened = false;
    try {
      signal.throwIfAborted();
      const files = source.kind === 'files' ? selectedFiles(source.files) : this.library.value;
      if (!files) throw new Error('Library unavailable.');
      const read = async () => {
        const { entry, study } = await chooseCase(source);
        signal.throwIfAborted();
        const file = await files.read(entry.path, { signal, progress: reading.progress });
        return { entry, study, file };
      };
      const [{ CaseSession }, { entry, study, file }] = await Promise.all([this.#sessionCode(), read()]);
      const session = await CaseSession.create(file, {
        caseWorker: this.#services.caseWorker, resultsWorker: this.#services.resultsWorker,
        solvers: this.solvers, preferences: this.preferences, notices: this.notices,
        colors: tokens => this.#host.colors(tokens),
        download: (item, what) => this.download(item, what),
      }, {
        signal, study, path: entry.path, files,
        states: entry.states.map(item => studyInput('state', files, item.path, entry.path)),
        partitions: entry.partitions.map(item => studyInput('partition', files, item.path, entry.path)),
      });
      if (signal.aborted) { session.destroy(); return false; }
      this.#setSession(session);
      void this.notices.announce('Case opened.');
      this.focusView();
      return opened = true;
    } catch (cause) {
      if (!signal.aborted) this.notices.notify(errorMessage(cause, 'Could not open the case.'), { key: 'open' });
      return false;
    } finally {
      this.#opening = null;
      // A case that did not open is no longer opening.
      if (!opened && !this.#disposed) void this.notices.announce('');
    }
  }

  /** Opens the tutorial's case from the library, and starts the tutorial on it. */
  startTutorial = async () => {
    const cases = this.cases;
    if (!cases || this.opening) return;
    // Finding the case in the library is the start of opening it, and shows as it does.
    if (!cases.catalog) {
      this.#starting = true;
      void this.notices.announce('Reading library…');
      await cases.refresh();
      this.#starting = false;
      if (this.#disposed) return;
    }
    const entry = cases.catalog?.cases.find(entry => entry.stem === tutorialCase);
    if (!entry) {
      this.notices.notify(cases.error || `${tutorialCase} is not in the library.`, { key: 'open' });
      void this.notices.announce('');
    } else if (await this.openCase({ kind: 'library', entry })) {
      this.tutorial.start();
      return;
    }
    // The button that asked gave up focus while the case was opening.
    if (!this.#disposed) this.#host.focus('welcome');
  };

  async download(item: Download, what: string) {
    try {
      await this.#host.download(item);
      void this.notices.announce(`${what} download started.`);
    } catch (cause) {
      this.notices.notify(errorMessage(cause, `Could not download the ${what.toLowerCase()}.`));
    }
  }
  /** Downloads the case, unchanged, or first shows why it is unfinished. */
  downloadCase = async () => {
    const session = this.#session;
    if (!session) return;
    try {
      const issues = await session.case.ask('issues', {});
      if (session !== this.#session) return;
      if (issues.length) { this.dialogs.close('case'); this.open({ kind: 'issues', issues }); }
      else await this.download(session.caseDownload, 'Case');
    } catch (cause) {
      if (session === this.#session) this.notices.notify(errorMessage(cause));
    }
  };
}
