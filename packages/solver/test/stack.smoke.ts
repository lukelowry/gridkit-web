import { readFile } from 'node:fs/promises';
import { connect } from '../src/http/index.js';
import { conformance } from './conformance.js';

// The running local stack's solver service, held to the contract through the UI container that mounts it: `pnpm smoke`.
const base = new URL('/api/solver/', process.env.GRIDKIT_SMOKE_ORIGIN ?? 'http://127.0.0.1:8080').href;

/** IEEE39 as GridKit reads it, recording every output; the UI's compile wrote it. */
const model = await readFile(new URL('./ieee39.model.json', import.meta.url));
/** A study of it under a name the service has never been given, so each asks for the case once. */
const study = (tmax: number, dt_monitor: number) => async () => {
  const name = `${crypto.randomUUID()}.case.json`;
  return {
    solver: { tmax, dt_monitor, rel_tol: 1e-5, abs_tol: 1e-5, max_steps: Number.MAX_SAFE_INTEGER, events: [], system_model_file: name },
    files: [{ name, open: () => new Blob([model], { type: 'application/json' }) }],
    columns: ['Bus_1_Vm', 'Bus_2_Vm', 'Bus_3_Vm'],
  };
};

conformance('The solver service', {
  connect: async () => (await connect({ base }))!,
  quick: study(0.2, 0.002),
  long: study(10_000, 0.0001),
});
