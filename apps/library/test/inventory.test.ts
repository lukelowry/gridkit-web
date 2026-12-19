import { expect, it } from 'vitest';
import { casesIn, inventorySchema } from 'library';
import { fileURLToPath } from 'node:url';
import { parseLibraryConfig } from '../src/inventory.ts';
import { createLibrary } from '../src/handler.ts';

it('discovers the shipped cases and their default inputs from the mounted directory', async () => {
  const serve = createLibrary(fileURLToPath(new URL('../../../library/', import.meta.url)));
  const answer = await serve(new Request('http://library/index.json'));
  const entries = inventorySchema.parse(await answer.json()).files;
  const cases = casesIn(entries);
  for (const name of ['IEEE39', 'WECC240']) {
    const entry = cases.find(item => item.stem === name)!;
    expect(entry.path).toBe(`cases/${name}/${name}.case.json`);
    expect(entry.states[0]?.path).toBe(`cases/${name}/states/${name}.state.json`);
    expect(entry.partitions[0]?.path).toBe(`cases/${name}/partitions/${name}.partition.json`);
  }
});

it.each(['favorites: [Example]', 'cases: { favorites: [../a] }', 'cases: { collections: { Favorites: [] } }',
  'cases: {}\ncases: {}', 'geography: {}',
])('rejects invalid library metadata %s', text => {
  expect(() => parseLibraryConfig(text)).toThrow();
});
