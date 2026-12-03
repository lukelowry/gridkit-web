import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { Data, load, Patch, type TileStore } from 'latkit';
import { openRecordingFolder, record, type RecordingFolder } from './recording.js';
import type { RunResults } from './results.js';
import type { Plan } from './results.worker.js';

beforeAll(async () => { await load({ wasm: await WebAssembly.compile(new Uint8Array(await readFile(new URL(import.meta.resolve('latkit/wasm'))))) }); });
afterEach(() => vi.unstubAllGlobals());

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

/** A folder in memory, as latkit's own tests keep one: each recording's files, and those removed. */
function memory() {
  const files = new Map<string, Uint8Array>(), removed: number[] = [];
  let made = 0;
  const folder: RecordingFolder = {
    directory() {
      const name = made++, at = (path: string) => `${name}/${path}`;
      const write = async (path: string, bytes: Uint8Array) => { files.set(at(path), bytes.slice()); };
      return {
        store: { read: async path => files.get(at(path)) ?? Promise.reject(missing()), put: write, publish: write },
        remove: async () => { removed.push(name); },
      };
    },
    close: async () => {},
  };
  return { folder, files, removed };
}
const plan: Plan = { kind: 'value', table: 'Bus', field: 'Vm', columns: ['a', 'b'], basis: 'value', reference: null };
/** The dataset a finished recording's archive holds. */
async function archived(files: ReadonlyMap<string, Uint8Array>, directory: number) {
  const manifest = JSON.parse(new TextDecoder().decode(files.get(`${directory}/frames.json`))) as { data: string };
  const data = await Data.read(files.get(`${directory}/${manifest.data}`)!);
  for (const [path, bytes] of files) if (path.startsWith(`${directory}/`) && /\/0\/0\/\d+\.latk$/.test(path)) data.apply(bytes);
  return data;
}

it('declares what it records from the start, writes each batch in turn, and finishes once the run has', async () => {
  const { folder, files, removed } = memory(), failed = vi.fn();
  let deliver!: () => void;
  const arrived = new Promise<void>(resolve => { deliver = resolve; });
  const follow = vi.fn(async (_plan: Plan, _signal: AbortSignal, apply: (batch: Uint8Array) => Promise<unknown>) => {
    await arrived;
    await apply(new Patch().append('Bus', [0, 1], { Vm: Float32Array.of(1, 2, 3, NaN) }).toBytes());
    await apply(new Patch().append('Bus', [1, 2], { Vm: Float32Array.of(5, 6, 7, 8) }).toBytes());
  });
  const results = { follow } as unknown as RunResults;
  const recording = await record('simulation:Bus:Vm', plan, ['a', 'b'], { label: ['A', 'B'] }, { results, folder, pendingBytes: 1 << 20, failed });
  expect(recording.source.name).toBe('simulation:Bus:Vm');
  expect(follow).toHaveBeenCalledExactlyOnceWith(plan, expect.any(AbortSignal), expect.any(Function));
  // latkit takes a base that declares the field it records, still empty, so views know it before any frame.
  const [, base] = [...files].find(([path]) => path.endsWith('/base.latk'))!;
  const declared = await Data.read(base, { name: 'base' });
  try {
    expect(declared.describe().tables).toEqual([expect.objectContaining({ name: 'Bus', rows: 2,
      fields: expect.arrayContaining([{ name: 'Vm', kind: 'sampled' }]) })]);
  } finally { declared.destroy(); }
  deliver();
  await vi.waitFor(() => expect(files.has('0/frames.json')).toBe(true));
  const data = await archived(files, 0);
  try {
    expect(data.get('Bus', 'a', 'label')).toBe('A');
    expect([0, 1, 2].map(at => data.get('Bus', 'b', 'Vm', { at }))).toEqual([2, 6, 8]);
    expect(data.get('Bus', 'a', 'Vm', { at: 1 })).toBe(5);
  } finally { data.destroy(); }
  recording.close();
  expect(removed).toEqual([0]);
  expect(failed).not.toHaveBeenCalled();
});

it('declares a band\'s least, greatest and mean, says why a recording failed, and nothing once it is closed', async () => {
  const { folder, files } = memory(), failed = vi.fn();
  let fail!: (cause: Error) => void;
  const results = { follow: () => new Promise((_, reject) => { fail = reject; }) } as unknown as RunResults;
  const band: Plan = { kind: 'band', table: 'Group', groups: [['a', 'b']], basis: 'value', reference: null };
  const first = await record('simulation:plot', band, ['all'], {}, { results, folder, pendingBytes: 1 << 20, failed });
  const base = await Data.read([...files].find(([path]) => path.startsWith('0/') && path.endsWith('/base.latk'))![1], { name: 'base' });
  try {
    expect(base.describe().tables[0]!.fields.map(field => field.name).sort()).toEqual(['greatest', 'least', 'mean']);
  } finally { base.destroy(); }
  fail(new Error('Unreadable.'));
  await vi.waitFor(() => expect(failed).toHaveBeenCalledExactlyOnceWith(new Error('Unreadable.')));
  first.close();
  const second = await record('simulation:plot', band, ['all'], {}, { results, folder, pendingBytes: 1 << 20, failed });
  second.close();
  fail(new Error('Closed.'));
  await Promise.resolve();
  expect(failed).toHaveBeenCalledOnce();
});
