/** What an error says across a thread: its name, its message, and the plain fields it carries. */
type Told = { readonly name: string; readonly message: string } & Readonly<Record<string, unknown>>;

const plain = (value: unknown): boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || Array.isArray(value) && value.every(plain);
export function tell(cause: unknown): Told {
  const error = cause instanceof Error ? cause : new Error(String(cause));
  return { ...Object.fromEntries(Object.entries(error).filter(([, value]) => plain(value))), name: error.name, message: error.message };
}
/** The error `told` names: an abort stays one, and any other keeps its name and fields. */
const errorOf = ({ name, message, ...fields }: Told): Error =>
  name === 'AbortError' ? new DOMException(message, name) : Object.assign(new Error(message), fields, { name });

type Asked<Question> = { readonly ask: number; readonly question: Question } | { readonly abandon: number };
type Answered = { readonly answer: number; readonly value: unknown } | { readonly answer: number; readonly error: Told };

/**
 * The asking side of a worker or a port: each question is answered once, and one given up tells the other side to stop. `failed`
 * hears an answerer that can no longer be heard, by what it said; `told` makes the error an answer carries; `heard` takes
 * whatever else the answerer says.
 */
export class Requests<Question> {
  #next = 0;
  #waiting = new Map<number, { resolve(value: unknown): void; reject(error: unknown): void }>();
  #closed: Error | undefined;

  constructor(private readonly target: Worker | MessagePort, failed: (said: string) => void,
    told: (error: Told) => Error = errorOf, heard?: (message: unknown) => void) {
    target.onmessage = ({ data }: MessageEvent<Answered>) => {
      if (typeof data?.answer !== 'number') { heard?.(data); return; }
      const waiting = this.#waiting.get(data.answer);
      if ('error' in data) waiting?.reject(told(data.error)); else waiting?.resolve(data.value);
    };
    target.onmessageerror = () => failed('The worker sent an unreadable reply.');
    if ('onerror' in target) target.onerror = event => { event.preventDefault(); failed(event.message); };
  }

  /** Asks `question`, moving `transfer` with it. Aborting `signal` gives the question up: the answerer is told, and none is awaited. */
  ask<Answer>(question: Question, signal?: AbortSignal, transfer: Transferable[] = []): Promise<Answer> {
    if (this.#closed) return Promise.reject(this.#closed);
    if (signal?.aborted) return Promise.reject(signal.reason);
    const id = this.#next++;
    return new Promise<Answer>((resolve, reject) => {
      const settle = () => { this.#waiting.delete(id); signal?.removeEventListener('abort', abandon); };
      const abandon = () => {
        settle();
        this.target.postMessage({ abandon: id } satisfies Asked<Question>);
        reject(signal!.reason);
      };
      this.#waiting.set(id, { resolve: value => { settle(); resolve(value as Answer); }, reject: error => { settle(); reject(error); } });
      signal?.addEventListener('abort', abandon, { once: true });
      try { this.target.postMessage({ ask: id, question } satisfies Asked<Question>, { transfer }); }
      catch (error) { settle(); reject(error); }
    });
  }

  /**
   * Ends every question still open with `error`, and takes no more. The answerer ends with them, unless it is left `last`: then
   * it hears that, and ends itself once it has let go of what it holds.
   */
  close(error: Error, last?: Question) {
    if (this.#closed) return;
    this.#closed = error;
    if (last !== undefined) this.target.postMessage({ ask: this.#next++, question: last } satisfies Asked<Question>);
    if ('terminate' in this.target) { if (last === undefined) this.target.terminate(); }
    else this.target.close();
    for (const waiting of [...this.#waiting.values()]) waiting.reject(error);
  }
  /** Why no more can be asked, once that is so. */
  get closed() { return this.#closed; }
}

/** Where questions are heard and answered: a worker's own scope, or a port to its page. */
export interface Answering {
  onmessage: ((event: MessageEvent) => unknown) | null;
  postMessage(message: unknown, options: StructuredSerializeOptions): void;
}

/**
 * The answering side: `handle` answers each question as it comes, putting what its answer gives up in `moved`. Its signal aborts
 * once the asker gives the question up, and nothing is answered then. `told` says an error across the thread.
 */
export function answerRequests<Question>(scope: Answering,
  handle: (question: Question, signal: AbortSignal, moved: Transferable[]) => unknown, told: (cause: unknown) => Told = tell) {
  const open = new Map<number, AbortController>();
  scope.onmessage = async ({ data }: MessageEvent<Asked<Question>>) => {
    if ('abandon' in data) { open.get(data.abandon)?.abort(); return; }
    const id = data.ask, abort = new AbortController(), moved: Transferable[] = [];
    open.set(id, abort);
    try {
      const value = await handle(data.question, abort.signal, moved);
      if (!abort.signal.aborted) scope.postMessage({ answer: id, value } satisfies Answered, { transfer: moved });
    } catch (cause) {
      if (!abort.signal.aborted) scope.postMessage({ answer: id, error: told(cause) } satisfies Answered, {});
    } finally { open.delete(id); }
  };
}
