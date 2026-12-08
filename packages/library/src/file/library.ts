import { LibraryError, named, type Item, type Library } from '../library.js';
import type { Options } from './index.js';

/** Chromium's permission methods, which lib.dom does not declare; a folder without them (the browser's own) is always readable. */
interface Permitted {
  queryPermission(descriptor: { mode: 'read' }): Promise<PermissionState>;
  requestPermission(descriptor: { mode: 'read' }): Promise<PermissionState>;
}
const read = { mode: 'read' } as const;

export async function library({ directory }: Options, signal?: AbortSignal): Promise<Library | null> {
  if ('queryPermission' in directory) {
    const folder = directory as FileSystemDirectoryHandle & Permitted;
    if (await folder.queryPermission(read) !== 'granted' && await folder.requestPermission(read) !== 'granted') return null;
  }
  signal?.throwIfAborted();
  /** The folder at `path`, a name at a time; every name came from a listing, so none climbs out. */
  const within = async (path: string) => {
    let folder = directory;
    for (const name of path.split('/').filter(Boolean)) folder = await folder.getDirectoryHandle(name);
    return folder;
  };
  return {
    list: (folder, signal) => reading('folder', async () => {
      const items: Item[] = [];
      for await (const handle of (await within(folder)).values()) {
        signal?.throwIfAborted();
        if (handle.kind === 'directory') { items.push({ name: handle.name, folder: true, size: 0, modified: null }); continue; }
        // A file the library does not show is never read.
        const fileName = named(handle.name);
        if (!fileName || fileName.kind === 'solver') continue;
        const file = await (handle as FileSystemFileHandle).getFile();
        items.push({ name: handle.name, folder: false, size: file.size, modified: new Date(file.lastModified) });
      }
      return items;
    }),
    read: (path, { signal } = {}) => reading('file', async () => {
      const at = path.lastIndexOf('/');
      const handle = await (await within(path.slice(0, at + 1))).getFileHandle(path.slice(at + 1));
      signal?.throwIfAborted();
      // The file itself, read only as the UI reads it: nothing is copied.
      return handle.getFile();
    }),
  };
}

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

/** What the browser says went wrong, as a library says it. */
async function reading<T>(what: 'folder' | 'file', work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch (cause) {
    const name = cause instanceof DOMException ? cause.name : '';
    if (name === 'NotFoundError' || name === 'TypeMismatchError') throw new LibraryError('missing', `The library has no such ${what}.`);
    if (name === 'NotAllowedError') throw new LibraryError('unavailable', 'The library may no longer be read here.');
    throw cause;
  }
}
