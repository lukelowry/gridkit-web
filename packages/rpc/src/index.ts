/**
 * Calls between threads. One side exposes an object of functions, which the other calls as its own. An AbortSignal among the
 * arguments aborts across the threads too. The exposing side can also send events; answers and events arrive in the order sent.
 */
type Told = { readonly name: string; readonly message: string; readonly code?: string };
interface Call { readonly call: number; readonly name: string; readonly args: unknown[]; readonly signal: number }
type Asked = Call | { readonly abort: number };
type Said = { readonly answer: number; readonly value: unknown } | { readonly answer: number; readonly error: Told } | { readonly event: unknown };

/** Where calls are answered: a worker's own scope, or a port. */
export interface Port {
  postMessage(message: unknown, options?: StructuredSerializeOptions): void;
  onmessage: ((event: MessageEvent) => unknown) | null;
}
/** The functions of `T`, as the other thread calls them. */
export type Remote<T> = { readonly [K in keyof T]: T[K] extends (...args: infer Args) => infer Result ? (...args: Args) => Promise<Awaited<Result>> : never };

const moves = new WeakMap<object, Transferable[]>();
/** Moves `buffers` when `value` is sent, instead of copying them. */
export function transfer<T extends object>(value: T, buffers: readonly Transferable[]): T { moves.set(value, [...buffers]); return value; }
const moved = (values: readonly unknown[]) =>
  ({ transfer: values.flatMap(value => typeof value === 'object' && value !== null && moves.get(value) || []) });

function tell(cause: unknown): Told {
  const { name, message } = cause instanceof Error ? cause : new Error(String(cause)), { code } = (cause ?? {}) as { code?: unknown };
  return { name, message, ...typeof code === 'string' && { code } };
}
const errorOf = ({ name, message, code }: Told) =>
  name === 'AbortError' ? new DOMException(message, name) : Object.assign(new Error(message), { name, ...code !== undefined && { code } });

/** Answers calls to `api` that arrive at `port`. The function it returns sends an event the other way. */
export function expose<Event = never>(port: Port, api: object): (event: Event) => void {
  const running = new Map<number, AbortController>(), send = (said: Said, value: unknown) => port.postMessage(said, moved([value]));
  port.onmessage = async ({ data }: MessageEvent<Asked>) => {
    if ('abort' in data) { running.get(data.abort)?.abort(); return; }
    const { call, name, args, signal } = data, abort = new AbortController();
    running.set(call, abort);
    if (signal >= 0) args[signal] = abort.signal;
    try {
      const value = await (api as Record<string, (...args: unknown[]) => unknown>)[name]!(...args);
      if (!abort.signal.aborted) send({ answer: call, value }, value);
    } catch (cause) {
      if (!abort.signal.aborted) send({ answer: call, error: tell(cause) }, null);
    } finally { running.delete(call); }
  };
  return event => send({ event }, event);
}

export interface Hearing<Event> {
  heard?(event: Event): void;
  /** The other side can no longer answer: every call then fails with `cause`. */
  failed?(cause: Error): void;
}
/** What a worker or a port exposes. Closing ends the worker or the port, and every call still waiting. */
export function connect<T extends object, Event = never>(target: Worker | MessagePort, { heard, failed }: Hearing<Event> = {}) {
  const waiting = new Map<number, { resolve(value: unknown): void; reject(cause: unknown): void }>();
  let calls = 0, closed: Error | undefined;
  const close = (reason: Error = new DOMException('Closed.', 'AbortError')) => {
    if (closed) return;
    closed = reason;
    if ('terminate' in target) target.terminate(); else target.close();
    for (const { reject } of [...waiting.values()]) reject(reason);
  };
  const fail = (message: string) => {
    if (closed) return;
    const cause = new Error(message || 'The worker stopped.');
    close(cause);
    failed?.(cause);
  };
  target.onmessage = ({ data }: MessageEvent<Said>) => {
    if ('event' in data) { if (!closed) heard?.(data.event as Event); return; }
    const call = waiting.get(data.answer);
    if ('error' in data) call?.reject(errorOf(data.error)); else call?.resolve(data.value);
  };
  target.onmessageerror = () => fail('The worker sent an unreadable message.');
  if ('onerror' in target) target.onerror = event => { event.preventDefault(); fail(event.message); };
  const invoke = (name: string, given: readonly unknown[]) => new Promise<unknown>((resolve, reject) => {
    const at = given.findIndex(arg => arg instanceof AbortSignal), signal = given[at] as AbortSignal | undefined;
    if (closed ?? signal?.aborted) { reject(closed ?? signal!.reason); return; }
    const call = calls++;
    const settle = () => { waiting.delete(call); signal?.removeEventListener('abort', abandon); };
    const abandon = () => { settle(); target.postMessage({ abort: call } satisfies Asked); reject(signal!.reason); };
    waiting.set(call, { resolve: value => { settle(); resolve(value); }, reject: cause => { settle(); reject(cause); } });
    signal?.addEventListener('abort', abandon, { once: true });
    try { target.postMessage({ call, name, args: given.map((arg, i) => i === at ? null : arg), signal: at } satisfies Asked, moved(given)); }
    catch (cause) { settle(); reject(cause); }
  });
  const api = new Proxy({}, { get: (_, name) => name === 'then' ? undefined : (...args: unknown[]) => invoke(String(name), args) }) as Remote<T>;
  return { api, close };
}
