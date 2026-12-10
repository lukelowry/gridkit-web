import { LibraryError, type Library } from '../library.js';

/** Files the user picked or dropped together, as a library of one folder. */
export function picked(files: readonly File[]): Library {
  const byName = new Map(files.map(file => [file.name, file]));
  return {
    list: async folder => {
      if (folder) throw new LibraryError('missing', 'The library has no such folder.');
      return [...byName.values()].map(file => ({ name: file.name, folder: false, size: file.size }));
    },
    read: async (path, { range } = {}) => {
      const file = byName.get(path);
      if (!file) throw new LibraryError('missing', `${path} was not opened with these files.`);
      return range ? new File([file.slice(...range)], file.name, { type: file.type }) : file;
    },
  };
}
