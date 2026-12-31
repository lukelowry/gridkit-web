import type { OpenCase } from 'case';
import type { Library, LibraryCase, LibraryFile, Reading } from 'library';
import { Appearance, createPreferences } from 'preferences';
import type { Solver } from 'solver';
import { errorMessage, Notices } from 'ui';
import { Connection } from './connection.svelte.js';
import { Dialogs } from './dialogs.svelte.js';
import type { Focus } from './focus.js';
import { LibraryCases } from './library/cases.svelte.js';
import { Opening } from './opening.svelte.js';
import { fields, siteValues, type AppPreferences, type SiteRenderer } from './preferences.js';
import type { CaseSession } from './session.svelte.js';

/** What the workspace works with besides the case it shows. It shows without waiting for any of them. */
export interface Services {
  /** Starts a worker that `serveCase` serves: it reads one case. */
  caseWorker(): Worker | MessagePort;
  solver(signal: AbortSignal): Promise<Solver>;
  /** Cases to open, where the site has any. */
  library(signal: AbortSignal): Promise<Library | null>;
  /** What the site sets of the views, under each browser's own. */
  renderer(): Promise<SiteRenderer>;
}
/** What the page does for the workspace it shows. */
export interface Host {
  /** The theme's colors, as a canvas draws them, by the roles `tokens` gives them. */
  colors<Role extends string>(tokens: Readonly<Record<Role, string>>): Readonly<Record<Role, string>>;
  /** Whether a media query matches, as that changes. */
  media(query: string): { readonly current: boolean };
  /** Moves focus to `target` once it shows. */
  focus(target: Focus): void;
  save(name: string, file: Blob): void;
  /** Where the browser keeps what its user set, by key. */
  readonly storage: Pick<Storage, 'getItem' | 'setItem'>;
  /** What stays with the tab as its page is loaded again. */
  readonly history: Pick<History, 'state' | 'replaceState'>;
}

/** A case in a library, with one of its states or none, the files its user picked, or a case as it was kept. */
export type CaseSource = { readonly entry: LibraryCase; readonly state?: LibraryFile | null | undefined }
  | { readonly files: readonly File[] } | { readonly kept: unknown };

async function code() {
  const [{ openCase }, { chosenCase }, { CaseSession }] = await Promise.all([import('case'), import('./chosen.js'), import('./session.svelte.js')]);
  return { openCase, chosenCase, CaseSession };
}

/** What the page shows besides the case open in it: its settings, notices and dialogs, and the services it reaches. */
export class Workspace {
  /** What the site sets, once it has answered. */
  site = $state.raw<SiteRenderer>({});
  #siteIssue = $state('');
  /** Settles once the site has answered, or could not. */
  readonly configured: Promise<void>;
  #siteRead: Promise<void> | undefined;
  readonly preferences: AppPreferences;
  readonly appearance: Appearance;
  readonly notices = new Notices();
  readonly dialogs = new Dialogs();
  readonly solver: Connection<Solver>;
  readonly library: Connection<Library>;
  readonly opening: Opening;
  /** The case open, on its own until it is closed. The landing page has none. */
  session = $state.raw<CaseSession | null>(null);
  /** The library's cases, while it answers. */
  readonly cases = $derived.by(() => this.library.value && new LibraryCases(this.library.value));
  /** Settles once the case open before the page was loaded again is open, or could not be. */
  readonly reopened: Promise<boolean>;
  #code: ReturnType<typeof code> | undefined;
  #disposed = false;
  readonly #stop: () => void;

  constructor(private readonly services: Services, readonly host: Host) {
    this.preferences = createPreferences(fields, host.storage, () => siteValues(this.site));
    this.appearance = new Appearance(this.preferences, host);
    this.solver = new Connection(signal => services.solver(signal));
    this.library = new Connection(signal => services.library(signal));
    this.opening = new Opening((file, signal) => this.read(file, signal));
    this.configured = this.#configure();
    const kept: unknown = host.history.state;
    this.#stop = $effect.root(() => {
      this.notices.watch(() => this.preferences.issue || this.#siteIssue);
      $effect(() => this.#keep());
    });
    this.reopened = kept ? this.openCase({ kept }) : Promise.resolve(false);
    // Each service's first verdict is marked, for what waits on the page to settle: its browser tests.
    const connections = { solver: this.solver, library: this.library };
    void Promise.all(Object.values(connections).map(service => service.connect())).then(() => {
      if (!this.#disposed) performance.mark('gridkit:services', {
        detail: Object.fromEntries(Object.entries(connections).map(([name, { status, error }]) => [name, { status, error }])),
      });
    });
  }

  // The site's settings never change while the page is open: they are asked for until they answer, and no more.
  #configure(): Promise<void> {
    return this.#siteRead ??= this.services.renderer().then(site => { this.site = site; this.#siteIssue = ''; }, (cause: unknown) => {
      this.#siteIssue = errorMessage(cause);
      this.#siteRead = undefined;
    });
  }
  /** Asks again whatever is not answering, as when the page is shown again or comes back online. */
  recover() {
    void this.#configure();
    this.solver.recover();
    this.library.recover();
  }
  /** Keeps the case with the tab, once it stops changing: browsers limit how often. One that ends the page as it opens is not kept. */
  #keep() {
    const { session, host: { history } } = this;
    if (!session) { history.replaceState(null, ''); return; }
    const { kept } = session;
    const wait = setTimeout(() => { try { history.replaceState(kept, ''); } catch { /* it opens again as last kept */ } }, 500);
    return () => clearTimeout(wait);
  }
  /** The library's case that `fits`, which goes by `name`. */
  readonly find = async (fits: (entry: LibraryCase) => boolean, name: string): Promise<LibraryCase> => {
    if (!this.cases) await this.library.connect();
    const { cases } = this;
    if (!cases) throw new Error('Library unavailable.');
    if (!cases.catalog) {
      void this.notices.announce('Reading library…');
      await cases.refresh();
    }
    const entry = cases.catalog?.cases.find(fits);
    if (!entry) throw new Error(cases.error || `${name} is not in the library.`);
    return entry;
  };
  /** Loads what a case opens with, before any is chosen, so opening the first waits only for its file. */
  prepare() {
    return this.#code ??= code().catch((cause: unknown) => { this.#code = undefined; throw cause; });
  }
  /** Reads the case in `file`. It is the caller's to close. */
  async read(file: File, signal: AbortSignal): Promise<OpenCase> {
    const { openCase } = await this.prepare();
    signal.throwIfAborted();
    return openCase(file, this.services.caseWorker(), signal, this.solver.value?.models);
  }
  dispose() {
    this.#disposed = true;
    this.#stop();
    this.opening.release();
    this.session?.close();
    this.session = null;
    this.solver.dispose();
    this.library.dispose();
  }

  /** Opens a case where none is open or on its way. `choose` may still have to find which. */
  async openCase(choose: CaseSource | (() => Promise<CaseSource>), reading: Reading = {}): Promise<boolean> {
    const { notices, opening } = this, { signal } = reading;
    if (this.#disposed || opening.busy || this.session) return false;
    opening.busy = true;
    notices.clear('open');
    void notices.announce('Opening case…');
    const ended = () => this.#disposed || !!signal?.aborted;
    try {
      const source = typeof choose === 'function' ? await choose() : choose;
      if (ended()) return false;
      const { CaseSession, chosenCase } = await this.prepare();
      const chosen = await chosenCase(source, this.find), read = await opening.take(chosen.entry, reading);
      if (ended()) { read.opened.close(); return false; }
      this.#show(new CaseSession(chosen, read, this));
      void notices.announce('Case opened.');
      this.host.focus('network');
      return true;
    } catch (cause) {
      if (!ended()) notices.notify(errorMessage(cause, 'Could not open the case.'), { key: 'open' });
      return false;
    } finally {
      opening.busy = false;
      if (!this.session) {
        opening.release();
        // A case that did not open is no longer opening.
        if (!this.#disposed) void notices.announce('');
      }
    }
  }
  #show(session: CaseSession | null) {
    this.dialogs.clear();
    this.session = session;
  }
  closeCase = () => {
    const { session } = this;
    if (!session) return;
    this.#show(null);
    session.close();
    void this.notices.announce('Case closed.');
    this.host.focus('welcome');
  };
  /** Opens the case again from what is kept of it. */
  readonly reopenCase = async () => {
    const kept = this.session?.kept;
    this.closeCase();
    if (kept) await this.openCase({ kept });
  };

  /** Saves what `make` answers as `name`, and says so of `what`, or why it could not. */
  readonly download = async (what: string, name: string, make: () => Blob | Promise<Blob>) => {
    try {
      this.host.save(name, await make());
      void this.notices.announce(`${what} download started.`);
    } catch (cause) {
      this.notices.notify(errorMessage(cause, `Could not download the ${what.toLowerCase()}.`));
    }
  };
}
