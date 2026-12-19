import { emptyCase } from '../../formats/test/inputs.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { caseReader, studyFormat } from 'formats';
import { openSolver, openReader, type RunUpdate, type Solver } from 'solver';
import { libraryCase, libraryState, libraryPartition, nativeBytes, studyCase } from './studies.js';

// Run the library cases through the same service as the web app.
const base = process.env.GRIDKIT_SMOKE_SOLVER!;
/** A case's own state as a solver is given it, sent as it is kept, counting each time it is sent. */
async function stateOf(name: string) {
  const bytes = nativeBytes('state', await libraryState(name), JSON.parse(await libraryCase(name)));
  const state = { sent: 0, name: `${name}.${crypto.randomUUID()}.state.msgpack`,
    open: () => { state.sent++; return new Blob([bytes], { type: 'application/msgpack' }); } };
  return state;
}
async function finish(updates: AsyncIterable<RunUpdate>, each: (update: RunUpdate) => void = () => {}) {
  let last: RunUpdate | undefined;
  for await (const update of updates) { last = update; each(update); }
  return last!;
}

describe('studies GridKit runs', { timeout: 300_000 }, () => {
  let solver: Solver;
  beforeAll(async () => { solver = await openSolver({ kind: 'http', address: base }); });
  afterAll(() => solver?.close());

  for (const [name, faulted] of [['IEEE39', 16], ['WECC240', 4005]] as const) it(`${name}: a fault runs, streams, and reads back exactly`, async () => {
    const state = await stateOf(name), duration = 2;
    const study = { tmax: duration, dt_monitor: 0.002, events: [
      { type: 'fault_on', time: 0.5, bus: faulted, R: 0.001, X: 0.02 }, { type: 'fault_off', time: 0.65, bus: faulted }] };
    // The branches' real power, as a flow mapped to it asks every run to record.
    const { document, channels, file, monitored_variables } = studyCase(await libraryCase(name),
      solver.models, [{ collection: 'devices', class: 'Branch', output: 'p1' }]);
    const bytes = nativeBytes('partition', JSON.parse(await libraryPartition(name)), JSON.parse(await libraryCase(name)));
    const partition = { name: `${crypto.randomUUID()}.partition.msgpack`, open: () => new Blob([bytes]) };
    const run = solver.start({ ...studyFormat.create({ case: file.name, state: state.name }), partition_file: partition.name,
      ...study, monitored_variables }, [file, state, partition]);
    const voltages = channels.filter(channel => channel.output === 'Vm'), ids = voltages.map(channel => channel.column);
    for await (const update of run.updates()) if (update.progress) break;
    // Rows wait for what is still to come, and end with the run.
    const reader = openReader(await run.results());
    const streamed = (async () => {
      for (let from = 0; ;) {
        const reply = await reader.rows({ columns: ids, from, wait: true, maxBytes: 4*1024*1024 });
        from = reply.samples.first + reply.samples.times.length;
        if (reply.state !== 'running' && from >= reply.rows) return reply.rows;
      }
    })();
    const final = await finish(run.updates());
    expect(final.state).toBe('completed');
    expect(voltages).toHaveLength(document.rows('buses').length);
    expect(await streamed).toBe(final.progress!.rows);

    // Every column the UI requested is one GridKit recorded, the branches' power among them, which carries the case's flows.
    const everything = channels.map(channel => channel.column), powers = channels.filter(channel => channel.output === 'p1').map(channel => channel.column);
    await reader.rows({ columns: everything, at: 0, count: 1, maxBytes: 8*1024*1024 });
    expect(powers).toHaveLength(document.rows('devices').filter(row => row.value.class === 'Branch').length);
    const { samples: flows } = await reader.rows({ columns: powers, at: 0, count: 1, maxBytes: 8 * (1 + powers.length) });
    expect(Math.max(...[...flows.values].map(Math.abs)), 'The branches carry power.').toBeGreaterThan(0.01);
    // Every row reads back as GridKit wrote it: each bus's least voltage, read a packet at a time, is its results file's.
    const least = new Float64Array(ids.length).fill(Infinity);
    for (let from = 0; from < final.progress!.rows;) {
      const { samples } = await reader.rows({ columns: ids, from, maxBytes: 4*1024*1024 });
      for (const [index, value] of samples.values.entries()) least[index % ids.length] = Math.min(least[index % ids.length]!, value);
      from += samples.times.length;
    }
    const { samples: initial } = await reader.rows({ columns: ids, at: 0, count: 1, maxBytes: 1024*1024 });
    const column = voltages.findIndex(channel => channel.label === String(faulted));
    expect(initial.values[column]! - least[column]!, 'The faulted bus shows a voltage drop.').toBeGreaterThan(0.05);
    const results = (await run.artifacts).find(artifact => artifact.name === 'results')!;
    if (!('write' in results)) throw new Error('Expected a local CSV');
    let csv = '';
    await results.write(new WritableStream({ write: chunk => { csv += new TextDecoder().decode(chunk); } }));
    const [heading, ...rows] = csv.trim().split('\n').map(row => row.split(','));
    for (const [index, id] of ids.entries()) {
      const native = heading!.indexOf(id);
      expect(least[index]).toBe(Math.min(...rows.map(row => Number(row[native]))));
    }
    reader.close();
  });

  it('simulates exported function sources and signal buses', async () => {
    const { file, monitored_variables } = studyCase(JSON.stringify({ ...emptyCase(),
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
    }), solver.models, []);
    const final = await finish(solver.start({ ...studyFormat.create({ case: file.name }), monitored_variables, tmax: 0.1 }, [file]).updates());
    expect(final.state, final.state === 'failed' ? final.error.message : '').toBe('completed');
  });

  it('IEEE39: changing outputs reuses the case and state uploads', async () => {
    const { document, file } = studyCase(await libraryCase('IEEE39'), solver.models, []);
    const state = await stateOf('IEEE39');
    let sent = 0;
    const model = { name: file.name, open: () => { sent++; return file.open(); } };
    for (const output of ['Vr', 'Vi']) {
      const { monitored_variables } = caseReader.monitors(document, [{ collection: 'buses', output }]);
      const run = solver.start({ ...studyFormat.create({ case: file.name, state: state.name }), tmax: 0.1, monitored_variables }, [model, state]);
      const final = await finish(run.updates());
      expect(final.state, final.state === 'failed' ? final.error.message : '').toBe('completed');
      const reader = openReader(await run.results());
      try {
        const { samples } = await reader.rows({ columns: [`Bus_1_${output}`], from: 0, count: 1, maxBytes: 16 });
        expect(samples.values).toHaveLength(1);
      } finally { reader.close(); }
    }
    expect(sent).toBe(1);
    expect(state.sent).toBe(1);
  });
});
