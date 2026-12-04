import { MemoryRecordings } from '../../test/recordings.js';
import { loadTestLatkit } from '../../test/latkit.js';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { Patch, TileWriter, type TileStore } from 'latkit';
import { openRecordingFolder, record } from './recording.js';
import type { RunResults } from './results.js';
import type { Plan } from './results.worker.js';

beforeAll(loadTestLatkit);
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const missing = () => new DOMException('A requested file or directory could not be found.', 'NotFoundError');
/** A file of the origin's private files: replaced whole as a writable on it closes. */
class FileHandle {
  bytes = new Uint8Array();
  constructor(readonly owner: Directory) {}
  async getFile() { this.owner.check(); return new Blob([this.bytes]); }
  async createWritable() {
    this.owner.check();
    let next = new Uint8Array();
    return { write: async (bytes: Uint8Array) => { next = bytes.slice(); }, close: async () => { this.owner.check(); this.bytes = next; }, abort: async () => {} };
  }
}
/** A directory of them, which, once removed, finds nothing. */
class Directory {
  entries = new Map<string, Directory | FileHandle>();
  removed = false;
  check() { if (this.removed) throw missing(); }
  async getDirectoryHandle(name: string, { create = false } = {}) {
    this.check();
    let entry = this.entries.get(name);
    if (!entry && create) this.entries.set(name, entry = new Directory());
    if (!(entry instanceof Directory)) throw missing();
    return entry;
  }
  async getFileHandle(name: string, { create = false } = {}) {
    this.check();
    let entry = this.entries.get(name);
    if (!entry && create) this.entries.set(name, entry = new FileHandle(this));
    if (!(entry instanceof FileHandle)) throw missing();
    return entry;
  }
  async removeEntry(name: string) {
    this.check();
    const entry = this.entries.get(name);
    if (!entry) throw missing();
    const gone = (removed: Directory | FileHandle) => { if (removed instanceof Directory) { removed.removed = true; removed.entries.forEach(gone); } };
    gone(entry);
    this.entries.delete(name);
  }
  async *keys() { yield* [...this.entries.keys()]; }
}
/** The origin's private files, and the Web Locks held of them, by this page or another. */
function origin() {
  const root = new Directory(), held = new Set<string>();
  const locks = {
    async request(name: string, options: unknown, callback?: (lock: unknown) => unknown) {
      const { ifAvailable = false } = typeof options === 'function' ? {} : options as { ifAvailable?: boolean };
      const granted = (typeof options === 'function' ? options : callback) as (lock: unknown) => unknown;
      if (held.has(name)) { if (ifAvailable) return granted(null); throw new Error('Held elsewhere.'); }
      held.add(name);
      try { return await granted({ name }); } finally { held.delete(name); }
    },
  };
  vi.stubGlobal('FileSystemFileHandle', FileHandle);
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => root }, locks });
  return { root, held };
}
const bytesOf = async (store: TileStore, path: string) => [...new Uint8Array(await (await store.read(path) as Blob).arrayBuffer())];

it('fails plainly where the browser cannot write the origin\'s private files', async () => {
  origin();
  vi.stubGlobal('FileSystemFileHandle', class {});
  await expect(openRecordingFolder()).rejects.toThrow('This browser cannot keep simulation results on disk.');
});

it('keeps a session\'s recordings in a folder of its own, under a lock, and clears the folders no page holds first', async () => {
  const { root, held } = origin();
  const parent = await root.getDirectoryHandle('gridkit-recordings', { create: true });
  await parent.getDirectoryHandle('left', { create: true });
  await parent.getDirectoryHandle('open', { create: true });
  held.add('gridkit-recordings:open');
  const folder = await openRecordingFolder();
  const [session] = [...parent.entries.keys()].filter(name => name !== 'open');
  expect([...parent.entries.keys()]).toEqual(['open', session]);
  expect(held.has(`gridkit-recordings:${session}`)).toBe(true);
  const { store, remove } = folder.directory(), other = folder.directory();
  await store.put('rec/0/1/2.latk', Uint8Array.of(1, 2));
  await store.publish('live.json', Uint8Array.of(3));
  await store.publish('live.json', Uint8Array.of(4));
  await other.store.publish('live.json', Uint8Array.of(5));
  expect(await bytesOf(store, 'rec/0/1/2.latk')).toEqual([1, 2]);
  expect(await bytesOf(store, 'live.json')).toEqual([4]);
  expect(await bytesOf(other.store, 'live.json')).toEqual([5]);
  // A removed recording reads and writes nothing more, and latkit counts no failure of it.
  await remove();
  await expect(store.read('live.json')).rejects.toMatchObject({ name: 'AbortError' });
  await expect(store.put('rec/base.latk', Uint8Array.of(1))).rejects.toMatchObject({ name: 'AbortError' });
  expect(await bytesOf(other.store, 'live.json')).toEqual([5]);
  await folder.close();
  expect([...parent.entries.keys()]).toEqual(['open']);
  expect(held.has(`gridkit-recordings:${session}`)).toBe(false);
  await expect(other.store.read('live.json')).rejects.toMatchObject({ name: 'AbortError' });
});

const batch = (bytes: Uint8Array, through: number) => ({ bytes, through });
const plan: Plan = { kind: 'value', table: 'Bus', field: 'Vm', columns: ['a', 'b'], basis: 'value', reference: null };
it('declares what it records from the start, writes each batch in turn, and finishes once the run has', async () => {
  const folder = new MemoryRecordings(), failed = vi.fn();
  let deliver!: () => void;
  const arrived = new Promise<void>(resolve => { deliver = resolve; });
  const follow = vi.fn(async (_plan: Plan, _signal: AbortSignal, apply: (value: ReturnType<typeof batch>) => Promise<unknown>) => {
    await arrived;
    await apply(batch(new Patch().append('Bus', [0, 1], { Vm: Float32Array.of(1, 2, 3, NaN) }).toBytes(), 1));
    await apply(batch(new Patch().append('Bus', [1, 2], { Vm: Float32Array.of(5, 6, 7, 8) }).toBytes(), 2));
  });
  const results = { follow } as unknown as RunResults;
  const recording = record('simulation:Bus:Vm', plan, ['a', 'b'], { label: ['A', 'B'] }, { results, folder, pendingBytes: 1 << 20, time: () => 0, updated() {}, failed });
  let published = false;
  void recording.ready.then(() => { published = true; });
  await vi.waitFor(() => expect(follow).toHaveBeenCalledOnce());
  expect(published).toBe(false);
  expect(recording.through).toBeNull();
  expect(follow).toHaveBeenCalledExactlyOnceWith(plan, expect.any(AbortSignal), expect.any(Function));
  // latkit takes a base that declares the field it records, still empty, so views know it before any frame.
  const directory = folder.directories[0]!;
  const declared = await directory.base();
  try {
    expect(declared.describe().tables).toEqual([expect.objectContaining({ name: 'Bus', rows: 2,
      fields: expect.arrayContaining([{ name: 'Vm', kind: 'sampled' }]) })]);
  } finally { declared.destroy(); }
  deliver();
  expect((await recording.ready)?.name).toBe('simulation:Bus:Vm');
  await vi.waitFor(() => expect(directory.files.has('frames.json')).toBe(true));
  const data = await directory.archived();
  try {
    expect(data.get('Bus', 'a', 'label')).toBe('A');
    expect([0, 1, 2].map(at => data.get('Bus', 'b', 'Vm', { at }))).toEqual([2, 6, 8]);
    expect(data.get('Bus', 'a', 'Vm', { at: 1 })).toBe(5);
  } finally { data.destroy(); }
  recording.close();
  expect(folder.directories[0]!.removals).toBe(1);
  expect(failed).not.toHaveBeenCalled();
});

it('settles empty, failed, and cancelled feeds before their first drawable batch', async () => {
  const folder = new MemoryRecordings(), failed = vi.fn();
  const options = { folder, pendingBytes: 1 << 20, time: () => 0, updated() {}, failed };
  const band: Plan = { kind: 'band', table: 'Group', groups: [['a', 'b']], basis: 'value', reference: null };
  const open = (follow: RunResults['follow']) => record('simulation:plot', band, ['all'], {}, { ...options, results: { follow } as RunResults });
  const empty = open(async () => {});
  expect(await empty.ready).toBeNull();
  expect(empty.through).toBeNull();
  empty.close();
  const error = new Error('Unreadable.');
  const broken = open(async () => { throw error; });
  await expect(broken.ready).rejects.toBe(error);
  const pending = open(async () => new Promise(() => {}));
  const rejected = expect(pending.ready).rejects.toMatchObject({ name: 'AbortError' });
  pending.close();
  await rejected;
  expect(failed).not.toHaveBeenCalled();
});

it('reports a later write failure while keeping the accepted samples drawable', async () => {
  const folder = new MemoryRecordings(), failed = vi.fn();
  let rejectWrite!: (error: Error) => void;
  const pending = new Promise<void>((_, reject) => { rejectWrite = reject; });
  const follow: RunResults['follow'] = async (_plan, _signal, apply) => {
    await apply(batch(new Patch().append('Bus', [0], { Vm: Float32Array.of(0) }).toBytes(), 0));
    await pending;
  };
  const recording = record('simulation:Bus:Vm', plan, ['a'], {}, {
    results: { follow } as RunResults, folder, pendingBytes: 1 << 20, time: () => 0, updated() {}, failed,
  });
  expect(await recording.ready).toBeTruthy();
  const error = new Error('Disk full.');
  rejectWrite(error);
  await vi.waitFor(() => expect(failed).toHaveBeenCalledExactlyOnceWith(error));
  expect(recording.through).toBe(0);
  expect(folder.directories[0]!.removals).toBe(0);
  recording.close();
});

it('closes an opening recording once and never starts its feed', async () => {
  const folder = new MemoryRecordings(), follow = vi.fn(), failed = vi.fn();
  const recording = record('simulation:Bus:Vm', plan, ['a', 'b'], {}, {
    results: { follow } as unknown as RunResults, folder, pendingBytes: 1 << 20, time: () => 0, updated() {}, failed,
  });
  recording.close();
  recording.close();
  await expect(recording.ready).rejects.toMatchObject({ name: 'AbortError' });
  expect(follow).not.toHaveBeenCalled();
  expect(failed).not.toHaveBeenCalled();
  expect(folder.directories[0]!.removals).toBe(1);
});

it('releases the writer and directory when its source fails to open', async () => {
  const folder = new MemoryRecordings(), follow = vi.fn();
  const failure = new Error('Cannot open recording source.');
  vi.spyOn(TileWriter.prototype, 'source').mockRejectedValueOnce(failure);
  const destroy = vi.spyOn(TileWriter.prototype, 'destroy');
  const recording = record('simulation:Bus:Vm', plan, ['a', 'b'], {}, {
    results: { follow } as unknown as RunResults, folder, pendingBytes: 1 << 20, time: () => 0, updated() {}, failed: vi.fn(),
  });
  await expect(recording.ready).rejects.toBe(failure);
  recording.close();
  expect(destroy).toHaveBeenCalledOnce();
  expect(folder.directories[0]!.removals).toBe(1);
  expect(follow).not.toHaveBeenCalled();
});

it('rejects a refused recording lock and can open the next session', async () => {
  const { held } = origin();
  vi.spyOn(navigator.locks, 'request').mockRejectedValueOnce(new Error('Lock refused'));
  await expect(openRecordingFolder()).rejects.toThrow('Lock refused');
  const folder = await openRecordingFolder();
  expect(held.size).toBe(1);
  await folder.close();
  expect(held.size).toBe(0);
});
