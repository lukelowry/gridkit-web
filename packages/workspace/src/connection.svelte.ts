import { errorMessage } from './errors.js';

/** The first wait before trying a failed connection again, and the longest, doubling between them. */
const firstRetry = 2_000, lastRetry = 30_000;

/** absent: there is none. connecting: being asked the first time. ready: answering. unreachable: named, not answering. */
type ConnectionStatus = 'absent' | 'connecting' | 'ready' | 'unreachable';

/**
 * A service the UI may find beside it, which `open` connects to, answering null where there is none. A
 * failure is tried again, waiting longer each time, since a service often starts after the UI; coming back to the
 * UI asks again whatever is not answering, so a service started later appears. `unsupported` failures are not retried.
 */
export class Connection<T> {
  value = $state.raw<T | null>(null);
  error = $state('');
  /** Whether it is being asked now. */
  pending = $state(false);
  #absent = $state(false);
  /** Last failure was `unsupported`: retried only when the user asks. */
  #unsupported = false;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #wait = firstRetry;
  #disposed = false;
  #readers = new Map<T, number>();
  #abort: AbortController | undefined;
  readonly #open: (signal: AbortSignal) => Promise<T | null>;
  readonly #release: ((value: T) => void) | undefined;

  constructor(open: (signal: AbortSignal) => Promise<T | null>, release?: (value: T) => void) {
    this.#open = open; this.#release = release;
  }

  get status(): ConnectionStatus {
    return this.value ? 'ready' : this.#absent ? 'absent' : this.error ? 'unreachable' : 'connecting';
  }

  async connect() {
    if (this.pending || this.#disposed || this.value !== null) return;
    clearTimeout(this.#retry);
    this.pending = true;
    const abort = this.#abort = new AbortController();
    try {
      const value = await this.#open(AbortSignal.any([abort.signal, AbortSignal.timeout(8_000)]));
      if (abort !== this.#abort || this.#disposed) { if (value !== null) this.#release?.(value); return; }
      this.value = value;
      this.#absent = this.value === null; this.error = ''; this.#wait = firstRetry; this.#unsupported = false;
    } catch (cause) {
      if (abort !== this.#abort || this.#disposed) return;
      this.value = null; this.#absent = false; this.error = errorMessage(cause);
      this.#unsupported = (cause as { code?: unknown } | null)?.code === 'unsupported';
      if (this.#unsupported) return;
      this.#retry = setTimeout(() => void this.connect(), this.#wait);
      this.#wait = Math.min(this.#wait * 2, lastRetry);
    } finally {
      if (abort === this.#abort) { this.#abort = undefined; this.pending = false; }
    }
  }

  /** A recording owns its original connection until its readers and downloads close. */
  retain(value: T) {
    this.#readers.set(value, (this.#readers.get(value) ?? 0) + 1);
    return () => {
      const count = this.#readers.get(value)!;
      if (count > 1) this.#readers.set(value, count - 1);
      else {
        this.#readers.delete(value);
        if (value !== this.value) this.#release?.(value);
      }
    };
  }

  /** Install an already verified choice. A late response from the old one cannot replace it. */
  adopt(value: T) {
    clearTimeout(this.#retry);
    this.#abort?.abort();
    this.#abort = undefined;
    this.pending = this.#absent = this.#unsupported = false;
    this.error = '';
    this.#wait = firstRetry;
    this.#detach();
    this.value = value;
  }

  #detach() {
    const value = this.value;
    this.value = null;
    if (value !== null && !this.#readers.has(value)) this.#release?.(value);
  }

  /** Retries now unless ready or unsupported, as when the UI is shown again. */
  recover() { if (this.status !== 'ready' && !this.#unsupported) void this.connect(); }

  /** A run reached a different engine manifest. Only its connection needs reopening. */
  reconnect(value: T) {
    if (this.value !== value) return;
    this.#detach();
    void this.connect();
  }

  /** Ends retries and releases the service, including one that finishes connecting after removal. */
  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    clearTimeout(this.#retry);
    this.#abort?.abort();
    this.#detach();
    this.pending = false; this.#absent = true; this.error = '';
  }
}
