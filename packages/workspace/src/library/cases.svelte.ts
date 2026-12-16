import { libraryConfigOf, walk, type Library, type LibraryCase } from '@gridkit/library';
import { errorMessage } from '../errors.js';
import { caseLists, sorted } from './choices.js';

/** How long a first reading may take before the list shows what it has so far. */
const slowRead = 600;

/**
 * A library's cases, read whole behind the dialog and kept for the page: shown at once when the library opens again, while it
 * is read again behind them. Each reading replaces the list at once, with its collections, so nothing moves under the pointer;
 * only a first reading slower than a moment shows the cases it has found so far.
 */
export class LibraryCases {
  cases = $state.raw<readonly LibraryCase[]>([]);
  favorites = $state.raw<readonly LibraryCase[]>([]);
  collections = $state.raw<readonly { label: string; cases: readonly LibraryCase[] }[]>([]);
  /** Whether it is being read. */
  reading = $state(false);
  /** Whether it has been read whole. */
  read = $state(false);
  error = $state('');
  configError = $state('');
  #current: AbortController | undefined;

  constructor(private readonly library: Library) {}

  /** Reads the library again, in place of any reading still going. */
  refresh() {
    this.#current?.abort();
    const current = this.#current = new AbortController(), { signal } = current;
    const mine = () => this.#current === current && !signal.aborted;
    this.reading = true; this.error = ''; this.configError = '';
    const config = libraryConfigOf(this.library, signal).catch((cause: unknown) => {
      if (mine()) this.configError = errorMessage(cause, 'Could not read the library configuration.');
      return {};
    });
    void (async () => {
      const found: LibraryCase[] = [], first = !this.read;
      // A library read within a moment shows whole, so nothing moves while it is read; a slower one shows what it has meanwhile.
      let streaming = false;
      const late = first ? setTimeout(() => { if (mine()) { streaming = true; this.cases = sorted(found); } }, slowRead) : undefined;
      try {
        for await (const folder of walk(this.library, { signal })) {
          if (!mine()) return;
          for (const entry of folder.cases) found.push(entry);
          if (streaming) this.cases = sorted(found);
        }
        const settings = await config;
        if (!mine()) return;
        const lists = caseLists(found, settings);
        this.favorites = lists.favorites;
        this.collections = lists.collections;
        this.cases = sorted(found);
        this.read = true;
      } catch (cause) {
        if (mine()) this.error = errorMessage(cause, 'Could not read the library.');
      } finally {
        clearTimeout(late);
        if (this.#current === current) this.reading = false;
      }
    })();
  }

  /** Stops reading, keeping what is shown. */
  stop() {
    this.#current?.abort();
    this.#current = undefined;
    this.reading = false;
  }
}

const kept = new WeakMap<Library, LibraryCases>();
/** `library`'s cases, kept for as long as the library is. */
export function casesOf(library: Library): LibraryCases {
  let cases = kept.get(library);
  if (!cases) kept.set(library, cases = new LibraryCases(library));
  return cases;
}
