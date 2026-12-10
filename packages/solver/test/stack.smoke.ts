import { solverFile } from '@gridkit/library/gridkit';
import { connect } from '../src/http/index.js';
import { openReader, type Solver } from '../src/index.js';
import { expect, it } from 'vitest';
import { conformance } from './conformance.js';
import { compiled, initialPower, libraryCase, wholeReals } from './studies.js';

// The running local stack's solver service, held to the contract through the UI container that mounts it: `pnpm smoke`.
const base = new URL('/api/solver/', process.env.GRIDKIT_SMOKE_ORIGIN ?? 'http://127.0.0.1:8080').href;

/** A study of IEEE39 under a name the service has never been given, so each asks for the case once. */
const study = (tmax: number, dt_monitor: number) => async ({ models }: Solver) => {
  const { channels, file } = compiled(await libraryCase('IEEE39'), models);
  return {
    solver: solverFile({ tmax, dt_monitor, rel_tol: 1e-5 }, { case: file.name }),
    files: [file],
    columns: channels.map(channel => channel.column),
  };
};

conformance('The solver service', {
  connect: async () => (await connect({ base }))!,
  quick: study(0.2, 0.002),
  long: study(10_000, 0.0001),
});

it('preserves signed and large whole real parameters in the native engine', async () => {
  const solver = (await connect({ base }))!;
  try {
    const { file } = compiled(wholeReals, solver.models);
    const run = solver.start(solverFile({ tmax: 0.1, dt_monitor: 0.01 }, { case: file.name }), [file]);
    for await (const update of run.updates()) if (update.state === 'failed') throw new Error(update.error.message);
    const reader = openReader(await run.results());
    try {
      const { samples } = await reader.rows({ columns: Object.keys(initialPower), from: 0, count: 1, maxBytes: 24 }, AbortSignal.timeout(10_000));
      expect([...samples.values]).toEqual(Object.values(initialPower));
    } finally { reader.close(); }
  } finally { solver.close(); }
});
