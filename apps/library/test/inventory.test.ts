import { expect, it } from 'vitest';
import { casesIn, catalogSchema } from 'library';
import { library } from '../../../packages/library/test/inventory.js';
import { filesystem } from '../src/filesystem.ts';
import { createLibrary } from '../src/server.ts';

it('discovers the shipped cases and their default inputs from the mounted directory', async () => {
  const serve = createLibrary(filesystem(library));
  const answer = await serve(new Request('http://library/index.json'));
  const entries = catalogSchema.parse(await answer.json()).files;
  const cases = casesIn(entries);
  for (const name of ['IEEE39', 'WECC240']) {
    const entry = cases.find(item => item.stem === name)!;
    expect(entry.path).toBe(`cases/${name}/${name}.case.json`);
    expect(entry.states[0]?.path).toBe(`cases/${name}/states/${name}.state.json`);
    expect(entry.partitions[0]?.path).toBe(`cases/${name}/partitions/${name}.partition.json`);
  }
});
