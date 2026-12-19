import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseDocument } from 'yaml';
import { settings } from './src/catalog.ts';
import { libraryFile, visibleName } from './src/paths.ts';

/** Build a fresh, self-contained directory. Never serve the source tree. */
export async function buildLibrary(root: string, out: string) {
  const folders = new Set<string>();
  const entries: { path: string; id: string }[] = [];
  async function scan(dir: string) {
    for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
      if (!visibleName.test(entry.name)) continue;
      const path = dir + '/' + entry.name;
      if (entry.isDirectory()) await scan(path);
      else if (entry.isFile()) {
        const file = libraryFile(path);
        if (!file) continue;
        if (file.kind === 'case') folders.add(file.id);
        entries.push({ path, id: file.id });
      }
    }
  }

  const source = await readdir(root, { withFileTypes: true });
  let config = {};
  if (source.some(file => file.name === 'library.yml' && file.isFile())) {
    const doc = parseDocument(await readFile(join(root, 'library.yml'), 'utf8'));
    if (doc.errors.length) throw doc.errors[0];
    config = settings.parse(doc.toJS({ maxAliasCount: 0 }) ?? {});
  }
  if (source.some(file => file.name === 'cases' && file.isDirectory())) await scan('cases');

  await mkdir(out);
  const files = [];
  for (const { path, id } of entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    if (!folders.has(id)) continue;
    const dest = join(out, path);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(join(root, path), dest);
    files.push({ path, size: (await stat(dest)).size });
  }
  await writeFile(join(out, 'index.json'), JSON.stringify({ ...config, files }));
}

if (import.meta.main) await buildLibrary(process.argv[2]!, process.argv[3]!);
