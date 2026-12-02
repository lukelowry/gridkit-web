import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CaseDocument, createCase, models, parseCase } from '@gridkit/library';
import { compile, solverFile, type Study } from '@gridkit/library/gridkit';
import { openReader, type RunUpdate, type Solver } from '@gridkit/solver';
import { connect } from '@gridkit/solver/http';

/**
 * Real cases, compiled by the UI, run on the running stack's solver beside its UI: `pnpm smoke`. Each run replaces its
 * retained run. The solver package holds the service to the solver contract; these hold the UI's case and solver files to GridKit.
 */
const base = new URL('/api/solver/', process.env.GRIDKIT_SMOKE_ORIGIN ?? 'http://127.0.0.1:8080').href;
const at = (name: string, kind: 'case' | 'state') => new URL(`../../../library/${name}/${name}.${kind}.json`, import.meta.url);
const open = async (name: string) => new CaseDocument(parseCase(await readFile(at(name, 'case'), 'utf8')));
/** A case's own state as a solver is given it, sent as it is kept, counting each time it is sent. */
async function stateOf(name: string) {
  const bytes = await readFile(at(name, 'state'));
  const state = { sent: 0, name: `${name}.${crypto.randomUUID()}.state.json`,
    open: () => { state.sent++; return new Blob([bytes], { type: 'application/json' }); } };
  return state;
}
async function finish(updates: AsyncIterable<RunUpdate>, each: (update: RunUpdate) => void = () => {}) {
  let last: RunUpdate | undefined;
  for await (const update of updates) { last = update; each(update); }
  return last!;
}

describe('studies GridKit runs', { timeout: 300_000 }, () => {
  let solver: Solver;
  beforeAll(async () => { solver = (await connect({ base }))!; expect(solver).not.toBeNull(); });
  afterAll(() => solver?.close());

  for (const [name, faulted] of [['IEEE39', 16], ['WECC240', 4005]] as const) it(`${name}: a fault runs, streams, and reads back exactly`, async () => {
    const document = await open(name), state = await stateOf(name), duration = 2;
    const study: Study = { tmax: duration, dt_monitor: 0.002, events: [
      { type: 'fault_on', time: 0.5, bus: faulted, R: 0.001, X: 0.02 }, { type: 'fault_off', time: 0.65, bus: faulted }] };
    // The branches' real power, as a flow mapped to it asks every run to record.
    const { channels, file } = compile(document, [{ collection: 'devices', class: 'Branch', output: 'p1' }]);
    const run = solver.start(solverFile(study, { case: file.name, state: state.name }), [file, state]);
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

    // Every column this UI compiled is one GridKit recorded, the branches' power among them, which carries the case's flows.
    const everything = channels.map(channel => channel.column), powers = channels.filter(channel => channel.output === 'p1').map(channel => channel.column);
    await reader.rows({ columns: everything, at: 0, count: 1, maxBytes: 8*1024*1024 });
    expect(powers).toHaveLength(document.rows('devices').filter(row => row.value.class === 'Branch').length);
    const { samples: flows } = await reader.rows({ columns: powers, at: 0, count: 1, maxBytes: 8 * (1 + powers.length) });
    expect(Math.max(...[...flows.values].map(Math.abs)), 'The branches carry power.').toBeGreaterThan(0.01);
    // The coarsest level the run holds keeps the native recording's minimum exactly: its whole buckets in a few entries, and the rows
    // past them, as latkit reads them, from level 0.
    const recorded = final.progress!.rows;
    let level = 0;
    while (8 ** (level + 1) <= recorded) level++;
    expect(level, 'The run reaches a coarse level.').toBeGreaterThan(0);
    const count = Math.floor(recorded / 8 ** level), past = recorded - count * 8 ** level;
    const { block } = await reader.entries({ columns: ids, level, first: 0, count, maxBytes: 16 * count * (1 + ids.length) });
    if (block.kind !== 'envelope') throw new Error('A coarse level reads as an envelope.');
    const least = new Float64Array(ids.length).fill(Infinity);
    for (const [index, value] of block.minimum.entries()) least[index % ids.length] = Math.min(least[index % ids.length]!, value);
    if (past) {
      const { samples: tail } = await reader.rows({ columns: ids, from: count * 8 ** level, count: past, maxBytes: 8 * past * (1 + ids.length) });
      for (const [index, value] of tail.values.entries()) least[index % ids.length] = Math.min(least[index % ids.length]!, value);
    }
    const { samples: initial } = await reader.rows({ columns: ids, at: 0, count: 1, maxBytes: 1024*1024 });
    const column = voltages.findIndex(channel => channel.label === String(faulted));
    expect(initial.values[column]! - least[column]!, 'The faulted bus shows a voltage drop.').toBeGreaterThan(0.05);
    const results = (await run.artifacts).find(artifact => artifact.name === 'results')!;
    const [heading, ...rows] = (await (await fetch('href' in results ? results.href : '')).text()).trim().split('\n').map(row => row.split(','));
    for (const [index, id] of ids.entries()) {
      const native = heading!.indexOf(id);
      expect(least[index]).toBe(Math.min(...rows.map(row => Number(row[native]))));
    }
    reader.close();
  });

  it.runIf(models.some(model => model.id === 'FunctionSignalSource'))('simulates exported function sources and signal buses', async () => {
    const document = new CaseDocument(parseCase(JSON.stringify({ ...createCase(),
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
    })));
    const { file } = compile(document, []);
    const final = await finish(solver.start(solverFile({ tmax: 0.1, dt_monitor: 0.01 }, { case: file.name }), [file]).updates());
    expect(final.state, final.state === 'failed' ? final.error.message : '').toBe('completed');
  });

  it('IEEE39: runs from the state file its solver file names, sent as it was given, and sends neither file again', async () => {
    const document = await open('IEEE39'), { file } = compile(document, []), state = await stateOf('IEEE39');
    for (const tmax of [0.1, 0.2]) {
      const run = solver.start(solverFile({ tmax, dt_monitor: 0.01 }, { case: file.name, state: state.name }), [file, state]);
      const final = await finish(run.updates());
      expect(final.state, final.state === 'failed' ? final.error.message : '').toBe('completed');
      // What ran names the state where the service keeps it.
      const settings = (await run.artifacts).find(artifact => artifact.name === 'solver')!;
      expect((await (await fetch('href' in settings ? settings.href : '')).json()).state_file).toContain(state.name);
    }
    expect(state.sent).toBe(1);
  });
});
