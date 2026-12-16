import type { ElementTarget, FieldInfo } from '@gridkit/library';
import type { Partition } from '@gridkit/library/gridkit';
import type { Fields, Values } from 'latkit';
import { categoryColor } from '../color.js';

const member = 'partition.member.', shared = 'External';
const colors = ['#2685d3', '#e37832', '#009e85', '#9662ce', '#c34473', '#b49a22', '#38aacc', '#8a6742'];

/** A shared bus has no single region's hue. */
export function partitionColor(label: string, index: number) {
  return label === shared ? '#788493' : colors[index] ?? categoryColor(index);
}

export function partitionDescription({ ids, external, leaves, group }: Partition, index: number) {
  const members = external.get(ids[index]!);
  return members ? shared + ', ' + members.map(i => leaves[i]!.label).join(', ')
    : 'Internal, ' + leaves[group[index]!]!.label;
}

/** A shared bus has no single owner. Its visibility in each partition includes every membership. */
export function partitionFields({ leaves, external }: Partition, target: ElementTarget, total: number): FieldInfo[] {
  const buses = target.collection === 'buses';
  if (!buses && !(target.collection === 'devices' && target.class === 'Branch')) return [];
  const presence = { present: total, total };
  const categories = leaves.map(leaf => leaf.label);
  if (external.size) categories.push(shared);
  const fields: FieldInfo[] = [
    { id: 'partition.internal', kind: 'bool', label: 'Internal buses', presence },
    { id: 'partition.external', kind: 'bool', label: 'External buses', presence },
    ...leaves.map(({ label }, i) => ({ id: member + i, kind: 'bool' as const, label, presence })),
  ];
  // Latkit accepts at most 256 colors. Larger cuts still support labels and filtering.
  if (buses) fields.unshift({ id: 'partition.name', kind: 'text', label: 'Partition', presence,
    ...categories.length <= 256 && { categories } });
  return fields;
}

/** Materialize only mapped columns. In particular, never build a buses by partitions matrix. */
export function partitionColumns({ ids, leaves, group, external }: Partition, names: ReadonlySet<string>): Fields {
  const fields: Record<string, Values> = {};
  for (const name of names) {
    if (name === 'partition.name') fields[name] = Array.from(group, i => leaves[i]?.label ?? shared);
    else if (name === 'partition.external') fields[name] = Uint8Array.from(group, i => Number(i === leaves.length));
    else if (name === 'partition.internal') fields[name] = Uint8Array.from(group, i => Number(i < leaves.length));
    else if (name.startsWith(member)) {
      const leaf = Number(name.slice(member.length));
      fields[name] = Uint8Array.from(group, (i, row) => Number(i === leaf || (i === leaves.length && external.get(ids[row]!)!.includes(leaf))));
    }
  }
  return fields;
}
