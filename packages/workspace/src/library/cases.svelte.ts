import { casesIn, type Inventory, type Library, type LibraryCase } from 'library';
import { errorMessage } from '../errors.js';
import { caseLists, sorted } from './choices.js';

/** Keep the last complete library visible until its inventory and configuration have both refreshed. */
export class LibraryCases {
  inventory = $state.raw<Inventory>({ files: [] });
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

  constructor(private readonly library: Library) { this.inventory = library.inventory; }

  /** Reads the library again, in place of any reading still going. */
  refresh() {
    this.#current?.abort();
    const current = this.#current = new AbortController(), { signal } = current;
    const mine = () => this.#current === current && !signal.aborted;
    this.reading = true; this.error = ''; this.configError = '';
    const next = this.read ? this.library.refresh(signal) : Promise.resolve(this.inventory);
    void next.then(inventory => {
      if (!mine()) return;
      const found = casesIn(inventory.files);
      const lists = caseLists(found, inventory.cases);
      this.inventory = inventory;
      this.configError = inventory.configError ?? '';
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
