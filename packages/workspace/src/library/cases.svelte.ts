import type { Catalog, Library } from 'library';
import { errorMessage } from '../errors.js';

export class LibraryCases {
  catalog = $state.raw<Catalog | null>(null);
  error = $state('');
  #current = $state.raw<AbortController>();

  constructor(readonly library: Library) {}

  get reading() { return !!this.#current; }

  /** Keep the last complete catalog until a new request succeeds. */
  async refresh() {
    this.stop();
    const current = this.#current = new AbortController();
    this.error = '';
    try {
      const signal = AbortSignal.any([current.signal, AbortSignal.timeout(8000)]);
      const catalog = await this.library.list(signal);
      if (!current.signal.aborted) this.catalog = catalog;
    } catch (cause) {
      if (!current.signal.aborted) this.error = errorMessage(cause, 'Could not read the library.');
    } finally {
      if (this.#current === current) this.#current = undefined;
    }
  }

  stop() {
    this.#current?.abort();
    this.#current = undefined;
  }
}
