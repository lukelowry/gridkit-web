import { studyInputKinds, type StudyInput } from './inputs.js';
import { basename, selectedCases, LibraryError, resolve, type LibraryCase } from 'library';
import { caseStem } from 'solver/filenames';
import { inputOf, parseSolverFile, withInputs, type StudyFiles, type SolverFile, type InputKind } from 'solver';

/** A study may omit its case reference, but cannot change the open case. */
export function checkCase(casePath: string, reference: string | undefined) {
  if (reference !== undefined && resolve(casePath, reference) !== casePath)
    throw new Error(`Open the case named in the study: ${reference}.`);
}

/** Save the solver beside the separately downloaded case and inputs, which have plain filenames. */
export function studyDownload(study: SolverFile, casePath: string, state?: StudyInput<'state'> | null, partition?: StudyInput<'partition'> | null) {
  const stem = caseStem(basename(casePath));
  const names: StudyFiles = {};
  function beside(key: InputKind, path: string) {
    let reference;
    try { reference = inputOf(study, key); }
    catch { return; } // Preserve invalid references in the downloaded JSON.
    const name = basename(path);
    // Keep the spelling of a reference already portable with files picked together.
    if (typeof reference !== 'string' || !reference || reference === name || reference === `./${name}`) return;
    if (resolve(casePath, reference) === path) names[key] = name;
  }
  beside('case', casePath);
  for (const input of [state, partition]) if (input) beside(input.kind, resolve(casePath, input.reference));
  return { file: `${stem}.solver.json` as const, blob: new Blob([JSON.stringify(withInputs(study, names), null, 2)], { type: 'application/json' }) };
}

/** Opens an uploaded solver file against the files selected with it. */
export async function openSolverFile(file: File, items: readonly File[]): Promise<{ entry: LibraryCase; study: SolverFile }> {
  const study = parseSolverFile(await file.text());
  const model = inputOf(study, 'case');
  if (typeof model !== 'string') throw new Error(`${file.name} names no case.`);
  const casePath = resolve(file.name, model);
  const entry = selectedCases(items).find(entry => entry.path === casePath);
  if (!entry) throw new LibraryError('missing', `${model} was not opened with ${file.name}.`);
  for (const key of studyInputKinds) {
    const reference = inputOf(study, key);
    if (reference === undefined) continue;
    const path = resolve(file.name, reference);
    if (!items.some(item => item.name === path))
      throw new LibraryError('missing', `${reference} was not opened with ${file.name}.`);
  }
  return { entry, study };
}
