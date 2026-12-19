import { SolverError, type SolverFile, type NamedFile } from '../solver.js';
import type { ReadInput, InputKind, StudyFiles } from './study.js';
import { record } from '../model/fields.js';
import { named as fileName } from '../model/filenames.js';
import { inputs, fileNamePattern } from '../../protocol/http.js';

const kinds = new Map<string, InputKind>(Object.entries(inputs).map(([kind, key]) => [key, kind as InputKind]));

/** The files a solver file names, by the key naming each: every key ending in `_file` but `output_file`, which is the solver's own. */
export function inputReferences(study: SolverFile) {
  return Object.entries(study).filter(([key]) => key.endsWith('_file') && key !== 'output_file');
}

/**
 * `study` as a solver runs it: each file it names replaced by the name of the file `read` gives for it, and those files, in the
 * order it names them. A key naming no file fails here, before anything is sent.
 */
export async function placeFiles(study: SolverFile, read: ReadInput) {
  const settings: SolverFile = { ...study }, files: NamedFile[] = [];
  for (const [key, reference] of inputReferences(study)) {
    if (typeof reference !== 'string' || !reference.trim()) throw new Error(`${key} must name an input file.`);
    const file = await read(kinds.get(key) ?? 'other', reference);
    settings[key] = file.name;
    files.push(file);
  }
  return { settings, files };
}

/**
 * The files a solver file names, each by the key that names it: every key ending in `_file` but `output_file`, which is the
 * solver's own. A name that is not a plain file name is refused, so no solver file reaches outside what its solver keeps.
 */
export function namedFiles(solver: SolverFile): Map<string, string> {
  const named = new Map<string, string>();
  for (const [key, name] of inputReferences(solver)) {
    if (typeof name !== 'string' || !fileNamePattern.test(name)) throw new SolverError('invalid', `The solver file names no plain file as its ${key}.`);
    const kind = kinds.get(key);
    if (kind && !name.endsWith('.' + kind + '.msgpack')) throw new SolverError('invalid', 'Expected a packed GridKit ' + kind + '.');
    named.set(key, name);
  }
  if (!named.has(inputs.case)) throw new SolverError('invalid', 'Expected a packed GridKit case.');
  return named;
}

export function parseSolverFile(text: string): SolverFile {
  const file = record(JSON.parse(text));
  if (!file) throw new Error('Expected a solver file object.');
  return file;
}

export function inputOf(file: SolverFile, kind: InputKind) {
  const key = inputs[kind];
  if (file[key] === undefined) return;
  const value = file[key];
  if (typeof value !== 'string' || !value.trim()) throw new Error(key + ' must name a file.');
  if (fileName(value.slice(value.lastIndexOf('/') + 1))?.kind !== kind) throw new Error(`${key} must name a .${kind}.msgpack file.`);
  return value;
}

export function withInputs(file: SolverFile, changes: StudyFiles) {
  const next = { ...file };
  for (const kind of Object.keys(changes) as InputKind[]) {
    const key = inputs[kind], value = changes[kind];
    if (value === undefined) continue;
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next;
}
