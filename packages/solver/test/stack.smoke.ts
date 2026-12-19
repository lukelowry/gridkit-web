import { openSolver } from 'solver';
import { defaultStudy } from '../src/study/study.js';
import { conformance } from './conformance.js';
import { studyCase, libraryCase } from './studies.js';

// Run exactly the same contract through Compose and through an approved Connect session.
const base = process.env.GRIDKIT_SMOKE_SOLVER!;

conformance('The solver service', {
  connect: () => openSolver({ kind: 'http', address: base }),
  async quick(solver) {
    const { channels, file, monitored_variables } = studyCase(await libraryCase('IEEE39'), solver.models);
    return {
      solver: { ...defaultStudy({ case: file.name }), monitored_variables, tmax: 0.2, dt_monitor: 0.002, rel_tol: 1e-5 },
      files: [file],
      columns: channels.map(channel => channel.column),
    };
  },
  async long(solver) {
    // Cancellation drains rows already recorded. Time and one voltage stay under 46 MiB even for the full study.
    const { file } = studyCase(await libraryCase('IEEE39'), solver.models, []);
    return {
      solver: { ...defaultStudy({ case: file.name }), monitored_variables: { Bus: { '1': ['Vm'] } }, tmax: 300, dt_monitor: 0.0001 },
      files: [file],
      columns: ['Bus_1_Vm'],
    };
  },
});
