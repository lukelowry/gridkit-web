import { loadTestLatkit } from '../../test/latkit.js';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { Data } from 'latkit';
import { isTerminal, type ResultReader, type RowsQuery, type RunState } from '@gridkit/solver';
import { RunResults, type ResultsMessage, type ResultsReply } from './results.js';
import { batches, valuesAt, ResultHost, type Followed, type Plan, type ResultBatch } from './results.worker.js';
import { DerivedReader } from './derived-reader.js';

beforeAll(loadTestLatkit);
afterEach(() => vi.unstubAllGlobals());

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

/**
 * A run recording a row at each of `times`, each column's value there as `value` says: `rows` of them committed so far. Reads
 * answer as the solver does, and a read that waits holds until the run records past where it reads, or ends.
 */
function run(times: readonly number[], value: (row: number, column: string) => number, rows = times.length, state: RunState = 'completed') {
  const queries: RowsQuery[] = [], waiting: (() => void)[] = [];
  const reader: ResultReader = {
    async rows(query) {
      queries.push(query);
      const from = query.from ?? 0;
      if (query.wait && from >= rows && !isTerminal(state)) await new Promise<void>(resume => waiting.push(resume));
      const width = query.columns.length, capacity = Math.min(Math.floor(query.maxBytes / (8 * (1 + width))), query.count || Infinity);
      const first = query.at === undefined ? from : times.findLastIndex((time, row) => row < rows && time <= query.at!);
      const count = first < 0 ? 0 : Math.max(0, Math.min(capacity, rows - first));
      return { rows, state, range: rows ? [times[0]!, times[rows - 1]!] : null, samples: { first: Math.max(first, 0), columns: query.columns,
        times: Float64Array.from(times.slice(first, first + count)),
        values: Float64Array.from({ length: count * width }, (_, index) => value(first + Math.floor(index / width), query.columns[index % width]!)) } };
    },
    close() {},
  };
  return { reader, results: new DerivedReader(reader, { baseHz: 60, events: [] }), queries,
    record(next: number, now: RunState = state) { rows = next; state = now; waiting.splice(0).forEach(resume => resume()); } };
}
async function drain(read: AsyncGenerator<ResultBatch>) { const out: ResultBatch[] = []; for await (const batch of read) out.push(batch); return out; }
/** A table of `ids` as latkit draws it once it has applied `batches`. */
function drawn(table: string, ids: readonly string[], applied: readonly ResultBatch[]) {
  const data = new Data('recording').axis('Time', 's').replace(table, ids, {});
  for (const batch of applied) data.apply(batch.bytes);
  return data;
}
const signal = () => new AbortController().signal;
const hz = '@busFrequency:Bus_1_Va', deviation = '@frequencyDeviation:Bus_1_Va';

it.each([50, 60])('computes frequency on the %i Hz base across packets, gaps and wraps, holding it through event rows', async baseHz => {
  const times = [0, 0.05, 0.15, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6];
  const angle = [179, -179, -178, 90, 89, 88, NaN, 80, 80].map(deg => deg * Math.PI / 180);
  const { reader, queries } = run(times, (row, column) => column === 'Bus_1_Va' ? angle[row]! : 2);
  const results = new DerivedReader(reader, { baseHz, events: [0.28] });
  const columns = ['Bus_1_Va', hz, deviation];
  const keep50ms = Math.exp(-0.05 / 0.02), keep100ms = Math.exp(-0.1 / 0.02);
  const first = (1 - keep50ms) * 2 / (360 * 0.05);
  const second = first * keep100ms + (1 - keep100ms) / 36;
  const fourth = second * keep50ms - (1 - keep50ms) / 18;
  // From rest at the first row; held across equal times, an event, and the step after a missing angle, which alone has none.
  const expected = [0, first, second, second, fourth, fourth, NaN, fourth, fourth * keep100ms];
  for (const from of [0, 3, 6]) {
    const { samples } = await results.rows({ from, columns, count: 3, maxBytes: 96 }, signal());
    expect(samples.columns).toEqual(columns);
    for (let i = 0; i < samples.times.length; i++) {
      const rate = expected[from + i]!;
      expect(samples.values[3 * i]).toEqual(angle[from + i]);
      if (Number.isNaN(rate)) expect([...samples.values.slice(3 * i + 1, 3 * i + 3)]).toEqual([NaN, NaN]);
      else {
        expect(samples.values[3 * i + 1]).toBeCloseTo(baseHz + rate, 11);
        expect(samples.values[3 * i + 2]).toBeCloseTo(rate, 11);
      }
    }
  }
  expect(queries).toHaveLength(3);
  expect(queries.every(q => q.columns.join() === 'Bus_1_Va')).toBe(true);
  const seek = await results.rows({ at: 0.1, columns: [hz], count: 1, maxBytes: 16 }, signal());
  expect(seek.samples.values[0]).toBeCloseTo(baseHz + expected[1]!, 11);
  expect(queries.at(-1)).toMatchObject({ from: 0, count: 1, columns: ['Bus_1_Va'] });
});

it('applies a 20 ms first-order lag independently to each bus on irregular samples', async () => {
  const times = [0, 0.004, 0.02, 0.037, 0.06, 0.067, 0.08];
  // A +1 Hz deviation at bus 1 and a −2 Hz deviation at bus 2, both returning to zero at 60 ms.
  const { results } = run(times, (row, name) => 2 * Math.PI * Math.min(times[row]!, 0.06) * (name === 'Bus_1_Va' ? 1 : -2));
  const columns = ['@frequencyDeviation:Bus_2_Va', hz, deviation];
  for (const [from, count] of [[0, 3], [3, 2], [5, 2]] as const) {
    const { samples } = await results.rows({ from, columns, count, maxBytes: 96 }, signal());
    samples.times.forEach((time, i) => {
      const filtered = (1 - Math.exp(-Math.min(time, 0.06) / 0.02)) * Math.exp(-Math.max(0, time - 0.06) / 0.02);
      expect(samples.values[3 * i]).toBeCloseTo(-2 * filtered, 12);
      expect(samples.values[3 * i + 1]).toBeCloseTo(60 + filtered, 12);
      expect(samples.values[3 * i + 2]).toBeCloseTo(filtered, 12);
    });
  }
});

it('recovers the same frequency history on cold, backward and overlapping seeks', async () => {
  const times = Array.from({ length: 6500 }, (_, i) => i * 0.0005);
  const recording = () => run(times, row => Math.sin(times[row]! * 32));
  const columns = [hz, deviation], continuous = recording().results;
  const { samples: reference } = await continuous.rows({ columns, from: 0, count: times.length, maxBytes: 24 * times.length }, signal());
  const { results, queries } = recording();
  const seek = async (row: number) => {
    const { samples } = await results.rows({ columns, at: times[row]!, count: 1, maxBytes: 24 }, signal());
    expect(samples.values).toEqual(reference.values.slice(2 * row, 2 * row + 2));
  };
  await seek(6201);
  queries.length = 0;
  await Promise.all([seek(5274), seek(1037), seek(6099)]);
  expect(queries.filter(q => q.from !== undefined).every(q => q.from! > 0)).toBe(true);
  const { samples } = await results.rows({ columns, from: 1083, count: 30, maxBytes: 720 }, signal());
  expect(samples.values).toEqual(reference.values.slice(2 * 1083, 2 * 1113));
});

it('shares a frequency packet across views and aggregates derived values after angle wrapping', async () => {
  const { reader, queries } = run([0, 0.1], (row, name) => name === 'Bus_1_Va' ? 3.1 + (row ? -6.2 : 0) : row * -0.1);
  const results = new DerivedReader(reader, { baseHz: 60, events: [] });
  const query = { from: 0, columns: [hz, '@busFrequency:Bus_2_Va'], wait: true, maxBytes: 4096 };
  const [a, b] = await Promise.all([results.rows(query, signal()), results.rows({ ...query, columns: [...query.columns] }, signal())]);
  expect(a).toBe(b);
  expect(await results.rows(query, signal())).toBe(a);
  expect(queries).toHaveLength(1);
  const plan: Plan = { kind: 'band', groups: [query.columns], basis: 'value', reference: null, table: 'Group' };
  const data = drawn('Group', ['buses'], await drain(batches(results, following(plan), 4096, signal())));
  try {
    expect(data.get('Group', 'buses', 'mean', { at: 0 })).toBe(60);
    expect(data.get('Group', 'buses', 'mean', { at: 0.1 })).toBeCloseTo((a.samples.values[2]! + a.samples.values[3]!) / 2, 4);
    expect(queries).toHaveLength(1);
  } finally { data.destroy(); results.close(); }
});
const trace = (columns: readonly (string | null)[], measure: Pick<Plan, 'basis' | 'reference'> = { basis: 'value', reference: null }): Plan =>
  ({ kind: 'value', table: 'Trace', field: 'value', columns, ...measure });
/** `plan`, followed alone from the run's first row. */
const following = (plan: Plan): Followed[] => [{ name: 'plot', plan, from: 0 }];

it('holds frequency from rest across equal times and an event, measuring change from the first row', async () => {
  const times = [0, 0, 0.1, 0.2, 0.3], angles = [0, 0.7, 1.2, 1.21, 1.24];
  const live = run(times, (i, column) => column === 'Vm' ? i + 1 : angles[i]!, 1, 'running');
  const results = new DerivedReader(live.reader, { baseHz: 50, events: [0.1] });
  // The first row reads the filter at rest: the case's frequency, as soon as the run has it.
  expect([...await valuesAt(results, [hz, 'Vm', null], null, 32, signal())]).toEqual([50, 1, NaN]);
  live.record(times.length, 'completed');
  const retained = Math.exp(-0.1 / 0.02);
  const first = (1 - retained) * 0.1 / (2 * Math.PI);
  const last = retained * first + (1 - retained) * 0.3 / (2 * Math.PI);
  expect((await valuesAt(results, [hz], 0.1, 32, signal()))[0]).toBe(50);
  const change = drawn('Trace', ['bus'], await drain(batches(results, following(trace([hz], { basis: 'change', reference: null })), 32, signal())));
  try {
    expect([0, 0.1].map(at => change.get('Trace', 'bus', 'value', { at }))).toEqual([0, 0]);
    expect(change.get('Trace', 'bus', 'value', { at: 0.2 })).toBeCloseTo(first, 6);
    expect(change.get('Trace', 'bus', 'value', { at: 0.3 })).toBeCloseTo(last, 6);
  } finally { change.destroy(); results.close(); }
  const single = run([0], () => 0);
  expect((await valuesAt(single.results, [hz], null, 16, signal()))[0]).toBe(60);
});

/** A branch and its from bus, a row a tenth of a second, a scheduled event between the last two. */
const branch: Record<string, number[]> = {
  Branch_1_p1: [-1, -1.2, -1.1, -1], Branch_1_p2: [0.98, 1.17, 1.08, 0.99], Branch_1_q1: [0.1, 0.2, 0.15, 0.1],
  Bus_1_Va: [0.1, 0.12, 0.11, 0.1], Bus_1_Vm: [1, 0.99, 0.995, 1],
};
const loss = '@loss:Branch_1_p1,Branch_1_p2', rate = '@rate:Branch_1_p2';
const energy = '@dissipatingEnergy:Branch_1_p1,Branch_1_q1,Bus_1_Va,Bus_1_Vm';
/** Energy leaving the from bus into the branch over the step into `row`, per second. */
function energyAt(row: number) {
  const { Branch_1_p1: p, Branch_1_q1: q, Bus_1_Va: angle, Bus_1_Vm: voltage } = branch as Record<string, number[]>;
  const dp = (p![row]! + p![row - 1]!) / 2 - p![0]!, dq = (q![row]! + q![row - 1]!) / 2 - q![0]!;
  return -(dp * (angle![row]! - angle![row - 1]!) + dq * Math.log(voltage![row]! / voltage![row - 1]!)) / 0.1;
}

it('derives losses, rates and dissipating energy flow from several inputs each, from the first row, across packets and seeks', async () => {
  const { reader, queries } = run([0, 0.1, 0.2, 0.3], (row, column) => branch[column]![row]!);
  const results = new DerivedReader(reader, { baseHz: 60, events: [0.25] });
  const columns = [loss, rate, energy, 'Branch_1_p2'];
  // Rates and energy flow rest at zero at the first row, and hold the step before the event across it.
  const expected = [0, 1, 2, 3].map(row => {
    const step = [0, 1, 2, 2][row]!;
    return [-(branch.Branch_1_p1![row]! + branch.Branch_1_p2![row]!),
      step && (branch.Branch_1_p2![step]! - branch.Branch_1_p2![step - 1]!) / 0.1, step && energyAt(step), branch.Branch_1_p2![row]!];
  });
  const close = async (query: RowsQuery, from: number) => {
    const { samples } = await results.rows(query, signal()), width = query.columns.length;
    samples.values.forEach((value, index) =>
      expect(value).toBeCloseTo(expected[from + Math.floor(index / width)]![columns.indexOf(query.columns[index % width]!)]!, 12));
    expect(samples.times).toHaveLength(query.count!);
  };
  // From the third row first: the first row, then the rows before back to a measured step, read beside the inputs, each named once.
  await close({ from: 2, columns, count: 2, maxBytes: 4096 }, 2);
  expect(queries.map(({ columns: names, from, count }) => [names.length, from, count])).toEqual([[5, 2, 2], [5, 0, 1], [5, 0, 2]]);
  await close({ from: 0, columns, count: 2, maxBytes: 4096 }, 0);
  await close({ from: 2, columns: [...columns], count: 2, maxBytes: 4096 }, 2);
  await close({ at: 0.2, columns: [energy], count: 1, maxBytes: 16 }, 2);
  // A column's inputs may outnumber it: as many rows as asked, however few columns the budget holds.
  expect(queries.find(query => query.at === 0.2)).toMatchObject({ columns: Object.keys(branch).filter(name => name !== 'Branch_1_p2'), maxBytes: 40, count: 1 });
  results.close();
});

it('cancels one shared frequency request independently and never reuses a partial live packet as a complete one', async () => {
  const live = run([0, 1], row => row * 0.05, 0, 'running');
  const results = new DerivedReader(live.reader, { baseHz: 60, events: [] });
  const query = { columns: [hz], from: 0, count: 2, wait: true, maxBytes: 32 };
  const abort = new AbortController(), first = results.rows(query, abort.signal);
  const other = results.rows(query, signal());
  abort.abort();
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  live.record(1);
  expect((await other).samples.times).toHaveLength(1);
  expect(live.queries).toHaveLength(1);
  live.record(2, 'completed');
  expect((await results.rows(query, signal())).samples.times).toHaveLength(2);
  expect(live.queries).toHaveLength(2);
  results.close();
});

it('records a run from its first row to its last: once caught up, it gathers a quarter second a read until the run has ended', async () => {
  vi.useFakeTimers();
  const live = run([0, 1, 2], (row, column) => row * 10 + Number(column), 2, 'running');
  const read = batches(live.results, following(trace(['0', '1'])), 4096, signal()), applied: ResultBatch[] = [];
  applied.push((await read.next()).value!);
  const next = read.next();
  await vi.advanceTimersByTimeAsync(249);
  expect(live.queries).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(live.queries.map(({ from, wait, count }) => [from, wait, count])).toEqual([[0, true, undefined], [2, true, undefined]]);
  live.record(3, 'completed');
  applied.push((await next).value!);
  expect((await read.next()).done).toBe(true);
  vi.useRealTimers();
  expect(applied.map(({ names, next, through }) => [names, next, through])).toEqual([[['plot'], 2, 1], [['plot'], 3, 2]]);
  const data = drawn('Trace', ['0', '1'], applied);
  try {
    expect(data.describe().span).toEqual([0, 2]);
    expect([0, 1, 2].map(at => data.get('Trace', '1', 'value', { at }))).toEqual([1, 11, 21]);
  } finally { data.destroy(); }
});

it('writes each column to its own row in any order, and nothing where a row records none', async () => {
  const { results } = run([0, 1], (row, column) => ({ a: 1, b: 2 })[column]! + row);
  const data = drawn('Trace', ['x', 'y', 'z'], await drain(batches(results, following(trace([null, 'b', 'a'])), 4096, signal())));
  try {
    expect(['x', 'y', 'z'].map(id => data.get('Trace', id, 'value', { at: 1 }))).toEqual([null, 3, 2]);
  } finally { data.destroy(); }
});

it('draws every derived output from the first time of a run on, holding each through a step it cannot measure', async () => {
  // Scrubbed to the run's first time, or onto an event, a mapping of any of them still has a value to draw.
  const { reader } = run([0, 0.1, 0.2, 0.3], (row, column) => branch[column]![row]!);
  const results = new DerivedReader(reader, { baseHz: 60, events: [0.25] });
  const columns = [hz, deviation, rate, energy], ids = ['f', 'd', 'r', 'e'];
  const data = drawn('Trace', ids, await drain(batches(results, following(trace(columns)), 4096, signal())));
  try {
    expect(ids.map(id => data.get('Trace', id, 'value', { at: 0 }))).toEqual([60, 0, 0, 0]);
    for (const at of [0.1, 0.2, 0.3]) expect(ids.map(id => data.get('Trace', id, 'value', { at })).includes(null)).toBe(false);
    expect(data.get('Trace', 'r', 'value', { at: 0.3 })).toBe(data.get('Trace', 'r', 'value', { at: 0.2 }));
  } finally { data.destroy(); }
  expect([...await valuesAt(results, columns, 0, 4096, signal())]).toEqual([60, 0, 0, 0]);
  results.close();
});

it('reads the fields it follows together, catching up one that joins late before reading them all as one batch', async () => {
  const { results, queries } = run([0, 1, 2, 3], (row, column) => row * 10 + Number(column));
  const value = (field: string, columns: string[]): Plan => ({ kind: 'value', table: 'Bus', field, columns, basis: 'value', reference: null });
  const followed: Followed[] = [
    { name: 'Bus:Vm', plan: value('Vm', ['0', '1']), from: 2 },
    { name: 'Bus:Va', plan: value('Va', ['1', '2']), from: 0 },
    { name: 'Group', plan: { kind: 'band', table: 'Group', groups: [['0', '2']], basis: 'value', reference: null }, from: 2 },
  ];
  const applied = await drain(batches(results, followed, 4096, signal()));
  expect(applied.map(({ names, next, through }) => [names, next, through])).toEqual([[['Bus:Va'], 2, 1], [['Bus:Vm', 'Bus:Va', 'Group'], 4, 3]]);
  // Each column once a read: the late field's alone up to where the others are, then every field's.
  expect(queries.map(({ columns, from, count }) => [columns, from, count])).toEqual([[['1', '2'], 0, 2], [['0', '1', '2'], 2, undefined]]);
  const data = new Data('recording').axis('Time', 's').replace('Bus', ['a', 'b'], {}).replace('Group', ['g'], {});
  try {
    for (const { bytes } of applied) data.apply(bytes);
    expect([0, 3].map(at => data.get('Bus', 'b', 'Va', { at }))).toEqual([2, 32]);
    expect(data.get('Bus', 'a', 'Vm', { at: 3 })).toBe(30);
    expect(['least', 'greatest', 'mean'].map(field => data.get('Group', 'g', field, { at: 2 }))).toEqual([20, 22, 21]);
  } finally { data.destroy(); }
});

it('reads a run too wide for one packet a shard at a time, each the same rows, with equal-time event rows kept', async () => {
  const columns = Array.from({ length: 20 }, (_, index) => String(index));
  const { results, queries } = run([0, 1, 1], (row, column) => row * 100 + Number(column));
  const applied = await drain(batches(results, following(trace(columns)), 64, signal()));
  expect(queries.every(query => query.columns.length <= 7 && 8 * (1 + query.columns.length) * (query.count ?? 1) <= 64)).toBe(true);
  expect(queries.filter(query => query.wait).map(query => query.from)).toEqual([0, 1, 2]);
  const data = drawn('Trace', columns, applied);
  try {
    expect(data.get('Trace', '19', 'value', { at: 1 })).toBe(219);
    expect(data.get('Trace', '19', 'value', { at: 0 })).toBe(19);
  } finally { data.destroy(); }
});

it('measures a trace from its reference in full precision, reading the reference once', async () => {
  const pressure = 4885576.181472959, offsets = [-5, 0.25];
  const read = (plan: Plan) => {
    const recorded = run([0, 1, 2], (row, column) => row ? pressure + offsets[row - 1]! : pressure + Number(column));
    return { recorded, done: drain(batches(recorded.results, following(plan), 4096, signal())) };
  };
  // Float32 keeps only whole pascals here: as recorded, the quarter pascal is gone.
  const value = read(trace(['0'])), change = read(trace(['0'], { basis: 'change', reference: 0.5 }));
  for (const [{ done }, expected] of [[value, offsets.map(offset => Math.fround(pressure + offset))], [change, offsets]] as const) {
    const data = drawn('Trace', ['0'], await done);
    try { expect([1, 2].map(at => data.get('Trace', '0', 'value', { at }))).toEqual(expected); } finally { data.destroy(); }
  }
  expect(change.recorded.queries.filter(query => query.at !== undefined)).toEqual([expect.objectContaining({ columns: ['0'], at: 0.5, count: 1 })]);
});

it('records a rate as the column the reader derives of each, reading no reference', async () => {
  const { reader, queries } = run([0, 0.5, 1], (row, column) => row * Number(column));
  const results = new DerivedReader(reader, { baseHz: 60, events: [] });
  const data = drawn('Trace', ['a'], await drain(batches(results, following(trace(['2'], { basis: 'rate', reference: 0.5 })), 4096, signal())));
  try {
    expect([0, 0.5, 1].map(at => data.get('Trace', 'a', 'value', { at }))).toEqual([0, 4, 4]);
    expect(queries.map(query => [query.columns, query.at])).toEqual([[['2'], undefined]]);
  } finally { data.destroy(); results.close(); }
});

it('takes each column\'s percent of its own reference, a negative one too, and reads none of a zero one', async () => {
  const references: Record<string, number> = { v: -2, w: 100, z: 0 }, values: Record<string, number> = { v: -3, w: 120, z: 1 };
  const { results } = run([0, 1], (row, column) => (row ? values : references)[column]!);
  const plan = trace(['v', 'w', 'z'], { basis: 'percent', reference: 0 });
  const data = drawn('Trace', ['v', 'w', 'z'], await drain(batches(results, following(plan), 4096, signal())));
  try {
    expect(['v', 'w', 'z'].map(id => data.get('Trace', id, 'value', { at: 1 }))).toEqual([-50, 20, null]);
  } finally { data.destroy(); }
});

it('measures from the run\'s first row without a reference, waiting for it', async () => {
  const live = run([3, 4], (row, column) => row + Number(column), 0, 'running');
  const read = batches(live.results, following(trace(['1'], { basis: 'change', reference: null })), 4096, signal());
  const first = read.next();
  await flush();
  expect(live.queries).toEqual([expect.objectContaining({ from: 0, wait: true, count: 1 })]);
  live.record(2, 'completed');
  const data = drawn('Trace', ['1'], [(await first).value!]);
  try { expect([3, 4].map(at => data.get('Trace', '1', 'value', { at }))).toEqual([0, 1]); } finally { data.destroy(); }
});

it('folds each group\'s series into its least, greatest and mean, frame by frame, leaving out what is missing', async () => {
  // Each series deviates from its value at the first row, far from zero.
  const baseline = 98_000_000;
  const { results } = run([0, 1, 2, 3], (row, column) => baseline + (row && { a: row % 2 ? 0.25 : 0.75, d: row % 2 ? 0.75 : 0.25, b: row === 3 ? NaN : -1, c: NaN }[column]!));
  const plan: Plan = { kind: 'band', table: 'Group', groups: [['d', 'a'], ['b', 'c']], basis: 'change', reference: 0 };
  // Two columns a read: each group's series fold across shards.
  const data = drawn('Group', ['west', 'east'], await drain(batches(results, following(plan), 24, signal())));
  try {
    expect(['least', 'greatest', 'mean'].map(field => data.get('Group', 'west', field, { at: 1 }))).toEqual([0.25, 0.75, 0.5]);
    expect(['least', 'greatest', 'mean'].map(field => data.get('Group', 'east', field, { at: 1 }))).toEqual([-1, -1, -1]);
    expect(['least', 'greatest', 'mean'].map(field => data.get('Group', 'west', field, { at: 2 }))).toEqual([0.25, 0.75, 0.5]);
    expect(data.get('Group', 'east', 'mean', { at: 3 })).toBeNull();
  } finally { data.destroy(); }
});

it('serves a run\'s feeds side by side, stops each alone, reads values at a time, and lets the run\'s port go', async () => {
  const signals: AbortSignal[] = [], close = vi.fn(), held = run([0, 1], (row, column) => row + Number(column));
  const reader: ResultReader = { close, rows: async (query, signal) => {
    if (!query.wait) return held.reader.rows(query);
    signals.push(signal!);
    return new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason)));
  } };
  const host = new ResultHost(() => reader), { port1 } = new MessageChannel();
  await host.handle({ kind: 'open', port: port1, packetBytes: 4096, derived: { baseHz: 60, events: [] } });
  await host.handle({ kind: 'follow', feed: 0, followed: following(trace(['0'])) });
  await host.handle({ kind: 'follow', feed: 1, followed: following(trace(['0'])) });
  const first = host.handle({ kind: 'next', feed: 0 }), rejected = expect(first).rejects.toMatchObject({ name: 'AbortError' });
  void host.handle({ kind: 'next', feed: 1 }).catch(() => {});
  await flush();
  await host.handle({ kind: 'stop', feed: 0 });
  await rejected;
  expect(signals.map(signal => signal.aborted)).toEqual([true, false]);
  await expect(host.handle({ kind: 'next', feed: 0 })).rejects.toThrow('No result feed');
  expect([...await host.handle({ kind: 'values', columns: ['2', null], at: 1 }) as Float64Array]).toEqual([3, NaN]);
  host.close();
  expect(signals[1]!.aborted).toBe(true);
  expect(close).toHaveBeenCalledOnce();
});

class WorkerStub {
  static instance: WorkerStub;
  messages: ResultsMessage[] = [];
  onmessage?: (event: { data: ResultsReply }) => void;
  onerror?: (event: ErrorEvent) => void;
  onmessageerror?: () => void;
  terminated = false;
  constructor() { WorkerStub.instance = this; }
  postMessage(message: ResultsMessage) { this.messages.push(message); }
  terminate() { this.terminated = true; }
  /** Answers the last `kind` asked, of `feed` where given. */
  reply(kind: ResultsMessage['kind'], value: unknown = null, feed?: number) {
    const message = this.messages.filter(message => message.kind === kind && (feed === undefined || ('feed' in message && message.feed === feed))).at(-1)!;
    this.onmessage?.({ data: { id: (message as { id: number }).id, value } });
  }
}
const followed = following(trace(['v']));
function facade() {
  vi.stubGlobal('Worker', WorkerStub);
  const { port1 } = new MessageChannel();
  return { results: new RunResults(Promise.resolve(port1), 4096, { baseHz: 60, events: [] }), stub: WorkerStub.instance, port: port1 };
}
const kinds = (stub: WorkerStub) => stub.messages.map(message => message.kind);
/** A worker script that could not load, as the browser reports one: an error with no message. */
const unloaded = (stub: WorkerStub) => stub.onerror?.({ message: '', preventDefault() {} } as ErrorEvent);
const applied = async () => {};

it('reports a failed result-worker load and lets another run use a fresh worker', async () => {
  const first = facade();
  unloaded(first.stub);
  await expect(first.results.follow(followed, signal(), applied)).rejects.toThrow("This run's results could not be read.");
  expect(first.stub.terminated).toBe(true);
  const second = facade();
  expect(second.stub).not.toBe(first.stub);
  unloaded(second.stub);
  await expect(second.results.valuesAt(['v'], null, signal())).rejects.toThrow("This run's results could not be read.");
  first.port.close(); second.port.close();
});

it('opens the run\'s port once, asks for a batch only once the last is applied, and stops each feed', async () => {
  const { results, stub, port } = facade();
  let release!: () => void;
  const apply = vi.fn(() => new Promise<void>(resolve => { release = resolve; }));
  const reading = results.follow(followed, signal(), apply);
  await flush();
  expect(stub.messages[0]).toMatchObject({ kind: 'open', port, packetBytes: 4096 });
  stub.reply('open'); await flush();
  expect(stub.messages[1]).toMatchObject({ kind: 'follow', feed: 0, followed });
  stub.reply('follow'); await flush();
  const batch: ResultBatch = { bytes: new Uint8Array(1), names: ['plot'], next: 1, through: 0 };
  stub.reply('next', batch); await flush();
  expect(apply).toHaveBeenCalledExactlyOnceWith(batch);
  expect(kinds(stub)).toEqual(['open', 'follow', 'next']);
  release(); await flush();
  expect(kinds(stub)).toEqual(['open', 'follow', 'next', 'next']);
  stub.reply('next', null);
  await reading;
  expect(stub.messages.at(-1)).toMatchObject({ kind: 'stop', feed: 0 });
  const values = results.valuesAt(['v', null], 2, signal());
  await flush();
  expect(stub.messages.at(-1)).toMatchObject({ kind: 'values', columns: ['v', null], at: 2 });
  stub.reply('values', Float64Array.of(1, NaN));
  expect([...await values]).toEqual([1, NaN]);
  results.close();
  expect(stub.messages.at(-1)).toEqual({ kind: 'close' });
});

it('follows feeds side by side: a late batch of an aborted one is ignored, and stopping it leaves the other going', async () => {
  const { results, stub } = facade(), abort = new AbortController(), apply = vi.fn(applied), other = vi.fn(applied);
  const first = results.follow(followed, abort.signal, apply);
  const rejected = expect(first).rejects.toMatchObject({ name: 'AbortError' });
  await flush(); stub.reply('open'); await flush(); stub.reply('follow', null, 0); await flush();
  const second = results.follow(followed, signal(), other);
  await flush(); stub.reply('follow', null, 1); await flush();
  abort.abort(); await rejected; await flush();
  expect(stub.messages.filter(message => message.kind === 'stop')).toEqual([expect.objectContaining({ feed: 0 })]);
  stub.reply('next', { bytes: new Uint8Array(1), names: ['plot'], next: 1, through: 0 }, 0); await flush();
  expect(apply).not.toHaveBeenCalled();
  stub.reply('next', { bytes: new Uint8Array(1), names: ['plot'], next: 1, through: 0 }, 1); await flush();
  expect(other).toHaveBeenCalledOnce();
  void second.catch(() => {});
  results.close();
});

it('rejects what is pending on a worker fault, and everything after', async () => {
  const { results, stub } = facade();
  const pending = results.follow(followed, signal(), applied);
  const rejected = expect(pending).rejects.toThrow('Cannot decode');
  await flush(); stub.onmessageerror!(); await rejected;
  expect(stub.terminated).toBe(true);
  await expect(results.follow(followed, signal(), applied)).rejects.toThrow('Cannot decode');
});
