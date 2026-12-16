import { record, type SolverFile, type NamedFile, type ReadInput, type InputKind, type StudyFiles } from 'solver';

const keys = { case: 'system_model_file', state: 'state_file', partition: 'partition_file' } as const;
const kinds = new Map<string, InputKind>(Object.entries(keys).map(([kind, key]) => [key, kind as InputKind]));

export function input(file: SolverFile, kind: InputKind) {
  const key = keys[kind], value = file[key];
  if (value === undefined) return;
  if (typeof value !== 'string' || !value.trim()) throw new Error(key + ' must name a file.');
  return value;
}

export function withInputs(file: SolverFile, changes: StudyFiles) {
  const next = { ...file };
  for (const [key, kind] of kinds) {
    const value = changes[kind];
    if (value === null) delete next[key];
    else if (value !== undefined) next[key] = value;
  }
  return next;
}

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

export function parseSolverFile(text: string): SolverFile {
  const study = record(JSON.parse(text));
  if (!study) throw new Error('Expected a solver file object.');
  return study;
}
