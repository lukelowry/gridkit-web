import { studyInputKinds, type StudyInput } from './inputs.js';
import { basename, selectedCases, LibraryError, resolve, type LibraryCase } from 'library';
import { caseStem, inputOf, parseSolverFile, withInputs, type StudyFiles, type SolverFile, type InputKind } from 'formats';

/** A study may omit its case reference, but cannot change the open case. */
export function checkCase(casePath: string, reference: string | undefined) {
  if (reference !== undefined && resolve(casePath, reference) !== casePath)
    throw new Error(`Open the case named in the solver file: ${reference}.`);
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

/** The solver file `file` holds, or why it holds none, by name. */
export async function readSolverFile(file: File): Promise<SolverFile> {
  if (file.size > 1 << 20) throw new Error('A solver file must be smaller than 1 MiB.');
  try { return parseSolverFile(await file.text()); }
  catch (cause) { throw cause instanceof SyntaxError ? new Error(`${file.name} is not valid JSON.`) : cause; }
}

/** Opens an uploaded solver file against the files selected with it: the case it names, or the only one where it names none. */
export async function openSolverFile(file: File, items: readonly File[]): Promise<{ entry: LibraryCase; study: SolverFile }> {
  const study = await readSolverFile(file);
  const model = inputOf(study, 'case'), cases = selectedCases(items);
  const entry = model === undefined ? cases.length === 1 ? cases[0] : undefined : cases.find(entry => entry.path === resolve(file.name, model));
  if (!entry) throw model === undefined ? new Error(`${file.name} names no case.`) : new LibraryError('missing', `${model} was not opened with ${file.name}.`);
  for (const key of studyInputKinds) {
    const reference = inputOf(study, key);
    if (reference === undefined) continue;
    const path = resolve(file.name, reference);
    if (!items.some(item => item.name === path))
      throw new LibraryError('missing', `${reference} was not opened with ${file.name}.`);
  }
  return { entry, study };
}
