import { expect, it } from 'vitest';
import { catalog as read } from './catalog.js';

const catalog = (index: unknown) => read(index, async path => new File([path], path));

const file = (path: string) => ({ path: 'cases/' + path, size: 2 });

it('joins inputs in any order, sorts cases and resolves lists against the same entries', () => {
  const { cases, favorites, collections } = catalog({
    files: ['IEEE/Case10/states/Case10.peak.state.msgpack', 'IEEE/Case10/states/Case10.state.msgpack',
      'IEEE/Case10/partitions/Case10.west.partition.msgpack', 'IEEE/Case10/Case10.case.msgpack',
      'IEEE/Case2/Case2.case.msgpack', 'Z/Z.case.msgpack'].map(file),
    cases: { favorites: ['IEEE/Case10', 'Missing', 'Z', 'Z'], collections: { Region: ['Z', 'IEEE/Case10'], Empty: ['Gone'] } },
  });
  expect(cases.map(c => c.folder + c.stem)).toEqual(['Z', 'IEEE/Case2', 'IEEE/Case10']);
  expect(cases[2]?.inputs.state.map(s => s.reference)).toEqual(['states/Case10.state.msgpack', 'states/Case10.peak.state.msgpack']);
  expect(cases[2]?.inputs.partition.map(p => p.stem)).toEqual(['Case10.west']);
  expect(favorites).toEqual([cases[2], cases[0]]);
  expect(favorites[0]).toBe(cases[2]);
  expect(collections).toEqual([{ label: 'Region', cases: [cases[0], cases[2]] }]);
});

it.each([
  { files: [file('A/A.case.json')] },
  { files: [file('A/A.case.msgpack'), file('A/states/A.state.json')] },
  { files: [file('A/A.case.msgpack'), file('A/partitions/A.partition.json')] },
  { files: [file('A/A.case.msgpack'), file('A/A.case.msgpack')] },
  { files: [file('A/states/A.state.msgpack')] },
  { files: [file('A/B.case.msgpack')] },
  { files: [file('.hidden/A/A.case.msgpack')] },
  { files: [file('A/states/B.state.msgpack')] },
  { files: [{ ...file('A/A.case.msgpack'), size: -1 }] },
  { files: [{ ...file('A/A.case.msgpack'), size: 1.5 }] },
  { files: [], cases: { favorites: ['../A'] } },
  { files: [], cases: { collections: { Favorites: [] } } },
])('rejects malformed indexes %o', index => {
  expect(() => catalog(index)).toThrow('Invalid library index');
});
