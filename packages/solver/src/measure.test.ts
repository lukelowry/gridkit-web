import { expect, it } from 'vitest';
import { runOf, signal } from '../test/run.js';
import { extentOf, valuesAt } from './measure.js';

it('measures ranges in packets, respecting reference, magnitude, duplicate times and gaps', async () => {
  const { run, columns } = await runOf({ others: ['a', 'b'] }, [0, 1, 1, 2], (row, column) => column === 'a' ? [1, 12, -2, NaN][row]! : 3 + row, { packetBytes: 24 });
  const query = { columns: columns('a', 'b'), window: { from: 0, count: 4 }, reference: { row: 0 }, basis: 'value', magnitude: false } as const;
  const of = (change: object) => extentOf(run, { ...query, ...change }, signal());
  expect(await of({})).toEqual([-2, 12]);
  expect(await of({ window: { at: 1 } })).toEqual([-2, 5]);
  expect(await of({ basis: 'change', magnitude: true, window: { from: 2, count: 2 } })).toEqual([2, 3]);
  expect(await of({ columns: columns('a'), window: { at: 2 } })).toBeNull();
});

it('takes each percent of its own reference, a negative one too, and none of a zero one', async () => {
  const references: Record<string, number> = { v: -2, w: 100, z: 0 }, values: Record<string, number> = { v: -3, w: 120, z: 1 };
  const { run, columns } = await runOf({ others: ['v', 'w', 'z'] }, [0, 1], (row, column) => (row ? values : references)[column]!);
  const percent = (id: string) => extentOf(run, { columns: columns(id), basis: 'percent', reference: { at: 0 }, magnitude: false, window: { at: 1 } }, signal());
  expect(await Promise.all(['v', 'w', 'z'].map(percent))).toEqual([[-50, -50], [20, 20], null]);
});

it('reads a time at once, waits for a row the run has yet to record, and stops when nobody asks', async () => {
  const live = await runOf({ others: ['a'] }, [3, 4, 5], row => row * 10, { rows: 0 }), columns = live.columns('a'), leaving = new AbortController();
  expect([...await valuesAt(live.run, columns, { at: 9 }, signal())]).toEqual([NaN]);
  const second = valuesAt(live.run, columns, { row: 1 }, signal()), left = valuesAt(live.run, columns, { row: 2 }, leaving.signal);
  leaving.abort(new Error('Left.'));
  await expect(left).rejects.toThrow('Left.');
  live.record(1);
  live.record(2);
  expect([...await second, ...await valuesAt(live.run, columns, { at: 9 }, signal())]).toEqual([10, 10]);
});
