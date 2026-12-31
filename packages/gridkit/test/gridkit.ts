import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Worker as Thread } from 'node:worker_threads';
import { memoryStorage, serveRun, type Run, type RunUpdate, type Solver } from 'solver';
import { gridkit, type GridKit } from 'gridkit/engine';
import { openGridKit } from 'gridkit';

const address = process.env.GRIDKIT_SMOKE_SOLVER!;

/** A Node thread as a run sees its engine's worker. */
class ThreadWorker {
  onmessage?: (event: { data: unknown }) => void;
  onerror?: (event: { message: string; preventDefault(): void }) => void;
  readonly #thread = new Thread(new URL('./engine-thread.ts', import.meta.url), { execArgv: ['--experimental-transform-types', '--no-warnings'] });
  constructor() {
    this.#thread.on('message', data => this.onmessage?.({ data }));
    this.#thread.on('error', ({ message }) => this.onerror?.({ message, preventDefault() {} }));
  }
  postMessage(message: unknown) { this.#thread.postMessage(message); }
  terminate() { void this.#thread.terminate(); }
}

/** The built site's GridKit as the app opens it: each run served in this thread, with its recording in memory. */
export function openBuilt(): Promise<Solver> {
  Object.assign(globalThis, { Worker: ThreadWorker, fetch: async (url: URL) =>
    new Response(new Uint8Array(await readFile(fileURLToPath(url))), { headers: { 'Content-Type': url.pathname.endsWith('.wasm') ? 'application/wasm' : 'application/json' } }) });
  return openGridKit(address, () => {
    const { port1, port2 } = new MessageChannel();
    serveRun<GridKit>(port1, gridkit, async () => memoryStorage());
    return port2;
  }, new AbortController().signal);
}

/** A run, each update it has told, and its last. */
export function follow(solver: Solver, input: Parameters<Solver['start']>[0]): { run: Run; updates: RunUpdate[]; ended: Promise<RunUpdate> } {
  const updates: RunUpdate[] = [];
  let run!: Run;
  const ended = new Promise<RunUpdate>(resolve => {
    run = solver.start(input, update => { updates.push(update); if (update.state !== 'running' && update.state !== 'preparing') resolve(update); });
  });
  return { run, updates, ended };
}
