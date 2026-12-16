import type { CaseDocument } from '../document.js';
import { record } from '../fields.js';

/** Leaf order is significant to GridKit. External rows can occur in several leaves. */
export interface Partition {
  readonly leaves: readonly { label: string; internal: number; external: number }[];
  /** Same row IDs as the Bus table. The external category follows the leaves. */
  readonly ids: string[];
  readonly group: Int32Array;
  readonly external: ReadonlyMap<string, readonly number[]>;
}

/** Check the file and bus membership. GridKit itself assigns devices and signals. */
export function parsePartition(text: string, document: CaseDocument): Partition {
  const rows = document.rows('buses'), ids: string[] = [], index = new Map<number, number>();
  for (const row of rows) {
    const number = row.value.number;
    if (typeof number !== 'number' || index.has(number)) throw new Error('Partition requires unique bus numbers.');
    index.set(number, ids.length);
    ids.push(row.ref.id);
  }
  const group = new Int32Array(ids.length).fill(-1);
  const external = new Map<string, number[]>(), leaves: { label: string; internal: number; external: number }[] = [];
  const root: unknown = JSON.parse(text);
  const stack: { node: unknown; parent: string }[] = [{ node: root, parent: '' }];
  while (stack.length) {
    const { node, parent } = stack.pop()!, part = record(node);
    if (!part || typeof part.name !== 'string' || !part.name) throw new Error('Each partition needs a name.');
    const label = parent + part.name;
    for (const key of Object.keys(part))
      if (!['name', 'internal', 'external', 'partitions'].includes(key)) throw new Error(`Unknown field ${key} in ${label}.`);
    const { internal = [], external: shared = [], partitions = [] } = part;
    if (!Array.isArray(internal) || !Array.isArray(shared) || !Array.isArray(partitions))
      throw new Error(`Expected lists in ${label}.`);
    if (partitions.length) {
      if (internal.length || shared.length) throw new Error(`${label} mixes bus lists with child partitions.`);
      for (let i = partitions.length - 1; i >= 0; i--)
        stack.push({ node: partitions[i], parent: node === root ? '' : label + ' / ' });
      continue;
    }
    const leaf = leaves.length;
    leaves.push({ label, internal: internal.length, external: shared.length });
    for (const numbers of [internal, shared]) for (const bus of numbers) {
      if (!Number.isSafeInteger(bus) || bus < 0) throw new Error(`Invalid bus number in ${label}.`);
      const row = index.get(bus);
      if (row === undefined) throw new Error(`${label} names unknown bus ${bus}.`);
      const id = ids[row]!, members = external.get(id);
      if (group[row] !== -1 || members && (numbers === internal || members.at(-1) === leaf))
        throw new Error(`Repeated or conflicting membership for bus ${bus} in ${label}.`);
      if (numbers === internal) group[row] = leaf;
      else if (members) members.push(leaf);
      else external.set(id, [leaf]);
    }
  }
  for (const [number, row] of index) {
    if (external.has(ids[row]!)) group[row] = leaves.length;
    if (group[row] === -1) throw new Error(`Bus ${number} is missing from the partition.`);
  }
  // Paths themselves can repeat. Keep identity independent of every name.
  const labels = new Set(leaves.map(leaf => leaf.label));
  if (labels.size !== leaves.length || labels.has('External')) leaves.forEach((leaf, i) => { leaf.label = `${i + 1} ${leaf.label}`; });
  return { leaves, ids, group, external };
}
