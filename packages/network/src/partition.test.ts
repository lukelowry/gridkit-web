import type { Partition } from 'formats';
import { expect, it } from 'vitest';
import { testNetwork } from '../test/network.js';
import { membershipOf, partitionColumns, partitionFields } from './partition.js';

const partition = { name: 'Network', partitions: [{ name: 'East', internal: [1], external: [2] }, { name: 'West', external: [2] }] };
const read = async (file: object): Promise<Partition> => (await testNetwork({ partition: file })).read.partition!;

it('writes who a bus belongs to, a shared one to each that holds it', async () => {
  const value = await read(partition);
  expect(partitionColumns(value, ['partition.name', 'partition.member.0', 'partition.member.1', 'partition.internal', 'partition.external'])).toEqual({
    'partition.name': ['East', 'External'], 'partition.member.0': new Uint8Array([1, 1]), 'partition.member.1': new Uint8Array([0, 1]),
    'partition.internal': new Uint8Array([1, 0]), 'partition.external': new Uint8Array([0, 1]) });
  expect(value.ids.map(id => membershipOf(value, id))).toEqual(['Internal, East', 'External, East, West']);
  expect(membershipOf(value, 'elsewhere')).toBe('');
});

it('offers a bus its partition, and each mark what shows a part of it', async () => {
  const value = await read(partition);
  expect(partitionFields(value, 'buses', 2).map(({ kind, label }) => [label, kind]))
    .toEqual([['Partition', 'text'], ['Internal buses', 'bool'], ['External buses', 'bool'], ['East', 'bool'], ['West', 'bool']]);
  expect(partitionFields(value, 'branches', 1).map(({ label }) => label)).toEqual(['Internal buses', 'External buses', 'East', 'West']);
});

it('labels and filters by more partitions than there are colors', async () => {
  const { network, row } = await testNetwork({ partition: { name: 'Network', partitions: Array.from({ length: 256 }, (_, i) => ({ name: String(i), external: [1, 2] })) } });
  const offered = (path: string) => row('buses/' + path).choices().flatMap(({ items }) => items.map(({ id }) => id));
  expect(offered('color')).not.toContain('partition.name');
  expect(offered('label.text')).toContain('partition.name');
  expect(offered('visible')).toContain('partition.member.255');
  expect(network.draw({ recorded: null }).categories).toEqual([]);
});
