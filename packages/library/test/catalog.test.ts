import { expect, it } from 'vitest';
import { catalog } from '../src/catalog.ts';

const file = (path: string) => ({ path: 'cases/' + path, size: 2 });

it('joins inputs in any order, sorts cases and resolves lists against the same entries', () => {
  const { cases, favorites, collections } = catalog({
    files: ['IEEE/Case10/states/Case10.peak.state.json', 'IEEE/Case10/states/Case10.state.json',
      'IEEE/Case10/partitions/Case10.west.partition.json', 'IEEE/Case10/Case10.case.json',
      'IEEE/Case2/Case2.case.json', 'Z/Z.case.json'].map(file),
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
  { files: [file('A/A.case.json'), file('A/A.case.json')] },
  { files: [file('A/states/A.state.json')] },
  { files: [file('A/B.case.json')] },
  { files: [file('.hidden/A/A.case.json')] },
  { files: [file('A/states/B.state.json')] },
  { files: [{ ...file('A/A.case.json'), size: -1 }] },
  { files: [{ ...file('A/A.case.json'), size: 1.5 }] },
  { files: [], cases: { favorites: ['../A'] } },
  { files: [], cases: { collections: { Favorites: [] } } },
])('rejects malformed indexes %o', index => {
  expect(() => catalog(index)).toThrow('Invalid library index');
});
