import { MemoryRecordings } from '../recordings.js';
import { loadTestLatkit } from '../latkit.js';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { Patch, TileStore, TileWriter } from 'latkit';
import { openRecordingFolder, Recording, RecordingBudget } from '../../src/results/recording.js';
import type { ResultSource } from '../../src/results/client.js';
import type { Followed, Plan, ResultBatch } from '../../src/results/protocol.js';

beforeAll(loadTestLatkit);

it('shares one pending-frame allowance across native and computed recordings and reclaims it', () => {
  const budget = new RecordingBudget(1200, 2);
  const native = [budget.reserve(), budget.reserve()];
  const pair = budget.reserve(), extra = budget.reserve();
  expect(native[0]!.bytes + native[1]!.bytes + pair.bytes + extra.bytes).toBeLessThanOrEqual(1200);
  extra.release();
  pair.release();
  expect(budget.reserve().bytes).toBe(pair.bytes);
});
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

it('plots in session memory when the browser refuses the tile store', async () => {
  const { held } = origin();
  vi.mocked(TileStore.opfs).mockRejectedValue(Object.assign(new Error('Unavailable'), { code: 'unsupported' }));
  const folder = await openRecordingFolder(), first = await folder.directory(), second = await folder.directory();
  const bytes = Uint8Array.of(1);
  await first.store.put('part', bytes);
  bytes[0] = 2;
  expect(await bytesOf(first.store, 'part')).toEqual([1]);
  await second.store.publish('part', bytes);
  await first.remove();
  await expect(first.store.read('part')).rejects.toMatchObject({ name: 'AbortError' });
  expect(await bytesOf(second.store, 'part')).toEqual([2]);
  await folder.close();
  expect(held.size).toBe(0);
  await expect(second.store.put('part', bytes)).rejects.toMatchObject({ name: 'AbortError' });
  await expect(folder.directory()).rejects.toMatchObject({ name: 'AbortError' });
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
const plan = (field: string, columns: readonly (string | null)[] = ['a', 'b']): Plan =>
  ({ kind: 'value', table: 'Bus', field, columns });
/** A batch of `fields` of rows a and b, frame by frame, at `times`, after which they hold every row before `next`. */
const batch = (fields: Record<string, number[]>, times: number[], next: number): ResultBatch => {
  const values = Object.fromEntries(Object.entries(fields).map(([field, values]) => [field, Float32Array.from(values)]));
  return { bytes: new Patch().append('Bus', times, values).toBytes(), names: Object.keys(fields).map(field => `Bus:${field}`), next, through: times.at(-1)! };
};
/** A run's results whose follows each give the batches of the next of `feeds`, then wait on its end, or for the follow to stop. */
function resultsOf(...feeds: { readonly batches?: readonly ResultBatch[]; readonly end?: Promise<void> }[]) {
  const follow = vi.fn(async (_followed: readonly Followed[], signal: AbortSignal, apply: (batch: ResultBatch) => Promise<unknown>) => {
    signal.throwIfAborted();
    const { batches = [], end = new Promise<void>(() => {}) } = feeds.shift() ?? {};
    for (const next of batches) { await apply(next); signal.throwIfAborted(); }
    await Promise.race([end, new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))]);
  });
  return { follow } as unknown as ResultSource & { follow: typeof follow };
}

it('follows every field in one read, each from the row after the last it holds, a new follow stopping the one before', async () => {
  const folder = new MemoryRecordings(), failed = vi.fn(), updated = vi.fn();
  const results = resultsOf(
    { batches: [batch({ Vm: [1, 2, 3, NaN], Va: [10, 11, 12, 13] }, [0, 1], 2), batch({ Vm: [5, 6, 7, 8], Va: [14, 15, 16, 17] }, [2, 3], 4)] },
    { batches: [batch({ P: [20, 21, 22, 23, 24, 25, 26, 27] }, [0, 1, 2, 3], 4)] },
  );
  let shown = 2;
  const recording = await Recording.open(base(), { results, folder, budget: new RecordingBudget(1 << 20, 1), time: () => shown, updated, failed });
  expect(recording.source.name).toBe('simulation');
  // Every field reaches the time shown before it draws.
  await recording.follow(new Map([['Bus:Vm', plan('Vm')], ['Bus:Va', plan('Va')]]));
  const first = results.follow.mock.calls[0]!;
  expect(first[0]).toEqual([{ name: 'Bus:Vm', plan: plan('Vm'), from: 0 }, { name: 'Bus:Va', plan: plan('Va'), from: 0 }]);
  // One asked for once the others have recorded further starts at the run's first row, and the others go on where they were.
  // A plan of no columns records nothing.
  shown = 1;
  await recording.follow(new Map([['Bus:Vm', plan('Vm')], ['Bus:Va', plan('Va')], ['Bus:P', plan('P')], ['Bus:Q', plan('Q', [null, null])]]));
  expect(first[1].aborted).toBe(true);
  expect(results.follow.mock.calls[1]![0].map(({ name, from }) => [name, from])).toEqual([['Bus:Vm', 4], ['Bus:Va', 4], ['Bus:P', 0]]);
  expect(['Bus:Vm', 'Bus:Va', 'Bus:P', 'Bus:Q'].map(name => recording.through(name))).toEqual([3, 3, 3, null]);
  expect(updated).toHaveBeenCalledTimes(3);
  const data = await folder.directories[0]!.data();
  try {
    expect(data.get('Bus', 'a', 'label')).toBe('A');
    expect([0, 2, 3].map(at => data.get('Bus', 'b', 'Vm', { at }))).toEqual([2, 6, 8]);
    expect(data.get('Bus', 'a', 'Vm', { at: 1 })).toBe(3);
    expect([0, 3].map(at => data.get('Bus', 'a', 'Va', { at }))).toEqual([10, 16]);
    expect([0, 3].map(at => data.get('Bus', 'b', 'P', { at }))).toEqual([21, 27]);
  } finally { data.destroy(); }
  await recording.close(); await recording.close();
  expect(folder.directories[0]!.removals).toBe(1);
  expect(failed).not.toHaveBeenCalled();
});

it('resolves once every field holds the time shown as it is then, not as it was when asked', async () => {
  const folder = new MemoryRecordings(), failed = vi.fn(), updated = vi.fn();
  let shown = 0, more!: () => void;
  const gate = new Promise<void>(resolve => { more = resolve; });
  const results = resultsOf();
  results.follow.mockImplementationOnce(async (_followed, _signal, apply) => {
    await apply(batch({ Vm: [1, 2, 3, 4] }, [0, 1], 2));
    await gate;
    await apply(batch({ Vm: [5, 6] }, [2], 3));
    await new Promise(() => {});
  });
  const recording = await Recording.open(base(), { results, folder, budget: new RecordingBudget(1 << 20, 1), time: () => shown, updated, failed });
  let reached = false;
  const following = recording.follow(new Map([['Bus:Vm', plan('Vm')]])).then(() => { reached = true; });
  // The time shown moves on while the field catches up: holding 1, it is still short of the 2 shown by then.
  shown = 2;
  await vi.waitFor(() => expect(recording.through('Bus:Vm')).toBe(1));
  expect(reached).toBe(false);
  more();
  await following;
  expect(recording.through('Bus:Vm')).toBe(2);
  recording.close();
  expect(failed).not.toHaveBeenCalled();
});

it('abandons an unfinished field, resumes at its next row and skips finished fields', async () => {
  const folder = new MemoryRecordings(), failed = vi.fn();
  const results = resultsOf(
    { batches: [batch({ Va: [10, 11] }, [0], 1)] },
    { batches: [batch({ Vm: [1, 2, 3, 4] }, [0, 1], 2)], end: Promise.resolve() },
    { batches: [batch({ Va: [12, 13] }, [1], 2)] },
  );
  const recording = await Recording.open(base(), { results, folder, budget: new RecordingBudget(1 << 20, 1), time: () => 1, updated: vi.fn(), failed });
  const angles = new Map([['Bus:Va', plan('Va')]]), voltage = new Map([['Bus:Vm', plan('Vm')]]);
  try {
    const cancelled = expect(recording.follow(angles)).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(recording.through('Bus:Va')).toBe(0));
    await recording.follow(voltage);
    await cancelled;
    await results.follow.mock.results[1]!.value;
    await recording.follow(new Map([...voltage, ...angles]));
    expect(results.follow.mock.calls.map(([fields]) => fields.map(({ name, from }) => [name, from])))
      .toEqual([[['Bus:Va', 0]], [['Bus:Vm', 0]], [['Bus:Va', 1]]]);
    expect(recording.through('Bus:Va')).toBe(1);
    expect(failed).not.toHaveBeenCalled();
  } finally { await recording.close(); }
});

it('settles empty, failed, and closed follows before they reach the time shown', async () => {
  const folder = new MemoryRecordings(), failed = vi.fn(), updated = vi.fn(), error = new Error('Unreadable.');
  const results = resultsOf();
  results.follow.mockImplementationOnce(async () => {});
  results.follow.mockImplementationOnce(async () => { throw error; });
  const recording = await Recording.open(base(), { results, folder, budget: new RecordingBudget(1 << 20, 1), time: () => 0, updated, failed });
  await recording.follow(new Map([['Bus:Vm', plan('Vm')]]));
  expect(recording.through('Bus:Vm')).toBeNull();
  await expect(recording.follow(new Map([['Bus:Va', plan('Va')]]))).rejects.toBe(error);
  const pending = recording.follow(new Map([['Bus:P', plan('P')]]));
  recording.close();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(failed).not.toHaveBeenCalled();
});

it('reports a later failure while keeping the batches taken drawable', async () => {
  const folder = new MemoryRecordings(), failed = vi.fn(), updated = vi.fn(), error = new Error('Disk full.');
  let fail!: (error: Error) => void;
  const results = resultsOf({ batches: [batch({ Vm: [1, 2] }, [0], 1)], end: new Promise((_, reject) => { fail = reject; }) });
  const recording = await Recording.open(base(), { results, folder, budget: new RecordingBudget(1 << 20, 1), time: () => 0, updated, failed });
  await recording.follow(new Map([['Bus:Vm', plan('Vm')]]));
  fail(error);
  await vi.waitFor(() => expect(failed).toHaveBeenCalledExactlyOnceWith(error));
  expect(recording.through('Bus:Vm')).toBe(0);
  expect(folder.directories[0]!.removals).toBe(0);
  recording.close();
});

it('keeps the directory until the writer has finished releasing its files', async () => {
  const folder = new MemoryRecordings();
  const recording = await Recording.open(base(), { results: resultsOf(), folder, budget: new RecordingBudget(1 << 20, 1),
    time: () => 0, updated: vi.fn(), failed: vi.fn() });
  const destroy = TileWriter.prototype.destroy;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(TileWriter.prototype, 'destroy').mockImplementationOnce(async function (this: TileWriter) {
    await pending;
    await destroy.call(this);
  });
  const closing = recording.close();
  expect(folder.directories[0]!.removals).toBe(0);
  release();
  await closing;
  expect(folder.directories[0]!.removals).toBe(1);
});

it('releases the writer and directory when its source fails to open', async () => {
  const folder = new MemoryRecordings(), failure = new Error('Cannot open recording source.');
  vi.spyOn(TileWriter.prototype, 'source').mockRejectedValueOnce(failure);
  const destroy = vi.spyOn(TileWriter.prototype, 'destroy');
  await expect(Recording.open(base(), { results: resultsOf({}), folder, budget: new RecordingBudget(1 << 20, 1), time: () => 0, updated: vi.fn(), failed: vi.fn() })).rejects.toBe(failure);
  expect(destroy).toHaveBeenCalledOnce();
  expect(folder.directories[0]!.removals).toBe(1);
});
