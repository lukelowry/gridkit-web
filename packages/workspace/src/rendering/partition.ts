import type { ElementTarget, FieldInfo } from '@gridkit/library';
import type { Partition } from '@gridkit/library/gridkit';
import type { Fields, Values } from 'latkit';

const member = 'partition.member.';

/** A shared bus has no single owner. Its visibility in each partition includes every membership. */
export function partitionFields({ leaves, external }: Partition, target: ElementTarget, total: number): FieldInfo[] {
  const buses = target.collection === 'buses';
  if (!buses && !(target.collection === 'devices' && target.class === 'Branch')) return [];
  const presence = { present: total, total };
  const categories = leaves.map(leaf => leaf.label);
  if (external.size) categories.push('External');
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
    if (name === 'partition.name') fields[name] = Array.from(group, i => leaves[i]?.label ?? 'External');
    else if (name === 'partition.external') fields[name] = Uint8Array.from(group, i => Number(i === leaves.length));
    else if (name === 'partition.internal') fields[name] = Uint8Array.from(group, i => Number(i < leaves.length));
    else if (name.startsWith(member)) {
      const leaf = Number(name.slice(member.length));
      fields[name] = Uint8Array.from(group, (i, row) => Number(i === leaf || (i === leaves.length && external.get(ids[row]!)!.includes(leaf))));
    }
  }
  return fields;
}
