import { formats } from '../index.js';
import { defaultStudy } from '../src/study/study.js';
import { connectService, openReader, type Solver } from 'solver';
import { expect, it } from 'vitest';
import { conformance } from '../../../packages/solver/test/conformance.js';
import { compiled, initialPower, libraryCase, wholeReals } from './studies.js';

// The running local stack's solver service, held to the contract through the UI container that mounts it: `pnpm smoke`.
const base = new URL('/api/solver/', process.env.GRIDKIT_SMOKE_ORIGIN ?? 'http://127.0.0.1:8080').href;

/** A study of IEEE39 under a name the service has never been given, so each asks for the case once. */
const study = (tmax: number, dt_monitor: number) => async ({ models }: Solver) => {
  const { channels, file } = compiled(await libraryCase('IEEE39'), models);
  return {
    solver: { ...defaultStudy({ case: file.name }), tmax, dt_monitor, rel_tol: 1e-5 },
    files: [file],
    columns: channels.map(channel => channel.column),
  };
};

conformance('The solver service', {
  study: formats.study,
  connect: async () => (await connectService({ base }))!,
  quick: study(0.2, 0.002),
  long: study(10_000, 0.0001),
});

it('preserves signed and large whole real parameters in the native engine', async () => {
  const solver = (await connectService({ base }))!;
  try {
    const { file } = compiled(wholeReals, solver.models);
    const run = solver.start({ ...defaultStudy({ case: file.name }), tmax: 0.1 }, [file]);
    for await (const update of run.updates()) if (update.state === 'failed') throw new Error(update.error.message);
    const reader = openReader(await run.results());
    try {
      const { samples } = await reader.rows({ columns: Object.keys(initialPower), from: 0, count: 1, maxBytes: 24 }, AbortSignal.timeout(10_000));
      expect([...samples.values]).toEqual(Object.values(initialPower));
    } finally { reader.close(); }
  } finally { solver.close(); }
});
