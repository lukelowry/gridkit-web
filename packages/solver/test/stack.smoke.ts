import { openSolver, openReader, type Solver } from 'solver';
import { defaultStudy } from '../src/study/study.js';
import { expect, it } from 'vitest';
import { conformance } from './conformance.js';
import { studyCase, initialPower, libraryCase, wholeReals } from './studies.js';

// Run exactly the same contract through Compose and through an approved Connect session.
const base = process.env.GRIDKIT_SMOKE_SOLVER!;

/** A study of IEEE39 under a name the service has never been given, so each asks for the case once. */
const study = (tmax: number, dt_monitor: number) => async (solver: Solver) => {
  const { channels, file, monitored_variables } = studyCase(await libraryCase('IEEE39'), solver.formats.get('gridkit')!.models);
  return {
    solver: { ...defaultStudy({ case: file.name }), monitored_variables, tmax, dt_monitor, rel_tol: 1e-5 },
    files: [file],
    columns: channels.map(channel => channel.column),
  };
};

conformance('The solver service', {
  connect: () => openSolver({ kind: 'http', address: base }),
  quick: study(0.2, 0.002),
  long: study(10_000, 0.0001),
});

it('preserves signed and large whole real parameters in the native engine', async () => {
  const solver = await openSolver({ kind: 'http', address: base });
  try {
    const { file, monitored_variables } = studyCase(wholeReals, solver.formats.get('gridkit')!.models);
    const run = solver.start({ ...defaultStudy({ case: file.name }), monitored_variables, tmax: 0.1 }, [file]);
    for await (const update of run.updates()) if (update.state === 'failed') throw new Error(update.error.message);
    const reader = openReader(await run.results());
    try {
      const { samples } = await reader.rows({ columns: Object.keys(initialPower), from: 0, count: 1, maxBytes: 24 }, AbortSignal.timeout(10_000));
      expect([...samples.values]).toEqual(Object.values(initialPower));
    } finally { reader.close(); }
  } finally { solver.close(); }
});
