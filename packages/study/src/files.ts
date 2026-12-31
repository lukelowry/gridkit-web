import { inputOf, parseSolverFile, type SolverFile } from 'formats';
import { LibraryError, pickedCases, pickedFile, type LibraryCase } from 'library';

/** The solver file `file` holds, or why it holds none, by name. */
export async function readSolverFile(file: File): Promise<SolverFile> {
  if (file.size > 1 << 20) throw new Error('A solver file must be smaller than 1 MiB.');
  try { return parseSolverFile(await file.text()); }
  catch (cause) { throw cause instanceof SyntaxError ? new Error(`${file.name} is not valid JSON.`) : cause; }
}

/**
 * Opens a solver file picked with `items`: the case it names, or the only one where it names none, with the inputs it names among
 * those beside it.
 */
export async function openSolverFile(file: File, items: readonly File[]): Promise<{ readonly entry: LibraryCase; readonly study: SolverFile }> {
  const study = await readSolverFile(file), missing = (reference: string) => new LibraryError('missing', `${reference} was not opened with ${file.name}.`);
  const model = inputOf(study, 'case'), cases = pickedCases(items);
  const entry = model !== undefined ? cases.find(entry => entry.is(model)) : cases.length === 1 ? cases[0] : undefined;
  if (!entry) throw model === undefined ? new Error(`${file.name} names no case.`) : missing(model);
  const inputs = { ...entry.inputs };
  for (const kind of ['state', 'partition'] as const) {
    const reference = inputOf(study, kind);
    if (reference === undefined || inputs[kind].some(input => input.is(reference))) continue;
    const input = items.map(pickedFile).find(item => item.is(reference));
    if (!input) throw missing(reference);
    inputs[kind] = [...inputs[kind], input];
  }
  return { entry: { ...entry, inputs }, study };
}
