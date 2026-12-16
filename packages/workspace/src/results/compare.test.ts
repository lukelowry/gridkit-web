import { Data } from 'latkit';
import type { ResultReader } from 'solver';
import { beforeAll, expect, it } from 'vitest';
import { loadTestLatkit } from '../../test/latkit.js';
import { compare, type ComparisonPlan, type Statistics } from './compare.js';

beforeAll(loadTestLatkit);

function reader(times: number[], values: number[], live = false): ResultReader {
  return { close() {}, async rows({ from = 0, columns, maxBytes, count }) {
    const stride = values.length / times.length;
    const last = from + Math.min(count ?? Infinity, Math.floor(maxBytes / (8 * (1 + columns.length))));
    if (live && from === times.length) throw new Error('Waited before publishing rows.');
    return { rows: times.length, state: live ? 'running' : 'completed', range: [times[0]!, times.at(-1)!],
      samples: { first: from, columns, times: Float64Array.from(times.slice(from, last)),
        values: Float64Array.from(times.slice(from, last).flatMap((_, i) => columns.map(c => values[(from + i) * stride + Number(c)]!))) } };
  } };
}
const plan: ComparisonPlan = {
  candidate: ['0'], reference: ['0'], events: [], angle: false, anchor: null, measure: 'signed',
  tables: [{ name: 'Bus', width: 1 }], grouped: false, tolerance: { absolute: 0, relative: 0 },
};
async function collect(a: ResultReader, b: ResultReader, options: Partial<ComparisonPlan> = {}, budget = 512) {
  const data = new Data('comparison').axis('Time', 's').replace('Bus', ['a'], {});
  let stats: Statistics | undefined;
  try {
    for await (const batch of compare(a, b, { ...plan, ...options }, budget, new AbortController().signal)) {
      if (batch.bytes) data.apply(batch.bytes);
      stats = batch.stats;
    }
    return { stats, read: (at: number, field = 'error') => data.get('Bus', 'a', field, { at }), close: () => data.destroy() };
  } catch (cause) { data.destroy(); throw cause; }
}

it('validates without writing a plot recording', async () => {
  const batches = compare(reader([0, 1], [4, 5]), reader([0, 1], [3, 4]), { ...plan, measure: null }, 512, new AbortController().signal);
  const first = await batches.next();
  expect(first.value).toMatchObject({ bytes: null, stats: { maximum: 1, bias: 1, rmse: 1, samples: 2, violations: 2 } });
  expect((await batches.next()).done).toBe(true);
});

it('merges both grids only over their overlap and integrates the linear error independently of sample density', async () => {
  const result = await collect(reader([0, 1, 3, 4], [0, 2, 6, 8]), reader([1, 1.5, 2, 3], [1, 1.5, 2, 3]), {}, 16);
  try {
    expect(result.stats).toMatchObject({ maximum: 3, at: 3, samples: 4, seconds: 2, bias: 2, first: 1, through: 3 });
    expect(result.stats!.rmse).toBeCloseTo(Math.sqrt(13 / 3), 12);
    expect(result.read(1.5)).toBe(1.5);
  } finally { result.close(); }
});

it('subtracts before rounding and counts absolute plus relative tolerance against the reference', async () => {
  const result = await collect(reader([0, 1], [1 + 1e-10, 2.25]), reader([0, 1], [1, 2]),
    { tolerance: { absolute: 0.01, relative: 0.1 } });
  try {
    expect(result.stats!.violations).toBe(1);
    expect(result.read(0)).toBeCloseTo(1e-10, 14);
  } finally { result.close(); }
});

it('leaves percent undefined at zero without dropping the absolute error from validation', async () => {
  const result = await collect(reader([0, 1], [1, -3]), reader([0, 1], [0, -2]), { measure: 'relative' });
  try {
    expect(result.stats).toMatchObject({ samples: 2, violations: 2, maximum: 1 });
    expect(result.read(0)).toBeNull();
    expect(result.read(1)).toBe(50);
  } finally { result.close(); }
});

it('never spans an event, duplicate time or missing value even across packet boundaries', async () => {
  const result = await collect(reader([0, 1, 2, 2, 3, 4, 5, 6], [1, 1, 3, 5, NaN, 0, 0, 0]),
    reader([0, 0.5, 1, 2, 3, 4, 5, 6], [1, 1, 1, 5, 1, 1, 1, 1]), { events: [0.75] }, 16);
  try {
    expect(result.stats).toMatchObject({ seconds: 2, missing: 3, bias: -1 });
    for (const time of [0.5, 0.75, 2, 3]) expect(result.read(time)).toBeNull();
  } finally { result.close(); }
});

it('matches columns before taking a range, wraps angles and applies the same bus origin on both sides', async () => {
  const result = await collect(reader([0, 1], [1, 1.2, 1, 1.2]), reader([0, 1], [2 + 2 * Math.PI, 2, 2 + 2 * Math.PI, 2]),
    { candidate: ['0', '1'], reference: ['1', '0'], tables: [{ name: 'Bus', width: 2 }], grouped: true, anchor: 0, angle: true }, 16);
  try {
    expect(result.stats!.worst).toBe(1);
    expect(result.read(1, 'mean')).toBeCloseTo(0.1);
    expect(result.read(1, 'greatest')).toBeCloseTo(0.2);
    expect(result.read(1, 'least')).toBe(0);
  } finally { result.close(); }
});

it('publishes settled rows while both solvers are live and rejects unordered timestamps', async () => {
  const a = reader([0, 1, 2], [1, 2, 3], true);
  const batches = compare(a, a, plan, 512, new AbortController().signal);
  expect((await batches.next()).value?.stats).toMatchObject({ samples: 2, through: 1, maximum: 0 });
  await batches.return(undefined);
  await expect(collect(reader([0, 2, 1], [1, 1, 1]), reader([0, 2], [1, 1]))).rejects.toThrow('Invalid solver time');
});
