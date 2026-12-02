import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { settingsOf } from '../src/wasm/engine.js';
import { paths } from '../src/wasm/paths.js';

// The packaged engine, run as its worker runs it. WASM_MODULE points to DynamicSimulation.mjs: vitest --mode wasm.
const model = await readFile(new URL('./ieee39.model.json', import.meta.url));
const state = JSON.parse(await readFile(new URL('../../../library/IEEE39/IEEE39.state.json', import.meta.url), 'utf8')) as { buses: Record<string, { Vr: number; Vi: number }> };

/** IEEE39 for a tenth of a second, from `from` where it is given one: the columns recorded, and the first and last rows. */
async function run(from?: unknown) {
  if (!process.env.WASM_MODULE) throw new Error('Set WASM_MODULE to the engine module path.');
  const url = pathToFileURL(resolve(process.env.WASM_MODULE));
  const { default: create } = await import(/* @vite-ignore */ url.href);
  // GridKit runs once in each instance of its module.
  const { FS, callMain } = await create({
    wasmBinary: await readFile(new URL('DynamicSimulation.wasm', url)),
    quit: (_status: number, cause: unknown) => { throw cause; },
  });
  FS.mkdir('/run');
  FS.mkdir(paths.files);
  FS.writeFile(`${paths.files}/a.case.json`, model);
  if (from) FS.writeFile(`${paths.files}/a.state.json`, JSON.stringify(from));
  FS.writeFile(paths.solver, JSON.stringify(settingsOf({ tmax: 0.1, dt_monitor: 0.01, events: [],
    system_model_file: 'a.case.json', ...from ? { state_file: 'a.state.json' } : {} })));
  expect(callMain([paths.solver])).toBe(0);
  const bytes: Uint8Array = FS.readFile(paths.output), header = bytes.indexOf(10);
  const columns = new TextDecoder().decode(bytes.subarray(0, header)).split(','), rows = new DataView(bytes.buffer, bytes.byteOffset + header + 1);
  const row = (at: number) => Object.fromEntries(columns.map((column, index) => [column, rows.getFloat64(at + 8 * index, true)]));
  return { columns, first: row(0), last: row(rows.byteLength - 8 * columns.length) };
}

it('runs IEEE39 with the packaged engine', async () => {
  const { columns, last } = await run();
  expect(columns).toContain('Bus_1_Vm');
  expect(last.t).toBeCloseTo(0.1);
});

it('starts a run from the state file its solver file names', async () => {
  const lowered = { ...state, buses: Object.fromEntries(Object.entries(state.buses).map(([bus, { Vr, Vi }]) => [bus, { Vr: 0.97 * Vr, Vi: 0.97 * Vi }])) };
  const [own, given, changed] = await Promise.all([run(), run(state), run(lowered)]);
  // The case's own state is this state: naming it changes nothing, and a different one changes where the run starts.
  expect(given.first.Bus_1_Vm).toBe(own.first.Bus_1_Vm);
  expect(changed.first.Bus_1_Vm).toBeLessThan(0.99 * own.first.Bus_1_Vm!);
});
