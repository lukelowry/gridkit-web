import { expect, it } from 'vitest';
import { catalog } from '../src/catalog.ts';

const file = (path: string) => ({ path: 'cases/' + path, size: 2, indexSize: 1 });

it('joins inputs in any order, sorts cases and resolves lists against the same entries', () => {
  const { cases, favorites, collections } = catalog({
    files: ['IEEE/Case10/states/Case10.peak.state.msgpack', 'IEEE/Case10/states/Case10.state.msgpack',
      'IEEE/Case10/partitions/Case10.west.partition.msgpack', 'IEEE/Case10/Case10.case.msgpack',
      'IEEE/Case2/Case2.case.msgpack', 'Z/Z.case.msgpack'].map(file),
    cases: { favorites: ['IEEE/Case10', 'Missing', 'Z', 'Z'], collections: { Region: ['Z', 'IEEE/Case10'], Empty: ['Gone'] } },
  });
  expect(cases.map(c => c.folder + c.stem)).toEqual(['Z', 'IEEE/Case2', 'IEEE/Case10']);
  expect(cases[2]?.states.map(s => s.stem)).toEqual(['Case10', 'Case10.peak']);
  expect(cases[2]?.partitions.map(p => p.stem)).toEqual(['Case10.west']);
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
