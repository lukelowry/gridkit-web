import { Data, TileWriter } from 'latkit';
import { vi } from 'vitest';
import type { RecordingDirectory, RecordingFolder } from '../src/simulation/recording.js';

const byStore = new WeakMap<object, MemoryRecording>(), byWriter = new WeakMap<TileWriter, MemoryRecording>();

/** Keeps each batch a writer of a memory recording takes beside its files, so a test reads what views draw without a finish. */
function watchWriters() {
  if (vi.isMockFunction(TileWriter.create)) return;
  const create = TileWriter.create, append = TileWriter.prototype.append;
  vi.spyOn(TileWriter, 'create').mockImplementation(async (base, options) => {
    const writer = await create.call(TileWriter, base, options), recording = byStore.get(options.store);
    if (recording) byWriter.set(writer, recording);
    return writer;
  });
  vi.spyOn(TileWriter.prototype, 'append').mockImplementation(async function (this: TileWriter, patch) {
    const cursor = await append.call(this, patch);
    byWriter.get(this)?.batches.push(patch instanceof Uint8Array ? patch.slice() : patch.toBytes());
    return cursor;
  });
}

/** A recording's OPFS files in memory, and the batches its writer took. Keep them inspectable after removal. */
class MemoryRecording implements RecordingDirectory {
  readonly files = new Map<string, Uint8Array>();
  readonly batches: Uint8Array[] = [];
  removals = 0;

  constructor() { byStore.set(this.store, this); }

  private bytes(path: string) {
    const bytes = this.files.get(path);
    if (!bytes) throw new Error(`Missing recording file: ${path}`);
    return bytes;
  }

  private write = async (path: string, bytes: Uint8Array) => { this.files.set(path, bytes.slice()); };
  readonly store = { read: async (path: string) => this.bytes(path), put: this.write, publish: this.write };
  async remove() { this.removals++; }

  base() {
    const { checkpoint } = JSON.parse(new TextDecoder().decode(this.bytes('live.json')));
    return Data.read(this.bytes(checkpoint.data));
  }

  /** What its views draw: its base, and every batch its writer took, in order. */
  async data() {
    const data = await this.base();
    try {
      for (const batch of this.batches) data.apply(batch);
      return data;
    } catch (error) { data.destroy(); throw error; }
  }
}

export class MemoryRecordings implements RecordingFolder {
  readonly directories: MemoryRecording[] = [];

  async directory() {
    watchWriters();
    const recording = new MemoryRecording();
    this.directories.push(recording);
    return recording;
  }
  async close() {}

  async named(name: string) {
    for (const recording of this.directories) {
      if (recording.removals || !recording.files.has('live.json')) continue;
      const base = await recording.base();
      try { if (base.name === name) return recording; } finally { base.destroy(); }
    }
    throw new Error(`Recording has not opened: ${name}`);
  }
}
