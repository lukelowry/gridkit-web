import { inputFiles, inputs, withoutOutputs, type SolverFile } from 'formats';
import { SolverError } from 'solver';

/** Where a run keeps its files in GridKit's file system, and where it writes each of its outputs. */
export const paths = { files: '/files', study: '/run/study.solver.json', model: '/run/model', solver: '/run/solver' } as const;
/** What IDA says of itself: where it starts, and each step it accepts. It costs a run next to nothing, so every one writes it. */
const solverOutput = { source: 'solver', sampling: 'accepted_step', monitors: ['*'], output_file: paths.solver, output_format: 'binary' };
const plainName = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * A solver file as GridKit is given it here: each file it names where the run keeps it, and its outputs as numbers. No name reaches
 * outside.
 */
export function placed(solver: SolverFile): object {
  const files = inputFiles(solver).map(({ key, kind, name }) => {
    if (typeof name !== 'string' || !plainName.test(name)) throw new SolverError('invalid', `The solver file names no plain file as its ${key}.`);
    if (!name.endsWith(`.${kind}.msgpack`)) throw new SolverError('invalid', `Expected a packed GridKit ${kind}.`);
    return [key, `${paths.files}/${name}`] as const;
  });
  if (!files.some(([key]) => key === inputs.case)) throw new SolverError('invalid', 'Expected a packed GridKit case.');
  return { ...withoutOutputs(solver), ...Object.fromEntries(files), output_file: paths.model, output_format: 'binary', outputs: [solverOutput] };
}
