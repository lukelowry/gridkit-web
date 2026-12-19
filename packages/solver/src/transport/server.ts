import { reportCleanupFailure, type Recordings } from '../storage/recording.js';
import { SolverError, type SolverFile, type RunId } from '../solver.js';
import type { Command, Event, RunStatus } from './protocol.js';
import { answer } from './reply.js';

/** What an implementation does in its worker. serve() does the rest: the page, each reader, aborts, and moving every part. */
export interface Backend {
  readonly info: unknown;
  prepare?(solver: SolverFile, file: (name: string) => Promise<Blob>): Promise<void>;
  /**
   * Resolves once `run` is accepted, or rejects it (busy, invalid, missing); its statuses follow through the report. `file` asks
   * the page for a file `solver` names: a backend asks only for what it does not hold. `signal` aborts where the page abandons
   * the run before it is accepted.
   */
  start(run: RunId, solver: SolverFile, file: (name: string) => Promise<Blob>, signal: AbortSignal): Promise<void>;
  cancel(run: RunId): Promise<void>;
  readonly recordings: Pick<Recordings, 'get' | 'release'>;
  close(): void;
}
/** How a backend says what its runs do, as they do it. */
export interface Report {
  status(run: RunId, status: RunStatus): void;
  /** Following `run` failed: its updates end with `cause`. */
  lost(run: RunId, cause: unknown): void;
}
export type Open<Options> = (options: Options, report: Report) => Promise<Backend>;
/** Where a solver hears its page: its worker's scope, or a port. */
export interface Endpoint {
  postMessage(message: unknown, options: StructuredSerializeOptions): void;
  onmessage: ((event: MessageEvent) => unknown) | null;
}

/** A solver's worker: opens its backend as the page asks, then answers each command once, and each reader through its port. */
export function serve<Options>(open: Open<Options>, scope = self as unknown as Endpoint) {
  const send = (event: Event) => scope.postMessage(event, {});
  const report: Report = {
    status: (run, status) => send({ kind: 'status', run, status }),
    lost: (run, cause) => send({ kind: 'lost', run, error: SolverError.of(cause) }),
  };
  /** Each run still starting: aborted where its page abandons it before its backend takes it. */
  const starting = new Map<RunId, { abandoned: AbortController; done: Promise<boolean> }>();
  /** Each file a starting run waits for its page to give, by run and name. */
  const awaited = new Map<string, { resolve(file: Blob): void; reject(cause: unknown): void }>();
  /** Asks the page for a file `run` names; abandoning the run stops the wait. */
  const need = (run: RunId, name: string, signal: AbortSignal) => new Promise<Blob>((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const key = `${run}/${name}`, abandon = () => { awaited.delete(key); reject(signal.reason); };
    const settled = () => { awaited.delete(key); signal.removeEventListener('abort', abandon); };
    awaited.set(key, { resolve: file => { settled(); resolve(file); }, reject: cause => { settled(); reject(cause); } });
    signal.addEventListener('abort', abandon, { once: true });
    send({ kind: 'need', run, name });
  });
  let backend: Backend | null = null, closed = false;
  scope.onmessage = async ({ data }: MessageEvent<Command>) => {
    try {
      if (data.op === 'open') {
        backend?.close();
        backend = await open(data.options as Options, report);
        if (closed) { backend.close(); return; }
        send({ kind: 'answer', id: data.id, info: backend.info });
        return;
      }
      const opened = backend;
      if (!opened) throw new SolverError('unavailable', 'The solver is not open.');
      switch (data.op) {
        case 'prepare': {
          if (!opened.prepare) throw new SolverError('protocol', 'This solver cannot preload cases.');
          const controller = new AbortController();
          const file = (name: string) => need(data.request, name, controller.signal);
          try {
            await opened.prepare(data.solver, file);
          } finally { controller.abort(); }
          break;
        }
        case 'start': {
          const { run } = data, abandoned = new AbortController();
          const done = opened.start(run, data.solver, name => need(run, name, abandoned.signal), abandoned.signal)
            .then(async () => {
              if (abandoned.signal.aborted) await opened.cancel(run);
              return true;
            }, (cause: unknown) => {
              if (!abandoned.signal.aborted || !(cause instanceof Error && cause.name === 'AbortError')) throw cause;
              return false;
            });
          starting.set(run, { abandoned, done });
          try {
            if (!await done) throw new SolverError('cancelled', 'The study was cancelled before it started.');
          } finally { starting.delete(run); }
          break;
        }
        case 'give': {
          const waiting = awaited.get(`${data.run}/${data.name}`);
          if ('file' in data) waiting?.resolve(data.file); else waiting?.reject(new SolverError(data.error.code, data.error.message));
          break;
        }
        case 'cancel': {
          const pending = starting.get(data.run);
          if (pending) { pending.abandoned.abort(); await pending.done; } else await opened.cancel(data.run);
          break;
        }
        case 'release': await opened.recordings.release(data.run); break;
        case 'results': {
          const recording = opened.recordings.get(data.run);
          recording.retain();
          answer(data.port, (question, signal) => question.op === 'rows'
            ? recording.rows(question.query, signal) : recording.artifact(question.name),
            () => void recording.release()?.catch(reportCleanupFailure));
          break;
        }
      }
      send({ kind: 'answer', id: data.id });
    } catch (cause) { send({ kind: 'answer', id: data.id, error: SolverError.of(cause) }); }
  };
  return () => {
    closed = true;
    for (const { abandoned } of starting.values()) abandoned.abort();
    for (const pending of awaited.values()) pending.reject(new DOMException('The solver closed.', 'AbortError'));
    backend?.close();
  };
}

/** A solver served in this thread, where there are no workers: the page's end of a channel to it. */
export function inThread<Options>(open: Open<Options>): MessagePort {
  const { port1, port2 } = new MessageChannel();
  const close = serve(open, port2);
  port2.addEventListener('close', close, { once: true });
  return port1;
}
