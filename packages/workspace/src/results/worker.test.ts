import { loadTestLatkit } from '../../test/latkit.js';
import { memoryRowFile as memory } from '../../test/row-file.js';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { Data } from 'latkit';
import { isTerminal, type ResultReader, type RowsQuery, type RunState } from 'solver';
import { RunResults } from './client.js';
import { batches, valueReader, ResultHost } from './worker.js';
import { type Followed, type Plan, type ResultBatch, type ResultsCommand } from './protocol.js';
import { DerivedReader } from './derived-reader.js';
import type { DerivedContext } from '../domain/derived.js';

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
      if (!query.columns.length) throw new Error('Missing recording columns.');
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
  return { reader, results: derived(reader), queries,
    record(next: number, now: RunState = state) { rows = next; state = now; waiting.splice(0).forEach(resume => resume()); } };
}
/** `reader`, deriving frequencies of `context` into `file`. */
const derived = (reader: ResultReader, context: DerivedContext = { baseHz: 60, events: [] }, file = memory(), angles = ['Bus_1_Va']) =>
  new DerivedReader(reader, { ...context, angles }, async () => file);
const frequencyRow = (reader: DerivedReader, from: number, angle = 'Bus_1_Va') =>
  reader.rows({ columns: ['@busFrequency:' + angle], from, count: 1, wait: true, maxBytes: 16 }, signal());
async function drain(read: AsyncGenerator<ResultBatch>) { const out: ResultBatch[] = []; for await (const batch of read) out.push(batch); return out; }
/** A table of `ids` as latkit draws it once it has applied `batches`. */
function drawn(table: string, ids: readonly string[], applied: readonly ResultBatch[]) {
  const data = new Data('recording').axis('Time', 's').replace(table, ids, {});
  for (const batch of applied) data.apply(batch.bytes);
  return data;
}
const signal = () => new AbortController().signal;
const hz = '@busFrequency:Bus_1_Va', deviation = '@frequencyDeviation:Bus_1_Va';
/** A band's fields, each under its own name. */
const fields = { least: 'least', greatest: 'greatest', mean: 'mean' } as const;

it.each([50, 60])('derives frequency on the %i Hz base in one pass across gaps and wraps, holding it through event rows', async baseHz => {
  const times = [0, 0.05, 0.15, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6];
  const angle = [179, -179, -178, 90, 89, 88, NaN, 80, 80].map(deg => deg * Math.PI / 180);
  const { reader, queries } = run(times, (row, column) => column === 'Bus_1_Va' ? angle[row]! : 2);
  const results = derived(reader, { baseHz, events: [0.28] });
  const columns = ['Bus_1_Va', hz, deviation];
  expect(queries).toHaveLength(0);
  await frequencyRow(results, 0);
  expect(queries.map(query => [query.columns, query.from])).toEqual([[['Bus_1_Va'], 0]]);
  const keep50ms = Math.exp(-0.05 / 0.02), keep100ms = Math.exp(-0.1 / 0.02);
  const first = (1 - keep50ms) * 2 / (360 * 0.05);
  const second = first * keep100ms + (1 - keep100ms) / 36;
  const fourth = second * keep50ms - (1 - keep50ms) / 18;
  // From rest at the first row; held across equal times, an event, and the step after a missing angle, which alone has none.
  const expected = [0, first, second, second, fourth, fourth, NaN, fourth, fourth * keep100ms];
  for (const from of [0, 3, 6]) {
    const { samples } = await results.rows({ from, columns, count: 3, maxBytes: 96 }, signal());
    expect(samples.columns).toEqual(columns);
    expect(samples.first).toBe(from);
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
  // The run reads only what it records; a read of derived columns alone reads the file.
  expect(queries).toHaveLength(4);
  expect(queries.every(q => q.columns.join() === 'Bus_1_Va')).toBe(true);
  const seek = await results.rows({ at: 0.1, columns: [hz], count: 1, maxBytes: 16 }, signal());
  expect(seek.samples.times[0]).toBe(0.05);
  expect(seek.samples.values[0]).toBeCloseTo(baseHz + expected[1]!, 11);
  expect(queries).toHaveLength(4);
});

it('applies a 20 ms first-order lag independently to each bus on irregular samples', async () => {
  const times = [0, 0.004, 0.02, 0.037, 0.06, 0.067, 0.08];
  // A +1 Hz deviation at bus 1 and a −2 Hz deviation at bus 2, both returning to zero at 60 ms.
  const { reader } = run(times, (row, name) => 2 * Math.PI * Math.min(times[row]!, 0.06) * (name === 'Bus_1_Va' ? 1 : -2));
  const results = derived(reader, undefined, undefined, ['Bus_1_Va', 'Bus_2_Va']);
  const columns = ['@frequencyDeviation:Bus_2_Va', hz, deviation];
  for (const [from, count] of [[0, 3], [3, 2], [5, 2]] as const) {
    const { samples } = await results.rows({ from, columns, count, maxBytes: 96 }, signal());
    expect(samples.times).toHaveLength(count);
    samples.times.forEach((time, i) => {
      const filtered = (1 - Math.exp(-Math.min(time, 0.06) / 0.02)) * Math.exp(-Math.max(0, time - 0.06) / 0.02);
      expect(samples.values[3 * i]).toBeCloseTo(-2 * filtered, 12);
      expect(samples.values[3 * i + 1]).toBeCloseTo(60 + filtered, 12);
      expect(samples.values[3 * i + 2]).toBeCloseTo(filtered, 12);
    });
  }
});

it('derives a run in as many reads as it gives, the same as in one, and seeks the file to the row at or before a time', async () => {
  const times = Array.from({ length: 6500 }, (_, i) => i * 0.0005);
  const whole = run(times, row => Math.sin(times[row]! * 32)), paged = run(times, row => Math.sin(times[row]! * 32));
  const short: ResultReader = { rows: (query, signal) => paged.reader.rows({ ...query, count: 400 }, signal), close() {} };
  const results = derived(short), reference = whole.results, columns = [hz, deviation];
  await Promise.all([frequencyRow(results, times.length - 1), frequencyRow(reference, times.length - 1)]);
  expect(paged.queries.map(query => query.from)).toEqual(Array.from({ length: 17 }, (_, i) => i * 400));
  expect(whole.queries).toHaveLength(1);
  const all = { columns, from: 0, maxBytes: 24 * times.length };
  const [one, other] = await Promise.all([results.rows(all, signal()), reference.rows(all, signal())]);
  expect(one.samples.values).toEqual(other.samples.values);
  for (const row of [6201, 5274, 1037]) {
    const { samples } = await results.rows({ columns, at: times[row]! + 0.0001, count: 1, maxBytes: 24 }, signal());
    expect([samples.first, ...samples.values]).toEqual([row, ...one.samples.values.slice(2 * row, 2 * row + 2)]);
  }
  const { samples } = await results.rows({ columns, from: 1083, count: 30, maxBytes: 720 }, signal());
  expect(samples.values).toEqual(one.samples.values.slice(2 * 1083, 2 * 1113));
});

it('matches the bounded all-bus overview to full reads across gaps, repeated times and packet boundaries', async () => {
  const times = [0, 0.01, 0.03, 0.03, 0.04, 0.05, 0.06, 0.08];
  const angles = ['a', 'b', 'c', 'd'], columns = angles.map(angle => '@frequencyDeviation:' + angle);
  const { reader } = run(times, (row, angle) => row === 6 || row === 2 && angle === 'b' ? NaN : row * (angles.indexOf(angle) - 1) / 10);
  const cached = derived(reader, undefined, undefined, angles), streamed = new DerivedReader(reader, { baseHz: 60, events: [], angles }, async () => memory(), 80);
  await Promise.all([cached, streamed].map(reader => frequencyRow(reader, times.length - 1, angles[0])));
  expect(cached.overview(columns.slice(1))).toBeUndefined();
  expect(streamed.overview(columns)).toBeUndefined();
  const plan: Plan = { kind: 'band', groups: [columns], basis: 'value', reference: { row: 0 }, table: 'Group', fields };
  const read = vi.spyOn(cached, 'rows');
  const all = async (results: DerivedReader) => drawn('Group', ['all'], await drain(batches(results, following(plan), 80, signal())));
  const [a, b] = await Promise.all([all(cached), all(streamed)]);
  try {
    expect(read).not.toHaveBeenCalled();
    for (const at of times) for (const name of Object.values(fields))
      expect(a.get('Group', 'all', name, { at })).toEqual(b.get('Group', 'all', name, { at }));
  } finally { a.destroy(); b.destroy(); await cached.close(); await streamed.close(); }
});

it('aggregates derived values after angle wrapping', async () => {
  const { reader } = run([0, 0.1], (row, name) => name === 'Bus_1_Va' ? 3.1 + (row ? -6.2 : 0) : row * -0.1);
  const results = derived(reader, undefined, undefined, ['Bus_1_Va', 'Bus_2_Va']);
  const plan: Plan = { kind: 'band', groups: [[hz, '@busFrequency:Bus_2_Va']], basis: 'value', reference: { row: 0 }, table: 'Group', fields };
  const data = drawn('Group', ['buses'], await drain(batches(results, following(plan), 4096, signal())));
  try {
    const gain = 1 - Math.exp(-0.1 / 0.02), rate = (delta: number) => gain * delta / (2 * Math.PI * 0.1);
    expect(data.get('Group', 'buses', 'mean', { at: 0 })).toBe(60);
    expect(data.get('Group', 'buses', 'mean', { at: 0.1 })).toBeCloseTo(60 + (rate(2 * Math.PI - 6.2) + rate(-0.1)) / 2, 4);
  } finally { data.destroy(); results.close(); }
});
const trace = (columns: readonly (string | null)[]): Plan => ({ kind: 'value', table: 'Trace', field: 'value', columns });
/** Each of `columns` a group of its own, whose mean, named `value`, is the column as `measure` reads it. */
const band = (columns: readonly string[], measure: Pick<Extract<Plan, { kind: 'band' }>, 'basis' | 'reference'>): Plan =>
  ({ kind: 'band', table: 'Trace', fields: { least: 'least', greatest: 'greatest', mean: 'value' }, groups: columns.map(column => [column]), ...measure });
/** `plan`, followed alone from the run's first row. */
const following = (plan: Plan): Followed[] => [{ name: 'plot', plan, from: 0 }];

it('keeps the 20 ms response through unsorted switches, exact half-turns and nonfinite gaps across packets', async () => {
  const times = [0, 0.01, 0.02, 0.02, 0.03, 0.04, 0.05, 0.06, 0.075, 0.08, 0.1];
  const angle = [0, .02 * Math.PI, .04 * Math.PI, 0, Math.PI, Infinity, -Infinity, 0, 1, 1, 1];
  const { reader } = run(times, row => angle[row]!);
  const results = new DerivedReader(reader, { baseHz: 55, events: [.07, .02, .02], angles: ['Bus_1_Va'] }, async () => memory(), 48);
  await frequencyRow(results, times.length - 1);
  const columns = [deviation, hz];
  const { samples } = await results.rows({ columns, maxBytes: 1024 });
  const first = 1 - Math.exp(-.01 / .02);
  // Integrate up to the pre-switch angle, then hold across the jump and the half-turn.
  const second = 1 - Math.exp(-.02 / .02);
  const expected = [0, first, second, second, second, NaN, NaN, second, second, second * Math.exp(-.005 / .02), second * Math.exp(-.025 / .02)];
  expect([...samples.times]).toEqual(times);
  expected.forEach((value, row) => {
    if (Number.isNaN(value)) expect([...samples.values.slice(2 * row, 2 * row + 2)]).toEqual([NaN, NaN]);
    else {
      expect(samples.values[2 * row]).toBeCloseTo(value, 12);
      expect(samples.values[2 * row + 1]).toBeCloseTo(55 + value, 12);
    }
  });
  expect((await results.rows({ columns, at: .02, count: 1, maxBytes: 24 })).samples.first).toBe(3);
  await expect(results.rows({ columns: ['@busFrequency:missing'], maxBytes: 24 })).rejects.toThrow('missing');
  await results.close();
});

it('integrates very short intervals without overflowing a reciprocal or losing the lag gain', async () => {
  const { results } = run([0, 1e-310, 1e-16], row => row * .001);
  const { samples } = await results.rows({ columns: [deviation], maxBytes: 48 });
  // As dt tends to zero, (1 - exp(-dt/tau)) / dt tends to 1/tau.
  expect(samples.values[1]).toBeCloseTo(.001 / (2 * Math.PI * .02), 14);
  expect(samples.values[2]).toBeCloseTo(.002 / (2 * Math.PI * .02), 14);
  await results.close();
});

it('pins wide reads to one absolute row and rejects mismatched shards', async () => {
  const source = run([0, 1, 1], (row, column) => row * 10 + Number(column), 2, 'running');
  const results = derived({ ...source.reader, async rows(query) {
    const reply = await source.reader.rows(query);
    source.record(3, 'completed');
    return reply;
  } });
  expect([...await valueReader(results, ['1', '2', '3'], 24)({ at: 1 }, signal())]).toEqual([11, 12, 13]);
  expect(source.queries[1]).toMatchObject({ from: 1, count: 1 });
  await results.close();

  const file = memory(), columns = ['1', '2', '3'];
  const broken = new DerivedReader({ ...source.reader, async rows(query) {
    const reply = await source.reader.rows(query);
    if (query.columns[0] === '3') reply.samples.times[0] = 999;
    return reply;
  } }, { baseHz: 60, events: [], angles: columns }, async () => file, 24);
  await expect(frequencyRow(broken, 0, '1')).rejects.toThrow('misaligned');
  expect(file.removed).toBe(true);
  await broken.close();
});

it('shares a pending pass, discards truncated data, retries and aligns mixed columns after a wide read', async () => {
  const source = run([0, .01, .02], (row, column) => row * .02 * Math.PI * Number(column));
  const files = [memory(), memory()], open = vi.fn(async () => files.shift()!), first = files[0]!;
  let short = true;
  const results = new DerivedReader({ ...source.reader, async rows(query) {
    const reply = await source.reader.rows(query);
    if (short && query.from === 1) return { ...reply, samples: { ...reply.samples, times: new Float64Array(), values: new Float64Array() } };
    return reply;
  } }, { baseHz: 50, events: [], angles: ['1', '2', '3'] }, open, 24);
  await expect(frequencyRow(results, 2, '1')).rejects.toThrow('incomplete');
  expect(first.removed).toBe(true);
  short = false;
  await Promise.all([frequencyRow(results, 2, '1'), frequencyRow(results, 2, '1')]);
  expect(open).toHaveBeenCalledTimes(2);
  const columns = ['@busFrequency:3', '2', '@frequencyDeviation:3', '@frequencyDeviation:1'];
  const values = await valueReader(results, columns, 24)({ at: .02 }, signal()), change = 1 - Math.exp(-1);
  const end = await results.rows({ from: 10, columns, maxBytes: 80 });
  expect(end.samples.first).toBe(10);
  expect(end.samples.times).toHaveLength(0);
  expect(end.samples.values).toHaveLength(0);
  expect([...values]).toEqual([expect.closeTo(50 + 3 * change, 12), expect.closeTo(.08 * Math.PI, 12),
    expect.closeTo(3 * change, 12), expect.closeTo(change, 12)]);
  await results.close();
});

it('releases a file opened after cancellation and never publishes a late derivation', async () => {
  const source = run([0], () => 1), file = memory();
  let resolve!: (held: typeof file) => void;
  const results = new DerivedReader(source.reader, { baseHz: 60, events: [], angles: ['Bus_1_Va'] }, () => new Promise(ready => { resolve = ready; }));
  const rejected = expect(frequencyRow(results, 0)).rejects.toMatchObject({ name: 'AbortError' });
  const closed = results.close();
  resolve(file);
  await Promise.all([rejected, closed]);
  expect(source.queries).toHaveLength(0);
  expect(file.removed).toBe(true);
  await expect(results.rows({ columns: [hz], maxBytes: 16 })).rejects.toMatchObject({ name: 'AbortError' });
});

it('bounds the expanded recording for a field with few monitored elements', async () => {
  const { results } = run([0, 1, 2, 3, 4], row => row);
  const columns = new Array<string | null>(30).fill(null);
  columns[29] = 'one';
  const applied = await drain(batches(results, following(trace(columns)), 256, signal()));
  expect(applied.map(batch => batch.next)).toEqual([2, 4, 5]);
  await results.close();
});

it('streams frequency while the run is active and draws changes from the first row', async () => {
  const times = [0, 0, 0.1, 0.2, 0.3], angles = [0, 0.7, 1.2, 1.21, 1.24], file = memory();
  const live = run(times, (i, column) => column === 'Vm' ? i + 1 : angles[i]!, 1, 'running');
  const results = derived(live.reader, { baseHz: 50, events: [0.1] }, file);
  const first = await frequencyRow(results, 0);
  expect(first.state).toBe('running');
  expect(first.samples.values[0]).toBe(50);
  const more = frequencyRow(results, times.length - 1);
  live.record(times.length, 'completed');
  expect((await more).state).toBe('completed');
  // The first row reads the filter at rest: the case's frequency.
  expect([...await valueReader(results, [hz, 'Vm', null], 32)({ row: 0 }, signal())]).toEqual([50, 1, NaN]);
  const retained = Math.exp(-0.1 / 0.02);
  // A lone event row could be from either side. Resume with the first unambiguous interval.
  const last = (1 - retained) * 0.3 / (2 * Math.PI);
  expect((await valueReader(results, [hz], 32)({ at: 0.1 }, signal()))[0]).toBe(50);
  const change = drawn('Trace', ['bus'], await drain(batches(results, following(band([hz], { basis: 'change', reference: { row: 0 } })), 32, signal())));
  try {
    expect([0, 0.1].map(at => change.get('Trace', 'bus', 'value', { at }))).toEqual([0, 0]);
    expect(change.get('Trace', 'bus', 'value', { at: 0.2 })).toBe(0);
    expect(change.get('Trace', 'bus', 'value', { at: 0.3 })).toBeCloseTo(last, 6);
  } finally { change.destroy(); }
  await results.close();
  expect(file.removed).toBe(true);
  const single = run([0], () => 0);
  expect((await valueReader(single.results, [hz], 16)({ row: 0 }, signal()))[0]).toBe(60);
});

it('filters live angles alongside voltage in one read, then serves exact history after transfer', async () => {
  const live = run([0, .02, .04], (row, column) => column === 'Vm' ? 1 + row : row * .04 * Math.PI, 2, 'running');
  const file = memory(), read = vi.spyOn(file.file, 'read');
  const reader = derived(live.reader, undefined, file);
  const columns = ['Vm', deviation], next = (from: number) => reader.rows({ from, wait: true, columns, maxBytes: 4096 });
  const first = await next(0);
  expect([...first.samples.values]).toEqual([1, 0, 2, expect.closeTo(1 - Math.exp(-1), 12)]);
  structuredClone(first.samples.values, { transfer: [first.samples.values.buffer] });
  const last = next(2);
  live.record(3, 'completed');
  expect([...(await last).samples.values]).toEqual([3, expect.closeTo(1 - Math.exp(-2), 12)]);
  expect(live.queries.map(q => q.columns)).toEqual([['Vm', 'Bus_1_Va'], ['Vm', 'Bus_1_Va']]);
  expect(read).not.toHaveBeenCalled();
  expect((await frequencyRow(reader, 1)).samples.values[0]).toBeCloseTo(61 - Math.exp(-1), 12);
  expect(read).toHaveBeenCalledOnce();
  await reader.close();
});

it('keeps paired switch samples across live packets and finishes without an extra sample', async () => {
  const times = [0, .02, .02, .04], angles = [0, .04 * Math.PI, 1, 1 + .04 * Math.PI];
  const live = run(times, (i, column) => column === 'Vm' ? i : angles[i]!, 1, 'running');
  const reader = derived(live.reader, { baseHz: 60, events: [.02] });
  const sample = (from: number) => reader.rows({ from, wait: true, columns: ['Vm', deviation, hz], count: 1, maxBytes: 32 });
  expect([...(await sample(0)).samples.values]).toEqual([0, 0, 60]);
  live.record(2);
  const pre = sample(1);
  await vi.waitFor(() => expect(live.queries.at(-1)?.from).toBe(2));
  expect((await sample(0)).samples.values[2]).toBe(60);
  live.record(3);
  const gain = 1 - Math.exp(-1);
  expect([...(await pre).samples.values]).toEqual([1, expect.closeTo(gain, 10), expect.closeTo(60 + gain, 10)]);
  expect([...(await sample(2)).samples.values]).toEqual([2, expect.closeTo(gain, 10), expect.closeTo(60 + gain, 10)]);
  live.record(4);
  expect((await sample(3)).samples.values[1]).toBeCloseTo(1 - Math.exp(-2), 10);
  const end = sample(4);
  live.record(4, 'completed');
  expect(await end).toMatchObject({ state: 'completed', rows: 4, samples: { first: 4, times: new Float64Array() } });
  await reader.close();
});

it('records a run from its first row to its last: once caught up, each read waits for the rows it records next', async () => {
  const live = run([0, 1, 2], (row, column) => row * 10 + Number(column), 2, 'running');
  const read = batches(live.results, following(trace(['0', '1'])), 4096, signal()), applied: ResultBatch[] = [];
  applied.push((await read.next()).value!);
  const next = read.next();
  await flush();
  expect(live.queries.map(({ from, wait, count }) => [from, wait, count])).toEqual([[0, true, undefined], [2, true, undefined]]);
  // A row read by its place waits for the run to record it: each frame of the recording is the row of its place.
  const third = valueReader(live.results, ['1'], 4096)({ row: 2 }, signal());
  live.record(3, 'completed');
  applied.push((await next).value!);
  expect((await read.next()).done).toBe(true);
  expect(applied.map(({ names, next, through }) => [names, next, through])).toEqual([[['plot'], 2, 1], [['plot'], 3, 2]]);
  expect([...await third]).toEqual([21]);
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

it('draws both frequencies from the first time of a run on, holding each through a step it cannot measure', async () => {
  // Scrubbed to the run's first time, or onto an event, a mapping of either still has a value to draw.
  const angles = [0.1, 0.12, 0.11, 0.1];
  const { reader } = run([0, 0.1, 0.2, 0.3], row => angles[row]!);
  const results = derived(reader, { baseHz: 60, events: [0.25] });
  const columns = [hz, deviation], ids = ['f', 'd'];
  const data = drawn('Trace', ids, await drain(batches(results, following(trace(columns)), 4096, signal())));
  try {
    expect(ids.map(id => data.get('Trace', id, 'value', { at: 0 }))).toEqual([60, 0]);
    for (const at of [0.1, 0.2, 0.3]) expect(ids.map(id => data.get('Trace', id, 'value', { at })).includes(null)).toBe(false);
    expect(data.get('Trace', 'd', 'value', { at: 0.3 })).toBe(data.get('Trace', 'd', 'value', { at: 0.2 }));
  } finally { data.destroy(); }
  expect([...await valueReader(results, columns, 4096)({ at: 0 }, signal())]).toEqual([60, 0]);
  results.close();
});

it('reads the fields it follows together, catching up one that joins late before reading them all as one batch', async () => {
  const { results, queries } = run([0, 1, 2, 3], (row, column) => row * 10 + Number(column));
  const value = (field: string, columns: string[]): Plan => ({ kind: 'value', table: 'Bus', field, columns });
  const followed: Followed[] = [
    { name: 'Bus:Vm', plan: value('Vm', ['0', '1']), from: 2 },
    { name: 'Bus:Va', plan: value('Va', ['1', '2']), from: 0 },
    { name: 'Group', plan: { kind: 'band', table: 'Group', fields, groups: [['0', '2']], basis: 'value', reference: { row: 0 } }, from: 2 },
  ];
  const applied = await drain(batches(results, followed, 4096, signal()));
  expect(applied.map(({ names, next, through }) => [names, next, through])).toEqual([[['Bus:Va'], 2, 1], [['Bus:Vm', 'Bus:Va', 'Group'], 4, 3]]);
  // Each column once a read: the late field's alone up to where the others are, then every field's.
  expect(queries.map(({ columns, from, count }) => [columns, from, count])).toEqual([[['1', '2'], 0, 2], [['0', '1', '2'], 2, Math.floor(4096 / (8 + 7 * 4))]]);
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

it('records a value as the run does, and measures a band from its reference in full precision, reading the reference once', async () => {
  const pressure = 4885576.181472959, offsets = [-5, 0.25];
  const read = (plan: Plan) => {
    const recorded = run([0, 1, 2], (row, column) => row ? pressure + offsets[row - 1]! : pressure + Number(column));
    return { recorded, done: drain(batches(recorded.results, following(plan), 4096, signal())) };
  };
  // Float32 keeps only whole pascals here: as recorded, the quarter pascal is gone.
  const value = read(trace(['0'])), change = read(band(['0'], { basis: 'change', reference: { at: 0.5 } }));
  for (const [{ done }, expected] of [[value, offsets.map(offset => Math.fround(pressure + offset))], [change, offsets]] as const) {
    const data = drawn('Trace', ['0'], await done);
    try { expect([1, 2].map(at => data.get('Trace', '0', 'value', { at }))).toEqual(expected); } finally { data.destroy(); }
  }
  expect(value.recorded.queries.filter(query => query.at !== undefined)).toEqual([]);
  expect(change.recorded.queries.filter(query => query.at !== undefined)).toEqual([expect.objectContaining({ columns: ['0'], at: 0.5, count: 1 })]);
});

it('takes each column\'s percent of its own reference, a negative one too, and reads none of a zero one', async () => {
  const references: Record<string, number> = { v: -2, w: 100, z: 0 }, values: Record<string, number> = { v: -3, w: 120, z: 1 };
  const { results } = run([0, 1], (row, column) => (row ? values : references)[column]!);
  const plan = band(['v', 'w', 'z'], { basis: 'percent', reference: { at: 0 } });
  const data = drawn('Trace', ['v', 'w', 'z'], await drain(batches(results, following(plan), 4096, signal())));
  try {
    expect(['v', 'w', 'z'].map(id => data.get('Trace', id, 'value', { at: 1 }))).toEqual([-50, 20, null]);
  } finally { data.destroy(); }
});

it('measures from the run\'s first row without a reference, waiting for it', async () => {
  const live = run([3, 4], (row, column) => row + Number(column), 0, 'running');
  const read = batches(live.results, following(band(['1'], { basis: 'change', reference: { row: 0 } })), 4096, signal());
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
  // Each of a band's fields goes by the name its plan gives it.
  const plan: Plan = { kind: 'band', table: 'Group', fields: { least: 'least', greatest: 'greatest', mean: 'mean~change@0' }, groups: [['d', 'a'], ['b', 'c']], basis: 'change', reference: { at: 0 } };
  // Two columns a read: each group's series fold across shards.
  const data = drawn('Group', ['west', 'east'], await drain(batches(results, following(plan), 24, signal())));
  try {
    expect(['least', 'greatest', 'mean~change@0'].map(field => data.get('Group', 'west', field, { at: 1 }))).toEqual([0.25, 0.75, 0.5]);
    expect(['least', 'greatest', 'mean~change@0'].map(field => data.get('Group', 'east', field, { at: 1 }))).toEqual([-1, -1, -1]);
    expect(['least', 'greatest', 'mean~change@0'].map(field => data.get('Group', 'west', field, { at: 2 }))).toEqual([0.25, 0.75, 0.5]);
    expect(data.get('Group', 'east', 'mean~change@0', { at: 3 })).toBeNull();
  } finally { data.destroy(); }
});

it('serves a run\'s feeds side by side, stops each alone, reads values at a time, and lets the run\'s port go', async () => {
  const signals: AbortSignal[] = [], close = vi.fn(), held = run([0, 1], (row, column) => row + (column === 'angle' ? 0 : Number(column)));
  const reader: ResultReader = { close, rows: async (query, signal) => {
    if (!query.wait || query.columns[0] === 'angle') return held.reader.rows(query);
    signals.push(signal!);
    return new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason)));
  } };
  const file = memory(), host = new ResultHost(() => reader, async () => file), { port1 } = new MessageChannel();
  await host.handle({ kind: 'open', port: port1, packetBytes: 4096, derived: { baseHz: 60, events: [], angles: ['angle'] } }, signal());
  await host.handle({ kind: 'follow', source: '', feed: 0, followed: following(trace(['0'])) }, signal());
  await host.handle({ kind: 'follow', source: '', feed: 1, followed: following(trace(['0'])) }, signal());
  const first = host.handle({ kind: 'next', feed: 0 }, signal()), rejected = expect(first).rejects.toMatchObject({ name: 'AbortError' });
  void host.handle({ kind: 'next', feed: 1 }, signal()).catch(() => {});
  await flush();
  await host.handle({ kind: 'stop', feed: 0 }, signal());
  await rejected;
  expect(signals.map(signal => signal.aborted)).toEqual([true, false]);
  await expect(host.handle({ kind: 'next', feed: 0 }, signal())).rejects.toThrow('No result feed');
  expect([...await host.handle({ kind: 'values', source: '', columns: ['2', null], row: { at: 1 } }, signal()) as Float64Array]).toEqual([3, NaN]);
  // A radian over a second: a sixth of a hertz or so, through a lag long since settled.
  const [frequency, other] = await host.handle({ kind: 'values', source: '', columns: ['@busFrequency:angle', '1'], row: { at: 1 } }, signal()) as Float64Array;
  expect([frequency, other]).toEqual([expect.closeTo(60 + 1 / (2 * Math.PI), 12), 2]);
  await host.close();
  expect(file.removed).toBe(true);
  expect(signals[1]!.aborted).toBe(true);
  expect(close).toHaveBeenCalledOnce();
});

class WorkerStub {
  static instance: WorkerStub;
  /** Each command asked, in order, beside the number it was asked under, and each number given up. */
  messages: ResultsCommand[] = [];
  asked: number[] = [];
  abandoned: number[] = [];
  onmessage?: (event: { data: unknown }) => void;
  onerror?: (event: ErrorEvent) => void;
  onmessageerror?: () => void;
  terminated = false;
  constructor() { WorkerStub.instance = this; }
  postMessage(message: { ask: number; question: ResultsCommand } | { abandon: number }) {
    if ('abandon' in message) this.abandoned.push(message.abandon);
    else { this.messages.push(message.question); this.asked.push(message.ask); }
  }
  terminate() { this.terminated = true; }
  /** Answers the last `kind` asked, of `feed` where given. */
  reply(kind: ResultsCommand['kind'], value: unknown = null, feed?: number) {
    const at = this.messages.findLastIndex(message => message.kind === kind && (feed === undefined || ('feed' in message && message.feed === feed)));
    this.onmessage?.({ data: { answer: this.asked[at]!, value } });
  }
}
const followed = following(trace(['v']));
const resultsWorker = () => new WorkerStub() as unknown as Worker;
function facade() {
  const { port1 } = new MessageChannel();
  return { results: new RunResults(resultsWorker, Promise.resolve(port1), 4096, { baseHz: 60, events: [], angles: [] }), stub: WorkerStub.instance, port: port1 };
}
const kinds = (stub: WorkerStub) => stub.messages.map(message => message.kind);
/** A worker script that could not load, as the browser reports one: an error with no message. */
const unloaded = (stub: WorkerStub) => stub.onerror?.({ message: '', preventDefault() {} } as ErrorEvent);
const applied = async () => {};

it('closes the solver port if the browser refuses to start the worker', async () => {
  const { port1, port2 } = new MessageChannel(), close = vi.spyOn(port1, 'close');
  const refused = () => { throw new Error('Worker unavailable'); };
  expect(() => new RunResults(refused, Promise.resolve(port1), 4096, { baseHz: 60, events: [], angles: [] })).toThrow('Worker unavailable');
  await flush();
  expect(close).toHaveBeenCalledOnce();
  port2.close();
});

it('reports a failed result-worker load and lets another run use a fresh worker', async () => {
  const first = facade();
  unloaded(first.stub);
  await expect(first.results.recorded.follow(followed, signal(), applied)).rejects.toThrow("This run's results could not be read.");
  expect(first.stub.terminated).toBe(true);
  const second = facade();
  expect(second.stub).not.toBe(first.stub);
  unloaded(second.stub);
  await expect(second.results.recorded.valuesAt(['v'], { row: 0 }, signal())).rejects.toThrow("This run's results could not be read.");
  first.port.close(); second.port.close();
});

it('opens the run\'s port once, reads one batch ahead during a write, and stops each feed', async () => {
  const { results, stub, port } = facade();
  let release!: () => void;
  const apply = vi.fn(() => new Promise<void>(resolve => { release = resolve; }));
  const reading = results.recorded.follow(followed, signal(), apply);
  await flush();
  expect(stub.messages[0]).toMatchObject({ kind: 'open', port, packetBytes: 4096 });
  stub.reply('open'); await flush();
  expect(stub.messages[1]).toMatchObject({ kind: 'follow', feed: 0, followed });
  stub.reply('follow'); await flush();
  const batch: ResultBatch = { bytes: new Uint8Array(1), names: ['plot'], next: 1, through: 0 };
  stub.reply('next', batch); await flush();
  expect(apply).toHaveBeenCalledExactlyOnceWith(batch);
  expect(kinds(stub)).toEqual(['open', 'follow', 'next', 'next']);
  stub.reply('next', null); await flush();
  expect(kinds(stub)).toEqual(['open', 'follow', 'next', 'next']);
  release();
  await reading;
  expect(stub.messages.at(-1)).toMatchObject({ kind: 'stop', feed: 0 });
  const values = results.recorded.valuesAt(['v', null], { at: 2 }, signal());
  await flush();
  expect(stub.messages.at(-1)).toMatchObject({ kind: 'values', columns: ['v', null], row: { at: 2 } });
  stub.reply('values', Float64Array.of(1, NaN));
  expect([...await values]).toEqual([1, NaN]);
  results.close();
  expect(stub.messages.at(-1)).toEqual({ kind: 'close' });
});

it('follows feeds side by side: a late batch of an aborted one is ignored, and stopping it leaves the other going', async () => {
  const { results, stub } = facade(), abort = new AbortController(), apply = vi.fn(applied), other = vi.fn(applied);
  const first = results.recorded.follow(followed, abort.signal, apply);
  const rejected = expect(first).rejects.toMatchObject({ name: 'AbortError' });
  await flush(); stub.reply('open'); await flush(); stub.reply('follow', null, 0); await flush();
  const second = results.recorded.follow(followed, signal(), other);
  await flush(); stub.reply('follow', null, 1); await flush();
  abort.abort(); await rejected; await flush();
  // The worker hears that the batch it was asked for is no longer wanted, then that the feed is over.
  expect(stub.abandoned).toEqual([stub.asked[stub.messages.findLastIndex(message => message.kind === 'next' && message.feed === 0)]]);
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
  const pending = results.recorded.follow(followed, signal(), applied);
  const rejected = expect(pending).rejects.toThrow('unreadable reply');
  await flush(); stub.onmessageerror!(); await rejected;
  expect(stub.terminated).toBe(true);
  await expect(results.recorded.follow(followed, signal(), applied)).rejects.toThrow('unreadable reply');
});

it('releases a comparison stopped while its file was opening', async () => {
  const { reader } = run([0, 1], () => 1), file = memory();
  let opened!: () => void;
  const ready = new Promise<void>(resolve => { opened = resolve; });
  const host = new ResultHost(() => reader, async () => { await ready; return file; });
  const { port1, port2 } = new MessageChannel();
  await host.handle({ kind: 'open', port: port1, packetBytes: 4096, derived: { baseHz: 60, events: [], angles: ['angle'] } }, signal());
  await host.handle({ kind: 'compare', port: port2, source: 'pair', feed: 1,
    plan: { candidate: ['0'], reference: ['0'], anchor: null, angle: false, events: [], interval: null },
    tolerance: { absolute: 0, relative: 0 } }, signal());
  const pending = host.handle({ kind: 'next', feed: 1 }, signal());
  await host.handle({ kind: 'stop', feed: 1 }, signal());
  await host.handle({ kind: 'release', source: 'pair' }, signal());
  opened();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(file.removed).toBe(true);
  port1.close();
  await host.close();
});
