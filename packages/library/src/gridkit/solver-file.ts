import { basename, pickedCases, LibraryError, resolve, type Item, type LibraryCase } from '../library.js';
import type { StudyInput } from './study-input.js';
import { record } from '../fields.js';
/** The portable JSON document. GridKit defines its settings. */
export type SolverFile = Record<string, unknown>;

/** A file a solver file names. Its name is unique to its content; its bytes are made only when a solver asks for them. */
export interface NamedFile {
  readonly name: string;
  open(): Blob | Promise<Blob>;
}

/** The first 64 bits of the bytes' SHA-256: a name, not a checksum. */
export async function fileTag(bytes: Blob) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await bytes.arrayBuffer()));
  return Array.from(hash.subarray(0, 8), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** The files a solver file names, by the key naming each: every key ending in `_file` but `output_file`, which is the solver's own. */
export function inputReferences(study: SolverFile) {
  return Object.entries(study).filter(([key]) => key.endsWith('_file') && key !== 'output_file');
}

/**
 * `study` as a solver runs it: each file it names replaced by the name of the file `read` gives for it, and those files, in the
 * order it names them. A key naming no file fails here, before anything is sent.
 */
export async function placeFiles(study: SolverFile, read: (key: string, reference: string) => Promise<NamedFile>) {
  const settings: SolverFile = { ...study }, files: NamedFile[] = [];
  for (const [key, reference] of inputReferences(study)) {
    if (typeof reference !== 'string' || !reference) throw new Error(`${key} must name an input file.`);
    const file = await read(key, reference);
    settings[key] = file.name;
    files.push(file);
  }
  return { settings, files };
}

/** Save the solver beside the separately downloaded case and inputs, which have plain filenames. */
export function studyDownload(study: SolverFile, casePath: string, state?: StudyInput<'state'> | null, partition?: StudyInput<'partition'> | null) {
  const stem = basename(casePath).replace(/\.case\.json$/, '');
  const saved = { ...study };
  function beside(key: string, path: string) {
    const reference = study[key], name = basename(path);
    // Keep the spelling of a reference already portable with files picked together.
    if (typeof reference !== 'string' || !reference || reference === name || reference === `./${name}`) return;
    if (resolve(casePath, reference) === path) saved[key] = name;
  }
  beside('system_model_file', casePath);
  for (const input of [state, partition]) if (input) beside(input.kind + '_file', resolve(casePath, input.reference));
  return { file: `${stem}.solver.json` as const, write: JSON.stringify(saved, null, 2) };
}

export function parseSolverFile(text: string): SolverFile {
  const study = record(JSON.parse(text));
  if (!study) throw new Error('Expected a solver file object.');
  return study;
}

/** Opens an uploaded solver file against the files selected with it. */
export async function openSolverFile(file: File, items: readonly Item[]):
  Promise<{ readonly entry: LibraryCase; readonly state: string | null; readonly partition: string | null; readonly study: SolverFile }> {
  const study = parseSolverFile(await file.text());
  const { system_model_file: model } = study;
  if (typeof model !== 'string') throw new Error(`${file.name} names no case.`);
  const casePath = resolve(file.name, model);
  const entry = pickedCases(items).find(entry => entry.path === casePath);
  if (!entry) throw new LibraryError('missing', `${model} was not opened with ${file.name}.`);
  function input(key: 'state_file' | 'partition_file') {
    const reference = study[key];
    if (reference === undefined) return null;
    if (typeof reference !== 'string' || !reference) throw new Error(`The ${key} must name a file.`);
    const path = resolve(file.name, reference);
    if (!items.some(item => item.name === path && !item.folder))
      throw new LibraryError('missing', `${reference} was not opened with ${file.name}.`);
    return path;
  }
  return { entry, state: input('state_file'), partition: input('partition_file'), study };
}
