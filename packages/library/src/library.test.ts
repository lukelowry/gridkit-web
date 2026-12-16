import { describe, expect, it } from 'vitest';
import { libraryConfigOf, pickedCases, LibraryError, relative, resolve, walk, type Item, type Library } from './library.js';
import { named } from './layout.js';

const file = (name: string, size = 1): Item => ({ name, folder: false, size });
const folder = (name: string): Item => ({ name, folder: true, size: 0 });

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

/** A library of `tree`, a folder listing per path, recording what it lists and how many at once. */
function library(tree: Record<string, readonly Item[]>) {
  const listed: string[] = [];
  let open = 0, most = 0;
  const value: Library = {
    async list(path) {
      listed.push(path); most = Math.max(most, ++open);
      await new Promise(resolve => setTimeout(resolve, path.length));
      open--;
      const items = tree[path];
      if (!items) throw new LibraryError('missing', 'The library has no such folder.');
      return items;
    },
    async read(path) {
      const text = tree[path]?.[0]?.name;
      if (text === undefined) throw new LibraryError('missing', 'The library has no such file.');
      return new File([text], path);
    },
  };
  return { value, listed, most: () => most };
}

describe('walk', () => {
  it('reads every folder, a few at a time, each as soon as it is read', async () => {
    const synthetic: Item[] = [], tree: Record<string, Item[]> = { '': [folder('IEEE'), folder('Synthetic'), folder('geography'), file('TwoArea.case.json')],
      'IEEE/': [folder('IEEE39')], 'IEEE/IEEE39/': [file('IEEE39.case.json'), file('loose.state.json'), folder('states'), folder('partitions')],
      'IEEE/IEEE39/states/': [file('peak.state.json'), file('IEEE39.state.json'), file('wrong.partition.json')],
      'IEEE/IEEE39/partitions/': [file('west.partition.json'), file('wrong.state.json')], 'Synthetic/': synthetic };
    for (let index = 0; index < 8; index++) {
      synthetic.push(folder(`ACTIVSg${index}`));
      tree[`Synthetic/ACTIVSg${index}/`] = [file(`ACTIVSg${index}.case.json`)];
    }
    const source = library(tree), folders = [];
    for await (const read of walk(source.value, { width: 3 })) folders.push(read);
    expect(new Set(source.listed)).toEqual(new Set(Object.keys(tree)));
    expect(source.listed).toHaveLength(Object.keys(tree).length);
    expect(source.most()).toBe(3);
    const cases = folders.flatMap(read => read.cases);
    expect(cases.map(entry => `${entry.folder}${entry.stem}`).sort()).toEqual([
      'IEEE/IEEE39', ...Array.from({ length: 8 }, (_, index) => `Synthetic/ACTIVSg${index}`), 'TwoArea']);
    expect(cases.find(entry => entry.stem === 'IEEE39')!.states.map(state => state.path)).toEqual(['IEEE/IEEE39/states/IEEE39.state.json', 'IEEE/IEEE39/states/peak.state.json']);
    expect(cases.find(entry => entry.stem === 'IEEE39')!.partitions.map(file => file.path)).toEqual(['IEEE/IEEE39/partitions/west.partition.json']);
  });
  it.each([1, 2])('shares a limit of %i across state and partition listings', async width => {
    const source = library({
      '': [file('Grid.case.json'), folder('states'), folder('partitions')],
      'states/': [file('Grid.state.json')], 'partitions/': [file('Grid.partition.json')],
    });
    const cases = [];
    for await (const folder of walk(source.value, { width })) cases.push(...folder.cases);
    expect(source.most()).toBe(width);
    expect(cases[0]?.states[0]?.stem).toBe('Grid');
    expect(cases[0]?.partitions[0]?.stem).toBe('Grid');
  });

  it('keeps a separately named partition with the only case picked', () => {
    const [entry] = pickedCases([file('A.case.json'), file('west.partition.json')]);
    expect(entry?.partitions.map(file => file.stem)).toEqual(['west']);
  });
  it('ends with the failure of a folder it cannot read', async () => {
    const source = library({ '': [folder('Gone')] });
    await expect((async () => { for await (const _ of walk(source.value)); })()).rejects.toMatchObject({ code: 'missing' });
  });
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
    list: async () => [],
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
    const denied: Library = { list: async () => [], read: async () => { throw new LibraryError('authentication', 'Sign in.'); } };
    await expect(libraryConfigOf(denied)).rejects.toMatchObject({ code: 'authentication' });
  });
});
