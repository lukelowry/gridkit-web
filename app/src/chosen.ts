import { defaultStudy, named, type SolverFile } from 'formats';
import { pickedCases, type LibraryCase } from 'library';
import type { TraceKeys } from 'monitor';
import type { Mappings } from 'network';
import { openSolverFile } from 'study';
import { caseKept } from './kept.js';
import type { CaseSource, Workspace } from './workspace.svelte.js';

/** A case to open, the solver file it opens with, and its mappings and what it plots where it had any. */
export interface ChosenCase { readonly entry: LibraryCase; readonly study: SolverFile; readonly mappings?: Mappings; readonly plot?: TraceKeys }

/** The case `source` names, with the solver file given or kept, else a new one from its first state or the one chosen. */
export async function chosenCase(source: CaseSource, find: Workspace['find']): Promise<ChosenCase> {
  if ('kept' in source) return caseKept(source.kept, find);
  let entry: LibraryCase, { state } = source as Extract<typeof source, { entry: unknown }>;
  if ('entry' in source) ({ entry } = source);
  else {
    const { files } = source, solvers = files.filter(file => named(file.name)?.kind === 'solver');
    if (solvers.length > 1) throw new Error('Choose one solver file.');
    if (solvers.length) return openSolverFile(solvers[0]!, files);
    const cases = pickedCases(files);
    if (cases.length !== 1) throw new Error(cases.length ? 'Choose one case.' : 'Choose a .case.json or .case.msgpack file.');
    entry = cases[0]!;
    // An input belongs to the case it is named for. One named for another is neither opened as this one's nor passed over.
    const own = new Set([entry, ...Object.values(entry.inputs).flat()].map(file => file.name)), other = files.find(file => !own.has(file.name));
    if (other) throw new Error(`${other.name} is not named for ${entry.name}.`);
  }
  if (state === undefined) state = entry.inputs.state[0];
  return { entry, study: defaultStudy({ case: entry.name, state: state?.reference }) };
}
