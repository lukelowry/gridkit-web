import { expect, it, vi } from 'vitest';
import { runOf, signal } from '../test/run.js';
import { valuesAt } from './measure.js';
import { memoryStorage } from './storage.js';

const bus = { angles: ['1'] };

it.each([50, 60])('derives frequency on the %i Hz base in one pass across gaps and wraps, holding it through event rows', async baseHz => {
  const times = [0, 0.05, 0.15, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6];
  const angle = [179, -179, -178, 90, 89, 88, NaN, 80, 80].map(deg => deg * Math.PI / 180);
  const derived = vi.fn(() => memoryStorage().numbers()), { run, columns } = await runOf(bus, times, row => angle[row]!, { baseHz, events: [0.28], derived });
  const all = columns('1', 'f:1', 'df:1'), angles = vi.spyOn(run.rows, 'read');
  expect(derived).not.toHaveBeenCalled();
  const keep50ms = Math.exp(-0.05 / 0.02), keep100ms = Math.exp(-0.1 / 0.02);
  const first = (1 - keep50ms) * 2 / (360 * 0.05), second = first * keep100ms + (1 - keep100ms) / 36, fourth = second * keep50ms - (1 - keep50ms) / 18;
  // From rest at the first row; held across equal times, an event, and the step after a missing angle, which alone has none.
  const expected = [0, first, second, second, fourth, fourth, NaN, fourth, fourth * keep100ms];
  for (const from of [0, 3, 6]) {
    const { times: read, values } = await run.read(from, 3, all);
    expect([...read]).toEqual(times.slice(from, from + 3));
    for (let i = 0; i < 3; i++) {
      const rate = expected[from + i]!;
      expect(values[3 * i]).toEqual(angle[from + i]);
      expect(values[3 * i + 1]).toEqual(Number.isNaN(rate) ? NaN : expect.closeTo(baseHz + rate, 11));
      expect(values[3 * i + 2]).toEqual(Number.isNaN(rate) ? NaN : expect.closeTo(rate, 11));
    }
  }
  expect(derived).toHaveBeenCalledOnce();
  // The run is read once for the pass, then only for what it records.
  expect(angles).toHaveBeenCalledTimes(4);
  expect([...await valuesAt(run, columns('f:1'), { at: 0.1 }, signal())]).toEqual([expect.closeTo(baseHz + first, 11)]);
  expect(angles).toHaveBeenCalledTimes(4);
});

it('applies a 20 ms first-order lag independently to each bus on irregular samples', async () => {
  const times = [0, 0.004, 0.02, 0.037, 0.06, 0.067, 0.08];
  // A +1 Hz deviation at bus 1 and a −2 Hz deviation at bus 2, both returning to zero at 60 ms.
  const { run, columns } = await runOf({ angles: ['1', '2'] }, times, (row, name) => 2 * Math.PI * Math.min(times[row]!, 0.06) * (name === '1' ? 1 : -2));
  const { values } = await run.read(0, times.length, columns('df:2', 'f:1', 'df:1'));
  times.forEach((time, i) => {
    const filtered = (1 - Math.exp(-Math.min(time, 0.06) / 0.02)) * Math.exp(-Math.max(0, time - 0.06) / 0.02);
    expect([...values.subarray(3 * i, 3 * i + 3)]).toEqual([expect.closeTo(-2 * filtered, 12), expect.closeTo(60 + filtered, 12), expect.closeTo(filtered, 12)]);
  });
});

it('derives the same in small packets as in one, and finds the row at or before a time', async () => {
  const times = Array.from({ length: 6500 }, (_, i) => i * 0.0005), angle = (row: number) => Math.sin(times[row]! * 32);
  const whole = await runOf(bus, times, angle), paged = await runOf(bus, times, angle, { packetBytes: 6400 }), columns = whole.columns('f:1', 'df:1');
  const { values } = await whole.run.read(0, times.length, columns);
  expect((await paged.run.read(0, times.length, columns, 1 << 20)).values).toEqual(values);
  for (const row of [6201, 5274, 1037]) {
    expect(await valuesAt(paged.run, columns, { at: times[row]! + 0.0001 }, signal())).toEqual(values.slice(2 * row, 2 * row + 2));
    expect((await paged.run.read(row, 30, columns)).values).toEqual(values.slice(2 * row, 2 * row + 60));
  }
});

it('keeps the 20 ms response through unsorted switches, exact half-turns and nonfinite gaps across packets', async () => {
  const times = [0, 0.01, 0.02, 0.02, 0.03, 0.04, 0.05, 0.06, 0.075, 0.08, 0.1];
  const angle = [0, .02 * Math.PI, .04 * Math.PI, 0, Math.PI, Infinity, -Infinity, 0, 1, 1, 1];
  const { run, columns } = await runOf(bus, times, row => angle[row]!, { baseHz: 55, events: [.07, .02, .02], packetBytes: 48 });
  const { values } = await run.read(0, times.length, columns('df:1', 'f:1'), 1024), first = 1 - Math.exp(-.01 / .02);
  // Integrate up to the pre-switch angle, then hold across the jump and the half-turn.
  const second = 1 - Math.exp(-.02 / .02);
  [0, first, second, second, second, NaN, NaN, second, second, second * Math.exp(-.005 / .02), second * Math.exp(-.025 / .02)].forEach((value, row) =>
    expect([...values.slice(2 * row, 2 * row + 2)]).toEqual(Number.isNaN(value) ? [NaN, NaN] : [expect.closeTo(value, 12), expect.closeTo(55 + value, 12)]));
  await expect(run.read(0, 1, Int32Array.of(3))).rejects.toMatchObject({ code: 'invalid' });
});

it('integrates very short intervals without overflowing a reciprocal or losing the lag gain', async () => {
  const { run, columns } = await runOf(bus, [0, 1e-310, 1e-16], row => row * .001), { values } = await run.read(0, 3, columns('df:1'));
  // As dt tends to zero, (1 - exp(-dt/tau)) / dt tends to 1/tau.
  expect([...values]).toEqual([0, expect.closeTo(.001 / (2 * Math.PI * .02), 14), expect.closeTo(.002 / (2 * Math.PI * .02), 14)]);
});

it('shares a pass, starts it over after a failure, and reads mixed columns at one row', async () => {
  const derived = vi.fn(() => memoryStorage().numbers());
  const { run, columns } = await runOf({ angles: ['1', '2', '3'] }, [0, .01, .02], (row, column) => row * .02 * Math.PI * Number(column), { baseHz: 50, derived, packetBytes: 24 });
  vi.spyOn(run.rows, 'read').mockImplementationOnce(() => { throw new Error('The recording could not be read.'); });
  await expect(run.read(2, 1, columns('f:1'))).rejects.toThrow('could not be read');
  await Promise.all([run.read(2, 1, columns('f:1')), run.read(2, 1, columns('f:1'))]);
  expect(derived).toHaveBeenCalledTimes(2);
  const change = 1 - Math.exp(-1);
  expect([...await valuesAt(run, columns('f:3', '2', 'df:3', 'df:1', null), { at: .02 }, signal())]).toEqual([
    expect.closeTo(50 + 3 * change, 12), expect.closeTo(.08 * Math.PI, 12), expect.closeTo(3 * change, 12), expect.closeTo(change, 12), NaN]);
  expect((await run.read(10, 1, columns('f:1'))).times).toHaveLength(0);
});

it('waits at the first row of a switch for its partner, and takes a lone one as neither side once the run ends', async () => {
  const times = [0, .02, .02, .04], angles = [0, .04 * Math.PI, 1, 1 + .04 * Math.PI], gain = 1 - Math.exp(-1);
  const live = await runOf(bus, times, row => angles[row]!, { events: [.02], rows: 2 }), hz = live.columns('df:1');
  expect((await live.run.read(0, 9, hz)).times).toHaveLength(1);
  const before = valuesAt(live.run, hz, { row: 1 }, signal()), newest = valuesAt(live.run, hz, { at: 1 }, signal());
  live.record(3);
  expect([...await before, ...await newest, ...await valuesAt(live.run, hz, { row: 2 }, signal())]).toEqual([gain, gain, gain].map(value => expect.closeTo(value, 10)));
  live.record(4);
  const past = valuesAt(live.run, hz, { row: 4 }, signal());
  live.run.end();
  expect([...await past, ...await valuesAt(live.run, hz, { row: 3 }, signal())]).toEqual([NaN, expect.closeTo(1 - Math.exp(-2), 10)]);
  const lone = await runOf(bus, times, row => angles[row]!, { events: [.02], rows: 2 });
  lone.run.end();
  expect([...(await lone.run.read(0, 2, hz)).values]).toEqual([0, 0]);
});

it('refuses a row earlier than the one before it, within what it is given or after it', async () => {
  const { run } = await runOf({ others: ['a'] }, [1, 2], () => 0);
  for (const rows of [[1.5, 0], [3, 0, 2.5, 0]]) expect(() => run.append(Float64Array.from(rows))).toThrow(expect.objectContaining({ code: 'output' }));
  run.append(Float64Array.of(2, 1));
  expect(run.rows.extent.rows).toBe(3);
});
