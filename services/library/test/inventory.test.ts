import { readdir } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { walk, type Library } from '@gridkit/library';
import { caseFolders, named } from '@gridkit/library/layout';

it('discovers every published state and partition in its case directory', async () => {
  const root = new URL('../../../library/', import.meta.url);
  const library: Library = {
    list: async path => (await readdir(new URL(path, root), { withFileTypes: true }))
      .map(entry => ({ name: entry.name, folder: entry.isDirectory(), size: 0 })),
    read: async () => { throw new Error('Discovery should only list files.'); },
  };
  const found = [];
  for await (const folder of walk(library)) found.push(...folder.cases);
  expect(found.length).toBeGreaterThan(0);
  for (const entry of found) {
    const path = entry.stem + '/';
    expect(entry.path).toBe(path + entry.stem + '.case.json');
    expect(entry.states[0]?.stem).toBe(entry.stem);
    expect((await library.list(path)).filter(item => ['state', 'partition'].includes(named(item.name)?.kind ?? ''))).toEqual([]);
    for (const [folder, kind] of Object.entries(caseFolders)) {
      const files = (await library.list(path + folder + '/')).filter(item => !item.name.startsWith('.'));
      for (const item of files) expect(named(item.name)?.kind).toBe(kind);
      expect(entry[folder as keyof typeof caseFolders].map(file => file.path).sort())
        .toEqual(files.map(item => path + folder + '/' + item.name).sort());
    }
  }
});
