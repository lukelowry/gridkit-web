import {
  isTerminal, SolverError, type RunId,
} from '../solver.js';
import type { Backend, Report } from '../transport/server.js';
import { recordings } from '../storage/opfs.js';
import { Recording, reportCleanupFailure } from '../storage/recording.js';
import { expired, timeRange } from '../storage/rows.js';
import { receive, statusOf } from './frames.js';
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

/** The service keeps one run and requests only the input files it lacks. */
export async function open({ base }: Options, report: Report): Promise<Backend> {
  base = base.replace(/\/*$/, '/');
  const root = await request(base, { cache: 'no-store' });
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
  // A server may replace its last run at any time. Publish only committed local rows,
  // including every channel, before declaring completion.
  const follow = async (run: RunId, recording: Recording) => {
    const at = address(run), signal = life.signal;
    try {
      for (let sequence = -1; !recording.retired;) {
        const status = statusOf(await (await call(`${at}?after=${sequence}`, { signal }, true)).json().catch(() => null));
        sequence = status.sequence;
        // Collect the log alongside the last rows. Diagnostics never gate analysis.
        if (isTerminal(status.state)) {
          recording.log = call(`${at}/log`, { signal: AbortSignal.any([signal, AbortSignal.timeout(patience)]) })
            .then(response => response.blob()).then(blob => blob.slice(0, blob.size, 'text/plain')).catch(() => null);
        }
        const from = recording.extent?.rows ?? 0, count = status.rows - from;
        if (count < 0) throw new SolverError('protocol', 'The solver lost recorded samples.');
        if (count) {
          const response = await call(`${at}/rows?from=${from}&count=${count}`, { signal }, true);
          await receive(response, recording, count, () => {
            const view = recording.extent!;
            recording.publish();
            report.status(run, { sequence, state: 'running', rows: view.rows, range: timeRange(view) });
          });
        }
        if (status.range && (recording.extent?.start !== status.range[0] || recording.extent.end !== status.range[1]))
          throw new SolverError('protocol', 'The recording does not match the reported time range.');
        recording.publish(status.state);
        report.status(run, status);
        if (isTerminal(status.state)) return;
      }
    } catch (cause) {
      if (!signal.aborted && !recording.retired) {
        recording.publish('failed');
        report.lost(run, cause);
      }
    }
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
        try { await call(`${at}/cancel`, { method: 'POST', signal: life.signal }, true); }
        catch (cancel) { if (!(cancel instanceof SolverError && cancel.code === 'expired')) throw cancel; }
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
      const starting = AbortSignal.any([signal, life.signal]);
      if (current && !current.recording.ended) throw new SolverError('busy', 'A simulation is already active.');
      const recording = new Recording(await files(run));
      try {
        await submit(address(run), solver, file, starting, run);
      } catch (cause) {
        await recording.retire().catch(reportCleanupFailure);
        throw cause;
      }
      if (current) void current.recording.retire().catch(reportCleanupFailure);
      current = { id: run, recording };
      void follow(run, recording);
    },
    async cancel(run) {
      if (current?.id === run) await call(`${address(run)}/cancel`, { method: 'POST', signal: life.signal }, true);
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
