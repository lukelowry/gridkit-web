import type { Engine, EngineEvent, Files } from 'solver';
import { placed } from './placed.js';

/** Where GridKit's module is, and its program, compiled. */
export interface GridKit { readonly address: string; readonly wasm: WebAssembly.Module }
/** What the engine's worker is given: one run. */
export interface EngineRun extends GridKit { readonly solver: object; readonly files: Files }
/** What it says: that GridKit has loaded, then what the run reports. */
export type EngineSaid = EngineEvent | { readonly kind: 'loaded' };

/** GridKit, each run in a worker of its own. Its main holds that worker until it returns, so stopping a run ends the worker. */
export const gridkit = (module: GridKit): Engine => ({
  run(solver, files, report) {
    const run: EngineRun = { ...module, solver: placed(solver), files };
    let worker: Worker;
    const start = (last: boolean) => {
      let loaded = false;
      const failed = (message: string) => {
        worker.terminate();
        // A browser can fail to load a worker, or to give it memory, and then manage.
        if (!loaded && !last) start(true);
        else report({ kind: 'end', error: { code: 'simulation', message: loaded ? message : `GridKit could not start: ${message}` } });
      };
      worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<EngineSaid>) => {
        if (data.kind === 'loaded') loaded = true;
        else if (data.kind === 'end' && !loaded) failed(data.error?.message ?? 'It ended.');
        else { if (data.kind === 'end') worker.terminate(); report(data); }
      };
      worker.onerror = event => { event.preventDefault(); failed(event.message || (loaded ? 'GridKit stopped.' : 'It could not be downloaded.')); };
      try { worker.postMessage(run); } catch (cause) { failed((cause as Error).message); }
    };
    start(false);
    return { stop: () => worker.terminate() };
  },
});
