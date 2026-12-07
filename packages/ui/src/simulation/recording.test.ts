import { MemoryRecordings } from '../../test/recordings.js';
import { loadTestLatkit } from '../../test/latkit.js';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { Patch, TileStore, TileWriter } from 'latkit';
import { openRecordingFolder, Recording } from './recording.js';
import type { RunResults } from './results.js';
import type { Plan, ResultBatch } from './results.worker.js';

beforeAll(loadTestLatkit);
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const missing = () => new DOMException('A requested file or directory could not be found.', 'NotFoundError');
/** A file of the origin's private files. */
class FileHandle {
  bytes = new Uint8Array();
  constructor(readonly owner: Directory) {}
  async getFile() { this.owner.check(); return new Blob([this.bytes]); }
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
/** The origin's private files, the Web Locks held of them, by this page or another, and latkit's stores of them. */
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
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => root }, locks });
  // latkit writes a store's files from a worker; here they are written in place.
  vi.spyOn(TileStore, 'opfs').mockImplementation(async directory => {
    const file = async (path: string, create: boolean) => {
      const names = [...directory.split('/'), ...path.split('/')], name = names.pop()!;
      let within = root;
      for (const next of names) within = await within.getDirectoryHandle(next, { create });
      return within.getFileHandle(name, { create });
    };
    const write = async (path: string, bytes: Uint8Array) => { (await file(path, true)).bytes = bytes.slice(); };
    return { read: async path => (await file(path, false)).getFile(), put: write, publish: write };
  });
  return { root, held };
}
const bytesOf = async (store: TileStore, path: string) => [...new Uint8Array(await (await store.read(path) as Blob).arrayBuffer())];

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
  const { store, remove } = await folder.directory(), other = await folder.directory();
  expect(TileStore.opfs).toHaveBeenNthCalledWith(1, `gridkit-recordings/${session}/0`);
  await store.put('rec/0/1/2.latk', Uint8Array.of(1, 2));
  await store.publish('live.json', Uint8Array.of(3));
  await store.publish('live.json', Uint8Array.of(4));
  await other.store.publish('live.json', Uint8Array.of(5));
  expect(await bytesOf(store, 'rec/0/1/2.latk')).toEqual([1, 2]);
  expect(await bytesOf(store, 'live.json')).toEqual([4]);
  expect(await bytesOf(other.store, 'live.json')).toEqual([5]);
  // A removed recording reads and writes nothing more, and latkit counts no failure of it.
  await remove();
  expect([...(await parent.getDirectoryHandle(session!)).entries.keys()]).toEqual(['1']);
  await expect(store.read('live.json')).rejects.toMatchObject({ name: 'AbortError' });
  await expect(store.put('rec/base.latk', Uint8Array.of(1))).rejects.toMatchObject({ name: 'AbortError' });
  expect(await bytesOf(other.store, 'live.json')).toEqual([5]);
  await folder.close();
  expect([...parent.entries.keys()]).toEqual(['open']);
  expect(held.has(`gridkit-recordings:${session}`)).toBe(false);
  await expect(other.store.read('live.json')).rejects.toMatchObject({ name: 'AbortError' });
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

const base = () => new Patch('simulation').axis('Time', 's').replace('Bus', ['a', 'b'], { label: ['A', 'B'] });
const plan = (field: string): Plan => ({ kind: 'value', table: 'Bus', field, columns: ['a', 'b'], basis: 'value', reference: null });
const batch = (field: string, times: number[], values: number[]): ResultBatch =>
  ({ bytes: new Patch().append('Bus', times, { [field]: Float32Array.from(values) }).toBytes(), through: times.at(-1)! });
/** A run's results whose feed of each field gives `batches[field]`, then waits on `ends[field]`, or for the feed to stop. */
function resultsOf(batches: Record<string, ResultBatch[]>, ends: Record<string, Promise<void>> = {}) {
  const follow = vi.fn(async (plan: Plan, signal: AbortSignal, apply: (batch: ResultBatch) => Promise<unknown>) => {
    const field = plan.kind === 'value' ? plan.field : 'band';
    for (const next of batches[field] ?? []) { await apply(next); signal.throwIfAborted(); }
    await Promise.race([ends[field] ?? Promise.resolve(), new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))]);
  });
  return { follow } as unknown as RunResults & { follow: typeof follow };
}

it('records each plan as a field of one recording, which joins it with its first batch, one batch at a time', async () => {
  const folder = new MemoryRecordings(), failed = vi.fn(), updated = vi.fn();
  let end!: () => void;
  const ended = new Promise<void>(resolve => { end = resolve; });
  const results = resultsOf({
    Vm: [batch('Vm', [0, 1], [1, 2, 3, NaN]), batch('Vm', [2, 3], [5, 6, 7, 8])],
    Va: [batch('Va', [0, 1, 2, 3], [10, 11, 12, 13, 14, 15, 16, 17])],
    P: [batch('P', [0, 1], [20, 21, 22, 23])],
  }, { Vm: ended });
  const recording = await Recording.open(base(), { results, folder, pendingBytes: 1 << 20, updated, failed });
  expect(recording.source.name).toBe('simulation');
  // Each field reaches the time shown before it draws. Fed side by side, the writer takes their batches one at a time.
  expect(await Promise.all([recording.record('Bus:Vm', plan('Vm'), 2), recording.record('Bus:Va', plan('Va'), 3)]))
    .toEqual([true, true]);
  // One asked for once the others have recorded further still starts at the run's first row.
  expect(await recording.record('Bus:P', plan('P'), 1)).toBe(true);
  expect([recording.through('Bus:Vm'), recording.through('Bus:Va'), recording.through('Bus:P'), recording.through('Bus:Q')]).toEqual([3, 3, 1, null]);
  expect(updated).toHaveBeenCalledTimes(4);
  const data = await folder.directories[0]!.data();
  try {
    expect(data.get('Bus', 'a', 'label')).toBe('A');
    expect([0, 2, 3].map(at => data.get('Bus', 'b', 'Vm', { at }))).toEqual([2, 6, 8]);
    expect(data.get('Bus', 'a', 'Vm', { at: 1 })).toBe(3);
    expect([0, 3].map(at => data.get('Bus', 'a', 'Va', { at }))).toEqual([10, 16]);
    expect([0, 1].map(at => data.get('Bus', 'b', 'P', { at }))).toEqual([21, 23]);
  } finally { data.destroy(); }
  end();
  recording.close(); recording.close();
  expect(folder.directories[0]!.removals).toBe(1);
  expect(failed).not.toHaveBeenCalled();
});

it('settles empty, failed, and closed feeds before they reach the time shown', async () => {
  const folder = new MemoryRecordings(), failed = vi.fn(), updated = vi.fn(), error = new Error('Unreadable.');
  const results = resultsOf({}, { P: new Promise(() => {}) });
  results.follow.mockImplementationOnce(async () => {});
  results.follow.mockImplementationOnce(async () => { throw error; });
  const recording = await Recording.open(base(), { results, folder, pendingBytes: 1 << 20, updated, failed });
  expect(await recording.record('Bus:Vm', plan('Vm'), 0)).toBe(false);
  expect(recording.through('Bus:Vm')).toBeNull();
  await expect(recording.record('Bus:Va', plan('Va'), 0)).rejects.toBe(error);
  const pending = recording.record('Bus:P', plan('P'), 0);
  recording.close();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(failed).not.toHaveBeenCalled();
});

it('reports a later failure while keeping the batches taken drawable', async () => {
  const folder = new MemoryRecordings(), failed = vi.fn(), updated = vi.fn(), error = new Error('Disk full.');
  let fail!: (error: Error) => void;
  const results = resultsOf({ Vm: [batch('Vm', [0], [1, 2])] }, { Vm: new Promise((_, reject) => { fail = reject; }) });
  const recording = await Recording.open(base(), { results, folder, pendingBytes: 1 << 20, updated, failed });
  expect(await recording.record('Bus:Vm', plan('Vm'), 0)).toBe(true);
  fail(error);
  await vi.waitFor(() => expect(failed).toHaveBeenCalledExactlyOnceWith(error));
  expect(recording.through('Bus:Vm')).toBe(0);
  expect(folder.directories[0]!.removals).toBe(0);
  recording.close();
});

it('releases the writer and directory when its source fails to open', async () => {
  const folder = new MemoryRecordings(), failure = new Error('Cannot open recording source.');
  vi.spyOn(TileWriter.prototype, 'source').mockRejectedValueOnce(failure);
  const destroy = vi.spyOn(TileWriter.prototype, 'destroy');
  await expect(Recording.open(base(), { results: resultsOf({}), folder, pendingBytes: 1 << 20, updated: vi.fn(), failed: vi.fn() })).rejects.toBe(failure);
  expect(destroy).toHaveBeenCalledOnce();
  expect(folder.directories[0]!.removals).toBe(1);
});
