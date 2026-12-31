import { record } from './json.js';
import { inputs, named as fileName, outputs, type InputKind } from './filenames.js';

/** Each study defines the contents of its solver file. */
export type SolverFile = Record<string, unknown>;

/** A file a solver file names. Its name is unique to its content; its bytes are made only when a solver asks for them. */
export interface NamedFile {
  readonly name: string;
  open(): Blob | Promise<Blob>;
}

export type StudyFiles = Partial<Record<InputKind, string | null | undefined>>;
export type ReadInput = (kind: InputKind, reference: string) => Promise<NamedFile>;

const kinds = new Map<string, InputKind>(Object.entries(inputs).map(([kind, key]) => [key, kind as InputKind]));
/** The inputs a solver file names, each by a key ending in `_file`. One GridKit does not define is refused, never passed on. */
export function inputFiles(file: SolverFile) {
  return Object.entries(file).filter(([key]) => key.endsWith('_file') && !outputs.has(key)).map(([key, name]) => {
    const kind = kinds.get(key);
    if (!kind) throw new Error(`Unknown input: ${key}.`);
    return { key, kind, name };
  });
}

/** A solver file without the output settings a solver decides for itself. */
export const withoutOutputs = (file: SolverFile): SolverFile =>
  Object.fromEntries(Object.entries(file).filter(([key]) => !outputs.has(key)));

/**
 * `study` as a solver runs it: each file it names replaced by the name of the file `read` gives for it, and those files, in the
 * order it names them. A key naming no file fails here, before anything is sent.
 */
export async function placeFiles(study: SolverFile, read: ReadInput) {
  const settings: SolverFile = { ...study }, files: NamedFile[] = [];
  for (const { key, kind, name } of inputFiles(study)) {
    if (typeof name !== 'string' || !name.trim()) throw new Error(`${key} must name an input file.`);
    const file = await read(kind, name);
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
  if (fileName(value.slice(value.lastIndexOf('/') + 1))?.kind !== kind) throw new Error(`${key} must name a .${kind}.json or .${kind}.msgpack file.`);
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
