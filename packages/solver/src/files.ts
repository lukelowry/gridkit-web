import { SolverError, type SolverFile } from './index.js';

/** A file's name as a solver keeps it: a plain name, never a path. */
const plain = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * The files a solver file names, each by the key that names it: every key ending in `_file` but `output_file`, which is the
 * solver's own. A name that is not a plain file name is refused, so no solver file reaches outside what its solver keeps.
 */
export function namedFiles(solver: SolverFile): Map<string, string> {
  const named = new Map<string, string>();
  for (const [key, name] of Object.entries(solver)) {
    if (!key.endsWith('_file') || key === 'output_file') continue;
    if (typeof name !== 'string' || !plain.test(name)) throw new SolverError('invalid', `The solver file names no plain file as its ${key}.`);
    named.set(key, name);
  }
  return named;
}
