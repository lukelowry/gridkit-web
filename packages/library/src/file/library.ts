import { LibraryError, type Library } from '../library.js';

/** Files picked or dropped together, as a library of one folder: grouped, resolved and named as any library's files are. */
export function picked(files: readonly File[]): Library {
  const byName = new Map(files.map(file => [file.name, file]));
  return {
    list: async folder => {
      if (folder) throw new LibraryError('missing', 'The library has no such folder.');
      return [...byName.values()].map(file => ({ name: file.name, folder: false, size: file.size, modified: new Date(file.lastModified) }));
    },
    read: async path => {
      const file = byName.get(path);
      if (!file) throw new LibraryError('missing', `${path} was not opened with these files.`);
      return file;
    },
  };
}
