import { describe, expect, it } from 'vitest';
import { named } from 'solver/filenames';
import { basename, type LibraryCase, type LibraryFile } from 'library';
import { grouped, matches, sizeOf, inputName, wordsOf } from '../../src/library/choices.js';

const file = (path: string): LibraryFile => ({ path, stem: named(basename(path))!.stem, size: 1 });
function entry(folder: string, stem: string, states: readonly string[] = []): LibraryCase {
  const at = `cases/${folder}${stem}/`;
  return { ...file(`${at}${stem}.case.msgpack`), folder, partitions: [], states: states.map(name => file(`${at}states/${name}.state.msgpack`)) };
}
const ieee39 = entry('IEEE/', 'IEEE39', ['IEEE39', 'IEEE39.peak']);
const texas = entry('Synthetic/', 'ACTIVSg2000', ['ACTIVSg2000', 'ACTIVSg2000.summer', 'ACTIVSg2000.winter']);
const twoArea = entry('', 'TwoArea');

it('groups cases by folder in display order', () => {
  const cases = [twoArea, ieee39, entry('Synthetic/', 'ACTIVSg10k'), entry('Synthetic/', 'ACTIVSg200'), texas];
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

it('names states beside their case: by what qualifies its name, else by their stem', () => {
  expect([...ieee39.states, file('Other/TwoArea.state.msgpack')].map(state => inputName(state, 'IEEE39', 'State')))
    .toEqual(['Default State', 'peak', 'TwoArea']);
});

it('says sizes as people read them', () => {
  expect([0, 999, 1_000, 52_644, 3_071_958, 13_471_818, 90e6, 4.2e9].map(sizeOf)).toEqual(['0 B', '999 B', '1.0 KB', '53 KB', '3.1 MB', '13 MB', '90 MB', '4.2 GB']);
});

it('finds a case by its partition file without downloading that file', () => {
  const partition = file('IEEE/IEEE39/partitions/IEEE39.north.partition.msgpack');
  const item = { ...ieee39, partitions: [partition] };
  expect(inputName(partition, item.stem, 'Partition')).toBe('north');
  expect(matches(item, wordsOf('IEEE peak nor'))).toBe(true);
  expect(matches(item, wordsOf('IEEE peak south'))).toBe(false);
});
