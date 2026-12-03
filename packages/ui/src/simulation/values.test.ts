import { expect, it, vi } from 'vitest';
import type { Channel } from '@gridkit/library/gridkit';
import type { RunResults } from './results.js';
import { ValuesAt } from './values.svelte.js';

const channel = (id: string, output: string, column: string): Channel =>
  ({ element: { collection: 'buses', id }, class: 'Bus', output, column, label: id, unit: '' });
const channels = [channel('a', 'Vm', 'Bus_1_Vm'), channel('a', 'Va', 'Bus_1_Va'), channel('b', 'Vm', 'Bus_2_Vm')];
const bus = { collection: 'buses', class: 'Bus' } as const;

/** Results that answer each read only when told to. */
function reader() {
  const asked: { columns: readonly (string | null)[]; at: number | null; answer(values: Float64Array): void }[] = [];
  const results = { valuesAt: (columns: readonly (string | null)[], at: number | null) =>
    new Promise<Float64Array>(answer => asked.push({ columns, at, answer })) } as unknown as RunResults;
  return { asked, results };
}

it('reads the class shown by element and output, one read at a time, at the newest time', async () => {
  const { asked, results } = reader();
  let time = 1;
  const values = new ValuesAt(results, () => time, () => {}, () => {});
  values.show(bus, channels);
  expect(asked.map(read => [read.columns, read.at])).toEqual([[['Bus_1_Vm', 'Bus_1_Va', 'Bus_2_Vm', null], 1]]);
  time = 2; values.moved(); time = 3; values.moved();
  expect(asked).toHaveLength(1);
  asked[0]!.answer(Float64Array.of(0.98, -4, 1.01, NaN));
  await vi.waitFor(() => expect(values.current?.at).toBe(1));
  expect([values.current!.value('a', 1), values.current!.value('b', 0), values.current!.value('b', 1)]).toEqual([-4, 1.01, undefined]);
  await vi.waitFor(() => expect(asked).toHaveLength(2));
  expect(asked[1]!.at).toBe(3);
  values.close();
});

it('reads nothing of a class the run does not record, and stops once a read fails', async () => {
  const { asked, results } = reader(), failed = vi.fn();
  const values = new ValuesAt(results, () => 0, () => {}, failed);
  values.show({ collection: 'devices', class: 'Branch' }, channels);
  expect(asked).toHaveLength(0);
  expect(values.current).toBeNull();
  const broken = { valuesAt: () => Promise.reject(new Error('gone')) } as unknown as RunResults;
  const failing = new ValuesAt(broken, () => 0, () => {}, failed);
  failing.show(bus, channels);
  await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
  failing.moved();
  await Promise.resolve();
  expect(failed).toHaveBeenCalledOnce();
});
