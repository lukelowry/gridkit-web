import type { OpenCase } from 'case';
import type { LibraryCase, Reading } from 'library';

/** A case and the file it was read from. */
export interface ReadCase { readonly file: File; readonly opened: OpenCase }
/** A case on its way, and how much of it has arrived. */
interface CaseReading {
  readonly entry: LibraryCase;
  readonly life: AbortController;
  readonly case: Promise<ReadCase>;
  received: number;
  progress: Reading['progress'];
}

/** Reads one case at a time. One likely to be opened is read ahead, and opening it goes on from there. */
export class Opening {
  /** Whether a case is being opened. */
  busy = $state(false);
  #reading: CaseReading | null = null;

  constructor(private readonly open: (file: File, signal: AbortSignal) => Promise<OpenCase>) {}

  /** Reads `entry` before it is asked for, as while its state is being chosen. */
  read(entry: LibraryCase) { if (!this.busy) this.#read(entry); }
  /** Drops a case read and not opened. */
  release() {
    const reading = this.#reading;
    this.#reading = null;
    reading?.life.abort();
    void reading?.case.then(({ opened }) => opened.close(), () => {});
  }
  /** `entry` once read. It is the caller's to close. */
  async take(entry: LibraryCase, { signal, progress }: Reading): Promise<ReadCase> {
    signal?.throwIfAborted();
    const reading = this.#read(entry), { life } = reading;
    reading.progress = progress;
    progress?.(reading.received);
    signal?.addEventListener('abort', () => life.abort(), { once: true, signal: life.signal });
    const read = await reading.case;
    signal?.throwIfAborted();
    this.#reading = null;
    return read;
  }

  /** The reading of `entry` under way, or a new one in place of any other. */
  #read(entry: LibraryCase) {
    if (this.#reading?.entry === entry) return this.#reading;
    this.release();
    const life = new AbortController(), { signal } = life;
    const progress = (bytes: number) => { reading.received = bytes; reading.progress?.(bytes); };
    const read = async () => {
      const file = await entry.open({ signal, progress });
      signal.throwIfAborted();
      return { file, opened: await this.open(file, signal) };
    };
    const reading: CaseReading = { entry, life, case: read(), received: 0, progress: undefined };
    // One that fails is read again when next asked for.
    reading.case.catch(() => { if (this.#reading === reading) this.#reading = null; });
    return this.#reading = reading;
  }
}
