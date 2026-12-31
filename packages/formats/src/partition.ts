import type { CaseDocument } from './document.js';
import { record } from './json.js';
import { Reader, type Bytes } from './messagepack.js';

export interface Partition {
  readonly leaves: readonly { label: string; internal: number; external: number }[];
  /** Same row IDs as the Bus table. The external category follows the leaves. */
  readonly ids: readonly string[];
  readonly group: Int32Array<ArrayBuffer>;
  readonly external: ReadonlyMap<string, readonly number[]>;
}

/** Reads a partition against its case: every bus is inside one leaf, or shared by the leaves it is external to. */
export function indexPartition(bytes: Bytes, owner: CaseDocument): Partition {
  const ids = owner.ids('buses'), group = new Int32Array(ids.length).fill(-1);
  const leaves: { label: string; internal: number; external: number }[] = [], shared = new Map<number, number[]>();

  function visit(node: unknown, parent: string) {
    const { name, internal = [], external = [], partitions = [] } = record(node) ?? {};
    if (typeof name !== 'string' || !name) throw new Error('Every partition needs a name.');
    if (!Array.isArray(internal) || !Array.isArray(external) || !Array.isArray(partitions)) throw new Error(`Expected lists in ${name}.`);
    const label = parent + name;
    if (partitions.length) {
      if (internal.length + external.length) throw new Error(`${name} has both buses and partitions.`);
      // The root's own name says nothing its leaves need.
      for (const child of partitions) visit(child, node === root ? '' : label + ' / ');
      return;
    }
    const leaf = leaves.push({ label, internal: internal.length, external: external.length }) - 1;
    const rowAt = (number: unknown) => {
      const row = owner.nativeIndex('buses', number as number) ?? -1;
      if (row < 0) throw new Error(`Unknown or repeated bus ${number} in ${name}.`);
      return row;
    };
    const twice = (number: unknown) => new Error(`Bus ${number} is placed twice.`);
    for (const number of internal) {
      const row = rowAt(number);
      if (group[row] !== -1 || shared.has(row)) throw twice(number);
      group[row] = leaf;
    }
    for (const number of external) {
      const row = rowAt(number), members = shared.get(row) ?? [];
      if (group[row] !== -1 || members.at(-1) === leaf) throw twice(number);
      shared.set(row, [...members, leaf]);
    }
  }
  const reader = new Reader(bytes), root = reader.value();
  reader.end();
  visit(root, '');

  for (const row of shared.keys()) group[row] = leaves.length;
  const outside = group.indexOf(-1);
  if (outside >= 0) throw new Error(`Bus ${owner.identifiers('buses')[outside]} is in no partition.`);
  if (new Set(['External', ...leaves.map(leaf => leaf.label)]).size <= leaves.length)
    leaves.forEach((leaf, i) => { leaf.label = `${i + 1} ${leaf.label}`; });
  return { leaves, ids, group, external: new Map(Array.from(shared, ([row, members]) => [ids[row]!, members])) };
}
