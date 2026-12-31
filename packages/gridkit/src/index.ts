import module from '@birchfieldresearchgroup/gridkit-wasm?url';
import wasm from '@birchfieldresearchgroup/gridkit-wasm/DynamicSimulation.wasm?url';
import manifest from '@birchfieldresearchgroup/gridkit-wasm/component-manifest.json?url';
import parts from '@birchfieldresearchgroup/gridkit-wasm/versions.json';
import { Models, modelsSchema } from 'formats';
import { SolverError, workerSolver, type Solver } from 'solver';
import { version } from '../node_modules/@birchfieldresearchgroup/gridkit-wasm/package.json';
import type { GridKit } from './engine.js';

/** `name`, from where the build put it. */
async function load(name: string, url: string, signal: AbortSignal | null = null) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new SolverError(response.status === 404 ? 'missing' : 'unavailable', `GridKit could not load ${name} (${response.status}).`);
  return response;
}

/** The GridKit release this package names. Each run gets a `worker`, which serves the `gridkit` engine. */
export async function openGridKit(worker: () => Worker | MessagePort, signal: AbortSignal): Promise<Solver> {
  const models = modelsSchema.safeParse(await (await load('component-manifest.json', manifest, signal)).json());
  if (!models.success) throw new SolverError('unavailable', 'GridKit\'s component-manifest.json is invalid.');

  // Compiled at the first run and shared by the rest. A download that failed is tried once more, and again by the next run.
  const compile = async () => WebAssembly.compileStreaming(await load('DynamicSimulation.wasm', wasm));
  let program: Promise<WebAssembly.Module> | undefined;
  const setup = async (): Promise<GridKit> => {
    try { return { address: module, wasm: await (program ??= compile().catch(compile)) }; }
    catch (cause) {
      program = undefined;
      throw cause instanceof SolverError ? cause : new SolverError('unavailable', `GridKit could not start: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  };
  return workerSolver({ versions: { ...parts, GridKit: version }, models: new Models(models.data, version), worker, setup });
}
