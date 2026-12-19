import { memoryRows } from '../../src/storage/memory.js';
import { expect, it, vi } from 'vitest';
import { RowStore, rowFiles, sessionStorageBytes } from '../../src/recording.js';

it('stores rows across memory blocks and releases a removed recording', async () => {
  vi.stubGlobal('FileSystemFileHandle', undefined);
  try {
    const open = await rowFiles('runs');
    const first = await open('first'), second = await open('second');
    const boundary = 64 * 1024 - 1, buffer = new Uint8Array(4);
    expect(first.file.write(Uint8Array.of(7, 8), boundary)).toBe(2);
    expect(first.file.read(buffer, boundary - 1)).toBe(3);
    expect([...buffer]).toEqual([0, 7, 8, 0]);
    expect(second.file.read(buffer, boundary)).toBe(0);
    expect(() => first.file.write(Uint8Array.of(9), sessionStorageBytes)).toThrow(/session memory/);
    expect(first.file.read(buffer, boundary)).toBe(2);
    await first.remove();
    await first.remove();
    expect(() => first.file.read(buffer, 0)).toThrow(/expired/);
    expect(second.file.write(Uint8Array.of(1), 0)).toBe(1);
    await second.remove();
  } finally { vi.unstubAllGlobals(); }
});

it('reads sparse spans in caller order and searches times without reading the file', () => {
  const width = 4096, rows = new Float64Array((width + 1) * 4);
  for (let i = 0; i < rows.length; i++) rows[i] = i;
  for (let i = 0; i < 4; i++) rows[i * (width + 1)] = [0, 1, 1, 2][i]!;
  let bytes = 0;
  const store = new RowStore(Array.from({ length: width }, (_, i) => String(i)), {
    write: from => from.byteLength,
    read(into, at) { bytes += into.byteLength; into.set(new Uint8Array(rows.buffer, at, into.byteLength)); return into.byteLength; },
  });
  store.append(rows);
  expect(store.rowAt(store.extent, 1)).toBe(2);
  expect([...store.read(1, 2, [])]).toEqual([1, 1]);
  expect(bytes).toBe(0);
  const out = store.read(0, 4, [4095, 1, 0]);
  expect([...out.slice(0, 7)]).toEqual([0, 1, 1, 2, 4096, 2, 1]);
  expect(bytes).toBe(4 * 3 * 8);
  structuredClone(out, { transfer: [out.buffer] });
  expect([...store.read(1, 1, [4095, 1, 0])]).toEqual([1, 8193, 4099, 4098]);
  expect(bytes).toBe(4 * 3 * 8);
});

it('projects live data at commit and still serves older rows after the writer reuses its buffer', () => {
  const file = memoryRows({ used: 0 }).file;
  const read = vi.spyOn(file, 'read');
  const store = new RowStore(['a', 'b'], file);
  const selected = store.selection(['b', 'a']);
  store.append(Float64Array.of(0, 1, 2));
  store.follow(selected);
  const scratch = Float64Array.of(1, 3, 4, 2, 5, 6);
  store.append(scratch);
  scratch.fill(0);
  expect([...store.read(1, 2, selected)]).toEqual([1, 2, 4, 3, 6, 5]);
  expect(read).not.toHaveBeenCalled();
  expect([...store.read(0, 1, selected)]).toEqual([0, 2, 1]);
  expect(read).toHaveBeenCalledOnce();
});
