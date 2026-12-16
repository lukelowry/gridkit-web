import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { inventoryOf, libraryConfigFile, libraryPath, parseLibraryConfig, visibleName, type LibraryEntry } from 'library';

/** Both a mounted directory and a static build produce the same inventory. */
export async function scan(root: string, signal?: AbortSignal, live = false) {
  const entries: LibraryEntry[] = [];
  const paths: string[] = [];
  const waiting = [''];
  while (waiting.length) {
    const folder = waiting.pop()!;
    signal?.throwIfAborted();
    for (const item of await readdir(join(root, folder), { withFileTypes: true })) {
      if (!visibleName.test(item.name)) continue;
      const path = folder + item.name;
      if (item.isDirectory() && (path === 'cases' || path === 'geography' || folder.startsWith('cases/'))) waiting.push(path + '/');
      if (!item.isFile() || !libraryPath(path)) continue;
      paths.push(path);
    }
  }
  // Bound open filesystem requests even for large libraries on network mounts.
  async function measure() {
    for (let path; (path = paths.pop()) !== undefined;) {
      signal?.throwIfAborted();
      try { entries.push({ path, size: (await stat(join(root, path))).size }); }
      catch (cause) { if (!missing(cause)) throw cause; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, paths.length) }, measure));
  const path = join(root, libraryConfigFile);
  try {
    if (await realpath(path) !== path) throw new Error('Expected a regular configuration file.');
    return inventoryOf(entries, await parseLibraryConfig(await readFile(path, 'utf8')));
  } catch (cause) {
    if (missing(cause)) return inventoryOf(entries, {});
    if (!live) throw cause;
    console.error('Invalid library configuration', cause);
    return { ...inventoryOf(entries, {}), configError: 'Could not read ' + libraryConfigFile + '.' };
  }
}

export function missing(cause: unknown) {
  return ['ENOENT', 'ENOTDIR', 'ELOOP'].includes((cause as NodeJS.ErrnoException).code ?? '');
}
