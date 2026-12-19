import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { openReader, openSolver } from 'solver';
import { defaultStudy } from '../src/study/study.js';
import { settingsOf } from '../src/wasm/engine.js';
import { libraryCase, libraryState, runWasm, studyCase } from './studies.js';

// Local comparison of the Compose solver and the packaged static site on the very same input bytes.
const config = new URL('../../../apps/web/dist/static/config.json', import.meta.url);
const { solvers } = JSON.parse(await readFile(config, 'utf8'));
const module = new URL(solvers[0].address, config).href;

it.each([['IEEE39', 16], ['WECC240', 4005]] as const)('%s native and WASM fault traces agree', async (name, bus) => {
  const solver = await openSolver({ kind: 'http', address: process.env.GRIDKIT_SMOKE_SOLVER! });
  try {
    const { file, monitored_variables } = studyCase(await libraryCase(name), solver.formats.get('gridkit')!.models, []);
    const state = JSON.stringify(await libraryState(name)), model = file.open();
    const stateName = crypto.randomUUID() + '.state.json';
    const settings = { ...defaultStudy({ case: file.name, state: stateName }), monitored_variables,
      tmax: 0.2, dt_monitor: 0.01, rel_tol: 1e-7, events: [
        { type: 'fault_on', bus, time: 0.05, R: 0.001, X: 0.02 }, { type: 'fault_off', bus, time: 0.1 },
      ] };
    const wasm = await runWasm({ module, solver: JSON.stringify(settingsOf(settings)),
      files: { [file.name]: new Uint8Array(await model.arrayBuffer()), [stateName]: state } });
    const run = solver.start(settings, [{ name: file.name, open: () => model }, { name: stateName, open: () => new Blob([state]) }]);
    for await (const update of run.updates()) if (update.state === 'failed') throw new Error(update.error.message);
    const reader = openReader(await run.results());
    try {
      const columns = wasm.columns.slice(1), stride = wasm.columns.length;
      const { rows, samples } = await reader.rows({ columns, from: 0, maxBytes: 8 << 20 });
      expect(rows).toBeGreaterThan(10);
      expect(samples.times.length).toBe(rows);
      expect(wasm.samples.length).toBe(rows * stride);
      let worst = 0;
      for (let r = 0; r < rows; r++) {
        expect(samples.times[r]).toBeCloseTo(wasm.samples[r * stride]!, 10);
        for (let c = 0; c < columns.length; c++) {
          const actual = samples.values[r * columns.length + c]!, expected = wasm.samples[r * stride + 1 + c]!;
          worst = Math.max(worst, Math.abs(actual - expected) / Math.max(1, Math.abs(expected)));
        }
      }
      expect(worst).toBeLessThan(1e-5);
    } finally { reader.close(); await run.release(); }
  } finally { solver.close(); }
}, 120_000);
