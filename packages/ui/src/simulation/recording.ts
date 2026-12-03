import { Patch, TileWriter, type Fields, type RowIds, type TileStore, type Tiles } from 'latkit';
import type { RunResults } from './results.js';
import type { Plan } from './results.worker.js';
import { bandFields } from './plot.js';

/** The origin's private folder that holds every session's recordings, each session in a folder of its own. */
const recordings = 'gridkit-recordings';
/** The Web Lock a page holds while it writes a session's folder. */
const lock = (session: string) => `gridkit-recordings:${session}`;
/** No OPFS writable files: permanent, so never retried. */
const unsupported = () => new Error('This browser cannot keep simulation results on disk.');
/** What a removed recording's files answer: latkit fetches nothing more of them, and counts no failure. */
const removed = () => new DOMException('The recording was removed.', 'AbortError');

/** One recording's directory: where its writer writes, and how its files go. */
export interface RecordingDirectory {
  readonly store: TileStore;
  /** Removes the directory and what is in it; what cannot go now goes with the folder. */
  remove(): Promise<void>;
}
/** A session's recordings, each in a directory of its folder, which goes with the session. */
export interface RecordingFolder {
  directory(): RecordingDirectory;
  /** Removes the folder and every recording in it, and lets it go. */
  close(): Promise<void>;
}

/** Directory `name` of `parent` as a store: each directory in it is made as the first file in it is written. */
function storeOf(parent: FileSystemDirectoryHandle, name: string, gone: () => boolean): TileStore {
  const directories = new Map<string, Promise<FileSystemDirectoryHandle>>();
  const directoryOf = (path: string): Promise<FileSystemDirectoryHandle> => {
    let kept = directories.get(path);
    if (!kept) {
      const cut = path.lastIndexOf('/');
      const [above, own] = path ? [directoryOf(cut < 0 ? '' : path.slice(0, cut)), path.slice(cut + 1)] : [Promise.resolve(parent), name];
      directories.set(path, kept = above.then(directory => directory.getDirectoryHandle(own, { create: true })));
      kept.catch(() => directories.delete(path));
    }
    return kept;
  };
  const fileOf = async (path: string, create: boolean) => {
    const cut = path.lastIndexOf('/');
    return (await directoryOf(cut < 0 ? '' : path.slice(0, cut))).getFileHandle(path.slice(cut + 1), { create });
  };
  const guarded = async <T>(task: () => Promise<T>) => {
    if (gone()) throw removed();
    try { return await task(); } catch (cause) { throw gone() ? removed() : cause; }
  };
  // A writable file replaces the old one only as it closes, so a reader sees the whole of one or the other.
  const write = (path: string, bytes: Uint8Array) => guarded(async () => {
    const writable = await (await fileOf(path, true)).createWritable();
    try { await writable.write(bytes as Uint8Array<ArrayBuffer>); await writable.close(); }
    catch (cause) { await writable.abort().catch(() => {}); throw cause; }
  });
  return { read: path => guarded(async () => (await fileOf(path, false)).getFile()), put: write, publish: write };
}

/**
 * A new folder for a session's recordings, held under a Web Lock while the page keeps it. Folders no page holds, left by a page
 * that closed without removing its own, go first.
 */
export async function openRecordingFolder(): Promise<RecordingFolder> {
  if (typeof FileSystemFileHandle === 'undefined' || !('createWritable' in FileSystemFileHandle.prototype)) throw unsupported();
  const parent = await navigator.storage.getDirectory()
    .then(root => root.getDirectoryHandle(recordings, { create: true })).catch(() => { throw unsupported(); });
  for await (const name of parent.keys()) await navigator.locks.request(lock(name), { ifAvailable: true },
    held => held ? parent.removeEntry(name, { recursive: true }).catch(() => {}) : undefined);
  const session = crypto.randomUUID();
  let release!: () => void;
  await new Promise<void>(held => void navigator.locks.request(lock(session), () => { held(); return new Promise<void>(done => { release = done; }); }));
  let folder: FileSystemDirectoryHandle;
  try { folder = await parent.getDirectoryHandle(session, { create: true }); } catch (cause) { release(); throw cause; }
  let closed = false, made = 0;
  return {
    directory() {
      const name = String(made++);
      let gone = false;
      return {
        store: storeOf(folder, name, () => closed || gone),
        remove: async () => {
          gone = true;
          await folder.removeEntry(name, { recursive: true }).catch(() => {});
        },
      };
    },
    close: async () => {
      if (closed) return;
      closed = true;
      try { await parent.removeEntry(session, { recursive: true }).catch(() => {}); } finally { release(); }
    },
  };
}

export interface RecordingOptions {
  /** The run's results, which its session owns. */
  readonly results: RunResults;
  /** The session's folder, which holds each recording's files. */
  readonly folder: RecordingFolder;
  /** The most bytes of frames each recording keeps in memory before they are on disk. */
  readonly pendingBytes: number;
  failed(cause: unknown): void;
}
/** One recording of a run: the tiles views draw, written as the run records, until it has ended or is closed. */
export interface Recording {
  readonly source: Promise<Tiles>;
  /** Stops recording and removes its files; views drawing it keep what they hold. */
  close(): void;
}

/**
 * Records `plan` of the run as dataset `name`: its table's rows (`ids`) and the `fields` they keep, written once, then each batch
 * as it arrives, and the whole once the run has ended. The fields it records are declared from the start, so a view draws them
 * before any frame.
 */
export function record(name: string, plan: Plan, ids: RowIds, fields: Fields, { results, folder, pendingBytes, failed }: RecordingOptions): Recording {
  const life = new AbortController();
  let directory: RecordingDirectory | undefined;
  let writer: TileWriter | undefined;
  function close() {
    if (life.signal.aborted) return;
    life.abort();
    writer?.destroy();
    void directory?.remove();
  }
  async function open(): Promise<Tiles> {
    const recorded = plan.kind === 'value' ? [plan.field] : bandFields;
    const base = new Patch(name).axis('Time', 's').replace(plan.table, ids, fields)
      .append(plan.table, [], Object.fromEntries(recorded.map(field => [field, new Float32Array(0)]))).toBytes();
    directory = folder.directory();
    const active = await TileWriter.create(base, {
      fields: recorded.map(field => [plan.table, field] as const),
      store: directory.store,
      maxPendingBytes: pendingBytes,
    });
    if (life.signal.aborted) {
      active.destroy();
      throw life.signal.reason;
    }
    writer = active;
    const source = await active.source();
    life.signal.throwIfAborted();
    void results.follow(plan, life.signal, batch => active.append(batch))
      .then(() => { if (!life.signal.aborted) return active.finish(); })
      .catch(cause => { if (!life.signal.aborted) failed(cause); });
    return source;
  }
  return { source: open().catch(cause => { close(); throw cause; }), close };
}
