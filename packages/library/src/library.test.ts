import { describe, expect, it } from 'vitest';
import { favoritesOf, folderOf, LibraryError, named, relative, resolve, walk, type Item, type Library } from './library.js';

const file = (name: string, size = 1): Item => ({ name, folder: false, size, modified: null });
const folder = (name: string): Item => ({ name, folder: true, size: 0, modified: null });

describe('named', () => {
  it('reads Base[.qualifier].kind.json', () => {
    expect(named('IEEE39.case.json')).toEqual({ stem: 'IEEE39', kind: 'case' });
    expect(named('ACTIVSg2000.summer.state.json')).toEqual({ stem: 'ACTIVSg2000.summer', kind: 'state' });
    expect(named('WECC240.integrator.solver.json')).toEqual({ stem: 'WECC240.integrator', kind: 'solver' });
    expect(named('IEEE 39.case.json')).toEqual({ stem: 'IEEE 39', kind: 'case' });
  });
  it.each(['IEEE39.json', 'TenGen.partition.json', 'library.json', '.hidden.case.json', '.case.json', 'a/b.case.json', 'a\\b.state.json',
    'IEEE39.case.json.bak', 'README.md'])('is no GridKit file: %s', name => expect(named(name)).toBeNull());
});

describe('folderOf', () => {
  it('gives each case the states and solver files written for it, its own first, then in natural order', () => {
    const read = folderOf('Synthetic/', [file('ACTIVSg2000.case.json', 3), file('ACTIVSg2000.winter.state.json'), file('ACTIVSg2000.state.json'),
      file('ACTIVSg2000.summer.state.json'), file('ACTIVSg2000.fault.solver.json'), file('ACTIVSg200.case.json'), file('notes.txt'),
      file('ACTIVSg200.state.json'), folder('Archive'), folder('.git'), folder('ACTIVSg10k')]);
    expect(read.folders).toEqual(['Synthetic/ACTIVSg10k/', 'Synthetic/Archive/']);
    expect(read.cases.map(entry => [entry.stem, entry.path, entry.size, entry.states.map(state => state.stem), entry.solvers.map(solver => solver.path)])).toEqual([
      ['ACTIVSg200', 'Synthetic/ACTIVSg200.case.json', 1, ['ACTIVSg200'], []],
      ['ACTIVSg2000', 'Synthetic/ACTIVSg2000.case.json', 3, ['ACTIVSg2000', 'ACTIVSg2000.summer', 'ACTIVSg2000.winter'], ['Synthetic/ACTIVSg2000.fault.solver.json']],
    ]);
  });
  it('gives a file to the case with the longest stem it extends, and to none where none is its own', () => {
    const read = folderOf('', [file('WECC240.case.json'), file('WECC240.SimpleDynamics.case.json'), file('WECC240.SimpleDynamics.state.json'),
      file('WECC240.SimpleDynamics.peak.state.json'), file('WECC240.state.json'), file('WECC2400.state.json'), file('Other.solver.json')]);
    expect(read.cases.map(entry => [entry.stem, entry.states.map(state => state.stem), entry.solvers.length])).toEqual([
      ['WECC240', ['WECC240'], 0],
      ['WECC240.SimpleDynamics', ['WECC240.SimpleDynamics', 'WECC240.SimpleDynamics.peak'], 0],
    ]);
  });
  it('shows a case in its parent where its folder is named for it, as GridKit keeps its cases', () => {
    expect(folderOf('Synthetic/ACTIVSg2000/', [file('ACTIVSg2000.case.json')]).cases[0]!.folder).toBe('Synthetic/');
    expect(folderOf('ACTIVSg2000/', [file('ACTIVSg2000.case.json')]).cases[0]!.folder).toBe('');
    expect(folderOf('Toy/', [file('TwoBusBasic.case.json')]).cases[0]!.folder).toBe('Toy/');
    expect(folderOf('', [file('IEEE39.case.json')]).cases[0]!.folder).toBe('');
  });
  it('never shows what is hidden or would leave the folder', () => {
    const read = folderOf('', [folder('..'), folder('.'), folder(''), folder('a/b'), file('../x.case.json'), file('.x.case.json')]);
    expect(read).toEqual({ path: '', folders: [], cases: [] });
  });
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
    const synthetic: Item[] = [], tree: Record<string, Item[]> = { '': [folder('IEEE'), folder('Synthetic'), file('TwoArea.case.json')],
      'IEEE/': [folder('IEEE39')], 'IEEE/IEEE39/': [file('IEEE39.case.json'), file('IEEE39.state.json')], 'Synthetic/': synthetic };
    for (let index = 0; index < 8; index++) {
      synthetic.push(folder(`ACTIVSg${index}`));
      tree[`Synthetic/ACTIVSg${index}/`] = [file(`ACTIVSg${index}.case.json`)];
    }
    const source = library(tree), folders = [];
    for await (const read of walk(source.value, undefined, 3)) folders.push(read);
    expect(new Set(source.listed)).toEqual(new Set(Object.keys(tree)));
    expect(source.listed).toHaveLength(Object.keys(tree).length);
    expect(source.most()).toBe(3);
    const cases = folders.flatMap(read => read.cases);
    expect(cases.map(entry => `${entry.folder}${entry.stem}`).sort()).toEqual([
      'IEEE/IEEE39', ...Array.from({ length: 8 }, (_, index) => `Synthetic/ACTIVSg${index}`), 'TwoArea']);
    expect(cases.find(entry => entry.stem === 'IEEE39')!.states.map(state => state.path)).toEqual(['IEEE/IEEE39/IEEE39.state.json']);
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

describe('favoritesOf', () => {
  const holding = (text: string | null): Library => ({
    list: async () => [],
    read: async () => { if (text === null) throw new LibraryError('missing', 'The library has no such file.'); return new File([text], 'library.json'); },
  });
  it('reads the cases and solver files library.json names, once each, and none where there is no such file', async () => {
    expect(await favoritesOf(holding(JSON.stringify({ favorites: ['IEEE/IEEE39/IEEE39.case.json', 'TwoArea.case.json',
      'IEEE/IEEE39/IEEE39.bus16-fault.solver.json', 'TwoArea.case.json'] })))).toEqual([
      'IEEE/IEEE39/IEEE39.case.json', 'TwoArea.case.json', 'IEEE/IEEE39/IEEE39.bus16-fault.solver.json']);
    expect(await favoritesOf(holding('{}'))).toEqual([]);
    expect(await favoritesOf(holding(null))).toEqual([]);
  });
  it.each(['{', 'null', '[]', '{"favorites":"IEEE39.case.json"}', '{"favorites":[42]}', ...['', '/a.case.json', '../a.case.json',
    'IEEE/../a.case.json', 'IEEE/./a.case.json', 'IEEE//a.case.json', 'IEEE\\a.case.json', '.hidden/a.case.json', 'a.json',
    'a.state.json', 'folder/', 'https://example.test/a.case.json'].map(path => JSON.stringify({ favorites: [path] }))])('refuses %s', async text => {
    await expect(favoritesOf(holding(text))).rejects.toEqual(new LibraryError('protocol', 'Favorites could not be read from library.json.'));
  });
  it('says why it could not read them', async () => {
    const denied: Library = { list: async () => [], read: async () => { throw new LibraryError('authentication', 'Sign in.'); } };
    await expect(favoritesOf(denied)).rejects.toMatchObject({ code: 'authentication' });
  });
});
