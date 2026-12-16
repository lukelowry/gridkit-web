import { recordedValue } from '../../src/results/values.svelte.js';
import { expect, it, vi } from 'vitest';
import type { Channel } from 'solver';
import type { ResultSource } from '../../src/results/client.js';
import type { RowOf } from '../../src/results/protocol.js';
import { ValuesAt, type TableReader } from '../../src/results/values.svelte.js';

const channel = (id: string, output: string, column: string): Channel =>
  ({ element: { collection: 'buses', id }, class: 'Bus', output, column, label: id, unit: '' });
const channels = [channel('a', 'Vm', 'Bus_1_Vm'), channel('a', 'Va', 'Bus_1_Va'), channel('b', 'Vm', 'Bus_2_Vm')];
const bus = { collection: 'buses', class: 'Bus' } as const;

const source = (results: ResultSource, failed = () => {}) => ({ results, failed, range: () => undefined });
const selected = (reader: TableReader, columns: readonly Channel[] = channels) => new Map([[reader, columns]]);

/** Results that answer each read only when told to. */
function reader() {
  const asked: { columns: readonly (string | null)[]; row: RowOf; answer(values: Float64Array): void; reject(cause: Error): void }[] = [];
  const results = { tableValues: (columns: readonly (string | null)[], row: RowOf) =>
    new Promise<Float64Array>((answer, reject) => asked.push({ columns, row, answer, reject })) } as unknown as ResultSource;
  return { asked, results };
}

it('reads the class shown by element and output, one read at a time, at the newest time', async () => {
  const { asked, results } = reader();
  let time = 1;
  const values = new ValuesAt(() => time, () => {});
  values.show(bus, selected(source(results)));
  expect(asked.map(read => [read.columns, read.row])).toEqual([[['Bus_1_Vm', 'Bus_1_Va', 'Bus_2_Vm', null], { at: 1 }]]);
  time = 2; values.moved(); time = 3; values.moved();
  expect(asked).toHaveLength(1);
  asked[0]!.answer(Float64Array.of(0.98, -4, 1.01, NaN));
  await vi.waitFor(() => expect(values.current?.at).toBe(1));
  expect([recordedValue(values.current!, 'a', 1), recordedValue(values.current!, 'b', 0), recordedValue(values.current!, 'b', 1)]).toEqual([-4, 1.01, undefined]);
  await vi.waitFor(() => expect(asked).toHaveLength(2));
  expect(asked[1]!.row).toEqual({ at: 3 });
  values.close();
});

it('reads nothing of a class the run does not record, and stops once a read fails', async () => {
  const { asked, results } = reader(), failed = vi.fn();
  const values = new ValuesAt(() => 0, () => {});
  values.show({ collection: 'devices', class: 'Branch' }, selected(source(results, failed)));
  expect(asked).toHaveLength(0);
  expect(values.current).toBeNull();
  const broken = { tableValues: () => Promise.reject(new Error('gone')) } as unknown as ResultSource;
  const failing = new ValuesAt(() => 0, () => {});
  failing.show(bus, selected(source(broken, failed)));
  await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
  failing.moved();
  await Promise.resolve();
  expect(failed).toHaveBeenCalledOnce();
});

it('continues reading a replacement layout when the previous read rejects', async () => {
  const { asked, results } = reader(), failed = vi.fn();
  const values = new ValuesAt(() => 1, () => {});
  const input = source(results, failed);
  values.show(bus, selected(input));
  values.show(bus, selected(input, [channels[1]!]));
  asked[0]!.reject(new Error('Replaced'));
  await vi.waitFor(() => expect(asked).toHaveLength(2));
  expect(asked[1]!.columns).toEqual(['Bus_1_Va']);
  asked[1]!.answer(Float64Array.of(0.25));
  await vi.waitFor(() => expect(values.current && recordedValue(values.current, 'a', 0)).toBe(0.25));
  expect(failed).not.toHaveBeenCalled();
  values.close();
});

it('ignores a read rejected after the case closes', async () => {
  const { asked, results } = reader(), failed = vi.fn();
  const values = new ValuesAt(() => 0, () => {});
  values.show(bus, selected(source(results, failed)));
  values.close();
  asked[0]!.reject(new Error('Closed'));
  await Promise.resolve();
  expect(values.current).toBeNull();
  expect(failed).not.toHaveBeenCalled();
});

it('reads just the visible recorded rows and expands them for a full-class sort', async () => {
  const { asked, results } = reader(), values = new ValuesAt(() => 1, () => {});
  const input = source(results);
  values.show(bus, selected(input), ['b', 'unrecorded']);
  expect(asked[0]?.columns).toEqual(['Bus_2_Vm', null]);
  asked[0]!.answer(Float64Array.of(1.01, NaN));
  await vi.waitFor(() => expect(values.current?.rows.size).toBe(1));
  expect(recordedValue(values.current!, 'a', 0)).toBeUndefined();
  values.show(bus, selected(input), null);
  await vi.waitFor(() => expect(asked[1]?.columns).toEqual(['Bus_1_Vm', 'Bus_1_Va', 'Bus_2_Vm', null]));
  values.close();
});

it('joins reordered and sparse columns in one frame even when scrubbing backwards', async () => {
  const a = reader(), b = reader();
  let time = 1;
  const values = new ValuesAt(() => time, () => {});
  const left = source(a.results), right = { ...source(b.results), range: () => [1, 2] as const };
  values.show(bus, selected(left).set(right, [channel('b', 'error', 'B'), channel('c', 'error', 'C')]));
  a.asked[0]!.answer(Float64Array.of(1, 2, 3, NaN));
  time = 0;
  values.moved();
  await Promise.resolve();
  expect(values.current).toBeNull();
  b.asked[0]!.answer(Float64Array.of(4, 5));
  await vi.waitFor(() => expect(values.current?.at).toBe(1));
  expect([...values.current!.values]).toEqual([1, 2, NaN, 3, NaN, 4, NaN, NaN, 5]);
  await vi.waitFor(() => expect(a.asked).toHaveLength(2));
  expect(b.asked).toHaveLength(1);
  a.asked[1]!.answer(Float64Array.of(0, 1, 2, NaN));
  await vi.waitFor(() => expect(values.current?.at).toBe(0));
  expect(recordedValue(values.current!, 'b', 2)).toBeUndefined();
  values.close();
});
