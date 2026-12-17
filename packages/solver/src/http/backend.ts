import {
  isTerminal, SolverError, type RunId,
} from '../solver.js';
import type { Backend, Report } from '../transport/server.js';
import { recordings } from '../storage/opfs.js';
import { Recording, reportCleanupFailure } from '../storage/recording.js';
import { expired, timeRange } from '../storage/rows.js';
import { Interrupted, Pages } from './frames.js';
import type { SolverSource } from '../open.js';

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
const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const abort = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
  signal.addEventListener('abort', abort, { once: true });
});
/** Retry only interrupted transfers. A valid reply, protocol failure or storage error is definitive. */
async function retry<T>(operation: () => Promise<T>, signal: AbortSignal, reconnecting?: () => void): Promise<T> {
  let since: number | undefined;
  for (let tries = 0; ; tries++) {
    signal.throwIfAborted();
    try { return await operation(); }
    catch (cause) {
      signal.throwIfAborted();
      if (!(cause instanceof Interrupted)) throw cause;
      since ??= Date.now();
      if (Date.now() - since >= patience) throw new SolverError('unavailable', cause.message);
      reconnecting?.();
      await wait(waits[Math.min(tries, waits.length - 1)]!, signal);
    }
  }
}

async function call(url: string, init: RequestInit) {
  const response = await request(url, { ...init, cache: 'no-store' }).catch((cause: unknown) => {
    throw new Interrupted('Lost connection to the solver.', { cause });
  });
  if (response.ok) return response;
  if (response.status === 502 || response.status === 504) {
    void response.body?.cancel();
    throw new Interrupted(`The solver gateway answered ${response.status}.`);
  }
  throw await failureOf(response);
}

const cancel = (at: string, signal: AbortSignal) =>
  retry(() => call(at + '/cancel', { method: 'POST', signal }), signal);

/** The service keeps one run and requests only the input files it lacks. */
export async function open({ address: base }: SolverSource, report: Report): Promise<Backend> {
  base = base.replace(/\/*$/, '/');
  const read = () => request(base, { cache: 'no-store' });
  let root = await read();
  // An accepted request may need one more read before returning the manifest.
  if (root.status === 202) {
    void root.body?.cancel();
    const seconds = Number(root.headers.get('Retry-After'));
    if (!Number.isInteger(seconds) || seconds < 1 || seconds * 1000 > patience)
      throw new SolverError('protocol', 'Invalid solver retry interval.');
    await new Promise(resolve => setTimeout(resolve, seconds * 1000));
    root = await read();
    if (root.status === 202) {
      void root.body?.cancel();
      throw new SolverError('unavailable', 'The solver did not return its capabilities. Check browser cookies and try again.');
    }
  }
  if (root.status === 404 || (root.ok && root.headers.get('content-type')?.startsWith('text/html'))) {
    void root.body?.cancel();
    throw new SolverError('unavailable', 'No solver is available at this address.');
  }
  if (!root.ok) throw await failureOf(root);
  const digest = root.headers.get('Solver-Manifest');
  if (!digest || !/^[a-f0-9]{64}$/.test(digest)) throw new SolverError('protocol', 'Invalid solver manifest digest.');
  const info: unknown = await root.json().catch(() => { throw new SolverError('protocol', 'Invalid solver information.'); });

  const life = new AbortController();
  const files = recordings();
  let current: { id: RunId; recording: Recording } | undefined;
  const address = (run: RunId) => `${base}runs/${run}`;
  const local = (run: RunId) => {
    if (current?.id !== run) throw expired();
    return current.recording;
  };
  // A retry resumes at the local commit, even if the previous body broke mid-page.
  const follow = async (run: RunId, recording: Recording) => {
    const at = address(run), signal = life.signal, pages = new Pages(recording);
    const progress = (state: 'running' | 'reconnecting' | 'receiving') => {
      const view = recording.extent;
      recording.publish();
      report.status(run, { state, rows: view?.rows ?? 0, range: view ? timeRange(view) : null });
    };
    try {
      progress('running');
      while (!recording.retired) {
        const status = await retry(async () => {
          const from = recording.extent?.rows ?? 0;
          const read = AbortSignal.any([signal, AbortSignal.timeout(patience)]);
          const response = await call(`${at}?from=${from}`, { signal: read });
          return pages.receive(response, ended => progress(ended ? 'receiving' : 'running'));
        }, signal, () => progress('reconnecting'));
        if (isTerminal(status.state)) {
          recording.log ??= call(`${at}/log`, { signal: AbortSignal.any([signal, AbortSignal.timeout(patience)]) })
            .then(response => response.blob()).then(blob => blob.slice(0, blob.size, 'text/plain')).catch(() => null);
        }
        if ((recording.extent?.rows ?? 0) < status.rows) {
          progress(isTerminal(status.state) ? 'receiving' : 'running');
          continue;
        }
        recording.publish(status.state);
        report.status(run, status);
        if (isTerminal(status.state)) return;
      }
    } catch (cause) {
      if (!signal.aborted && !recording.retired) {
        recording.publish('failed');
        const view = recording.extent, error = SolverError.of(cause);
        // An expired or unreachable host cannot take away rows already kept for analysis and CSV.
        if (view?.rows && (error.code === 'expired' || error.code === 'unavailable')) {
          report.status(run, { state: 'failed', error, rows: view.rows, range: timeRange(view) });
        } else report.lost(run, cause);
      }
    }
  };
  const submit = async (at: string, settings: unknown, file: (name: string) => Promise<Blob>,
    signal: AbortSignal, starting: boolean) => {
    const body = JSON.stringify(settings);
    const begin = async () => {
      signal.throwIfAborted();
      // PUT uses the same run ID on retry. An accepted run returns 204 without starting twice.
      const send = () => call(at, {
        method: 'PUT', body, headers: { 'Content-Type': 'application/json', 'Solver-Manifest': digest },
        signal: starting ? AbortSignal.any([life.signal, AbortSignal.timeout(patience)]) : signal,
      });
      try {
        const response = starting ? await retry(send, signal) : await send();
        if (response.status !== 201 && response.status !== 204)
          throw new SolverError('protocol', 'The solver did not confirm the request.');
      } catch (cause) {
        // Only explicit cancellation may stop a run whose receipt was lost.
        if (starting && signal.aborted && !life.signal.aborted) {
          try { await cancel(at, life.signal); }
          catch (error) { if (!(error instanceof SolverError && error.code === 'expired')) throw error; }
        }
        throw cause;
      }
    };
    try { await begin(); }
    catch (cause) {
      if (!(cause instanceof Missing)) throw cause;
      for (const name of cause.files) {
        const body = await file(name);
        await retry(() => call(`${base}files/${encodeURIComponent(name)}`, { method: 'PUT', body, signal }), signal);
      }
      await begin();
    }
  };
  return {
    info: { ...info as object, revision: digest },
    prepare: (settings, file) => submit(base + 'prepare', settings, file, life.signal, false),
    async start(run, solver, file, signal) {
      const starting = AbortSignal.any([signal, life.signal]);
      if (current && !current.recording.ended) throw new SolverError('busy', 'A simulation is already active.');
      const recording = new Recording(await files(run));
      try {
        await submit(address(run), solver, file, starting, true);
      } catch (cause) {
        await recording.retire().catch(reportCleanupFailure);
        throw cause;
      }
      if (current) void current.recording.retire().catch(reportCleanupFailure);
      current = { id: run, recording };
      void follow(run, recording);
    },
    async cancel(run) {
      if (current?.id === run) await cancel(address(run), life.signal);
    },
    rows: (run, query, signal) => local(run).rows(query, signal),
    artifact: (run, name) => local(run).artifact(name),
    close() {
      life.abort();
      if (current) void current.recording.retire().catch(reportCleanupFailure);
      current = undefined;
    },
  };
}
