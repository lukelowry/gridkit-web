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

/**
 * A new folder for a session's recordings, held under a Web Lock while the page keeps it. Folders no page holds, left by a page
 * that closed without removing its own, go first. latkit writes each recording's files.
 */
export async function openRecordingFolder(): Promise<RecordingFolder> {
  const parent = await (await navigator.storage.getDirectory()).getDirectoryHandle(recordings, { create: true });
  for await (const name of parent.keys()) await navigator.locks.request(lock(name), { ifAvailable: true },
    held => held ? parent.removeEntry(name, { recursive: true }).catch(() => {}) : undefined);
  const session = crypto.randomUUID();
  const release = await new Promise<() => void>((held, reject) => {
    navigator.locks.request(lock(session), () => new Promise<void>(held)).catch(reject);
  });
  let folder: FileSystemDirectoryHandle;
  try { folder = await parent.getDirectoryHandle(session, { create: true }); } catch (cause) { release(); throw cause; }
  let closed = false, made = 0;
  return {
    async directory() {
      const name = String(made++), files = await TileStore.opfs(`${recordings}/${session}/${name}`);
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
  /** Called after each batch views can draw. */
  updated(): void;
  /** Called with a failure after a field has reached the time it was asked to. */
  failed(cause: unknown): void;
}

/**
 * A recording of a run that views draw as it grows: the rows of its tables, and a field of them for each plan it records. A field
 * joins with its first batch, read from the run's first row, so one asked for late still covers every time, and a seek changes
 * every field in the same frame. It never finishes, so a field can join after the run has ended.
 */
export class Recording {
  #life = new AbortController();
  #appending: Promise<unknown> = Promise.resolve();
  #through = new Map<string, number>();

  private constructor(readonly source: Tiles, private writer: TileWriter, private directory: RecordingDirectory, private options: RecordingOptions) {}

  /** Opens a recording of `base`'s tables, which holds the axis and their rows, in a new directory of the session's folder. */
  static async open(base: Patch, options: RecordingOptions): Promise<Recording> {
    const directory = await options.folder.directory();
    let writer: TileWriter | undefined;
    try {
      writer = await TileWriter.create(base.toBytes(), { store: directory.store, maxPendingBytes: options.pendingBytes });
      return new Recording(await writer.source(), writer, directory, options);
    } catch (cause) {
      writer?.destroy();
      void directory.remove();
      throw cause;
    }
  }

  /** The last time field `name` holds, or null before its first batch. */
  through(name: string): number | null { return this.#through.get(name) ?? null; }

  /**
   * Records `plan` as field `name`, from the run's first row to its last. Resolves once the field holds `at`, or all the run
   * recorded, with whether it holds anything; rejects if it fails or closes before then.
   */
  record(name: string, plan: Plan, at: number): Promise<boolean> {
    const { signal } = this.#life, { results, updated, failed } = this.options;
    return new Promise((resolve, reject) => {
      let reached = false;
      const reach = () => { if (!reached) { reached = true; resolve(this.#through.has(name)); } };
      results.follow(plan, signal, async ({ bytes, through }) => {
        await this.#append(bytes);
        this.#through.set(name, through);
        if (through >= at) reach();
        updated();
      }).then(reach, cause => {
        if (!reached) reject(cause);
        else if (!signal.aborted) failed(cause);
      });
    });
  }

  /** The writer takes one batch at a time, in the order they come. */
  #append(bytes: Uint8Array) {
    const appended = this.#appending.then(() => this.writer.append(bytes));
    this.#appending = appended.catch(() => {});
    return appended;
  }

  /** Stops recording, and removes its files. */
  close() {
    if (this.#life.signal.aborted) return;
    this.#life.abort();
    this.writer.destroy();
    void this.directory.remove();
  }
}
