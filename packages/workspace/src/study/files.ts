import { type StudyInput } from './inputs.js';
import { basename, pickedCases, LibraryError, resolve, type LibraryCase, type LibraryEntry } from 'library';
import type { Study, StudyFiles, SolverFile, InputKind } from 'solver';

/** Save the solver beside the separately downloaded case and inputs, which have plain filenames. */
export function studyDownload(format: Study, study: SolverFile, casePath: string, state?: StudyInput<'state'> | null, partition?: StudyInput<'partition'> | null) {
  const stem = basename(casePath).replace(/\.case\.json$/, '');
  const names: StudyFiles = {};
  function beside(key: InputKind, path: string) {
    let reference;
    try { reference = format.input(study, key); }
    catch { return; } // Preserve invalid references in the downloaded JSON.
    const name = basename(path);
    // Keep the spelling of a reference already portable with files picked together.
    if (typeof reference !== 'string' || !reference || reference === name || reference === `./${name}`) return;
    if (resolve(casePath, reference) === path) names[key] = name;
  }
  beside('case', casePath);
  for (const input of [state, partition]) if (input) beside(input.kind, resolve(casePath, input.reference));
  return { file: `${stem}.solver.json` as const, write: JSON.stringify(format.withInputs(study, names), null, 2) };
}

/** Opens an uploaded solver file against the files selected with it. */
export async function openSolverFile(format: Study, file: File, items: readonly LibraryEntry[]): Promise<{ entry: LibraryCase; study: SolverFile }> {
  const study = format.parse(await file.text());
  const model = format.input(study, 'case');
  if (typeof model !== 'string') throw new Error(`${file.name} names no case.`);
  const casePath = resolve(file.name, model);
  const entry = pickedCases(items).find(entry => entry.path === casePath);
  if (!entry) throw new LibraryError('missing', `${model} was not opened with ${file.name}.`);
  for (const key of ['state', 'partition'] as const) {
    const reference = format.input(study, key);
    if (reference === undefined) continue;
    const path = resolve(file.name, reference);
    if (!items.some(item => item.path === path))
      throw new LibraryError('missing', `${reference} was not opened with ${file.name}.`);
  }
  return { entry, study };
}
