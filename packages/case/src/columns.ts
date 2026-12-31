import { stateRow, type CaseDocument, type Connection, type FieldInfo, type State } from 'formats';
import { reference, type Fields } from 'latkit';
import { targetOfTable } from './tables.js';

type Column = Fields[string];
/** Some rows of a case table, as latkit takes them. */
export interface Batch { readonly ids: readonly string[]; readonly fields: Fields }
/** The most rows read of a table at a time, where reading them means decoding them. */
export const batchSize = 2048;

/** What `read` gives of each row, in a column of `kind`; none for a field that holds more than one kind. */
function scalars<T>(kind: FieldInfo['kind'], rows: readonly T[], read: (row: T) => unknown): Column | undefined {
  const values = rows.map(read);
  if (kind === 'number') return Float64Array.from(values, value => typeof value === 'number' ? value : NaN);
  if (kind === 'text') return values.map(value => typeof value === 'string' ? value : null);
  if (kind === 'bool') return values.map(value => typeof value === 'boolean' ? value : null);
  return undefined;
}

/** The fields `names` of a case table's rows from `offset`, their connections by element. */
export function caseColumns(document: CaseDocument, table: string, names: readonly string[], offset: number, limit = batchSize): Batch {
  const target = targetOfTable(table), { collection } = target, ids = document.ids(collection);
  const rows = [...document.indices(target, offset, limit)], ports = document.ports(target);
  const kinds = new Map(document.fields(target).map(field => [field.id, field.kind])), fields: Record<string, Column> = {};
  for (const name of names) {
    const read = document.reader(collection, name), port = name.startsWith('ports.') ? ports[name.slice('ports.'.length)] : undefined;
    const column = port ? reference(port.target === 'buses' ? 'Bus' : 'Signal', rows.map(row => {
      const end = read(row) as Connection | undefined;
      return typeof end === 'object' ? end.id : null;
    })) : scalars(kinds.get(name) ?? null, rows, read);
    if (column) fields[name] = column;
  }
  return { ids: rows.map(row => ids[row]!), fields };
}

/** The fields `names` a state gives a case table's rows from `offset`, each row decoded once. */
export function stateColumns(document: CaseDocument, state: State, known: readonly FieldInfo[], table: string, names: readonly string[], offset: number): Batch {
  const target = targetOfTable(table), { collection } = target, ids = document.ids(collection), indices = [...document.indices(target, offset, batchSize)];
  const rows = indices.map(index => stateRow(state.rows, { collection, index })), fields: Record<string, Column> = {};
  for (const { id, kind, presence } of known) {
    const column = names.includes(id) && presence.present ? scalars(kind, rows, row => row?.[id.slice('state.'.length)]) : undefined;
    if (column) fields[id] = column;
  }
  return { ids: indices.map(index => ids[index]!), fields };
}

/**
 * What the page holds of the fields `names` without reading a row, and the `missing` ones its worker reads. Held alone they go to
 * the end of the table at once, and beside others a batch at a time, as those come.
 */
export function heldColumns(document: CaseDocument, table: string, names: readonly string[], offset: number): Batch & { readonly missing: readonly string[] } {
  const { from, to } = document.ends, buses = document.ids('buses'), target = targetOfTable(table);
  const held: Readonly<Record<string, (start: number, end: number | undefined) => Column>> = table === 'Bus' ? {
    number: (start, end) => Float64Array.from(document.identifiers('buses').slice(start, end), Number),
    name: (start, end) => document.names('buses').slice(start, end),
  } : table === 'Branch' ? {
    'ports.bus1': (start, end) => reference('Bus', Array.from(from.subarray(start, end), row => buses[row] ?? null)),
    'ports.bus2': (start, end) => reference('Bus', Array.from(to.subarray(start, end), row => buses[row] ?? null)),
  } : {};
  const column = (name: string) => table === 'Bus' ? document.busColumn(name) : undefined;
  const missing = names.filter(name => !Object.hasOwn(held, name) && !column(name)), end = missing.length ? offset + batchSize : undefined;
  const fields: Record<string, Column> = {};
  for (const name of names) {
    const values = Object.hasOwn(held, name) ? held[name]!(offset, end) : column(name)?.subarray(offset, end);
    if (values) fields[name] = values;
  }
  if (missing.length) return { ids: [], fields, missing };
  const ids = document.ids(target.collection);
  return { ids: target.class ? Array.from(document.indices(target, offset), row => ids[row]!) : ids.slice(offset), fields, missing };
}
