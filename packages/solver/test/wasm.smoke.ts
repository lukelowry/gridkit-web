import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { settingsOf } from '../src/wasm/gridkit.js';

// WASM_MODULE points to DynamicSimulation.mjs. Run with vitest --mode wasm.
it('runs IEEE39 with the packaged engine', async () => {
  if (!process.env.WASM_MODULE) throw new Error('Set WASM_MODULE to the engine module path.');
  const url = pathToFileURL(resolve(process.env.WASM_MODULE));
  const { default: create } = await import(/* @vite-ignore */ url.href);
  const { FS, callMain } = await create({
    wasmBinary: await readFile(new URL('DynamicSimulation.wasm', url)),
    quit: (_status: number, cause: unknown) => { throw cause; },
  });
  FS.writeFile('/model.json', await readFile(new URL('./ieee39.model.json', import.meta.url)));
  const study = settingsOf({ tmax: 0.1, dt_monitor: 0.01, events: [] }, '/model.json', '/rows');
  FS.writeFile('/study.json', JSON.stringify(study));
  expect(callMain(['/study.json'])).toBe(0);
  const bytes: Uint8Array = FS.readFile('/rows');
  const columns = new TextDecoder().decode(bytes.subarray(0, bytes.indexOf(10))).split(',');
  expect(columns).toContain('Bus_1_Vm');
  const lastRow = bytes.length - 8 * columns.length;
  expect(new DataView(bytes.buffer, bytes.byteOffset).getFloat64(lastRow, true)).toBeCloseTo(0.1);
});
