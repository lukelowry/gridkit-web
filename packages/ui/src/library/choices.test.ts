import { describe, expect, it } from 'vitest';
import type { LibraryCase, LibraryFile } from '@gridkit/library';
import { favoritesIn, grouped, matches, preferred, sizeOf, sorted, stateName, wordsOf } from './choices.js';

const file = (path: string): LibraryFile => ({ path, stem: path.slice(path.lastIndexOf('/') + 1).replace(/\.(case|state|solver)\.json$/, ''), size: 1, modified: null });
function entry(folder: string, stem: string, states: readonly string[] = [], solvers: readonly string[] = []): LibraryCase {
  const at = `${folder}${stem}/`;
  return { ...file(`${at}${stem}.case.json`), folder, states: states.map(name => file(`${at}${name}.state.json`)),
    solvers: solvers.map(name => file(`${at}${name}.solver.json`)) };
}
const ieee39 = entry('IEEE/', 'IEEE39', ['IEEE39', 'IEEE39.peak'], ['IEEE39.bus16-fault']);
const texas = entry('Synthetic/', 'ACTIVSg2000', ['ACTIVSg2000', 'ACTIVSg2000.summer', 'ACTIVSg2000.winter']);
const twoArea = entry('', 'TwoArea');

it('shows the root\'s cases first, then each folder\'s, in natural order', () => {
  const cases = sorted([texas, entry('Synthetic/', 'ACTIVSg200'), ieee39, twoArea, entry('Synthetic/', 'ACTIVSg10k')]);
  expect(cases.map(item => item.stem)).toEqual(['TwoArea', 'IEEE39', 'ACTIVSg10k', 'ACTIVSg200', 'ACTIVSg2000']);
  expect(grouped(cases).map(group => [group.folder, group.cases.length])).toEqual([['', 1], ['IEEE/', 1], ['Synthetic/', 3]]);
});

describe('search', () => {
  it('finds a case by every word, in its name, its folder, or its states\' and solver files\' names', () => {
    const find = (query: string) => [ieee39, texas, twoArea].filter(item => matches(item, wordsOf(query))).map(item => item.stem);
    expect(find('')).toEqual(['IEEE39', 'ACTIVSg2000', 'TwoArea']);
    expect(find('  synthetic   ')).toEqual(['ACTIVSg2000']);
    expect(find('SUMMER')).toEqual(['ACTIVSg2000']);
    expect(find('ieee fault')).toEqual(['IEEE39']);
    expect(find('ieee summer')).toEqual([]);
  });
  it('starts from what a query asks for, else from the case\'s own state and the default study', () => {
    expect(preferred(texas, wordsOf('texas summer')).state?.stem).toBe('ACTIVSg2000.summer');
    expect(preferred(texas, wordsOf('activsg2000')).state?.stem).toBe('ACTIVSg2000');
    expect(preferred(ieee39, wordsOf('fault'))).toMatchObject({ state: { stem: 'IEEE39' }, solver: { stem: 'IEEE39.bus16-fault' } });
    expect(preferred(twoArea, [])).toEqual({ state: null, solver: null });
  });
});

it('finds favorite cases and solver files in the library, in their order, leaving out what it does not hold', () => {
  const favorites = favoritesIn([ieee39, texas], ['IEEE/IEEE39/IEEE39.bus16-fault.solver.json', 'gone.case.json', 'Synthetic/ACTIVSg2000/ACTIVSg2000.case.json']);
  expect(favorites.map(favorite => [favorite.entry.stem, favorite.solver?.stem ?? null])).toEqual([['IEEE39', 'IEEE39.bus16-fault'], ['ACTIVSg2000', null]]);
});

it('names states beside their case: its own, what qualifies its name, another case\'s whole, or a flat start', () => {
  expect([...ieee39.states, file('Other/TwoArea.state.json'), null].map(state => stateName(state, 'IEEE39.case.json')))
    .toEqual(['Saved state', 'peak', 'TwoArea', 'Flat start']);
});

it('says sizes as people read them', () => {
  expect([0, 999, 1_000, 52_644, 3_071_958, 13_471_818, 90e6, 4.2e9].map(sizeOf)).toEqual(['0 B', '999 B', '1.0 KB', '53 KB', '3.1 MB', '13 MB', '90 MB', '4.2 GB']);
});
