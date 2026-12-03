// What the host says to the engine's own worker, and hears back from it, and the worker readied for each run.
import { namedFiles } from '../files.js';
import type { SolverFile } from '../index.js';
import { paths } from './paths.js';

/** A solver file as GridKit is given it here: each file it names where the engine keeps it, and its recording where the host reads it, as numbers. */
export function settingsOf(solver: SolverFile): object {
  const placed = [...namedFiles(solver)].map(([key, name]) => [key, `${paths.files}/${name}`]);
  return { ...solver, ...Object.fromEntries(placed), output_file: paths.output, output_format: 'binary' };
}

/** One run for the engine: its solver file as settingsOf gives it, and the files it names, by name. */
export interface EngineRun { readonly solver: object; readonly files: Readonly<Record<string, Blob>> }
/** An engine worker is readied ahead of its run, from the module the solver compiled once, then given the run. */
export type EngineCommand =
  | { readonly kind: 'prepare'; readonly module: string; readonly wasm: WebAssembly.Module }
  | ({ readonly kind: 'run' } & EngineRun);
/**
 * What the engine's worker reports: that GridKit is ready for a run (or the error why not), then the run's columns, whole rows of
 * [t, values…] as they are written, and how main returned; or why the run failed, in GridKit (`simulation`) or in a recording
 * that cannot be trusted (`output`).
 */
export type EngineEvent =
  | { readonly kind: 'ready' }
  | { readonly kind: 'columns'; readonly columns: readonly string[] }
  | { readonly kind: 'rows'; readonly rows: Float64Array<ArrayBuffer> }
  | { readonly kind: 'log'; readonly text: string }
  | { readonly kind: 'exit'; readonly status: number }
  | { readonly kind: 'error'; readonly code: 'simulation' | 'output'; readonly message: string };

/** What the solver needs of a worker it runs GridKit in. */
export type EngineWorker = Pick<Worker, 'postMessage' | 'onmessage' | 'onerror' | 'terminate'>;
/** Starts GridKit on a run, reporting each event; stopping it ends it at once. */
export type Launch = (run: EngineRun, report: (event: EngineEvent) => void) => { stop(): void };

const messageOf = (cause: unknown) => cause instanceof Error && cause.message ? cause.message : String(cause);

/**
 * GridKit for each run, from `module`, compiled once for the page. The worker for the next run is readied ahead of it and watched
 * from the start: one whose script or GridKit cannot load is replaced once, and never handed a run it would not start. A failed
 * download is tried again by the next worker rather than kept.
 */
export function launcher(module: string, spawn: () => EngineWorker, compile: () => Promise<WebAssembly.Module>): Launch {
  let wasm: Promise<WebAssembly.Module> | undefined;
  const compiled = () => wasm ??= compile().catch((cause: unknown) => { wasm = undefined; throw cause; });
  /** A worker that settles once GridKit is instantiated in it, or with why it could not be. */
  const prepare = () => {
    const worker = spawn();
    const ready = new Promise<void>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<EngineEvent>) => {
        if (data.kind === 'ready') resolve(); else if (data.kind === 'error') reject(new Error(data.message));
      };
      worker.onerror = event => { event.preventDefault(); reject(new Error(event.message || 'GridKit could not be downloaded.')); };
      compiled().then(wasm => worker.postMessage({ kind: 'prepare', module, wasm } satisfies EngineCommand), reject);
    });
    ready.catch(() => worker.terminate());
    return { worker, ready };
  };
  let spare = prepare();

  return (run, report) => {
    const taken = spare;
    spare = prepare();
    let running: EngineWorker | undefined, stopped = false;
    const stop = () => { stopped = true; running?.terminate(); };
    void (async () => {
      // A worker that could not load, as over a dropped connection, is replaced once before the run is given up.
      const { worker } = await taken.ready.then(() => taken, async () => { const fresh = prepare(); await fresh.ready; return fresh; });
      running = worker;
      if (stopped) { worker.terminate(); return; }
      worker.onmessage = ({ data }: MessageEvent<EngineEvent>) => {
        // A run's GridKit holds all the memory it grew until its worker ends.
        if (data.kind === 'exit' || data.kind === 'error') stop();
        report(data);
      };
      worker.onerror = event => { event.preventDefault(); stop(); report({ kind: 'error', code: 'simulation', message: event.message || 'GridKit stopped.' }); };
      worker.postMessage({ kind: 'run', ...run } satisfies EngineCommand);
    })().catch((cause: unknown) => {
      if (stopped) return;
      stop();
      report({ kind: 'error', code: 'simulation', message: `GridKit could not start: ${messageOf(cause)}` });
    });
    return { stop };
  };
}
