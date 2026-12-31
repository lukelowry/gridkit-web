import { Models, modelsSchema } from 'formats';
import { SolverError, workerSolver, type Solver } from 'solver';
import { z } from 'zod';
import type { GridKit } from './engine.js';

const versionsSchema = z.record(z.string(), z.string()).refine(value => !!value.GridKit).readonly();

/** GridKit as `address`, its image's DynamicSimulation.mjs, names it. Each run gets a `worker`, which serves the `gridkit` engine. */
export async function openGridKit(address: string, worker: () => Worker | MessagePort, signal: AbortSignal): Promise<Solver> {
  const beside = (name: string) => new URL(name, address);
  async function read<T>(name: string, schema: z.ZodType<T>): Promise<T> {
    const response = await fetch(beside(name), { signal });
    if (!response.ok) throw new SolverError('unavailable', `GridKit could not load ${name} (${response.status}).`);
    const parsed = schema.safeParse(await response.json());
    if (!parsed.success) throw new SolverError('unavailable', `GridKit's ${name} is invalid.`);
    return parsed.data;
  }
  const [versions, models] = await Promise.all([read('versions.json', versionsSchema), read('component-manifest.json', modelsSchema)]);

  // Compiled at the first run and shared by the rest. A download that failed is tried once more, and again by the next run.
  const compile = () => WebAssembly.compileStreaming(fetch(beside('DynamicSimulation.wasm')));
  let wasm: Promise<WebAssembly.Module> | undefined;
  const setup = async (): Promise<GridKit> => {
    try { return { address, wasm: await (wasm ??= compile().catch(compile)) }; }
    catch (cause) {
      wasm = undefined;
      throw new SolverError('unavailable', `GridKit could not start: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  };
  return workerSolver({ versions, models: new Models(models, address), worker, setup });
}
