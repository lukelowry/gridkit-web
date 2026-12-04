import { SolverError } from '../index.js';
import { serve } from '../serve.js';
import { wasmBackend } from './backend.js';
import { launcher } from './engine.js';
import type { RecordingFiles } from './host.js';
import type { Options } from './index.js';

// OPFS's synchronous access, which the DOM library leaves to workers.
declare global {
  interface FileSystemSyncAccessHandle {
    read(into: Uint8Array, options: { at: number }): number;
    write(from: Uint8Array, options: { at: number }): number;
    close(): void;
  }
  interface FileSystemFileHandle { createSyncAccessHandle(): Promise<FileSystemSyncAccessHandle> }
}

/** No OPFS sync access: permanent, so never retried. */
const unsupported = () => new SolverError('unsupported', 'This browser cannot keep simulation results on disk.');
/** The Web Lock a tab holds while it owns a run's files. */
const lock = (run: string) => `gridkit-run:${run}`;

/**
 * A run's recording in OPFS, gridkit-runs/<run>/samples.bin, opened before GridKit runs: a handle opened deep into a busy run has
 * been left waiting for good. Locked until removed, so other tabs' cleanup skips it.
 */
async function recording(parent: FileSystemDirectoryHandle, run: string): Promise<RecordingFiles> {
  let release!: () => void;
  await new Promise<void>((acquired, reject) => {
    navigator.locks.request(lock(run), () => new Promise<void>(unlock => {
      release = unlock;
      acquired();
    })).catch(reject);
  });
  try {
    const directory = await parent.getDirectoryHandle(run, { create: true });
    const handle = await (await directory.getFileHandle('samples.bin', { create: true })).createSyncAccessHandle();
    return {
      file: { read: (into, at) => handle.read(into, { at }), write: (from, at) => handle.write(from, { at }) },
      remove: () => { handle.close(); return parent.removeEntry(run, { recursive: true }).finally(release); },
    };
  } catch (cause) { release(); throw cause; }
}

/** Open the recordings directory when the first run needs it and clear files from abandoned tabs. */
async function recordings() {
  const parent = await navigator.storage.getDirectory()
    .then(root => root.getDirectoryHandle('gridkit-runs', { create: true })).catch(() => { throw unsupported(); });
  for await (const name of parent.keys()) await navigator.locks.request(lock(name), { ifAvailable: true },
    held => held ? parent.removeEntry(name, { recursive: true }).catch(() => {}) : undefined);
  return parent;
}

serve<Options>(async ({ module }, report) => {
  if (typeof FileSystemFileHandle === 'undefined' || !('createSyncAccessHandle' in FileSystemFileHandle.prototype)
    || !navigator.storage?.getDirectory || !navigator.locks) throw unsupported();
  const read = async (file: string) => {
    const response = await fetch(new URL(file, module));
    if (!response.ok) throw new SolverError('unavailable', `GridKit could not load ${file} (${response.status}).`);
    return response.json() as Promise<unknown>;
  };
  const [engine, models] = await Promise.all([read('versions.json'), read('component-manifest.json')]);
  let parent: Promise<FileSystemDirectoryHandle> | undefined;
  const launch = launcher(module, () => new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' }),
    () => WebAssembly.compileStreaming(fetch(new URL('DynamicSimulation.wasm', module))));
  return wasmBackend({ info: { engine, models }, launch, recording: async run => {
    parent ??= recordings().catch((cause: unknown) => { parent = undefined; throw cause; });
    return recording(await parent, run);
  } }, report);
});
