import { SolverError } from '../index.js';
import { serve } from '../serve.js';
import { keepsRows, rowFiles, unsupported, type RowFile } from '../store.js';
import { wasmBackend } from './backend.js';
import { launcher } from './engine.js';
import type { Options } from './index.js';

serve<Options>(async ({ module }, report) => {
  if (!keepsRows()) throw unsupported();
  const read = async (file: string) => {
    const response = await fetch(new URL(file, module));
    if (!response.ok) throw new SolverError('unavailable', `GridKit could not load ${file} (${response.status}).`);
    return response.json() as Promise<unknown>;
  };
  const [engine, models] = await Promise.all([read('versions.json'), read('component-manifest.json')]);
  // Each run's recording in gridkit-runs/<run>, the folder opened when the first run needs it.
  let files: Promise<(run: string) => Promise<RowFile>> | undefined;
  const launch = launcher(module, () => new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' }),
    () => WebAssembly.compileStreaming(fetch(new URL('DynamicSimulation.wasm', module))));
  return wasmBackend({ info: { engine, models }, launch, recording: async run => {
    files ??= rowFiles('gridkit-runs').catch((cause: unknown) => { files = undefined; throw cause; });
    return (await files)(run);
  } }, report);
});
