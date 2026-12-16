import { basename, pickedCases, LibraryError, resolve, type LibraryCase, type LibraryEntry, type StudyInput } from 'library';
import type { SolverApplication, SolverFile } from 'solver';

/** Save the solver beside the separately downloaded case and inputs, which have plain filenames. */
export function studyDownload({ inputs }: SolverApplication, study: SolverFile, casePath: string, state?: StudyInput<'state'> | null, partition?: StudyInput<'partition'> | null) {
  const stem = basename(casePath).replace(/\.case\.json$/, '');
  const saved = { ...study };
  function beside(key: string, path: string) {
    const reference = study[key], name = basename(path);
    // Keep the spelling of a reference already portable with files picked together.
    if (typeof reference !== 'string' || !reference || reference === name || reference === `./${name}`) return;
    if (resolve(casePath, reference) === path) saved[key] = name;
  }
  beside(inputs.case, casePath);
  for (const input of [state, partition]) if (input) beside(inputs[input.kind], resolve(casePath, input.reference));
  return { file: `${stem}.solver.json` as const, write: JSON.stringify(saved, null, 2) };
}

/** Opens an uploaded solver file against the files selected with it. */
export async function openSolverFile({ inputs, parseSolverFile }: SolverApplication, file: File, items: readonly LibraryEntry[]): Promise<{ entry: LibraryCase; study: SolverFile }> {
  const study = parseSolverFile(await file.text());
  const model = study[inputs.case];
  if (typeof model !== 'string') throw new Error(`${file.name} names no case.`);
  const casePath = resolve(file.name, model);
  const entry = pickedCases(items).find(entry => entry.path === casePath);
  if (!entry) throw new LibraryError('missing', `${model} was not opened with ${file.name}.`);
  for (const key of [inputs.state, inputs.partition]) {
    const reference = study[key];
    if (reference === undefined) continue;
    if (typeof reference !== 'string' || !reference.trim()) throw new Error(`The ${key} must name a file.`);
    const path = resolve(file.name, reference);
    if (!items.some(item => item.path === path))
      throw new LibraryError('missing', `${reference} was not opened with ${file.name}.`);
  }
  return { entry, study };
}
