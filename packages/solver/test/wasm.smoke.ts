import { readFile, readdir } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { expect, it } from 'vitest';
import { parseCase, type Case } from '@gridkit/library';
import { defaultStudy, type SolverFile } from '@gridkit/library/gridkit';
import { Models, solverInfoSchema } from '@gridkit/library/models';
import { solverSettings } from '../src/settings.js';
import { settingsOf } from '../src/wasm/engine.js';
import type { EngineInput, EngineResult } from './wasm-run.ts';
import { compiled, initialPower, libraryCase, libraryState, wholeReals } from './studies.js';

const configUrl = new URL('../../../apps/static/dist/portable/config.json', import.meta.url);
const config = JSON.parse(await readFile(configUrl, 'utf8'));
const solver = solverSettings.parse(config.solver);
if (solver.kind !== 'gridkit-wasm') throw new Error('The portable site must use GridKit WASM.');
const url = new URL(solver.module, configUrl);

/** A compiled case for a tenth of a second with its initial state, if given. */
async function run(model: Case, from?: unknown, study: SolverFile = { ...defaultStudy(), tmax: 0.1 }) {
  const read = async (file: string) => JSON.parse(await readFile(new URL(file, url), 'utf8')) as unknown;
  const [engine, models] = await Promise.all([read('versions.json'), read('component-manifest.json')]);
  const { file, channels } = compiled(model, new Models(solverInfoSchema.parse({ engine, models }).models));
  const input: EngineInput = {
    module: url.href,
    files: { 'a.case.json': await (await file.open()).text(), ...from ? { 'a.state.json': JSON.stringify(from) } : {} },
    solver: JSON.stringify(settingsOf({ ...study, system_model_file: 'a.case.json', ...(from ? { state_file: 'a.state.json' } : {}) })),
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
  expect(result.columns.slice(1).sort()).toEqual(channels.map(channel => channel.column).sort());
  return result;
}

// The release checkout also contains the large cases published to R2.
const library = new URL('../../../library/', import.meta.url);
const cases = (await readdir(library, { recursive: true })).filter(path => path.endsWith('.case.json'));
it.each(cases)('starts %s from its default state with the packaged engine', async path => {
  const model = parseCase(await readFile(resolve(fileURLToPath(library), path), 'utf8'));
  const state = JSON.parse(await readFile(resolve(fileURLToPath(library), dirname(path), 'states', basename(path, '.case.json') + '.state.json'), 'utf8'));
  const { last } = await run(model, state);
  expect(last.t).toBeCloseTo(0.1);
}, 120_000);

it('preserves signed and large whole real parameters in the WASM engine', async () => {
  const { first } = await run(wholeReals);
  expect(first).toMatchObject(initialPower);
});

it('starts each bus where the state its solver file names puts it, and flat without one', async () => {
  const model = await libraryCase('IEEE39'), state = await libraryState('IEEE39');
  const bus = state.buses['1']!, [flat, given] = await Promise.all([run(model), run(model, state)]);
  expect(given.first.Bus_1_Vm).toBeCloseTo(Math.hypot(bus.Vr, bus.Vi), 6);
  expect(given.first.Bus_1_Va).toBeCloseTo(Math.atan2(bus.Vi, bus.Vr), 6);
  expect(Math.abs(flat.first.Bus_1_Va!)).toBeLessThan(1e-3);
});

it('runs imported settings with an omitted tolerance and an unfamiliar object', async () => {
  const study = { tmax: 0.1, dt_monitor: 0.02, events: [], max_steps: 0, future: { nested: [0, false] } };
  const result = await run(await libraryCase('IEEE39'), undefined, study);
  expect(result.last.t).toBeCloseTo(0.1);
});
