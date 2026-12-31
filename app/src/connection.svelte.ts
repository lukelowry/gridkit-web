import { errorMessage } from 'ui';

/** The first wait before trying a failed connection again, and the longest, doubling between them. */
const firstRetry = 2_000, lastRetry = 30_000;

/**
 * A service the page may find beside it, which `open` connects to, answering null where there is none. A failure is tried again,
 * waiting longer each time, since a service often starts after the page; `recover` asks at once. An `unsupported` failure is asked
 * again only by `connect`.
 */
export class Connection<T> {
  value = $state.raw<T | null>(null);
  error = $state('');
  #absent = $state(false);
  #attempt: Promise<void> | undefined;
  #unsupported = false;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #wait = firstRetry;
  readonly #life = new AbortController();
  readonly #open: (signal: AbortSignal) => Promise<T | null>;

  constructor(open: (signal: AbortSignal) => Promise<T | null>) { this.#open = open; }

  get status(): 'absent' | 'connecting' | 'ready' | 'unreachable' {
    return this.value !== null ? 'ready' : this.#absent ? 'absent' : this.error ? 'unreachable' : 'connecting';
  }

  connect(timeoutMs = 8_000): Promise<void> {
    if (this.#life.signal.aborted || this.value !== null) return Promise.resolve();
    return this.#attempt ??= this.#connect(timeoutMs).finally(() => { this.#attempt = undefined; });
  }
  async #connect(timeoutMs: number) {
    clearTimeout(this.#retry);
    const { signal } = this.#life;
    try {
      const value = await this.#open(AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]));
      if (signal.aborted) return;
      this.value = value;
      this.#absent = value === null;
      this.error = ''; this.#wait = firstRetry; this.#unsupported = false;
    } catch (cause) {
      if (signal.aborted) return;
      this.error = errorMessage(cause);
      this.#unsupported = (cause as { code?: unknown } | null)?.code === 'unsupported';
      if (this.#unsupported) return;
      this.#retry = setTimeout(() => void this.connect(), this.#wait);
      this.#wait = Math.min(this.#wait * 2, lastRetry);
    }
  }
  /** The service, asked for now if it has not answered. */
  async get(): Promise<T> {
    await this.connect();
    if (this.value === null) throw new Error(this.error || 'Unavailable.');
    return this.value;
  }
  /** Asks again whatever is not answering, as when the page is shown again. */
  recover() { if (this.status !== 'ready' && !this.#unsupported) void this.connect(); }
  dispose() {
    clearTimeout(this.#retry);
    this.#life.abort();
  }
}
