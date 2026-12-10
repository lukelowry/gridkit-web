import { client } from '../client.js';
import type { Solver } from '../index.js';
import { inThread } from '../serve.js';

export interface Options {
  /** The service's root, where it answers: GET <base> says it is there, and its runs are beneath <base>runs/. */
  readonly base: string;
}

/**
 * A solver service at `options.base`, or null where none answers there. It is followed and read in a worker of its own, so the
 * page's thread only hears what changed; where there are no workers, as in Node, in this thread.
 */
export async function connect(options: Options, signal?: AbortSignal): Promise<Solver | null> {
  const solver = typeof Worker === 'function' ? new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    : inThread((await import('./backend.js')).open);
  return client(solver, options, signal);
}
