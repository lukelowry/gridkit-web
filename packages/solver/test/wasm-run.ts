import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';
import { paths } from '../src/wasm/paths.ts';

export interface EngineInput {
  module: string;
  files: Record<string, string | Uint8Array>;
  solver: string;
}
export interface EngineResult {
  columns: string[];
  samples: Float64Array;
  first: Record<string, number>;
  last: Record<string, number>;
}

// GridKit runs once per worker, which also owns its Node listeners and WASM memory.
const { module, files, solver } = workerData as EngineInput;
const { default: create } = await import(module);
const { FS, callMain } = await create({
  wasmBinary: await readFile(new URL('DynamicSimulation.wasm', module)),
  quit: (_status: number, cause: unknown) => { throw cause; },
});
FS.mkdir('/run');
FS.mkdir(paths.files);
for (const [name, text] of Object.entries(files)) FS.writeFile(`${paths.files}/${name}`, text);
FS.writeFile(paths.solver, solver);
assert.equal(callMain([paths.solver]), 0);

const bytes: Uint8Array = FS.readFile(paths.output);
const header = bytes.indexOf(10);
const columns = new TextDecoder().decode(bytes.subarray(0, header)).split(',');
const rows = new DataView(bytes.buffer, bytes.byteOffset + header + 1, bytes.byteLength - header - 1);
const row = (at: number) => Object.fromEntries(columns.map((column, index) => [column, rows.getFloat64(at + 8 * index, true)]));
const samples = new Float64Array(bytes.slice(header + 1).buffer);
parentPort!.postMessage({ columns, samples, first: row(0), last: row(rows.byteLength - 8 * columns.length) } satisfies EngineResult,
  [samples.buffer]);
