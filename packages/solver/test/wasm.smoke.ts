import { Worker } from 'node:worker_threads';
import type { EngineInput, EngineResult } from './wasm-run.ts';
import { modelsSchema, Models } from '../src/model/models.js';
import { parsePartition } from '../src/model/partition.js';
import { stateIssues } from '../src/model/state.js';
import { readFile } from 'node:fs/promises';
import { assert, expect, it } from 'vitest';
import { type SolverFile } from 'solver';
import { defaultStudy } from '../src/study/study.js';
import { settingsOf } from '../src/wasm/engine.js';
import { studyCase, libraryCase, libraryPartition, libraryState } from './studies.js';

const url = new URL(process.env.GRIDKIT_SMOKE_SOLVER!);

const read = async (file: string) => JSON.parse(await readFile(new URL(file, url), 'utf8')) as unknown;
const models = new Models(modelsSchema.parse(await read('component-manifest.json')));

function runWasm(input: EngineInput) {
  return new Promise<EngineResult>((resolve, reject) => {
    const worker = new Worker(new URL('./wasm-run.ts', import.meta.url), { workerData: input });
    let output: EngineResult | undefined;
    worker.once('message', (message: EngineResult) => { output = message; });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code === 0 && output) resolve(output);
      else reject(new Error(`GridKit worker exited with code ${code} before completing its run.`));
    });
  });
}

function prepare(text: string, from?: unknown) {
  const { document, packed, channels, monitored_variables } = studyCase(text, models);
  const files = { 'a.case.msgpack': packed, ...from ? { 'a.state.json': JSON.stringify(from) } : {} };
  return { document, monitored_variables, files, columns: channels.map(channel => channel.column).sort() };
}

async function run({ files, columns, monitored_variables }: ReturnType<typeof prepare>, study: SolverFile = { ...defaultStudy(), tmax: 0.1 }, partition?: string) {
  const settings = { ...study, monitored_variables, system_model_file: 'a.case.msgpack', ...files['a.state.json'] && { state_file: 'a.state.json' },
    ...partition !== undefined && { partition_file: 'a.partition.json' } };
  const result = await runWasm({
    module: url.href, solver: JSON.stringify(settingsOf(settings)),
    files: { ...files, ...partition !== undefined && { 'a.partition.json': partition } },
  });
  expect(result.columns.slice(1).sort()).toEqual(columns);
  return result;
}

it.each(['IEEE39', 'WECC240'])('runs %s from its default state with and without its partition', async name => {
  const model = await libraryCase(name), state = await libraryState(name);
  const input = prepare(model, state), { document } = input;
  expect(stateIssues(document, state)).toEqual([]);
  const partition = await libraryPartition(name);
  parsePartition(JSON.parse(partition), document);
  expect((await run(input)).last.t).toBeCloseTo(0.1);
  expect((await run(input, undefined, partition)).last.t).toBeCloseTo(0.1);
}, 180_000);

it('starts each bus where the state its solver file names puts it, and flat without one', async () => {
  const model = await libraryCase('IEEE39'), state = await libraryState('IEEE39');
  const bus = state.buses['1']!, [flat, given] = await Promise.all([run(prepare(model)), run(prepare(model, state))]);
  assert(typeof bus.Vr === 'number' && typeof bus.Vi === 'number');
  expect(given.first.Bus_1_Vm).toBeCloseTo(Math.hypot(bus.Vr, bus.Vi), 6);
  expect(given.first.Bus_1_Va).toBeCloseTo(Math.atan2(bus.Vi, bus.Vr), 6);
  expect(Math.abs(flat.first.Bus_1_Va!)).toBeLessThan(1e-3);
});

it('runs imported settings with an omitted tolerance and an unfamiliar object', async () => {
  const study = { tmax: 0.1, dt_monitor: 0.02, events: [], max_steps: 0, future: { nested: [0, false] } };
  const result = await run(prepare(await libraryCase('IEEE39')), study);
  expect(result.last.t).toBeCloseTo(0.1);
});
