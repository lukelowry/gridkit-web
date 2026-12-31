import { TileStore } from 'latkit';
import { SolverError } from './engine.js';
import type { Blocks } from './rows.js';

const folder = 'gridkit-runs';
const memoryBytes = 256 << 20;
const refusals = ['SecurityError', 'NotAllowedError', 'NotSupportedError', 'UnknownError', 'InvalidStateError'];
const refused = (cause: unknown) => cause instanceof DOMException && refusals.includes(cause.name)
  || (cause as { code?: unknown } | null)?.code === 'unsupported';

/** Where one run keeps everything: files of numbers, and latkit's tiles. */
export interface Storage {
  /** An empty file of numbers, new each time. */
  numbers(): Promise<Blocks>;
  /** An empty place for tiles, new each time. */
  tiles(): Promise<TileStore>;
  remove(): Promise<void>;
}

/** A folder of the browser's private file system, or memory where it gives none. */
export const openStorage = () => privateFiles().catch((cause: unknown) => { if (refused(cause)) return memoryStorage(); throw cause; });

/** Each run holds a lock on its folder, so a folder whose lock is free was left by a page that closed, and goes first. */
async function privateFiles(): Promise<Storage> {
  const { storage, locks } = globalThis.navigator ?? {};
  if (!storage?.getDirectory || !locks || !('createSyncAccessHandle' in FileSystemFileHandle.prototype)) return memoryStorage();
  const parent = await (await storage.getDirectory()).getDirectoryHandle(folder, { create: true }), id = crypto.randomUUID();
  const lock = (name: string) => `${folder}:${name}`, drop = (name: string) => parent.removeEntry(name, { recursive: true }).catch(() => {});
  for await (const name of parent.keys()) await locks.request(lock(name), { ifAvailable: true }, held => held ? drop(name) : undefined);
  const release = await new Promise<() => void>((held, reject) => { locks.request(lock(id), () => new Promise<void>(held)).catch(reject); });
  const open: FileSystemSyncAccessHandle[] = [];
  const remove = async () => { for (const handle of open.splice(0)) handle.close(); await drop(id); release(); };
  try {
    const directory = await parent.getDirectoryHandle(id, { create: true });
    let made = 0;
    return { remove, tiles: () => TileStore.opfs(`${folder}/${id}/${made++}`), async numbers() {
      const handle = await (await directory.getFileHandle(`${made++}`, { create: true })).createSyncAccessHandle();
      open.push(handle);
      return { read: (into, at) => handle.read(into, { at }), write: (from, at) => handle.write(from, { at }) };
    } };
  } catch (cause) { await remove(); throw cause; }
}

export function memoryStorage(limit = memoryBytes): Storage {
  const page = 64 << 10;
  let used = 0;
  const take = (bytes: number) => {
    if (used + bytes > limit) throw new SolverError('storage', 'Recording exceeds session memory. Record fewer signals or shorten the run.');
    used += bytes;
  };
  return {
    async numbers() {
      const pages: Uint8Array[] = [];
      let length = 0;
      const move = (bytes: Uint8Array, at: number, count: number, each: (page: Uint8Array, within: number, part: Uint8Array) => void) => {
        for (let done = 0; done < count;) {
          const within = (at + done) % page, part = bytes.subarray(done, Math.min(count, done + page - within));
          each(pages[Math.floor((at + done) / page)]!, within, part);
          done += part.length;
        }
        return count;
      };
      return {
        read: (into, at) => move(into, at, Math.max(0, Math.min(into.length, length - at)), (page, within, part) => part.set(page.subarray(within, within + part.length))),
        write(from, at) {
          const missing = Math.ceil((at + from.length) / page) - pages.length;
          if (missing > 0) { take(missing * page); for (let i = 0; i < missing; i++) pages.push(new Uint8Array(page)); }
          length = Math.max(length, at + from.length);
          return move(from, at, from.length, (page, within, part) => page.set(part, within));
        },
      };
    },
    async tiles() {
      const own = new Map<string, Blob>(), put = async (path: string, bytes: Uint8Array) => {
        take(bytes.byteLength - (own.get(path)?.size ?? 0));
        own.set(path, new Blob([bytes.slice()]));
      };
      return { put, publish: put, read: async path => own.get(path) ?? Promise.reject(new DOMException('Missing recording file.', 'NotFoundError')) };
    },
    // It goes with its worker.
    async remove() {},
  };
}
