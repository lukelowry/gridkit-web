import { fileReferences, inputKind, inputs, type SolverFile } from 'formats';
import { fileNamePattern } from 'protocol';
import { SolverError } from '../solver.js';
import { paths } from './paths.js';
// What the host says to the engine's own worker, and hears back from it, and the worker readied for each run.

/**
 * The files a solver file names, each by the key that names it. A name that is not a plain file name is refused, so no solver
 * file reaches outside what its solver keeps.
 */
function namedFiles(solver: SolverFile): Map<string, string> {
  const named = new Map<string, string>();
  for (const [key, name] of fileReferences(solver)) {
    if (typeof name !== 'string' || !fileNamePattern.test(name)) throw new SolverError('invalid', `The solver file names no plain file as its ${key}.`);
    const kind = inputKind(key);
    if (kind && !name.endsWith('.' + kind + '.msgpack')) throw new SolverError('invalid', 'Expected a packed GridKit ' + kind + '.');
    named.set(key, name);
  }
  if (!named.has(inputs.case)) throw new SolverError('invalid', 'Expected a packed GridKit case.');
  return named;
}

/** A solver file as GridKit is given it here: each file it names where the engine keeps it, and its recording where the host reads it, as numbers. */
export function engineStudy(solver: SolverFile) {
  const names = namedFiles(solver);
  const placed = [...names].map(([key, name]) => [key, `${paths.files}/${name}`]);
  const settings = { ...solver, ...Object.fromEntries(placed), output_file: paths.output, output_format: 'binary' };
  return { settings, names: new Set(names.values()) };
}

/** One run for the engine: its solver file as engineStudy gives it, and the files it names, by name. */
export interface EngineRun { readonly solver: object; readonly files: Readonly<Record<string, Blob>> }
/** Each run gets its own worker and an instance of the shared compiled module. */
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
 * Compile GridKit on its first run. Share the compiled module across runs and release each worker when its run ends.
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
      compiled().then(wasm => worker.postMessage({ kind: 'prepare', module, wasm } satisfies EngineCommand)).catch(reject);
    });
    ready.catch(() => worker.terminate());
    return { worker, ready };
  };
  return (run, report) => {
    let taken = prepare(), stopped = false;
    const stop = () => { stopped = true; taken.worker.terminate(); };
    void (async () => {
      try { await taken.ready; } catch {
        if (stopped) return;
        taken = prepare();
        await taken.ready;
      }
      if (stopped) return;
      const { worker } = taken;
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
