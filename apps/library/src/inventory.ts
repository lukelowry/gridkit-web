import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { inventoryOf, libraryConfigSchema, libraryPath, visibleName } from 'library';
import { parseDocument } from 'yaml';

const libraryConfigFile = 'library.yml';

export function parseLibraryConfig(text: string) {
  const doc = parseDocument(text);
  if (doc.errors.length || doc.warnings.length) throw new Error('Invalid YAML in ' + libraryConfigFile);
  return libraryConfigSchema.parse(doc.contents === null ? {} : doc.toJS({ maxAliasCount: 0 }));
}

/** Bound open files while preserving the input order. */
async function mapFiles<T, R>(files: readonly T[], read: (file: T) => Promise<R>) {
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

export async function scan(root: string, signal: AbortSignal) {
  const paths: string[] = [];
  const waiting = [''];
  while (waiting.length) {
    const folder = waiting.pop()!;
    signal.throwIfAborted();
    for (const item of await readdir(join(root, folder), { withFileTypes: true })) {
      if (!visibleName.test(item.name)) continue;
      const path = folder + item.name;
      if (item.isDirectory() && (path === 'cases' || folder.startsWith('cases/'))) waiting.push(path + '/');
      if (!item.isFile() || !libraryPath(path)) continue;
      paths.push(path);
    }
  }
  const measured = await mapFiles(paths, async path => {
    signal.throwIfAborted();
    try { return { path, size: (await stat(join(root, path))).size }; }
    catch (cause) { if (!missing(cause)) throw cause; }
  });
  const entries = measured.filter(file => file !== undefined);
  const path = join(root, libraryConfigFile);
  try {
    if (await realpath(path) !== path) throw new Error('Expected a regular configuration file.');
    return inventoryOf(entries, parseLibraryConfig(await readFile(path, 'utf8')));
  } catch (cause) {
    if (missing(cause)) return inventoryOf(entries, {});
    console.error('Invalid library configuration', cause);
    return { ...inventoryOf(entries, {}), configError: 'Could not read ' + libraryConfigFile + '.' };
  }
}

export function missing(cause: unknown) {
  return ['ENOENT', 'ENOTDIR', 'ELOOP'].includes((cause as NodeJS.ErrnoException).code ?? '');
}
