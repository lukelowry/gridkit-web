import { afterEach, expect, it, vi } from 'vitest';
import { memoryStorage, openStorage } from './storage.js';

afterEach(() => vi.unstubAllGlobals());

it('keeps numbers across pages of memory, up to a limit', async () => {
  const page = 64 << 10, storage = memoryStorage(3 * page), first = await storage.numbers(), second = await storage.numbers();
  const buffer = new Uint8Array(4);
  expect(first.write(Uint8Array.of(7, 8), page - 1)).toBe(2);
  expect(first.read(buffer, page - 2)).toBe(3);
  expect([...buffer]).toEqual([0, 7, 8, 0]);
  expect(second.read(buffer, page)).toBe(0);
  expect(() => first.write(Uint8Array.of(9), 3 * page)).toThrow(/session memory/);
  expect(first.read(buffer, page)).toBe(1);
  expect(second.write(Uint8Array.of(1), 0)).toBe(1);
});

it('keeps tiles in memory, a new place each time', async () => {
  const storage = memoryStorage(10), tiles = await storage.tiles();
  await tiles.put('0/1.bin', Uint8Array.of(1, 2, 3));
  await tiles.publish('live.json', new Uint8Array(6));
  await tiles.publish('live.json', new Uint8Array(7));
  expect(await (await tiles.read('0/1.bin') as Blob).bytes()).toEqual(Uint8Array.of(1, 2, 3));
  await expect(tiles.put('0/2.bin', Uint8Array.of(1))).rejects.toThrow(/session memory/);
  await expect((await storage.tiles()).read('live.json')).rejects.toMatchObject({ name: 'NotFoundError' });
});

/** A browser with a private file system: its folders by name, and the locks held. */
function browser(folders: string[], held: string[]) {
  const removed: string[] = [], locks = new Set(held);
  const parent = {
    async *keys() { yield* folders; }, removeEntry: async (name: string) => { removed.push(name); },
    getDirectoryHandle: async (_name: string) => ({ getFileHandle: async () => ({ createSyncAccessHandle: async () => ({ close() {} }) }) }),
  };
  vi.stubGlobal('FileSystemFileHandle', class { createSyncAccessHandle() {} });
  vi.stubGlobal('navigator', {
    storage: { getDirectory: async () => ({ getDirectoryHandle: async () => parent }) },
    locks: { async request(name: string, options: unknown, run?: (lock: object | null) => unknown) {
      const act = run ?? options as (lock: object | null) => unknown;
      if (locks.has(name)) return act(null);
      locks.add(name);
      try { return await act({}); } finally { locks.delete(name); }
    } },
  });
  return { removed, locks, parent };
}

it('gives each run a folder it locks, first removing those no page holds any more', async () => {
  const { removed, locks } = browser(['left', 'running'], ['gridkit-runs:running']), storage = await openStorage();
  expect(removed).toEqual(['left']);
  const [own] = [...locks].filter(name => name !== 'gridkit-runs:running');
  expect(own).toMatch(/^gridkit-runs:./);
  await storage.numbers();
  await storage.remove();
  expect(removed).toEqual(['left', own!.slice('gridkit-runs:'.length)]);
  await vi.waitFor(() => expect([...locks]).toEqual(['gridkit-runs:running']));
});

it('keeps a run in memory where the browser gives no files, and says why any other failure', async () => {
  const { parent } = browser([], []), refused = vi.spyOn(parent, 'getDirectoryHandle').mockRejectedValue(new DOMException('No.', 'SecurityError'));
  const numbers = await (await openStorage()).numbers();
  expect(numbers.write(Uint8Array.of(1), 0)).toBe(1);
  refused.mockRejectedValue(new Error('Disk full.'));
  await expect(openStorage()).rejects.toThrow('Disk full.');
});
