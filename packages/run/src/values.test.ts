import { recordedValue } from 'case';
import { emptyCase, testDocument } from 'formats/test/inputs.ts';
import { testModels } from 'formats/test/models.ts';
import type { Run, RowOf } from 'solver';
import { expect, it, vi } from 'vitest';
import { quantitiesOf } from './quantities.js';
import { ValuesAt } from './values.svelte.js';

// Two buses: a records its voltage's real and imaginary parts, columns 1 and 0, and b its real part, column 2.
const document = testDocument({ ...emptyCase(), buses: [1, 2].map(number => ({ class: 'Bus', number, name: '', params: {} })) }, testModels);
const [a, b] = document.ids('buses') as [string, string];
const quantities = quantitiesOf(document, [{ class: 'Bus', variables: ['Vi'], ids: ['1'] }, { class: 'Bus', variables: ['Vr'], ids: ['1', '2'] }]);
const bus = { collection: 'buses', class: 'Bus' } as const;

/** Values of a run that answers each read only when told to. */
function opened(time: () => number, target: typeof bus | { collection: 'devices'; class: string } = bus, ids: readonly string[] | null = null) {
  const asked: { columns: number[]; row: RowOf; answer(values: Float64Array): void; reject(cause: Error): void }[] = [], failed = vi.fn();
  const run = { values: (columns: Int32Array, row: RowOf) =>
    new Promise<Float64Array>((answer, reject) => asked.push({ columns: [...columns], row, answer, reject })) } satisfies Pick<Run, 'values'>;
  const values = new ValuesAt(time), open = (recorded = quantities) => values.open({ run, quantities: recorded, range: () => null, failed });
  values.show(target, ids);
  open();
  return { values, asked, failed, open };
}

it('reads the class shown by element and output, one read at a time, at the newest time', async () => {
  let time = 1;
  const { values, asked } = opened(() => time);
  expect(asked.map(read => [read.columns, read.row])).toEqual([[[0, 1, -1, 2], { at: 1 }]]);
  time = 2; values.moved(); time = 3; values.moved();
  expect(asked).toHaveLength(1);
  asked[0]!.answer(Float64Array.of(-4, 0.98, NaN, 1.01));
  await vi.waitFor(() => expect(values.current?.at).toBe(1));
  expect([recordedValue(values.current!, a, 0), recordedValue(values.current!, b, 1), recordedValue(values.current!, b, 0)]).toEqual([-4, 1.01, undefined]);
  await vi.waitFor(() => expect(asked).toHaveLength(2));
  expect(asked[1]!.row).toEqual({ at: 3 });
  values.close();
});

it('reads nothing of a class the run does not record, and stops once a read fails', async () => {
  const { asked, values } = opened(() => 0, { collection: 'devices', class: 'Branch' });
  expect(asked).toHaveLength(0);
  expect(values.current).toBeNull();
  const failing = opened(() => 0);
  failing.asked[0]!.reject(new Error('gone'));
  await vi.waitFor(() => expect(failing.failed).toHaveBeenCalledOnce());
  failing.values.moved();
  await Promise.resolve();
  expect(failing.asked).toHaveLength(1);
});

it('goes on with what is recorded now when a read of what was before it fails, and ignores one that fails once closed', async () => {
  const { values, asked, failed, open } = opened(() => 1);
  open([quantities[0]!]);
  asked[0]!.reject(new Error('Replaced'));
  await vi.waitFor(() => expect(asked).toHaveLength(2));
  expect(asked[1]!.columns).toEqual([0, -1]);
  asked[1]!.answer(Float64Array.of(0.25, NaN));
  await vi.waitFor(() => expect(values.current && recordedValue(values.current, a, 0)).toBe(0.25));
  values.moved();
  await vi.waitFor(() => expect(asked).toHaveLength(3));
  values.close();
  asked[2]!.reject(new Error('Closed'));
  await Promise.resolve();
  expect(failed).not.toHaveBeenCalled();
});

it('reads just the rows on screen, and all of them for a full-class sort', async () => {
  const { values, asked } = opened(() => 1, bus, [b, 'unrecorded']);
  expect(asked[0]?.columns).toEqual([-1, 2]);
  asked[0]!.answer(Float64Array.of(NaN, 1.01));
  await vi.waitFor(() => expect(values.current?.rows.size).toBe(1));
  expect(recordedValue(values.current!, a, 0)).toBeUndefined();
  values.show(bus, null);
  await vi.waitFor(() => expect(asked[1]?.columns).toEqual([0, 1, -1, 2]));
  asked[1]!.answer(new Float64Array(4));
  // Rows the run records nothing of ask nothing of it.
  values.show(bus, ['unrecorded']);
  await vi.waitFor(() => expect(values.current?.rows.size).toBe(0));
  expect(asked).toHaveLength(2);
  values.close();
});

it('shows what was read of rows scrolled past meanwhile, and reads the next at once', async () => {
  vi.useFakeTimers();
  try {
    const { values, asked } = opened(() => 1, bus, [a]);
    values.show(bus, [b]);
    expect(asked).toHaveLength(1);
    asked[0]!.answer(Float64Array.of(0.5, 0.98));
    await vi.advanceTimersByTimeAsync(0);
    expect(recordedValue(values.current!, a, 1)).toBe(0.98);
    // Only time waits between two reads.
    await vi.advanceTimersByTimeAsync(250);
    expect(asked.map(({ columns }) => columns)).toEqual([[0, 1], [-1, 2]]);
    asked[1]!.answer(Float64Array.of(NaN, 1.01));
    await vi.advanceTimersByTimeAsync(0);
    values.moved();
    expect(asked).toHaveLength(2);
    values.show(bus, [a, b]);
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toHaveLength(3);
    // With nothing on screen it rests, and keeps what it read.
    values.show(null, null);
    asked[2]!.answer(new Float64Array(4));
    await vi.advanceTimersByTimeAsync(500);
    values.moved();
    expect([asked.length, values.current?.whole]).toEqual([3, false]);
    values.close();
  } finally { vi.useRealTimers(); }
});
