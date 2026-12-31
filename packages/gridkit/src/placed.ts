import { inputFiles, inputs, withoutOutputs, type SolverFile } from 'formats';
import { SolverError } from 'solver';

/** Where a run keeps its files in GridKit's file system. */
export const paths = { files: '/files', solver: '/run/study.solver.json', output: '/run/rows', ida: '/run/ida' } as const;
const plainName = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * A solver file as GridKit is given it here: each file it names where the run keeps it, its output as numbers, and IDA's diagnostics
 * where it asks for any. No name reaches outside.
 */
export function placed(solver: SolverFile): object {
  const files = inputFiles(solver).map(({ key, kind, name }) => {
    if (typeof name !== 'string' || !plainName.test(name)) throw new SolverError('invalid', `The solver file names no plain file as its ${key}.`);
    if (!name.endsWith(`.${kind}.msgpack`)) throw new SolverError('invalid', `Expected a packed GridKit ${kind}.`);
    return [key, `${paths.files}/${name}`] as const;
  });
  if (!files.some(([key]) => key === inputs.case)) throw new SolverError('invalid', 'Expected a packed GridKit case.');
  return { ...withoutOutputs(solver), ...Object.fromEntries(files), output_file: paths.output, output_format: 'binary',
    ...solver.ida_output_file !== undefined && { ida_output_file: paths.ida } };
}
