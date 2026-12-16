import { casesIn, libraryConfigOf, type Library, type LibraryCase } from '@gridkit/library';
import { errorMessage } from '../errors.js';
import { caseLists, sorted } from './choices.js';

/** Keep the last complete library visible until its inventory and configuration have both refreshed. */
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
    void Promise.all([this.library.inventory(signal), config]).then(([inventory, settings]) => {
      if (!mine()) return;
      const found = casesIn(inventory);
      const lists = caseLists(found, settings);
      this.favorites = lists.favorites;
      this.collections = lists.collections;
      this.cases = sorted(found);
      this.read = true;
    }).catch((cause: unknown) => {
      if (mine()) this.error = errorMessage(cause, 'Could not read the library.');
    }).finally(() => {
      if (mine()) this.reading = false;
    });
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
