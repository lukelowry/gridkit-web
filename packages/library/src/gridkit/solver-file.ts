import { folderOf, LibraryError, resolve, type Item, type LibraryCase } from '../library.js';
import { record } from '../fields.js';
/** The portable JSON document. GridKit defines its settings. */
export type SolverFile = Record<string, unknown>;

export function studyDownload(study: SolverFile, caseFile: string) {
  const stem = caseFile.replace(/\.case\.json$/, '');
  return { file: `${stem}.solver.json` as const, write: JSON.stringify(study, null, 2) };
}

export function parseSolverFile(text: string): SolverFile {
  const study = record(JSON.parse(text));
  if (!study) throw new Error('Expected a solver file object.');
  return study;
}

/** Opens an uploaded solver file against the files selected with it. */
export async function openSolverFile(file: File, items: readonly Item[]):
  Promise<{ readonly entry: LibraryCase; readonly state: string | null; readonly study: SolverFile }> {
  const study = parseSolverFile(await file.text());
  const { system_model_file: model, state_file: state } = study;
  if (typeof model !== 'string') throw new Error(`${file.name} names no case.`);
  const casePath = resolve(file.name, model);
  const entry = folderOf('', items).cases.find(entry => entry.path === casePath);
  if (!entry) throw new LibraryError('missing', `${model} was not opened with ${file.name}.`);
  if (state === undefined) return { entry, state: null, study };
  if (typeof state !== 'string') throw new Error('The state_file must name a file.');
  const statePath = resolve(file.name, state), item = items.find(item => item.name === statePath);
  if (!item || item.folder) throw new LibraryError('missing', `${state} was not opened with ${file.name}.`);
  return { entry, state: statePath, study };
}
