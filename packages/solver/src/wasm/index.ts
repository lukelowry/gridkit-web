import { client } from '../transport/client.js';
import type { Solver } from '../solver.js';

export interface Options {
  /** GridKit's module, DynamicSimulation.mjs, with its .wasm beside it. */
  readonly module: string;
}

/** GridKit in this page: a worker of its own runs each study, and keeps each run in the origin's private files until the next. */
export function connectWasm(options: Options, signal?: AbortSignal): Promise<Solver | null> {
  return client(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }), options, signal);
}
