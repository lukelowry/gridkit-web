import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { parseCase, type Case } from '@gridkit/library';
import { Models, solverInfoSchema } from '@gridkit/library/models';
import { settingsOf } from '../src/wasm/engine.js';
import { paths } from '../src/wasm/paths.js';
import { compiled, initialPower, libraryCase, libraryState, wholeReals } from './studies.js';

// The packaged engine, run as its worker runs it. WASM_MODULE points to DynamicSimulation.mjs: vitest --mode wasm.

/** A compiled case for a tenth of a second with its initial state, if given. */
async function run(model: Case, from?: unknown) {
  if (!process.env.WASM_MODULE) throw new Error('Set WASM_MODULE to the engine module path.');
  const url = pathToFileURL(resolve(process.env.WASM_MODULE));
  const read = async (file: string) => JSON.parse(await readFile(new URL(file, url), 'utf8')) as unknown;
  const [engine, models] = await Promise.all([read('versions.json'), read('component-manifest.json')]);
  const { file, channels } = compiled(model, new Models(solverInfoSchema.parse({ engine, models }).models));
  const { default: create } = await import(/* @vite-ignore */ url.href);
  // GridKit runs once in each instance of its module.
  const { FS, callMain } = await create({
    wasmBinary: await readFile(new URL('DynamicSimulation.wasm', url)),
    quit: (_status: number, cause: unknown) => { throw cause; },
  });
  FS.mkdir('/run');
  FS.mkdir(paths.files);
  FS.writeFile(`${paths.files}/a.case.json`, await file.open().text());
  if (from) FS.writeFile(`${paths.files}/a.state.json`, JSON.stringify(from));
  FS.writeFile(paths.solver, JSON.stringify(settingsOf({ tmax: 0.1, dt_monitor: 0.01, events: [],
    system_model_file: 'a.case.json', ...from ? { state_file: 'a.state.json' } : {} })));
  expect(callMain([paths.solver])).toBe(0);
  const bytes: Uint8Array = FS.readFile(paths.output), header = bytes.indexOf(10);
  const columns = new TextDecoder().decode(bytes.subarray(0, header)).split(','), rows = new DataView(bytes.buffer, bytes.byteOffset + header + 1);
  expect(columns.slice(1).sort()).toEqual(channels.map(channel => channel.column).sort());
  const row = (at: number) => Object.fromEntries(columns.map((column, index) => [column, rows.getFloat64(at + 8 * index, true)]));
  return { columns, first: row(0), last: row(rows.byteLength - 8 * columns.length) };
}

// The release checkout also contains the large cases published to R2.
const library = new URL('../../../library/', import.meta.url);
const cases = (await readdir(library, { recursive: true })).filter(path => path.endsWith('.case.json'));
it.each(cases)('starts %s from its default state with the packaged engine', async path => {
  const model = parseCase(await readFile(resolve(fileURLToPath(library), path), 'utf8'));
  const state = JSON.parse(await readFile(resolve(fileURLToPath(library), path.replace(/\.case\.json$/, '.state.json')), 'utf8'));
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
