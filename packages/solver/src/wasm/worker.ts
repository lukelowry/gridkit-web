import { rowFiles } from '../storage/opfs.js';
import { serve } from '../transport/server.js';
import { SolverError } from '../solver.js';
import type { RowFile } from '../storage/rows.js';
import { wasmBackend } from './backend.js';
import { launcher } from './engine.js';
import type { Options } from './index.js';

serve<Options>(async ({ module }, report) => {
  async function read(name: string): Promise<unknown> {
    const response = await fetch(new URL(name, module));
    if (!response.ok) throw new SolverError('unavailable', `GridKit could not load ${name} (${response.status}).`);
    return response.json();
  }
  const [engine, models] = await Promise.all([read('versions.json'), read('component-manifest.json')]);
  // Each run's recording in gridkit-runs/<run>, the folder opened when the first run needs it.
  let files: Promise<(run: string) => Promise<RowFile>> | undefined;
  const launch = launcher(module, () => new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' }),
    () => WebAssembly.compileStreaming(fetch(new URL('DynamicSimulation.wasm', module))));
  const gridkit = { models, states: true, partitions: true, events: ['fault_on', 'fault_off', 'in_service', 'out_of_service'] };
  return wasmBackend({ info: { engine, formats: { gridkit }, revision: module }, launch, recording: async run => {
    files ??= rowFiles('gridkit-runs').catch((cause: unknown) => { files = undefined; throw cause; });
    return (await files)(run);
  } }, report);
});
