import {
  isTerminal, runStates, SolverError, type RunId,
} from '../solver.js';
import type { Backend, Report } from '../transport/server.js';
import { checkRows, type RunStatus } from '../transport/protocol.js';
import { rowsReply } from './frames.js';
import type { Options } from './index.js';

// A selected solver may be remote. A redirect must never forward study inputs to another address.
const request = (url: string, init: RequestInit) => fetch(url, { ...init, credentials: 'same-origin', redirect: 'error' });
const text = (value: unknown) => typeof value === 'string';
/** The service's answer that it does not hold files a solver file names. */
class Missing extends SolverError {
  constructor(message: string, readonly files: readonly string[]) { super('missing', message); }
}
/** The failure a service answered with, as `{ code, message }`, else one naming its status. */
async function failureOf(response: Response) {
  const { code, message, files } = await response.json().catch(() => ({})) as { code?: unknown; message?: unknown; files?: unknown };
  const said = typeof message === 'string' ? message : `The solver answered ${response.status}.`;
  return code === 'missing' && Array.isArray(files) && files.length && files.every(text) ? new Missing(said, files as string[])
    : new SolverError(typeof code === 'string' ? code : 'unavailable', said);
}
/** Retry window and backoff for requests safe to repeat. */
const patience = 30_000, waits = [250, 500, 1_000, 2_000];
const wait = (ms: number, signal?: AbortSignal | null) => new Promise<void>((resolve, reject) => {
  const abort = () => { clearTimeout(timer); reject(signal!.reason); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
  signal?.addEventListener('abort', abort, { once: true });
});
/** Fetches uncached. With `again`, retries a request safe to repeat on a network error or 502/504, for up to `patience`. */
async function call(url: string, init: RequestInit = {}, again = false) {
  for (let started = Date.now(), tries = 0; ; tries++) {
    const last = !again || Date.now() - started >= patience;
    const response = await request(url, { ...init, cache: 'no-store' }).catch((cause: unknown) => {
      if (last || init.signal?.aborted) throw cause;
      return null;
    });
    if (response?.ok) return response;
    if (response && (last || (response.status !== 502 && response.status !== 504))) throw await failureOf(response);
    void response?.body?.cancel();
    await wait(waits[Math.min(tries, waits.length - 1)]!, init.signal);
  }
}
const post = (body: unknown, signal: AbortSignal): RequestInit =>
  ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });

const count = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const range = (value: unknown) => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) && value[0] <= value[1];
/** A run's status as the service says it, refused where it does not hold together. */
function statusOf(value: unknown): RunStatus {
  const { sequence, state, rows, range: covered, error } = (value ?? {}) as Record<string, unknown>;
  const { code, message } = (error ?? {}) as Record<string, unknown>;
  const valid = count(sequence) && count(rows) && runStates.includes(state as never)
    && (covered === null ? state !== 'completed' : range(covered))
    && (state !== 'completed' || rows > 0) && (state !== 'failed' || (text(code) && text(message)));
  if (!valid) throw new SolverError('protocol', 'Invalid solver status.');
  return value as RunStatus;
}
/**
 * The solver service at `base`, or null where nothing answers there: a host without one answers 404, or its own page. The service
 * keeps one run, its rows read back beneath its address, and offers its files there for the browser to download. It keeps the
 * files that run names too, so a solver file goes up alone unless the service says which of its files it lacks.
 */
export async function open({ base }: Options, report: Report): Promise<Backend | null> {
  base = base.replace(/\/*$/, '/');
  const root = await request(base, { cache: 'no-store' });
  if (!root.ok && root.status !== 404) throw await failureOf(root);
  if (root.status === 404 || root.headers.get('content-type')?.startsWith('text/html')) { void root.body?.cancel(); return null; }
  const digest = root.headers.get('Solver-Manifest');
  if (!digest || !/^[a-f0-9]{64}$/.test(digest)) throw new SolverError('protocol', 'Invalid solver manifest digest.');
  const info: unknown = await root.json().catch(() => { throw new SolverError('protocol', 'Invalid solver information.'); });

  const life = new AbortController();
  /** Each run this page started that the service may hold: its address, once the service accepts it. */
  const runs = new Map<RunId, string | null>();
  const address = (run: RunId) => {
    const held = runs.get(run);
    if (held === undefined) throw new SolverError('expired', 'This simulation has expired.');
    if (held === null) throw new SolverError('unavailable', 'Nothing is recorded yet.');
    return held;
  };
  /** Each change of the run's status, from the service's long-poll, until it ends. */
  const follow = async (run: RunId, at: string) => {
    try {
      for (let sequence = -1; ;) {
        const status = statusOf(await (await call(`${at}?after=${sequence}`, { signal: life.signal }, true)).json().catch(() => null));
        sequence = status.sequence;
        report.status(run, status);
        if (isTerminal(status.state)) return;
      }
    } catch (cause) { if (!life.signal.aborted) report.lost(run, cause); }
  };
  const submit = async (at: string, settings: unknown, file: (name: string) => Promise<Blob>,
    signal: AbortSignal, run?: RunId) => {
    const begin = async () => {
      signal.throwIfAborted();
      const receipt = run ? AbortSignal.any([life.signal, AbortSignal.timeout(patience)]) : signal;
      try {
        const response = await request(at, { ...post(settings, receipt), method: 'PUT', cache: 'no-store',
          headers: { 'Content-Type': 'application/json', 'Solver-Manifest': digest } });
        if (response.status === 201 || response.status === 204) return;
        if (!response.ok && (response.status < 500 || !run)) throw await failureOf(response);
        throw new Error('The solver did not confirm the request.');
      } catch (cause) {
        if (!run || cause instanceof SolverError || life.signal.aborted) throw cause;
        // A lost start receipt can hide an accepted run.
        runs.set(run, at);
        try { await call(`${at}/cancel`, { method: 'POST', signal: life.signal }, true); }
        catch (cancel) { if (!(cancel instanceof SolverError && cancel.code === 'expired')) throw cancel; }
        runs.delete(run);
        throw cause;
      }
    };
    try { await begin(); }
    catch (cause) {
      if (!(cause instanceof Missing)) throw cause;
      for (const name of cause.files) {
        await call(`${base}files/${encodeURIComponent(name)}`, { method: 'PUT', body: await file(name), signal }, true);
      }
      await begin();
    }
  };
  return {
    info: { ...info as object, revision: digest },
    loadCase: (model, file) => submit(base + 'case', { system_model_file: model }, file, life.signal),
    loadState: (model, state, file) => submit(base + 'state', { system_model_file: model, state_file: state }, file, life.signal),
    async start(run, solver, file, signal) {
      // Held from here, so its reader hears that nothing is recorded yet, not that it expired.
      runs.set(run, null);
      const starting = AbortSignal.any([signal, life.signal]);
      const at = `${base}runs/${run}`;
      try {
        await submit(at, solver, file, starting, run);
        runs.set(run, at);
        // Accepting a run retires the one before it.
        for (const other of runs.keys()) if (other !== run) runs.delete(other);
        void follow(run, at);
      } catch (cause) {
        if (!runs.get(run)) runs.delete(run);
        throw cause;
      }
    },
    async cancel(run) {
      const at = runs.get(run);
      if (at) await call(`${at}/cancel`, { method: 'POST', signal: life.signal }, true);
    },
    // A query the service would refuse is refused here, where JSON has not yet turned a number it cannot hold into null.
    rows: async (run, query, signal) => {
      checkRows(query);
      return rowsReply(await call(`${address(run)}/rows`, post(query, signal), true), query);
    },
    // The service writes each file; the browser downloads it from there, and the page holds none of it.
    artifact: async (run, name) => ({ header: { href: `${address(run)}/${name}` }, parts: [] }),
    close() { life.abort(); runs.clear(); },
  };
}
