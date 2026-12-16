import { recordedValue } from '../../src/results/values.svelte.js';
import { expect, it, vi } from 'vitest';
import type { Channel } from 'solver';
import type { RunResults } from '../../src/results/client.js';
import type { RowOf } from '../../src/results/protocol.js';
import { ValuesAt } from '../../src/results/values.svelte.js';

const channel = (id: string, output: string, column: string): Channel =>
  ({ element: { collection: 'buses', id }, class: 'Bus', output, column, label: id, unit: '' });
const channels = [channel('a', 'Vm', 'Bus_1_Vm'), channel('a', 'Va', 'Bus_1_Va'), channel('b', 'Vm', 'Bus_2_Vm')];
const bus = { collection: 'buses', class: 'Bus' } as const;

/** Results that answer each read only when told to. */
function reader() {
  const asked: { columns: readonly (string | null)[]; row: RowOf; answer(values: Float64Array): void; reject(cause: Error): void }[] = [];
  const results = { tableValues: (columns: readonly (string | null)[], row: RowOf) =>
    new Promise<Float64Array>((answer, reject) => asked.push({ columns, row, answer, reject })) } as unknown as RunResults;
  return { asked, results };
}

it('reads the class shown by element and output, one read at a time, at the newest time', async () => {
  const { asked, results } = reader();
  let time = 1;
  const values = new ValuesAt(results, () => time, () => {}, () => {});
  values.show(bus, channels);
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
  const values = new ValuesAt(results, () => 0, () => {}, failed);
  values.show({ collection: 'devices', class: 'Branch' }, channels);
  expect(asked).toHaveLength(0);
  expect(values.current).toBeNull();
  const broken = { tableValues: () => Promise.reject(new Error('gone')) } as unknown as RunResults;
  const failing = new ValuesAt(broken, () => 0, () => {}, failed);
  failing.show(bus, channels);
  await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
  failing.moved();
  await Promise.resolve();
  expect(failed).toHaveBeenCalledOnce();
});

it('continues reading a replacement layout when the previous read rejects', async () => {
  const { asked, results } = reader(), failed = vi.fn();
  const values = new ValuesAt(results, () => 1, () => {}, failed);
  values.show(bus, channels);
  values.show(bus, [channels[1]!]);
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
  const values = new ValuesAt(results, () => 0, () => {}, failed);
  values.show(bus, channels);
  values.close();
  asked[0]!.reject(new Error('Closed'));
  await Promise.resolve();
  expect(values.current).toBeNull();
  expect(failed).not.toHaveBeenCalled();
});

it('reads just the visible recorded rows and expands them for a full-class sort', async () => {
  const { asked, results } = reader(), values = new ValuesAt(results, () => 1, () => {}, () => {});
  values.show(bus, channels, ['b', 'unrecorded']);
  expect(asked[0]?.columns).toEqual(['Bus_2_Vm', null]);
  asked[0]!.answer(Float64Array.of(1.01, NaN));
  await vi.waitFor(() => expect(values.current?.rows.size).toBe(1));
  expect(recordedValue(values.current!, 'a', 0)).toBeUndefined();
  values.show(bus, channels, null);
  await vi.waitFor(() => expect(asked[1]?.columns).toEqual(['Bus_1_Vm', 'Bus_1_Va', 'Bus_2_Vm', null]));
  values.close();
});
