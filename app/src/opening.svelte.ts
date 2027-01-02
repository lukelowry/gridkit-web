import type { OpenCase } from 'case';
import type { LibraryCase } from 'library';

/** A case and the file it was read from. */
export interface ReadCase { readonly file: File; readonly opened: OpenCase }
/** A case on its way. */
interface CaseReading {
  readonly entry: LibraryCase;
  readonly life: AbortController;
  readonly case: Promise<ReadCase>;
}

/** Reads one case at a time. One likely to be opened is read ahead, and opening it goes on from there. */
export class Opening {
  /** Whether a case is being opened. */
  busy = $state(false);
  /** How many bytes of the case being read have arrived, of how many. */
  arrived = $state.raw<{ readonly received: number; readonly total: number } | null>(null);
  #reading: CaseReading | null = null;

  constructor(private readonly open: (file: File, signal: AbortSignal) => Promise<OpenCase>) {}

  /** Reads `entry` before it is asked for, as while its state is being chosen. */
  read(entry: LibraryCase) { if (!this.busy) this.#read(entry); }
  /** Drops a case read and not opened. */
  release() {
    const reading = this.#reading;
    this.#reading = this.arrived = null;
    reading?.life.abort();
    void reading?.case.then(({ opened }) => opened.close(), () => {});
  }
  /** `entry` once read. It is the caller's to close. */
  async take(entry: LibraryCase, signal?: AbortSignal): Promise<ReadCase> {
    signal?.throwIfAborted();
    const reading = this.#read(entry), { life } = reading;
    signal?.addEventListener('abort', () => life.abort(), { once: true, signal: life.signal });
    const read = await reading.case;
    signal?.throwIfAborted();
    this.#reading = this.arrived = null;
    return read;
  }

  /** The reading of `entry` under way, or a new one in place of any other. */
  #read(entry: LibraryCase) {
    if (this.#reading?.entry === entry) return this.#reading;
    this.release();
    const life = new AbortController(), { signal } = life, { size: total } = entry;
    const progress = (received: number) => { if (!signal.aborted) this.arrived = { received, total }; };
    progress(0);
    const read = async () => {
      const file = await entry.open({ signal, progress });
      signal.throwIfAborted();
      return { file, opened: await this.open(file, signal) };
    };
    const reading: CaseReading = { entry, life, case: read() };
    // One that fails is read again when next asked for.
    reading.case.catch(() => { if (this.#reading === reading) this.#reading = this.arrived = null; });
    return this.#reading = reading;
  }
}
