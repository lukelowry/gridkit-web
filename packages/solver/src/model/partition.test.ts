import { network } from './network.js';
import { expect, it } from 'vitest';
import { compile, parseCase } from '../../test/compile.js';
import { testDocument, testPartition } from '../../test/inputs.js';
import wecc from '../../../../library/cases/WECC240/WECC240.case.json';
import file from '../../../../library/cases/WECC240/partitions/WECC240.partition.json';

it('joins file numbers to bus identities, keeping every external membership in file order', async () => {
  const model = testDocument(network, parseCase(JSON.stringify(wecc)));
  const { leaves, external, ids, group } = await testPartition(file, wecc);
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

it('handles a single root and nested leaves with repeated names', async () => {
  expect([...(await testPartition({ name: 'All', internal: [2, 1] })).group]).toEqual([0, 0]);
  const tree = await testPartition({ name: 'Grid', partitions: [
    { name: 'West', partitions: [{ name: 'A', internal: [2], external: [1] }, { name: 'A', external: [1] }] },
  ] });
  expect([...tree.group]).toEqual([2, 0]);
  expect(new Set(tree.leaves.map(leaf => leaf.label)).size).toBe(2);
});

it('rejects invalid structure, missing, unknown, conflicting and repeated buses', () => {
  for (const value of [
    { name: '', internal: [1, 2] }, { name: 'A', internal: [1, 2], color: 'blue' },
    { name: 'A', internal: [1] }, { name: 'A', internal: [1, 2, 99] },
    { name: 'A', external: [1, 1, 2] }, { name: 'A', external: [1], internal: [1, 2] },
    { name: 'A', internal: [1, 2], partitions: [{ name: 'B' }] },
    { name: 'A', internal: ['1', 2] }, { name: 'A', internal: null },
    { name: 'A', partitions: [{ name: 'B', external: [2] }, { name: 'C', internal: [1, 2] }] },
  ]) expect(() => compile('partition', value)).toThrow();
});

it('keeps a partition named External distinct from buses shared across partitions', async () => {
  const result = await testPartition({ name: 'Network', partitions: [
    { name: 'External', internal: [1], external: [2] }, { name: 'West', external: [2] },
  ] });
  expect(result.leaves.map(leaf => leaf.label)).toEqual(['1 External', '2 West']);
  expect([...result.group]).toEqual([0, 2]);
});
