import { openSolver, type Solver } from 'solver';
import { defaultStudy } from '../src/study/study.js';
import { conformance } from './conformance.js';
import { studyCase, libraryCase } from './studies.js';

// Run exactly the same contract through Compose and through an approved Connect session.
const base = process.env.GRIDKIT_SMOKE_SOLVER!;

/** A study of IEEE39 under a name the service has never been given, so each asks for the case once. */
const study = (tmax: number, dt_monitor: number) => async (solver: Solver) => {
  const { channels, file, monitored_variables } = studyCase(await libraryCase('IEEE39'), solver.models);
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
