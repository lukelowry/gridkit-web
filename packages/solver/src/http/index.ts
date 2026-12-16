import { client } from '../transport/client.js';
import { inThread } from '../transport/server.js';
import type { Solver } from '../solver.js';

export interface Options {
  /** The service's root, where it answers: GET <base> says it is there, and its runs are beneath <base>runs/. */
  readonly base: string;
}

/** Run service I/O in a worker in the browser. Node uses the same backend in process. */
export async function connectService(options: Options, signal?: AbortSignal): Promise<Solver | null> {
  const solver = typeof Worker === 'function' ? new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    : inThread((await import('./backend.js')).open);
  return client(solver, options, signal);
}
