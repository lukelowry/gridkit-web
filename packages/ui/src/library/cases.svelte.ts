import { favoritesOf, walk, type Library, type LibraryCase } from '@gridkit/library';
import { errorMessage } from '../ui/errors.js';
import { sorted } from './choices.js';

/**
 * A library's cases, read whole behind the dialog and kept for the page: shown at once when the library opens again, while it
 * is read again behind them. A first reading shows each folder's cases as it arrives; a later one replaces them at once, so
 * nothing moves under the pointer.
 */
export class LibraryCases {
  cases = $state.raw<readonly LibraryCase[]>([]);
  favorites = $state.raw<readonly string[]>([]);
  /** Whether it is being read. */
  reading = $state(false);
  /** Whether it has been read whole. */
  read = $state(false);
  error = $state('');
  favoritesError = $state('');
  #current: AbortController | undefined;

  constructor(private readonly library: Library) {}

  /** Reads the library again, in place of any reading still going. */
  refresh() {
    this.#current?.abort();
    const current = this.#current = new AbortController(), { signal } = current;
    const mine = () => this.#current === current && !signal.aborted;
    this.reading = true; this.error = ''; this.favoritesError = '';
    favoritesOf(this.library, signal).then(paths => { if (mine()) this.favorites = paths; },
      (cause: unknown) => { if (mine()) this.favoritesError = errorMessage(cause, 'Favorites could not be read.'); });
    void (async () => {
      const found: LibraryCase[] = [], first = !this.read;
      try {
        for await (const folder of walk(this.library, signal)) {
          if (!mine()) return;
          found.push(...folder.cases);
          if (first) this.cases = sorted(found);
        }
        this.cases = sorted(found);
        this.read = true;
      } catch (cause) {
        if (mine()) this.error = errorMessage(cause, 'Could not read the library.');
      } finally { if (this.#current === current) this.reading = false; }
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
