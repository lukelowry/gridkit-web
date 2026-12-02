import { collections, elementFields, stateOf, type CaseDocument, type ConnectedDevice, type ElementRecord, type ElementRef, type State } from '@gridkit/library';

/** An element as people find it: its native number or id, its name and class, and its fields with connections by number. */
export interface Entry extends ElementRef {
  readonly label: string;
  readonly name: string;
  readonly class: string;
  /** Its fields, its state's among them (`state.Vr`) where a state is given. */
  readonly fields: Readonly<Record<string, unknown>>;
}

export const collectionLabel = { buses: 'Buses', devices: 'Devices', signals: 'Signals' };

// A document, its elements and a state never change, so each entry is built once for each state it is shown with.
const built = new WeakMap<ElementRecord, Entry>();
const stated = new WeakMap<State, WeakMap<ElementRecord, Entry>>();

/** `row` as an entry, with what `state` gives it, built once per imported element and state. */
export function entryOf(document: CaseDocument, row: ElementRecord, state: State | null = null): Entry {
  const entry = built.get(row) ?? build(document, row), values = state && stateOf(state, row);
  if (!values) return entry;
  let rows = stated.get(state);
  if (!rows) stated.set(state, rows = new WeakMap());
  let shown = rows.get(row);
  if (!shown) {
    const fields: Record<string, unknown> = { ...entry.fields };
    for (const key in values) fields[`state.${key}`] = values[key];
    rows.set(row, shown = { ...entry, fields });
  }
  return shown;
}
function build(document: CaseDocument, row: ElementRecord): Entry {
  const { ref, value } = row, fields = elementFields(row);
  if (ref.collection === 'devices') for (const [key, connection] of Object.entries((value as ConnectedDevice).ports)) {
    fields[`ports.${key}`] = document.number(connection);
  }
  const entry = { ...ref,
    label: String(ref.collection === 'buses' ? value.number : ref.collection === 'devices' ? value.id : value.signal_id),
    name: typeof value.name === 'string' ? value.name : '',
    class: ref.collection === 'signals' ? 'Signal' : String(value.class), fields,
  };
  built.set(row, entry);
  return entry;
}
export const entriesOf = (document: CaseDocument, state: State | null = null): readonly Entry[] =>
  collections.flatMap(collection => document.rows(collection).map(row => entryOf(document, row, state)));

export function sameReference(a: ElementRef | null, b: ElementRef | null): boolean {
  return a === b || (a !== null && b !== null && a.collection === b.collection && a.id === b.id);
}
