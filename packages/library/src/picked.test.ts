import { expect, it } from 'vitest';
import { pickedCases, pickedFile } from './index.js';

const files = (...names: string[]) => names.map(name => new File(['{}'], name));

it('refuses two cases of one name, and two files of one name', () => {
  expect(() => pickedCases(files('A.case.json', 'A.case.msgpack'))).toThrow('Choose one case');
  expect(() => pickedCases(files('A.state.json', 'A.state.json'))).toThrow('Duplicate filename');
});

it('associates files picked together by the longest matching case stem', () => {
  const cases = pickedCases(files('WECC240.case.msgpack', 'WECC240.Simple.case.msgpack', 'WECC240.Simple.peak.state.msgpack',
    'WECC240.state.msgpack', 'WECC240.cut.partition.msgpack', 'Other.state.msgpack', 'notes.txt'));
  expect(cases.map(({ stem, inputs }) => [stem, inputs.state.map(f => f.stem), inputs.partition.map(f => f.stem)])).toEqual([
    ['WECC240', ['WECC240'], ['WECC240.cut']], ['WECC240.Simple', ['WECC240.Simple.peak'], []],
  ]);
  expect(pickedCases(files('notes.json', 'A.state.json'))).toEqual([]);
});

it('keeps a separately named partition with the only case picked', () => {
  const [entry] = pickedCases(files('A.case.msgpack', 'west.partition.msgpack'));
  expect(entry?.inputs.partition.map(file => file.stem)).toEqual(['west']);
});

it('opens the file picked, however a solver file spells its name', async () => {
  const [source] = files('IEEE 39.peak.state.msgpack'), file = pickedFile(source!);
  expect(await file.open()).toBe(source);
  expect(['IEEE 39.peak.state.msgpack', './IEEE 39.peak.state.msgpack', 'states/../IEEE 39.peak.state.msgpack'].map(file.is)).toEqual([true, true, true]);
  expect(['../IEEE 39.peak.state.msgpack', 'states/IEEE 39.peak.state.msgpack', '', '..'].map(file.is)).toEqual([false, false, false, false]);
  await expect(file.open({ signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
});
