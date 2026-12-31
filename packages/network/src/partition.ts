import type { FieldInfo, Partition } from 'formats';
import type { Fields, Values } from 'latkit';
import { shared } from 'mapping';
import type { Mark } from './marks.js';

const member = 'partition.member.';
/** Whether a signal is of the partition. */
export const partitioned = (id: string) => id.startsWith('partition.');

/** How a partition holds the bus `id`: inside one leaf, or external to several. */
export function membershipOf({ ids, external, leaves, group }: Partition, id: string) {
  const index = ids.indexOf(id), members = external.get(id);
  if (index < 0) return '';
  return members ? [shared, ...members.map(leaf => leaves[leaf]!.label)].join(', ') : 'Internal, ' + leaves[group[index]!]!.label;
}

/** The signals `partition` gives a mark. A shared bus is a member of every leaf it is external to, and a branch of what both its buses are. */
export function partitionFields({ leaves, external }: Partition, mark: Mark, total: number): FieldInfo[] {
  const presence = { present: total, total }, categories = leaves.map(leaf => leaf.label);
  if (external.size) categories.push(shared);
  return [
    // latkit draws at most 256 colors. A partition of more still labels and filters.
    ...mark === 'buses' ? [{ id: 'partition.name', kind: 'text' as const, label: 'Partition', presence, ...categories.length <= 256 && { categories } }] : [],
    { id: 'partition.internal', kind: 'bool', label: 'Internal buses', presence },
    { id: 'partition.external', kind: 'bool', label: 'External buses', presence },
    ...leaves.map(({ label }, leaf) => ({ id: member + leaf, kind: 'bool' as const, label, presence })),
  ];
}

/** The columns `names` of every bus, made only as they are read: a partition can have as many leaves as buses. */
export function partitionColumns({ ids, leaves, group, external }: Partition, names: Iterable<string>): Fields {
  const column = (name: string): Values => {
    if (name === 'partition.name') return Array.from(group, leaf => leaves[leaf]?.label ?? shared);
    if (name === 'partition.external') return Uint8Array.from(group, leaf => Number(leaf === leaves.length));
    if (name === 'partition.internal') return Uint8Array.from(group, leaf => Number(leaf < leaves.length));
    const own = Number(name.slice(member.length));
    return Uint8Array.from(group, (leaf, row) => Number(leaf === own || leaf === leaves.length && external.get(ids[row]!)!.includes(own)));
  };
  return Object.fromEntries(Array.from(names, name => [name, column(name)]));
}
