import { caseStem, named } from 'solver/filenames';
import { caseEntry, LibraryError, sortedCases, type FileSource, type LibraryCase } from './library.ts';

export function selectedFiles(files: readonly File[]): FileSource {
  const byName = new Map<string, File>();
  for (const file of files) {
    if (byName.has(file.name)) throw new LibraryError('invalid', 'Duplicate filename: ' + file.name);
    byName.set(file.name, file);
  }
  return {
    async read(path, { signal } = {}) {
      signal?.throwIfAborted();
      const file = byName.get(path);
      if (!file) throw new LibraryError('missing', path + ' was not opened with these files.');
      return file;
    },
  };
}

/** Selected files have no folders. Match inputs to the longest case stem. */
export function selectedCases(files: readonly File[]): LibraryCase[] {
  const cases = new Map<string, ReturnType<typeof caseEntry>>();
  const inputs = [];
  const native = [];
  for (const { name: path, size } of files) {
    const file = named(path);
    if (!file) {
      if (/\.json$/i.test(path)) native.push({ path, size });
    } else if (file.kind === 'case') {
      cases.set(file.stem, caseEntry({ path, size, stem: file.stem }, ''));
    } else if (file.kind !== 'solver') inputs.push({ ...file, path, size });
  }
  if (!cases.size && native.length === 1) {
    const file = native[0]!, stem = caseStem(file.path);
    cases.set(stem, caseEntry({ ...file, stem }, ''));
  }
  for (const { kind, stem, path, size } of inputs) {
    let owner = kind === 'partition' && cases.size === 1 ? cases.values().next().value : cases.get(stem);
    for (let dot = stem.lastIndexOf('.'); !owner && dot > 0; dot = stem.lastIndexOf('.', dot - 1))
      owner = cases.get(stem.slice(0, dot));
    if (owner) (kind === 'state' ? owner.states : owner.partitions).push({ stem, path, size });
  }
  return sortedCases([...cases.values()]);
}
