import { expect, it } from 'vitest';
import { caseFolders, named } from '@gridkit/library/layout';
import { cases, list } from '../../../packages/library/test/inventory.js';
import { requiredFiles } from '../inventory.ts';

it('includes the two cases shipped in Git', () => {
  expect(cases.map(entry => entry.stem)).toEqual(expect.arrayContaining(['IEEE39', 'WECC240']));
});

it.each(cases)('discovers every state and partition for $stem, including the defaults', async entry => {
  const path = entry.stem + '/';
  const paths = [entry.path, ...entry.states.map(file => file.path), ...entry.partitions.map(file => file.path)];
  for (const required of requiredFiles(entry.stem)) expect(paths).toContain(required);
  expect((await list(path)).filter(item => ['state', 'partition'].includes(named(item.name)?.kind ?? ''))).toEqual([]);
  for (const [folder, kind] of Object.entries(caseFolders)) {
    const files = (await list(path + folder + '/')).filter(item => !item.name.startsWith('.'));
    for (const item of files) expect(named(item.name)?.kind).toBe(kind);
    expect(entry[folder as keyof typeof caseFolders].map(file => file.path).sort())
      .toEqual(files.map(item => path + folder + '/' + item.name).sort());
  }
});
