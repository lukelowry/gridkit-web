import { expect, it } from 'vitest';
import { parseCase } from '../test/files.js';
import { testDocument, testPartition } from '../test/inputs.js';
import wecc from '../../../library/cases/WECC240/WECC240.case.json';
import file from '../../../library/cases/WECC240/partitions/WECC240.partition.json';

it('joins file numbers to bus identities, keeping every external membership in file order', () => {
  const model = testDocument(parseCase(JSON.stringify(wecc)));
  const { leaves, external, ids, group } = testPartition(file, wecc);
  expect(leaves.map(leaf => [leaf.label, leaf.internal, leaf.external])).toEqual([
    ['SoCal', 58, 4], ['NorCal', 83, 4], ['Southwest', 57, 9], ['Northwest', 33, 7],
  ]);
  expect(ids).toHaveLength(243);
  expect(group.filter(i => i < leaves.length)).toHaveLength(231);
  expect(external.size).toBe(12);
  const id = model.rows('buses').find(row => row.value.number === 2404)!.ref.id;
  expect(external.get(id)).toEqual([0, 1]);
  expect(group[ids.indexOf(id)]).toBe(leaves.length);
});

it('handles a single root and nested leaves with repeated names', () => {
  expect([...testPartition({ name: 'All', internal: [2, 1] }).group]).toEqual([0, 0]);
  const tree = testPartition({ name: 'Grid', partitions: [
    { name: 'West', partitions: [{ name: 'A', internal: [2], external: [1] }, { name: 'A', external: [1] }] },
  ] });
  expect([...tree.group]).toEqual([2, 0]);
  expect(new Set(tree.leaves.map(leaf => leaf.label)).size).toBe(2);
});

it('keeps a partition named External distinct from buses shared across partitions', () => {
  const result = testPartition({ name: 'Network', partitions: [
    { name: 'External', internal: [1], external: [2] }, { name: 'West', external: [2] },
  ] });
  expect(result.leaves.map(leaf => leaf.label)).toEqual(['1 External', '2 West']);
  expect([...result.group]).toEqual([0, 2]);
});

it.each([
  ['needs a name', { internal: [1, 2] }], ['Expected lists in A', { name: 'A', internal: 1 }],
  ['Unknown or repeated bus 9 in A', { name: 'A', internal: [1, 2, 9] }], ['Bus 2 is in no partition', { name: 'A', internal: [1] }],
  ['Bus 1 is placed twice', { name: 'A', internal: [1, 2, 1] }], ['Bus 1 is placed twice', { name: 'A', internal: [2], external: [1, 1] }],
  ['Bus 1 is placed twice', { name: 'A', partitions: [{ name: 'B', external: [1] }, { name: 'C', internal: [1, 2] }] }],
  ['A has both buses and partitions', { name: 'A', internal: [1], partitions: [{ name: 'B', internal: [2] }] }],
])('refuses a partition that does not place every bus once: %s', (message, value) => {
  expect(() => testPartition(value)).toThrow(message);
});
