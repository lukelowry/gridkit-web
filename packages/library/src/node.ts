import { readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { libraryConfigFile, parseLibraryConfig } from './config.ts';
import { inventoryOf } from './inventory.ts';
import { inventoryFile, libraryPath, visibleName } from './paths.ts';

/** Bound open files and network requests while preserving the input order. */
export async function mapFiles<T, R>(files: readonly T[], read: (file: T) => Promise<R>) {
  const results = new Array<R>(files.length);
  let next = 0;
  async function worker() {
    while (next < files.length) {
      const i = next++;
      results[i] = await read(files[i]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, files.length) }, worker));
  return results;
}

/** Both a mounted directory and a static build produce the same inventory. */
export async function scan(root: string, signal?: AbortSignal, live = false) {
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
  const measured = await mapFiles(paths, async path => {
    signal?.throwIfAborted();
    try { return { path, size: (await stat(join(root, path))).size }; }
    catch (cause) { if (!live || !missing(cause)) throw cause; }
  });
  const entries = measured.filter(file => file !== undefined);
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

if (import.meta.main) {
  const folder = process.argv[2] || process.env.LIBRARY_ROOT;
  if (!folder) throw new Error('Supply the directory of library files to serve.');
  const root = await realpath(folder);
  await writeFile(join(root, inventoryFile), JSON.stringify(await scan(root)) + '\n');
}
