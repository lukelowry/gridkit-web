/**
 * Where a run's files are in the engine's file system: the files its solver file names, the solver file, and its recording. Alone
 * in this module, so the engine's worker, started anew for every run, loads nothing else with it.
 */
export const paths = { files: '/files', solver: '/run/solver.json', output: '/run/rows' } as const;
