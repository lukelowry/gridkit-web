import { describe, expect, it } from 'vitest';
import { selectedCases, relative, resolve } from '../src/index.ts';
import { named } from 'solver/filenames';

const file = (name: string) => new File(['{}'], name);

describe('named', () => {
  it('recognizes JSON and MessagePack inputs and JSON solver settings', () => {
    expect(named('IEEE39.case.msgpack')).toEqual({ stem: 'IEEE39', kind: 'case' });
    expect(named('IEEE39.peak.state.msgpack')).toEqual({ stem: 'IEEE39.peak', kind: 'state' });
    expect(named('IEEE39.partition.msgpack')).toEqual({ stem: 'IEEE39', kind: 'partition' });
    expect(named('IEEE39.case.json')).toEqual({ stem: 'IEEE39', kind: 'case' });
    expect(named('ACTIVSg2000.summer.state.json')).toEqual({ stem: 'ACTIVSg2000.summer', kind: 'state' });
    expect(named('WECC240.integrator.solver.json')).toEqual({ stem: 'WECC240.integrator', kind: 'solver' });
    expect(named('WECC240.partition.json')).toEqual({ stem: 'WECC240', kind: 'partition' });
    expect(named('IEEE 39.case.json')).toEqual({ stem: 'IEEE 39', kind: 'case' });
  });
  it.each(['IEEE39.solver.msgpack', 'IEEE39.json', 'library.yml', '.hidden.case.json', '.case.json', 'a/b.case.json', 'a\\b.state.json',
    'IEEE39.case.json.bak', 'README.md'])('is no GridKit file: %s', name => expect(named(name)).toBeNull());
});

it('rejects an ambiguous pair of cases with the same stem', () => {
  expect(() => selectedCases([file('A.case.json'), file('A.case.msgpack')])).toThrow('Choose one case');
});

it('associates files selected together by the longest matching case stem', () => {
  const cases = selectedCases(['WECC240.case.msgpack', 'WECC240.Simple.case.json', 'WECC240.Simple.peak.state.msgpack',
    'WECC240.state.json', 'WECC240.cut.partition.json', 'Other.state.json'].map(name => file(name)));
  expect(cases.map(entry => [entry.stem, entry.states.map(f => f.stem), entry.partitions.map(f => f.stem)])).toEqual([
    ['WECC240', ['WECC240'], ['WECC240.cut']], ['WECC240.Simple', ['WECC240.Simple.peak'], []],
  ]);
});

it('keeps a separately named partition with the only case picked', () => {
  const [entry] = selectedCases([file('A.case.json'), file('west.partition.json')]);
  expect(entry?.partitions.map(file => file.stem)).toEqual(['west']);
});

describe('resolve', () => {
  it('finds a name beside the file that names it, and never above the root', () => {
    expect(resolve('IEEE/IEEE39/IEEE39.fault.solver.json', 'IEEE39.case.json')).toBe('IEEE/IEEE39/IEEE39.case.json');
    expect(resolve('IEEE/IEEE39/x.solver.json', '../shared/IEEE39.peak.state.json')).toBe('IEEE/shared/IEEE39.peak.state.json');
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
