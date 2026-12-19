import { record } from './fields.js';
import { inputs, named as fileName, type InputKind } from './filenames.js';

/** Each study defines the contents of its solver file. */
export type SolverFile = Record<string, unknown>;

/** A file a solver file names. Its name is unique to its content; its bytes are made only when a solver asks for them. */
export interface NamedFile {
  readonly name: string;
  open(): Blob | Promise<Blob>;
}

export type StudyFiles = Partial<Record<InputKind, string | null | undefined>>;
export type ReadInput = (kind: InputKind | 'other', reference: string) => Promise<NamedFile>;

const kinds = new Map<string, InputKind>(Object.entries(inputs).map(([kind, key]) => [key, kind as InputKind]));
/** The input a solver-file key names, when it is one GridKit defines. */
export const inputKind = (key: string) => kinds.get(key);

/** The files a solver file names, by the key naming each: every key ending in `_file` but `output_file`, which is the solver's own. */
export function fileReferences(file: SolverFile) {
  return Object.entries(file).filter(([key]) => key.endsWith('_file') && key !== 'output_file');
}

/**
 * `study` as a solver runs it: each file it names replaced by the name of the file `read` gives for it, and those files, in the
 * order it names them. A key naming no file fails here, before anything is sent.
 */
export async function placeFiles(study: SolverFile, read: ReadInput) {
  const settings: SolverFile = { ...study }, files: NamedFile[] = [];
  for (const [key, reference] of fileReferences(study)) {
    if (typeof reference !== 'string' || !reference.trim()) throw new Error(`${key} must name an input file.`);
    const file = await read(inputKind(key) ?? 'other', reference);
    settings[key] = file.name;
    files.push(file);
  }
  return { settings, files };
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
