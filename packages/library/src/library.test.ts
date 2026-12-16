import { describe, expect, it } from 'vitest';
import { libraryConfigOf, pickedCases, LibraryError, relative, resolve, casesIn, type Library } from './library.js';
import { named } from './layout.js';

const file = (path: string, size = 1) => ({ path, size });

describe('named', () => {
  it('reads Base[.qualifier].kind.json', () => {
    expect(named('IEEE39.case.json')).toEqual({ stem: 'IEEE39', kind: 'case' });
    expect(named('ACTIVSg2000.summer.state.json')).toEqual({ stem: 'ACTIVSg2000.summer', kind: 'state' });
    expect(named('WECC240.integrator.solver.json')).toEqual({ stem: 'WECC240.integrator', kind: 'solver' });
    expect(named('WECC240.partition.json')).toEqual({ stem: 'WECC240', kind: 'partition' });
    expect(named('IEEE 39.case.json')).toEqual({ stem: 'IEEE 39', kind: 'case' });
  });
  it.each(['IEEE39.json', 'library.yml', '.hidden.case.json', '.case.json', 'a/b.case.json', 'a\\b.state.json',
    'IEEE39.case.json.bak', 'README.md'])('is no GridKit file: %s', name => expect(named(name)).toBeNull());
});

it('associates files selected together by the longest matching case stem', () => {
  const cases = pickedCases(['WECC240.case.json', 'WECC240.Simple.case.json', 'WECC240.Simple.peak.state.json',
    'WECC240.state.json', 'WECC240.cut.partition.json', 'Other.state.json'].map(name => file(name)));
  expect(cases.map(entry => [entry.stem, entry.states.map(f => f.stem), entry.partitions.map(f => f.stem)])).toEqual([
    ['WECC240', ['WECC240'], ['WECC240.cut']], ['WECC240.Simple', ['WECC240.Simple.peak'], []],
  ]);
});

it('joins cases with their own inputs in any inventory order', () => {
  const cases = casesIn([
    'IEEE/IEEE39/states/peak.state.json', 'IEEE/IEEE39/states/IEEE39.state.json', 'IEEE/IEEE39/partitions/west.partition.json',
    'IEEE/IEEE39/IEEE39.case.json', 'IEEE/IEEE39/loose.state.json', 'IEEE/IEEE39/states/wrong.partition.json',
    'IEEE/IEEE39/partitions/wrong.state.json', 'geography/hidden.case.json', 'TwoArea.case.json', 'states/hidden.case.json',
  ].map(path => file(path)));
  expect(cases.map(entry => entry.folder + entry.stem)).toEqual(['IEEE/IEEE39', 'TwoArea']);
  expect(cases[0]?.states.map(input => input.stem)).toEqual(['IEEE39', 'peak']);
  expect(cases[0]?.partitions.map(input => input.stem)).toEqual(['west']);
});

it('keeps a separately named partition with the only case picked', () => {
  const [entry] = pickedCases([file('A.case.json'), file('west.partition.json')]);
  expect(entry?.partitions.map(file => file.stem)).toEqual(['west']);
});

describe('resolve', () => {
  it('finds a name beside the file that names it, and never above the root', () => {
    expect(resolve('IEEE/IEEE39/IEEE39.fault.solver.json', 'IEEE39.case.json')).toBe('IEEE/IEEE39/IEEE39.case.json');
    expect(resolve('IEEE/IEEE39/x.solver.json', '../shared/./IEEE39.peak.state.json')).toBe('IEEE/shared/IEEE39.peak.state.json');
    expect(resolve('x.solver.json', '../../../etc/a.case.json')).toBe('etc/a.case.json');
    expect(resolve('IEEE/x.solver.json', '/Toy/a.case.json')).toBe('Toy/a.case.json');
    expect(resolve('IEEE/x.solver.json', '50% load.case.json')).toBe('IEEE/50% load.case.json');
  });
});

describe('relative', () => {
  it('names a file as the file beside it, or up and over, so resolve reads it back', () => {
    for (const [at, path, expected] of [
      ['IEEE/IEEE39/IEEE39.case.json', 'IEEE/IEEE39/IEEE39.peak.state.json', 'IEEE39.peak.state.json'],
      ['IEEE/cases/model.case.json', 'IEEE/IEEE39/IEEE39.peak.state.json', '../IEEE39/IEEE39.peak.state.json'],
      ['model.case.json', 'shared/peak.state.json', 'shared/peak.state.json'],
      ['IEEE/model.case.json', 'peak.state.json', '../peak.state.json'],
      // A file is never a folder the two share, even where it is named like one.
      ['a/b.case.json', 'a', '../a'],
      ['', 'picked.state.json', 'picked.state.json'],
    ] as const) {
      expect(relative(at, path)).toBe(expected);
      expect(resolve(at, relative(at, path))).toBe(path);
    }
  });
});

describe('libraryConfigOf', () => {
  const holding = (text: string | null): Library => ({
    inventory: async () => [],
    read: async () => { if (text === null) throw new LibraryError('missing', 'The library has no such file.'); return new File([text], 'library.yml'); },
  });
  it('resolves folders in order, keeping the first occurrence of each', async () => {
    const text = 'favorites:\n  - WECC240\n  - "IEEE/IEEE39" # nested\n  - WECC240\n';
    expect(await libraryConfigOf(holding(text))).toEqual({ favorites: ['WECC240/WECC240.case.json', 'IEEE/IEEE39/IEEE39.case.json'] });
  });
  it('supports collections without favorites, including shared cases', async () => {
    const text = 'collections:\n  IEEE: [IEEE39, IEEE39]\n  Small Systems: [TwoArea, IEEE39]\n';
    expect(await libraryConfigOf(holding(text))).toEqual({ collections: {
      IEEE: ['IEEE39/IEEE39.case.json'], 'Small Systems': ['TwoArea/TwoArea.case.json', 'IEEE39/IEEE39.case.json'],
    } });
  });
  it.each([null, '', '# no configuration', '{}'])('allows missing or empty configuration: %s', async text => {
    expect(await libraryConfigOf(holding(text))).toEqual({});
  });
  it.each(['[', 'null', '- IEEE39', 'unknown: []', 'favorites: [42]', 'favorites: [[IEEE39]]', 'favorites: []\n---\n{}',
    'collections: []', 'collections: {IEEE: ../IEEE39}', 'collections: {IEEE: [../IEEE39]}', 'collections: {IEEE: [], IEEE: []}',
    'collections: {" ": []}', 'collections: {All cases: []}', 'collections: {Favorites: []}',
    ...['', '/a', '../a', 'IEEE/../a', 'IEEE/./a', 'IEEE//a', 'IEEE\\a', '.hidden/a', 'a/a.case.json',
      'a.state.json', 'folder/', 'https://example.test/a'].map(folder => 'favorites: ' + JSON.stringify([folder]))])('refuses %s', async text => {
    await expect(libraryConfigOf(holding(text))).rejects.toEqual(new LibraryError('protocol', 'Could not read library.yml.'));
  });
  it('says why it could not read them', async () => {
    const denied: Library = { inventory: async () => [], read: async () => { throw new LibraryError('authentication', 'Sign in.'); } };
    await expect(libraryConfigOf(denied)).rejects.toMatchObject({ code: 'authentication' });
  });
});
