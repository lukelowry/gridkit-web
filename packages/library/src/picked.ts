import { named } from 'formats';
import { caseEntry, libraryFile, LibraryError, sortedCases, type LibraryCase, type LibraryFile } from './library.ts';

/** A file the user picked, which a solver file picked with it names by its name alone. */
export const pickedFile = (file: File): LibraryFile => libraryFile(file.name, file.size, async ({ signal } = {}) => {
  signal?.throwIfAborted();
  return file;
}, file);

/** The cases among `files`. Picked files have no folders: each input belongs to the case with the longest matching stem. */
export function pickedCases(files: readonly File[]): LibraryCase[] {
  const cases = new Map<string, ReturnType<typeof caseEntry>>(), names = new Set<string>(), inputs = [];
  for (const file of files) {
    if (names.has(file.name)) throw new LibraryError('invalid', 'Duplicate filename: ' + file.name);
    names.add(file.name);
    const info = named(file.name);
    if (!info || info.kind === 'solver') continue;
    if (info.kind !== 'case') inputs.push({ kind: info.kind, file: pickedFile(file) });
    else if (cases.has(info.stem)) throw new LibraryError('invalid', 'Choose one case for ' + info.stem + '.');
    else cases.set(info.stem, caseEntry(pickedFile(file), ''));
  }
  for (const { kind, file } of inputs) {
    let owner = kind === 'partition' && cases.size === 1 ? cases.values().next().value : cases.get(file.stem);
    for (let dot = file.stem.lastIndexOf('.'); !owner && dot > 0; dot = file.stem.lastIndexOf('.', dot - 1))
      owner = cases.get(file.stem.slice(0, dot));
    owner?.inputs[kind].push(file);
  }
  return sortedCases([...cases.values()]);
}
