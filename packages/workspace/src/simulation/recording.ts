import { sessionStorageBytes, storageUnavailable } from '@gridkit/solver/store';
import { TileStore, TileWriter, type Patch, type Tiles } from 'latkit';
import type { RunResults } from './results.js';
import type { Plan } from './results.worker.js';

/** The origin's private folder that holds every session's recordings, each session in a folder of its own. */
const recordings = 'gridkit-recordings';
/** The Web Lock a page holds while it writes a session's folder. */
const lock = (session: string) => `gridkit-recordings:${session}`;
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
  directory(): Promise<RecordingDirectory>;
  /** Removes the folder and every recording in it, and lets it go. */
  close(): Promise<void>;
}

/** A session can still plot when its browser refuses the OPFS capability probe. */
function transientFolder(): RecordingFolder {
  const directories = new Set<RecordingDirectory>();
  let used = 0, closed = false;
  return {
    async directory() {
      if (closed) throw removed();
      const files = new Map<string, Blob>();
      const write = async (path: string, bytes: Uint8Array) => {
        if (!directories.has(directory)) throw removed();
        const total = used - (files.get(path)?.size ?? 0) + bytes.byteLength;
        if (total > sessionStorageBytes) throw new Error('Browser storage is unavailable and this plot exceeds session memory. Record fewer signals or shorten the study.');
        files.set(path, new Blob([bytes.buffer instanceof ArrayBuffer ? bytes as Uint8Array<ArrayBuffer> : bytes.slice()])); used = total;
      };
      const directory: RecordingDirectory = {
        store: { put: write, publish: write, async read(path) {
          if (!directories.has(directory)) throw removed();
          const file = files.get(path);
          if (!file) throw new DOMException('Missing recording file.', 'NotFoundError');
          return file;
        } },
        async remove() { directories.delete(directory); for (const file of files.values()) used -= file.size; files.clear(); },
      };
      directories.add(directory);
      return directory;
    },
    async close() { closed = true; await Promise.all([...directories].map(directory => directory.remove())); },
  };
}

/**
 * A new folder for a session's recordings, held under a Web Lock while the page keeps it. Folders no page holds, left by a page
 * that closed without removing its own, go first. latkit writes each recording's files.
 */
export async function openRecordingFolder(): Promise<RecordingFolder> {
  if (!navigator.storage?.getDirectory || !navigator.locks) return transientFolder();
  let parent: FileSystemDirectoryHandle;
  try { parent = await (await navigator.storage.getDirectory()).getDirectoryHandle(recordings, { create: true }); }
  catch (cause) { if (storageUnavailable(cause)) return transientFolder(); throw cause; }
  for await (const name of parent.keys()) await navigator.locks.request(lock(name), { ifAvailable: true },
    held => held ? parent.removeEntry(name, { recursive: true }).catch(() => {}) : undefined);
  const session = crypto.randomUUID();
  const release = await new Promise<() => void>((held, reject) => {
    navigator.locks.request(lock(session), () => new Promise<void>(held)).catch(reject);
  });
  let folder: FileSystemDirectoryHandle;
  try { folder = await parent.getDirectoryHandle(session, { create: true }); } catch (cause) { release(); throw cause; }
  let closed = false, made = 0;
  let transient: RecordingFolder | undefined;
  return {
    async directory() {
      if (closed) throw removed();
      if (transient) return transient.directory();
      const name = String(made++);
      let files: TileStore;
      try { files = await TileStore.opfs(`${recordings}/${session}/${name}`); }
      catch (cause) {
        if (closed) throw removed();
        const code = (cause as { code?: string } | null)?.code;
        if (code !== 'unsupported' && code !== 'io' && !storageUnavailable(cause)) throw cause;
        transient ??= transientFolder();
        return transient.directory();
      }
      let gone = false;
      const guarded = async <T>(task: () => Promise<T>) => {
        if (closed || gone) throw removed();
        try { return await task(); } catch (cause) { throw closed || gone ? removed() : cause; }
      };
      return {
        store: {
          read: path => guarded(() => files.read(path)),
          put: (path, bytes) => guarded(() => files.put(path, bytes)),
          publish: (path, bytes) => guarded(() => files.publish(path, bytes)),
        },
        remove: async () => {
          gone = true;
          await folder.removeEntry(name, { recursive: true }).catch(() => {});
        },
      };
    },
    close: async () => {
      if (closed) return;
      closed = true;
      await transient?.close();
      try { await parent.removeEntry(session, { recursive: true }).catch(() => {}); } finally { release(); }
    },
  };
}

export interface RecordingOptions {
  /** The run's results, which its session owns. */
  readonly results: RunResults;
  /** The session's folder, which holds each recording's files. */
  readonly folder: RecordingFolder;
  /** The most bytes of frames a recording keeps in memory, whether or not they are on disk. */
  readonly pendingBytes: number;
  /** The time shown, which every field a follow records reaches before views draw it. */
  time(): number;
  /** Called after each batch views can draw. */
  updated(): void;
  /** Called with a failure after the fields followed have reached the time they were asked to. */
  failed(cause: unknown): void;
}

/**
 * A recording of a run that views draw as it grows: the rows of its tables, and a field of them for each plan it records, all read
 * together. A field joins with its first batch, read from the run's first row, so one asked for late still covers every time, and
 * a seek changes every field in the same frame. It never finishes, so a field can join after the run has ended.
 */
export class Recording {
  #life = new AbortController();
  /** Each field's next row, and the last time it holds. */
  #complete = new Set<string>();
  #next = new Map<string, number>();
  #through = new Map<string, number>();
  /** What it follows now, which the next follow stops, and when it has stopped. */
  #following: { readonly abort: AbortController; readonly done: Promise<void> } | undefined;

  private constructor(readonly source: Tiles, private writer: TileWriter, private directory: RecordingDirectory, private options: RecordingOptions) {}

  /** Opens a recording of `base`'s tables, which holds the axis and their rows, in a new directory of the session's folder. */
  static async open(base: Patch, options: RecordingOptions): Promise<Recording> {
    const directory = await options.folder.directory();
    let writer: TileWriter | undefined;
    try {
      writer = await TileWriter.create(base.toBytes(), { store: directory.store, maxPendingBytes: options.pendingBytes });
      return new Recording(await writer.source(), writer, directory, options);
    } catch (cause) {
      try { await writer?.destroy(); } finally { await directory.remove(); }
      throw cause;
    }
  }

  /** The last time field `name` holds, or null before its first batch. */
  through(name: string): number | null { return this.#through.get(name) ?? null; }

  /**
   * Records each of `fields`, a plan by name, to the run's last row, in one read of the run: each from the row after the last it
   * holds, so a field it held before goes on where it was. A plan of no columns records nothing. Stops what it followed before,
   * and starts once that has. Resolves once every field holds the time shown, as it is then, or all the run recorded; rejects if
   * it fails or stops before then.
   */
  follow(fields: ReadonlyMap<string, Plan>): Promise<void> {
    const plans = [...fields].filter(([, plan]) =>
      plan.kind === 'value' ? plan.columns.some(column => column !== null) : plan.groups.some(group => group.length));
    const previous = this.#following, abort = new AbortController(), signal = AbortSignal.any([this.#life.signal, abort.signal]);
    previous?.abort.abort();
    const { results, time, updated, failed } = this.options;
    const holds = () => { const shown = time(); return plans.every(([name]) => (this.#through.get(name) ?? -Infinity) >= shown); };
    return new Promise((resolve, reject) => {
      let reached = false;
      const reach = () => { if (!reached) { reached = true; resolve(); } };
      // The writer takes one batch at a time, in the order they come: a follow starts from where the last one's batches left off.
      const done = (previous?.done ?? Promise.resolve()).then(async () => {
        signal.throwIfAborted();
        if (holds()) reach();
        const followed = plans.filter(([name]) => !this.#complete.has(name)).map(([name, plan]) => ({ name, plan, from: this.#next.get(name) ?? 0 }));
        if (!followed.length) return;
        await results.follow(followed, signal, async ({ bytes, names, next, through }) => {
          await this.writer.append(bytes);
          for (const name of names) { this.#next.set(name, next); this.#through.set(name, through); }
          if (signal.aborted) return;
          if (!reached && holds()) reach();
          updated();
        });
        if (!signal.aborted) for (const { name } of followed) this.#complete.add(name);
      }).then(reach, cause => {
        if (!reached) reject(cause);
        else if (!signal.aborted) failed(cause);
      });
      this.#following = { abort, done };
    });
  }

  /** Wait for outstanding archive writes before removing the files they use. */
  async close() {
    if (this.#life.signal.aborted) return;
    this.#life.abort();
    try { await this.writer.destroy(); } finally { await this.directory.remove(); }
  }
}
