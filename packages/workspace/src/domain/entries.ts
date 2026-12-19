import { collections, elementFields, identifierOf, type CaseDocument, type ConnectedDevice, type ElementRecord, type ElementRef, type ElementTarget } from 'solver';

/** An element as people find it: its native number or id, its name and class, and what its case gives it. */
export interface EntryLabel extends ElementRef {
  readonly label: string;
  readonly name: string;
  readonly class: string;
}
export interface Entry extends EntryLabel {
  /** Its case's fields: identity, connections by number (`ports.bus1`), and parameters (`params.R`). */
  readonly fields: Readonly<Record<string, unknown>>;
}

export const collectionLabel = { buses: 'Buses', devices: 'Devices', signals: 'Signals' };

export function labelOf({ ref, value }: ElementRecord): EntryLabel {
  return { ...ref,
    label: String(identifierOf(ref.collection, value)),
    name: typeof value.name === 'string' ? value.name : '',
    class: ref.collection === 'signals' ? 'Signal' : String(value.class),
  };
}

// A document and its elements never change, so each entry is built once.
const built = new WeakMap<ElementRecord, Entry>();

/** `row` as an entry, built once per imported element. */
export function entryOf(document: CaseDocument, row: ElementRecord): Entry {
  let entry = built.get(row);
  if (!entry) {
    const { ref, value } = row, fields = elementFields(row);
    if (ref.collection === 'devices') for (const [key, connection] of Object.entries((value as ConnectedDevice).ports)) {
      fields[`ports.${key}`] = document.number(connection);
    }
    built.set(row, entry = { ...labelOf(row), fields });
  }
  return entry;
}
export interface TableEntry extends EntryLabel { readonly index: number }

/** Labels and file positions suffice for filtering, sorting by name and reading state. */
export function entriesOf(document: CaseDocument, target?: ElementTarget | null): TableEntry[] {
  const { keys, names } = document.layout;
  const entries: TableEntry[] = [];
  for (const collection of target ? [target.collection] : collections) {
    const { ids, nativeIds, classes } = keys[collection];
    const label = (index: number, kind: string): TableEntry => ({
      collection, index, class: kind, id: ids[index]!, name: names[collection][index] ?? '', label: String(nativeIds[index]),
    });
    if (target?.class !== undefined) {
      for (const i of classes.get(target.class) ?? []) entries.push(label(i, target.class));
    } else {
      const first = entries.length;
      for (const [kind, indices] of classes) for (const i of indices) entries[first + i] = label(i, kind);
    }
  }
  return entries;
}

export function sameReference(a: ElementRef | null, b: ElementRef | null): boolean {
  return a === b || (a !== null && b !== null && a.collection === b.collection && a.id === b.id);
}
