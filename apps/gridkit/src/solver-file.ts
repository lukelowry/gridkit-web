import { record, type SolverFile, type NamedFile } from 'solver';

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

export function parseSolverFile(text: string): SolverFile {
  const study = record(JSON.parse(text));
  if (!study) throw new Error('Expected a solver file object.');
  return study;
}
