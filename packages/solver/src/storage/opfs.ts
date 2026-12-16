import type { RowFile } from './rows.js';
import { memoryRows } from './memory.js';

export function storageUnavailable(cause: unknown) {
  return cause instanceof DOMException && ['SecurityError', 'NotAllowedError', 'NotSupportedError', 'UnknownError', 'InvalidStateError'].includes(cause.name);
}

/** Reclaim abandoned sessions once. Each new directory holds its lock until removal. */
export async function sessionDirectories(folder: string) {
  if (!globalThis.navigator?.storage?.getDirectory || !navigator.locks) return null;
  let parent: FileSystemDirectoryHandle;
  try { parent = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true }); }
  catch (cause) { if (storageUnavailable(cause)) return null; throw cause; }
  const lock = (name: string) => `${folder}:${name}`;
  const remove = (name: string) => parent.removeEntry(name, { recursive: true }).catch(() => {});
  for await (const name of parent.keys()) await navigator.locks.request(lock(name), { ifAvailable: true },
    held => held ? remove(name) : undefined);
  return async (name: string) => {
    const release = await new Promise<() => void>((held, reject) => {
      navigator.locks.request(lock(name), () => new Promise<void>(held)).catch(reject);
    });
    const close = () => remove(name).finally(release);
    try { return { directory: await parent.getDirectoryHandle(name, { create: true }), close }; }
    catch (cause) { await close(); throw cause; }
  };
}

/** Open the synchronous handle before a busy simulation starts. */
export async function rowFiles(folder: string): Promise<(name: string) => Promise<RowFile>> {
  const budget = { used: 0 };
  const open = typeof FileSystemFileHandle !== 'undefined' && 'createSyncAccessHandle' in FileSystemFileHandle.prototype
    ? await sessionDirectories(folder) : null;
  if (!open) return async () => memoryRows(budget);
  return async name => {
    let session;
    try {
      session = await open(name);
      const { directory, close } = session;
      const handle = await (await directory.getFileHandle('rows.bin', { create: true })).createSyncAccessHandle();
      return {
        file: { read: (into, at) => handle.read(into, { at }), write: (from, at) => handle.write(from, { at }) },
        remove: async () => { try { handle.close(); } finally { await close(); } },
      };
    } catch (cause) {
      await session?.close();
      if (storageUnavailable(cause)) return memoryRows(budget);
      throw cause;
    }
  };
}

/** Open the run directory on first use. Retrying a failed open starts fresh. */
export function recordings() {
  let files: ReturnType<typeof rowFiles> | undefined;
  return async (run: string) => {
    files ??= rowFiles('gridkit-runs').catch((cause: unknown) => { files = undefined; throw cause; });
    return (await files)(run);
  };
}
