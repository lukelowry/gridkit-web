import { expect, it } from 'vitest';
import { selectedCases, selectedFiles } from '../src/files.ts';

const text = (name: string, content: string) => new File([content], name);
const ieee39 = text('IEEE39.case.msgpack', '{"header":{}}'), state = text('IEEE39.state.msgpack', '{}'), notes = text('notes.txt', 'not a case');

it('rejects duplicate names instead of silently replacing a file', () => {
  expect(() => selectedFiles([state, text(state.name, '{}')])).toThrow('Duplicate filename');
});

it('opens selected files by name', async () => {
  expect(selectedCases([text('notes.json', '{}'), state])).toEqual([]);
  const files = [ieee39, state, notes], library = selectedFiles(files);
  const cases = selectedCases(files);
  expect(cases.map(entry => [entry.path, entry.states.map(item => item.path)])).toEqual([['IEEE39.case.msgpack', ['IEEE39.state.msgpack']]]);
  expect(await library.read('IEEE39.state.msgpack')).toBe(state);
  await expect(library.read('IEEE39.peak.state.msgpack')).rejects.toMatchObject({ code: 'missing' });
});
