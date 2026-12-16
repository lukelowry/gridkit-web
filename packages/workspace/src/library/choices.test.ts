import { describe, expect, it } from 'vitest';
import type { LibraryCase, LibraryFile } from '@gridkit/library';
import { caseLists, geographyFiles, grouped, matches, sizeOf, sorted, inputName, wordsOf } from './choices.js';

it('offers additional library archives in natural order', async () => {
  const names = ['district10.pmtiles', 'natural-earth-50m.pmtiles', 'district2.pmtiles', '.scratch.pmtiles', 'notes.txt'];
  const files = await geographyFiles({
    async list(folder) {
      expect(folder).toBe('geography/');
      return [...names.map(name => ({ name, folder: false, size: 100 })), { name: 'nested.pmtiles', folder: true, size: 0 }];
    },
    async read() { throw new Error('Listing maps must not download their contents'); },
  }, new AbortController().signal);
  expect(files).toEqual(['district2.pmtiles', 'district10.pmtiles']);
});

const file = (path: string): LibraryFile => ({ path, stem: path.slice(path.lastIndexOf('/') + 1).replace(/\.(case|state|partition)\.json$/, ''), size: 1 });
function entry(folder: string, stem: string, states: readonly string[] = []): LibraryCase {
  const at = `${folder}${stem}/`;
  return { ...file(`${at}${stem}.case.json`), folder, partitions: [], states: states.map(name => file(`${at}states/${name}.state.json`)) };
}
const ieee39 = entry('IEEE/', 'IEEE39', ['IEEE39', 'IEEE39.peak']);
const texas = entry('Synthetic/', 'ACTIVSg2000', ['ACTIVSg2000', 'ACTIVSg2000.summer', 'ACTIVSg2000.winter']);
const twoArea = entry('', 'TwoArea');

it('shows the root\'s cases first, then each folder\'s, in natural order', () => {
  const cases = sorted([texas, entry('Synthetic/', 'ACTIVSg200'), ieee39, twoArea, entry('Synthetic/', 'ACTIVSg10k')]);
  expect(cases.map(item => item.stem)).toEqual(['TwoArea', 'IEEE39', 'ACTIVSg10k', 'ACTIVSg200', 'ACTIVSg2000']);
  expect(grouped(cases).map(group => [group.folder, group.cases.length])).toEqual([['', 1], ['IEEE/', 1], ['Synthetic/', 3]]);
});

describe('search', () => {
  it('finds a case by every word, in its name, its folder, or its state names', () => {
    const find = (query: string) => [ieee39, texas, twoArea].filter(item => matches(item, wordsOf(query))).map(item => item.stem);
    expect(find('')).toEqual(['IEEE39', 'ACTIVSg2000', 'TwoArea']);
    expect(find('  synthetic   ')).toEqual(['ACTIVSg2000']);
    expect(find('Default State')).toEqual(['IEEE39', 'ACTIVSg2000']);
    expect(find('SUMMER')).toEqual(['ACTIVSg2000']);
    expect(find('ieee peak')).toEqual(['IEEE39']);
    expect(find('ieee summer')).toEqual([]);
  });
});

it('preserves independent list orders and skips missing cases and empty collections', () => {
  const lists = caseLists([ieee39, texas], {
    favorites: [texas.path, twoArea.path, ieee39.path],
    collections: { IEEE: [ieee39.path], Missing: [twoArea.path], Mixed: [ieee39.path, twoArea.path, texas.path] },
  });
  expect(lists.favorites).toEqual([texas, ieee39]);
  expect(lists.collections).toEqual([{ label: 'IEEE', cases: [ieee39] }, { label: 'Mixed', cases: [ieee39, texas] }]);
});

it('names states beside their case: by what qualifies its name, else by their stem', () => {
  expect([...ieee39.states, file('Other/TwoArea.state.json')].map(state => inputName(state, 'IEEE39', 'State')))
    .toEqual(['Default State', 'peak', 'TwoArea']);
});

it('says sizes as people read them', () => {
  expect([0, 999, 1_000, 52_644, 3_071_958, 13_471_818, 90e6, 4.2e9].map(sizeOf)).toEqual(['0 B', '999 B', '1.0 KB', '53 KB', '3.1 MB', '13 MB', '90 MB', '4.2 GB']);
});

it('finds a case by its partition file without downloading that file', () => {
  const partition = file('IEEE/IEEE39/partitions/IEEE39.north.partition.json');
  const item = { ...ieee39, partitions: [partition] };
  expect(inputName(partition, item.stem, 'Partition')).toBe('north');
  expect(matches(item, wordsOf('IEEE peak nor'))).toBe(true);
  expect(matches(item, wordsOf('IEEE peak south'))).toBe(false);
});
