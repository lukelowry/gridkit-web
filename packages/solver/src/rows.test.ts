import { expect, it, vi } from 'vitest';
import { RowStore } from './rows.js';
import { memoryStorage } from './storage.js';

const memory = () => memoryStorage().numbers();
const voltage = Int32Array.of(0);
/** Rows of [row, value(row, column)…]. */
const rowsOf = (from: number, to: number, width: number, value = (row: number, column: number) => row * 1000 + column) =>
  Float64Array.from({ length: (to - from) * (width + 1) }, (_, i) => {
    const row = from + Math.floor(i / (width + 1)), column = i % (width + 1) - 1;
    return column < 0 ? row : value(row, column);
  });

it('reads any columns in any order, across chunks, the newest one and a commit that spans both', async () => {
  // Blocks of 3, 20 and 1000 columns: a chunk holds 512 rows.
  const sizes = [3, 20, 1000, 1], width = 1024, store = new RowStore(sizes, await memory());
  for (const [from, to] of [[0, 1], [1, 500], [500, 1100], [1100, 1300]] as const) store.append(rowsOf(from, to, width));
  const all = Array.from({ length: width }, (_, i) => i);
  for (const columns of [all, all.slice(23, 1023), all.slice(30, 40), [1023, 1, 700, 22, 0, 1], [-1, 5, -1, 4], [-1]])
    for (const [first, count] of [[0, 1300], [511, 2], [1023, 100], [1299, 1], [1300, 0]] as const) {
      const read = store.read(first, count, Int32Array.from(columns)), across = columns.length;
      const wrong = read.findIndex((value, i) => {
        const row = first + (i < count ? i : Math.floor((i - count) / across)), column = i < count ? 0 : columns[(i - count) % across]!;
        return !Object.is(value, i < count ? row : column < 0 ? NaN : row * 1000 + column);
      });
      expect([read.length, wrong], `${across} columns, ${count} from ${first}`).toEqual([count * (1 + across), -1]);
    }
  expect(() => store.read(0, 1, Int32Array.of(1024))).toThrow(expect.objectContaining({ code: 'invalid' }));
});

it('reads one block of a chunk at a time, and rows still in memory from there', async () => {
  const file = await memory(), read = vi.spyOn(file, 'read'), store = new RowStore([1000, 1000], file);
  // A chunk holds 262 rows.
  store.append(rowsOf(0, 300, 2000));
  const second = Int32Array.from({ length: 1000 }, (_, i) => 1000 + i), sizes = () => read.mock.calls.splice(0).map(([into]) => into.byteLength / 8);
  store.read(262, 38, second);
  expect(sizes()).toEqual([]);
  store.read(0, 300, second);
  expect(sizes()).toEqual([262_000]);
  expect([...store.read(5, 1, Int32Array.of(1007, 1003))]).toEqual([5, 6007, 6003]);
  expect(sizes()).toEqual([5]);
});

it('keeps earlier rows readable when a chunk cannot be written', async () => {
  const file = await memory(), store = new RowStore([2048], file);
  store.append(rowsOf(0, 300, 2048));
  vi.spyOn(file, 'write').mockReturnValue(0);
  expect(() => store.append(rowsOf(300, 700, 2048))).toThrow('could not be kept');
  expect(store.extent.rows).toBe(300);
  expect([...store.read(255, 2, Int32Array.of(7))]).toEqual([255, 256, 255_007, 256_007]);
});

it('does not depend on the buffer it was given once a row is committed', async () => {
  const store = new RowStore([2], await memory()), rows = Float64Array.of(0, 1, 2, 1, 3, 4);
  store.append(rows);
  rows.fill(9);
  expect([...store.read(0, 2, Int32Array.of(1, 0))]).toEqual([0, 1, 2, 1, 4, 3]);
});

it('finds the row at a time, the last of equal ones, within the rows it is given', async () => {
  const store = new RowStore([1], await memory());
  store.append(Float64Array.of(0, 1, 1, 2, 1, 3, 2, NaN));
  const { extent } = store;
  expect([1, 30, -5].map(at => store.rowAt(extent, at))).toEqual([2, 3, 0]);
  expect([...store.read(2, 2, voltage)]).toEqual([1, 2, 3, NaN]);
  expect([2, 0].map(rows => store.rowAt({ ...extent, rows }, 30))).toEqual([1, 0]);
});

it('refuses unordered or invalid times, and rows cut short', async () => {
  const store = new RowStore([1], await memory());
  store.append(Float64Array.of(1, 0, 2, 0));
  for (const rows of [[1.5, 0], [NaN, 0], [Infinity, 0], [3]]) expect(() => store.append(Float64Array.from(rows))).toThrow(expect.objectContaining({ code: 'output' }));
  expect(store.extent.rows).toBe(2);
});

it('writes lossless CSV with 17 significant digits, quoting names that need it', async () => {
  const store = new RowStore([2], await memory());
  store.append(Float64Array.of(0, 1.0370926850709157, -7.4044198300630096e-02, 1e-320, -0, NaN));
  const text = [...store.csv(store.extent, ['Bus_1_Vm', 'Genrou_a, "b"_omega'])].map(chunk => new TextDecoder().decode(chunk)).join('');
  expect(text).toBe('t,Bus_1_Vm,"Genrou_a, ""b""_omega"\n0.0000000000000000e+00,1.0370926850709157e+00,-7.4044198300630096e-02\n'
    + '9.9998886718268301e-321,-0.0000000000000000e+00,NaN\n');
});
