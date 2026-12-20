import {
  approvalHeader, approvalPattern, manifestHeader, manifestPattern, operation, relay, timing, type Operation,
} from 'protocol';
import { isTerminal, SolverError, type RunId } from '../solver.js';
import type { Backend, Report } from '../transport/server.js';
import { recordings } from '../storage/opfs.js';
import { Recording, Recordings } from '../storage/recording.js';
import { timeRange } from '../storage/rows.js';
import { Interrupted, Pages } from './frames.js';
import type { SolverSource } from '../open.js';

// A selected solver may be remote. A redirect must never forward study inputs to another address.
const request = (base: string, { method, target }: Operation, init: RequestInit) =>
  fetch(base + target, { ...init, method, cache: 'no-store', credentials: 'same-origin', redirect: 'error' });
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
/** Retry window and backoff for requests safe to repeat. The operator's time to allow a browser comes on top of the first. */
const patience = timing.patienceSeconds * 1000, approval = relay.approvalSeconds * 1000 + patience, transfer = 240_000;
const waits = [250, 500, 1_000, 2_000];
const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  signal.throwIfAborted();
  const abort = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
  signal.addEventListener('abort', abort, { once: true });
});
/** Aborts once `ms` pass with nothing heard: a limit on silence, not on the work. */
function quiet(ms: number) {
  const silence = new AbortController();
  const expire = () => silence.abort(new DOMException('The solver went quiet.', 'TimeoutError'));
  let timer = setTimeout(expire, ms);
  return {
    signal: silence.signal,
    heard() {
      if (silence.signal.aborted) return;
      clearTimeout(timer);
      timer = setTimeout(expire, ms);
    },
    stop() { clearTimeout(timer); },
  };
}
/**
 * Retry only interrupted transfers. A valid reply, protocol failure or storage error is definitive. `operation` calls `alive`
 * as it keeps what the solver sends.
 */
async function retry<T>(operation: (deadline: AbortSignal, alive: () => void) => Promise<T>, signal: AbortSignal,
  { reconnecting, dispatched = signal }: { reconnecting?: () => void; dispatched?: AbortSignal } = {}): Promise<T> {
  // The first interruption starts one recovery window, including all subsequent requests and waits. It limits how long the
  // solver stays quiet, so a transfer that resumed is not cut off for taking longer than the wait for it.
  let recovery: ReturnType<typeof quiet> | undefined;
  const alive = () => recovery?.heard();
  try {
    for (let tries = 0; ; tries++) {
      signal.throwIfAborted();
      try {
        if (recovery) await wait(waits[Math.min(tries - 1, waits.length - 1)]!, AbortSignal.any([signal, recovery.signal]));
        return await operation(recovery ? AbortSignal.any([dispatched, recovery.signal]) : dispatched, alive);
      } catch (cause) {
        signal.throwIfAborted();
        if (recovery?.signal.aborted) throw new SolverError('unavailable', 'The solver did not reconnect in time.');
        if (!(cause instanceof Interrupted)) throw cause;
        recovery ??= quiet(patience);
        reconnecting?.();
      }
    }
  } finally { recovery?.stop(); }
}

async function call(base: string, op: Operation, init: RequestInit & { signal: AbortSignal }, timeout = patience) {
  const signal = AbortSignal.any([init.signal, AbortSignal.timeout(timeout)]);
  const response = await request(base, op, { ...init, signal }).catch((cause: unknown) => {
    throw new Interrupted('Lost connection to the solver.', { cause });
  });
  if (response.ok) {
    if (op.name === 'page' && response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== op.media) {
      void response.body?.cancel();
      throw new SolverError('protocol', 'Unexpected solver recording format.');
    }
    return response;
  }
  if (response.status === 502 || response.status === 504) {
    void response.body?.cancel();
    throw new Interrupted(`The solver gateway answered ${response.status}.`);
  }
  throw await failureOf(response);
}

/** The service keeps one run and requests only the input files it lacks. */
export async function open({ address: base }: SolverSource, report: Report): Promise<Backend> {
  base = base.replace(/\/*$/, '/');
  const discovery = AbortSignal.timeout(approval);
  // A browser does not say why a request never got an answer: a wrong address, no network, or a site that refuses this one.
  const read = (code?: string) =>
    request(base, operation('manifest'), { signal: discovery, headers: code ? { [approvalHeader]: code } : {} }).catch((cause: unknown) => {
      throw discovery.aborted ? cause : new SolverError('unavailable', 'No solver answered at this address.');
    });
  let root = await read();
  // A solver whose operator must allow this browser first answers with the code they are asked about. The page shows it,
  // and one more read with it returns the manifest once they allow it.
  if (root.status === 202) {
    void root.body?.cancel();
    const seconds = Number(root.headers.get('Retry-After')), code = root.headers.get(approvalHeader) ?? '';
    if (!Number.isInteger(seconds) || seconds < 1 || seconds * 1000 > patience)
      throw new SolverError('protocol', 'Invalid solver retry interval.');
    if (!approvalPattern.test(code)) throw new SolverError('protocol', 'Invalid solver approval code.');
    report.approval(code);
    await wait(seconds * 1000, discovery);
    root = await read(code);
    if (root.status === 202) {
      void root.body?.cancel();
      throw new SolverError('unavailable', 'The solver did not respond. Check browser cookies and try again.');
    }
  }
  const type = root.headers.get('content-type');
  if ((root.status === 404 && !type?.startsWith('application/json')) || (root.ok && type?.startsWith('text/html'))) {
    void root.body?.cancel();
    throw new SolverError('unavailable', 'No solver is available at this address.');
  }
  if (!root.ok) throw await failureOf(root);
  const digest = root.headers.get(manifestHeader);
  if (!digest || !manifestPattern.test(digest)) throw new SolverError('protocol', 'Invalid solver manifest digest.');
  const info: unknown = await root.json().catch(() => { throw new SolverError('protocol', 'Invalid solver information.'); });

  const life = new AbortController();
  const files = recordings();
  const held = new Recordings(async id => new Recording(await files(id)));
  const cancel = (id: RunId) => retry(signal => call(base, operation('cancel', { id }), { signal }), life.signal);
  // A retry resumes at the local commit, even if the previous body broke mid-page.
  const follow = async (run: RunId, recording: Recording) => {
    const signal = life.signal, pages = new Pages(recording);
    const progress = (state: 'running' | 'reconnecting' | 'receiving') => {
      const view = recording.extent;
      recording.publish();
      report.status(run, { state, rows: view?.rows ?? 0, range: view ? timeRange(view) : null });
    };
    try {
      progress('running');
      while (!recording.retired) {
        const status = await retry(async (deadline, alive) => {
          const from = recording.extent?.rows ?? 0;
          const response = await call(base, operation('page', { id: run, from }), { signal: deadline }, transfer);
          return pages.receive(response, ended => { alive(); progress(ended ? 'receiving' : 'running'); });
        }, signal, { reconnecting: () => progress('reconnecting') });
        if (isTerminal(status.state)) {
          const log = operation('log', { id: run });
          recording.log ??= call(base, log, { signal })
            .then(response => response.blob()).then(blob => blob.slice(0, blob.size, log.media)).catch(() => null);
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
        // Nobody follows the run now. Saying so spares the solver the wait to find out; one that is gone has no run to stop.
        if (error.code !== 'expired' && error.code !== 'session_ended') void cancel(run).catch(() => {});
        // An expired or unreachable host cannot take away rows already kept for analysis and CSV.
        if (view?.rows && (error.code === 'expired' || error.code === 'session_ended' || error.code === 'unavailable')) {
          report.status(run, { state: 'failed', error, rows: view.rows, range: timeRange(view) });
        } else report.lost(run, cause);
      }
    }
  };
  const submit = async (id: RunId, settings: unknown, file: (name: string) => Promise<Blob>, signal: AbortSignal) => {
    const op = operation('start', { id });
    const body = JSON.stringify(settings);
    const begin = async () => {
      signal.throwIfAborted();
      // PUT uses the same run ID on retry. An accepted run returns 204 without starting twice.
      const send = (deadline: AbortSignal) => call(base, op, {
        body, headers: { 'Content-Type': 'application/json', [manifestHeader]: digest }, signal: deadline,
      }, patience);
      try {
        // Stop interrupts backoff, but wait for any dispatched receipt before cancelling that run.
        const response = await retry(send, signal, { dispatched: life.signal });
        if (response.status !== 201 && response.status !== 204)
          throw new SolverError('protocol', 'The solver did not confirm the request.');
      } catch (cause) {
        // Only explicit cancellation may stop a run whose receipt was lost.
        if (signal.aborted && !life.signal.aborted) {
          try { await cancel(id); }
          catch (error) { if (!(error instanceof SolverError && error.code === 'expired')) throw error; }
        }
        throw cause;
      }
    };
    try { await begin(); }
    catch (cause) {
      if (!(cause instanceof Missing)) throw cause;
      for (const name of cause.files) {
        const upload = operation('upload', { name });
        const body = await file(name);
        await retry(deadline => call(base, upload, { body, signal: deadline }, transfer), signal);
      }
      await begin();
    }
  };
  return {
    info: { ...info as object, revision: digest },
    recordings: held,
    start: (run, solver, file, signal) => held.start(run, async recording => {
      await submit(run, solver, file, AbortSignal.any([signal, life.signal]));
      void follow(run, recording);
    }),
    async cancel(id) { await cancel(id); },
    close() { life.abort(); held.close(); },
  };
}
