import { client } from './transport/client.js';
import { inThread } from './transport/server.js';
import type { Solver } from './solver.js';

export interface SolverSource {
  readonly kind: 'wasm' | 'http';
  /** Absolute module URL or solver root. */
  readonly address: string;
}

/**
 * Browser workers own execution and storage. Node runs the HTTP backend in process. `approval` hears the code of a solver whose
 * operator must allow this browser before it opens.
 */
export async function openSolver(source: SolverSource, signal?: AbortSignal, approval?: (code: string) => void): Promise<Solver> {
  signal?.throwIfAborted();
  if (source.kind === 'wasm') {
    const worker = new Worker(new URL('./wasm/worker.ts', import.meta.url), { type: 'module' });
    return client(worker, source, signal);
  }
  const worker = typeof Worker === 'function'
    ? new Worker(new URL('./http/worker.ts', import.meta.url), { type: 'module' })
    : inThread((await import('./http/backend.js')).open);
  return client(worker, source, signal, approval);
}
