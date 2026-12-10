import { expect, it } from 'vitest';
import { folderOf } from '../index.js';
import { picked } from './index.js';

const text = (name: string, content: string) => new File([content], name);
const ieee39 = text('IEEE39.case.json', '{"header":{}}'), state = text('IEEE39.state.json', '{}'), notes = text('notes.txt', 'not a case');

it('takes files picked together as a library of one folder', async () => {
  const library = picked([ieee39, text(state.name, 'earlier copy'), state, notes]);
  const read = folderOf('', await library.list(''));
  expect(read.cases.map(entry => [entry.path, entry.states.map(item => item.path)])).toEqual([['IEEE39.case.json', ['IEEE39.state.json']]]);
  expect(await library.read('IEEE39.state.json')).toBe(state);
  const part = await library.read('IEEE39.case.json', { range: [1, 9] });
  expect([part.name, await part.text()]).toEqual(['IEEE39.case.json', '"header"']);
  await expect(library.read('IEEE39.peak.state.json')).rejects.toMatchObject({ code: 'missing' });
  await expect(library.list('IEEE39/')).rejects.toMatchObject({ code: 'missing' });
});
