import { modelsSchema, Models } from '../src/model/models.js';
import { network } from '../src/model/network.js';
import { parsePartition } from '../src/model/partition.js';
import { parseCase } from '../src/model/case.js';
import { parseState, stateIssues, type State } from '../src/model/state.js';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { assert, expect, it } from 'vitest';
import { CaseDocument, type Case, type SolverFile } from 'solver';
import { defaultStudy } from '../src/study/study.js';
import { cases, library } from '../../../packages/library/test/inventory.js';
import { settingsOf } from '../src/wasm/engine.js';
import type { EngineInput, EngineResult } from './wasm-run.ts';
import { compiled, initialPower, libraryCase, libraryState, wholeReals } from './studies.js';

const configUrl = new URL('../../../deploy/static/dist/config.json', import.meta.url);
const config = JSON.parse(await readFile(configUrl, 'utf8'));
expect(config.solvers, 'The static site must ship only GridKit WASM').toEqual([{
  name: 'GridKit', kind: 'wasm', address: expect.stringMatching(/^engines\/gridkit\/[0-9a-f]{64}\/DynamicSimulation\.mjs$/),
}]);
const url = new URL(config.solvers[0].address, configUrl);

const read = async (file: string) => JSON.parse(await readFile(new URL(file, url), 'utf8')) as unknown;
const models = new Models(modelsSchema.parse(await read('component-manifest.json')));

it('ships the GridKit state fields used by standalone solvers', async () => {
  const fields = JSON.parse(await readFile(new URL('../engines/python/state-fields.json', import.meta.url), 'utf8'));
  const expected = Object.fromEntries([...models].map(model => [
    model.class, [...new Set([...model.initial_values, ...model.inputs, ...model.outputs].map(field => field.name))].sort(),
  ]));
  expect(fields, 'Run pnpm sync:state-fields after pnpm build:web').toEqual(expected);
});

/** Reuse exactly the same case, state and channels across the runs being compared. */
async function prepare(model: Case, from?: unknown) {
  const { file, channels } = compiled(model, models);
  const files = { 'a.case.json': await (await file.open()).text(), ...from ? { 'a.state.json': JSON.stringify(from) } : {} };
  return { files, columns: channels.map(channel => channel.column).sort() };
}

async function run({ files, columns }: Awaited<ReturnType<typeof prepare>>, study: SolverFile = { ...defaultStudy(), tmax: 0.1 }, partition?: string) {
  const settings = { ...study, system_model_file: 'a.case.json', ...files['a.state.json'] && { state_file: 'a.state.json' },
    ...partition !== undefined && { partition_file: 'a.partition.json' } };
  const input: EngineInput = {
    module: url.href, solver: JSON.stringify(settingsOf(settings)),
    files: { ...files, ...partition !== undefined && { 'a.partition.json': partition } },
  };
  const result = await new Promise<EngineResult>((resolve, reject) => {
    const worker = new Worker(new URL('./wasm-run.ts', import.meta.url), { workerData: input });
    let output: EngineResult | undefined;
    worker.once('message', (message: EngineResult) => { output = message; });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code === 0 && output) resolve(output);
      else reject(new Error(`GridKit worker exited with code ${code} before completing its run.`));
    });
  });
  expect(result.columns.slice(1).sort()).toEqual(columns);
  return result;
}

/** Public cases must carry the complete operating point for this exact engine. */
function checkLibraryFiles(model: Case, state: State) {
  for (const header of [model.header, state.header])
    expect(header).toMatchObject({ format_version: 0.2, format_revision: 0 });
  expect(Object.keys(state.header).sort()).toEqual(['description', 'format_revision', 'format_version']);
  expect(model).not.toHaveProperty('monitors');
  const document = new CaseDocument(network, model, models);
  expect(stateIssues(document, state)).toEqual([]);
  expect(Object.keys(state.devices).length).toBe(model.devices.length);
  for (const { number } of model.buses) {
    const bus = state.buses[number]!;
    assert(Object.keys(bus).length === 2 && Number.isFinite(bus.Vr) && Number.isFinite(bus.Vi), 'Invalid bus state ' + number);
  }
  const fields = new Map([...models].map(m =>
    [m.class, new Set([...m.initial_values, ...m.inputs, ...m.outputs].map(field => field.name))]));
  for (const device of model.devices) {
    const names = fields.get(device.class), entry = state.devices[device.id];
    assert(names && entry && Object.keys(entry).length === names.size, 'Incomplete state for ' + device.id);
    for (const key of names) {
      assert(key === 'in_service' ? typeof entry[key] === 'boolean' : Number.isFinite(entry[key]), device.id + '.' + key);
    }
    for (const key of Object.keys(device.params))
      assert(models.get(device.class)!.parameters.some(field => field.name === key), device.id + ' has unknown parameter ' + key);
  }
  return document;
}

it.each(cases)('starts $path from its default state and checks every partition', async ({ path, stem, states, partitions }) => {
  const model = parseCase(await readFile(join(library, path), 'utf8'));
  const start = states.find(file => file.stem === stem);
  assert(start, 'Missing default state for ' + path);
  const state = parseState(await readFile(join(library, start.path), 'utf8'));
  const document = checkLibraryFiles(model, state);
  const input = await prepare(model, state);
  const { last } = await run(input);
  expect(last.t).toBeCloseTo(0.1);
  for (const { path: file } of partitions) {
    const partition = await readFile(join(library, file), 'utf8');
    parsePartition(partition, document);
    const result = await run(input, undefined, partition);
    expect(result.last.t, file).toBeCloseTo(last.t!);
    let maxError = 0;
    for (const { number } of model.buses) {
      const column = `Bus_${number}_Vm`;
      maxError = Math.max(maxError, Math.abs(result.last[column]! - last[column]!));
    }
    expect(maxError, file).toBeLessThan(1e-6);
  }
}, 180_000);

it('preserves signed and large whole real parameters in the WASM engine', async () => {
  const { first } = await run(await prepare(wholeReals));
  expect(first).toMatchObject(initialPower);
});

it('starts each bus where the state its solver file names puts it, and flat without one', async () => {
  const model = await libraryCase('IEEE39'), state = await libraryState('IEEE39');
  const bus = state.buses['1']!, [flat, given] = await Promise.all([run(await prepare(model)), run(await prepare(model, state))]);
  expect(given.first.Bus_1_Vm).toBeCloseTo(Math.hypot(bus.Vr, bus.Vi), 6);
  expect(given.first.Bus_1_Va).toBeCloseTo(Math.atan2(bus.Vi, bus.Vr), 6);
  expect(Math.abs(flat.first.Bus_1_Va!)).toBeLessThan(1e-3);
});

it('runs imported settings with an omitted tolerance and an unfamiliar object', async () => {
  const study = { tmax: 0.1, dt_monitor: 0.02, events: [], max_steps: 0, future: { nested: [0, false] } };
  const result = await run(await prepare(await libraryCase('IEEE39')), study);
  expect(result.last.t).toBeCloseTo(0.1);
});
