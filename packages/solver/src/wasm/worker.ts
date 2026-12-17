import format from '../../engines/gridkit/format.json' with { type: 'json' };
import { recordings } from '../storage/opfs.js';
import { serve } from '../transport/server.js';
import { SolverError } from '../solver.js';
import { wasmBackend } from './backend.js';
import { launcher } from './engine.js';
import type { SolverSource } from '../open.js';

serve<SolverSource>(async ({ address: module }, report) => {
  async function read(name: string): Promise<unknown> {
    const response = await fetch(new URL(name, module));
    if (!response.ok) throw new SolverError('unavailable', `GridKit could not load ${name} (${response.status}).`);
    return response.json();
  }
  const [engine, models] = await Promise.all([read('versions.json'), read('component-manifest.json')]);
  const launch = launcher(module, () => new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' }),
    () => WebAssembly.compileStreaming(fetch(new URL('DynamicSimulation.wasm', module))));
  const gridkit = { ...format, models };
  return wasmBackend({ info: { engine, formats: { gridkit }, revision: module }, launch, recording: recordings() }, report);
});
