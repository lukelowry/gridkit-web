import { readdir } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { folderOf, named, type Item } from '@gridkit/library';

// sync.ts makes the library on Cloudflare exactly library/, so what holds of the folder holds of what the site opens. A case
// without the state it starts from is one GridKit no longer runs. Run before every sync, on every file the folder holds.
it('keeps every case in library/ with the state it starts from', async () => {
  const root = fileURLToPath(new URL('../../library/', import.meta.url)), folders = new Map<string, Item[]>();
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const folder = relative(root, entry.parentPath).split(sep).filter(Boolean).map(name => `${name}/`).join('');
    if (entry.isFile() && entry.name.endsWith('.json') && !(folder === '' && entry.name === 'library.json'))
      expect(['case', 'state'], folder + entry.name).toContain(named(entry.name)?.kind);
    folders.set(folder, [...folders.get(folder) ?? [], { name: entry.name, folder: entry.isDirectory(), size: 0, modified: null }]);
  }
  const cases = [...folders].flatMap(([folder, items]) => folderOf(folder, items).cases);
  expect(cases.length).toBeGreaterThan(0);
  expect(cases.filter(entry => !entry.states.length).map(entry => entry.path)).toEqual([]);
});
