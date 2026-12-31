import { defaultStudy, eventsOf } from 'formats';
import { beforeAll, describe, expect, it } from 'vitest';
import { columnCount, type RunUpdate, type Solver } from 'solver';
import { emptyCase } from 'formats/test/inputs.ts';
import { follow, openHere } from './gridkit.js';
import { columnsOf, libraryCase, libraryPartition, libraryState, studyOf } from './studies.js';

let solver: Solver;
beforeAll(async () => { solver = await openHere(); });
const signal = () => AbortSignal.timeout(120_000), short = { ...defaultStudy(), tmax: 0.1 };
const completed = (update: RunUpdate) => { expect(update, update.error?.message).toMatchObject({ state: 'completed' }); return update.fields!; };

/** What a run records, and its first and last rows. */
async function run(text: string, inputs: Parameters<typeof studyOf>[3] = {}, settings: Parameters<typeof studyOf>[2] = short) {
  const { input, columns } = studyOf(text, solver.models, settings, inputs), { run, ended } = follow(solver, input);
  try {
    const update = await ended, fields = completed(update), every = Int32Array.from({ length: columns }, (_, column) => column);
    expect(columnCount(fields)).toBe(columns);
    const row = (at: number) => run.values(every, { row: at }, signal());
    return { fields, range: update.range!, first: await row(0), last: await row(update.rows - 1) };
  } finally { await run.close(); }
}

describe('studies GridKit runs', { timeout: 300_000 }, () => {
  it.each(['IEEE39', 'WECC240'])('runs %s from its default state with and without its partition', async name => {
    const [text, state, partition] = await Promise.all([libraryCase(name), libraryState(name), libraryPartition(name)]);
    for (const inputs of [{ state }, { state, partition }]) expect((await run(text, inputs)).range[1]).toBeCloseTo(0.1);
  });

  it('starts each bus where the state its solver file names puts it, and flat without one', async () => {
    const text = await libraryCase('IEEE39'), state = await libraryState('IEEE39'), { Vr, Vi } = state.buses['1']!;
    const first = ({ fields, first }: Awaited<ReturnType<typeof run>>, variable: string) => first[columnsOf(fields, 'Bus', variable).get('1')!]!;
    const flat = await run(text), given = await run(text, { state });
    expect(first(given, 'Vm')).toBeCloseTo(Math.hypot(Vr, Vi), 6);
    expect(first(given, 'Va')).toBeCloseTo(Math.atan2(Vi, Vr), 6);
    expect(Math.abs(first(flat, 'Va'))).toBeLessThan(1e-3);
  });

  it('runs imported settings with an omitted tolerance and an unfamiliar object', async () => {
    const settings = { tmax: 0.1, dt_monitor: 0.02, events: [], max_steps: 0, future: { nested: [0, false] } };
    expect((await run(await libraryCase('IEEE39'), {}, settings)).range[1]).toBeCloseTo(0.1);
  });

  it.each([['IEEE39', 16], ['WECC240', 4005]] as const)('%s: a fault runs, streams, and reads back exactly', async (name, faulted) => {
    const settings = { ...defaultStudy(), tmax: 2, dt_monitor: 0.002, events: [
      { type: 'fault_on', time: 0.5, bus: faulted, R: 0.001, X: 0.02 }, { type: 'fault_off', time: 0.65, bus: faulted }] };
    // The branches' real power, as a flow mapped to it asks every run to record.
    const { document, input } = studyOf(await libraryCase(name), solver.models, settings,
      { outputs: [{ collection: 'devices', class: 'Branch', output: 'p1' }], state: await libraryState(name), partition: await libraryPartition(name) });
    const { run, updates, ended } = follow(solver, { ...input, events: eventsOf(input.solver).flatMap(({ time }) => time ?? []) });
    try {
      // A row far into the run answers once it is recorded.
      const fields = (await expect.poll(() => updates.at(-1)?.fields, { timeout: 60_000 }).toBeTruthy(), updates.at(-1)!.fields!);
      const voltages = columnsOf(fields, 'Bus', 'Vm'), vm = Int32Array.from(voltages.values()), powers = Int32Array.from(columnsOf(fields, 'Branch', 'p1').values());
      const later = run.values(vm, { row: 600 }, signal()), initial = await run.values(vm, { row: 0 }, signal());
      const { rows, range } = await ended.then(update => { completed(update); return update; });
      expect(range![1]).toBeCloseTo(2);
      expect(updates.map(update => update.rows)).toEqual(updates.map(update => update.rows).sort((a, b) => a - b));
      // The partition can reorder them.
      expect([...voltages.keys()].sort()).toEqual(document.rows('buses').map(({ value }) => String(value.number)).sort());
      expect(powers).toHaveLength(document.rows('devices').filter(row => row.value.class === 'Branch').length);
      expect(Math.max(...(await run.values(powers, { at: 0 }, signal())).map(Math.abs)), 'The branches carry power.').toBeGreaterThan(0.01);
      // Every row reads back as GridKit wrote it.
      const [heading, ...recorded] = (await (await run.csv()).text()).trim().split('\n').map(row => row.split(','));
      expect(recorded).toHaveLength(rows);
      const native = [...voltages.keys()].map(id => heading!.indexOf(`Bus_${id}_Vm`));
      expect([...await later]).toEqual(native.map(column => Number(recorded[600]![column])));
      const whole = { basis: 'value', reference: { row: 0 }, magnitude: false, window: { from: 0, count: rows } } as const;
      const column = [...voltages.keys()].indexOf(String(faulted)), [least] = (await run.extent({ ...whole, columns: vm.slice(column, column + 1) }, signal()))!;
      expect(least).toBe(Math.min(...recorded.map(row => Number(row[native[column]!]))));
      expect(initial[column]! - least, 'The faulted bus shows a voltage drop.').toBeGreaterThan(0.05);
    } finally { await run.close(); }
  });

  it('times a solve and writes IDA\'s diagnostics where the solver file asks, of a failed solve too, and neither where it does not', async () => {
    const text = await libraryCase('IEEE39'), inputs = { outputs: [{ collection: 'buses', output: 'Vm' }], state: await libraryState('IEEE39') } as const;
    const asked = { ...short, timing: true, ida_output_file: 'IEEE39.ida.json', events: [
      { type: 'fault_on', time: 0.04, bus: 16, R: 0.001, X: 0.02 }, { type: 'fault_off', time: 0.06, bus: 16 }] };
    const whole = follow(solver, studyOf(text, solver.models, asked, inputs).input);
    try {
      const { timing, ida } = await whole.ended.then(update => { completed(update); return update; });
      expect(timing).toMatchObject({ completed: true, ida_trace: true, rel_tol: 1e-3 });
      expect(timing!.segments.map(segment => [segment.start_time, segment.target_time])).toEqual([[0, 0.04], [0.04, 0.06], [0.06, 0.1]]);
      expect(timing!.summary.integration.residual.calls).toBeGreaterThan(0);
      expect(ida).toBe(true);
      const { summary, segments, steps, sundials } = await whole.run.diagnostics(), taken = summary.integrator!.steps as number;
      expect(sundials.version).toBe(solver.versions.SUNDIALS);
      expect(segments.map(segment => [segment.start_time, segment.end_time, segment.flag.name])).toEqual([[0, 0.04, 'IDA_SUCCESS'], [0.04, 0.06, 'IDA_SUCCESS'], [0.06, 0.1, 'IDA_SUCCESS']]);
      expect([taken, timing!.summary.steps]).toEqual([steps.step_end_time!.length, taken]);
      expect(steps['counter_delta.integrator.residual_evals']!.reduce((sum, evals) => sum + evals, 0)).toBe(summary.integrator!.residual_evals);
      expect(JSON.parse(await (await whole.run.ida()).text())).toMatchObject({ completed: true, segment_count: 3, summary });
    } finally { await whole.run.close(); }

    // Too few steps to reach the first sample: what was done is still said.
    const cut = follow(solver, studyOf(text, solver.models, { ...asked, max_steps: 3 }, inputs).input);
    try {
      expect(await cut.ended).toMatchObject({ state: 'failed', timing: { completed: false }, ida: true });
      expect(await cut.run.diagnostics()).toMatchObject({ completed: false, segments: [{ flag: { name: 'IDA_TOO_MUCH_WORK' } }] });
    } finally { await cut.run.close(); }

    const plain = follow(solver, studyOf(text, solver.models, short, inputs).input);
    try {
      expect(await plain.ended).toMatchObject({ state: 'completed', timing: null, ida: false });
      await expect(plain.run.ida()).rejects.toMatchObject({ code: 'unavailable' });
    } finally { await plain.run.close(); }
  });

  it('simulates exported function sources and signal buses', async () => {
    const source = { ...emptyCase(),
      buses: [
        { number: 1, class: 'BusInfinite', name: 'Infinite', params: { kv: 230 } },
        { number: 2, class: 'SignalVoltageIn', name: 'Input', params: { kv: 230 }, ports_in: { vr: 0, vi: 1 }, ports_out: { ir: 2, ii: 3 } },
        { number: 3, class: 'SignalVoltageOut', name: 'Output', params: { kv: 230 }, ports_in: { ir: 2, ii: 3 } },
      ],
      devices: [
        { class: 'FunctionSignalSource', id: 'source', ports: { sr: 0, si: 1 }, params: { Fr: 'sin', Fi: 'cos' } },
        { class: 'FunctionSignalSource', id: 'default-source', ports: {}, params: {} },
        { class: 'Branch', id: 'branch', ports: { bus1: 1, bus2: 3 }, params: { R: 0, X: 0.01 } },
        { class: 'LoadZ', id: 'load', ports: { bus: 2 }, params: { R: 1, X: 0 } },
      ],
      signals: [
        { signal_id: 0, name: 'Voltage real' }, { signal_id: 1, name: 'Voltage imaginary' },
        { signal_id: 2, name: 'Current real' }, { signal_id: 3, name: 'Current imaginary' },
      ],
    };
    const { input } = studyOf(JSON.stringify(source), solver.models, short), { run, ended } = follow(solver, input);
    completed(await ended);
    await run.close();
  });

  it('stops a long run at once, keeping what it recorded, and says why GridKit refuses one', async () => {
    const text = await libraryCase('IEEE39');
    const { input } = studyOf(text, solver.models, { ...defaultStudy(), tmax: 300, dt_monitor: 0.001 }, { outputs: [{ collection: 'buses', output: 'Vm' }] });
    const { run, updates, ended } = follow(solver, input);
    await expect.poll(() => updates.at(-1)?.rows, { timeout: 60_000 }).toBeGreaterThan(0);
    await run.stop();
    expect(await ended).toMatchObject({ state: 'cancelled' });
    const voltage = columnsOf(updates.at(-1)!.fields!, 'Bus', 'Vm').get('1')!;
    expect((await run.values(Int32Array.of(voltage), { row: 0 }, signal()))[0]).toBeGreaterThan(0.5);
    await run.close();
    const { tmax: _, ...refused } = input.solver, failed = follow(solver, { ...input, solver: refused });
    expect((await failed.ended).error).toMatchObject({ code: 'simulation', message: expect.stringContaining('tmax') });
    expect(await (await failed.run.log()).text()).toContain('[ERROR]');
    await failed.run.close();
  });
});
