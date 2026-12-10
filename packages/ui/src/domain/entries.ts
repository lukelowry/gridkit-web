import { collections, elementFields, type CaseDocument, type ConnectedDevice, type ElementRecord, type ElementRef } from '@gridkit/library';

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
    label: String(ref.collection === 'buses' ? value.number : ref.collection === 'devices' ? value.id : value.signal_id),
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
export const entriesOf = (document: CaseDocument): readonly Entry[] =>
  collections.flatMap(collection => document.rows(collection).map(row => entryOf(document, row)));

export function sameReference(a: ElementRef | null, b: ElementRef | null): boolean {
  return a === b || (a !== null && b !== null && a.collection === b.collection && a.id === b.id);
}
