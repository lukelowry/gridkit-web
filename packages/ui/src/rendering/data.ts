import { reference, Data, type Fields, type Row, type Rows } from 'latkit';
import { busDisplayLabel, collections, elementCatalog, portsOf, record, stateFields, stateOf, type State, targetOf, type CaseDocument, type Connection, type ElementRecord, type ElementRef, type ElementTarget, type PortDefinition } from '@gridkit/library';

/** The dataset each view draws, a dataset of its own. Row ids are element identities, so a hit names its element directly. */
export const dataset = 'case';

// Data tables include unrendered models so Network expressions can still join their fields.
export function tableOf(target: ElementTarget): string | null {
  if (target.collection === 'signals') return 'Signal';
  if (target.collection === 'buses') return 'Bus';
  return elementCatalog.get(target.class ?? '')?.collection === 'devices' ? target.class! : null;
}
/** The elements a table holds, whose fields it writes. */
export const targetOfTable = (table: string): ElementTarget => table === 'Bus' ? { collection: 'buses' } : table === 'Signal' ? { collection: 'signals' }
  : { collection: 'devices', class: table };
export const refOf = (row: Pick<Row, 'table' | 'id'>): ElementRef => ({ collection: targetOfTable(row.table).collection, id: String(row.id) });
export function rowsOf(document: CaseDocument, ref: ElementRef | null): Rows[] {
  const row = ref && document.get(ref), table = row && tableOf(targetOf(row));
  return table ? [{ data: dataset, table, ids: [row.ref.id] }] : [];
}
// Geographic placement is fixed for the lifetime of an imported document.
const geographies = new WeakMap<CaseDocument, boolean>();
export function isGeographic(document: CaseDocument): boolean {
  const kept = geographies.get(document);
  if (kept !== undefined) return kept;
  const geographic = document.rows('buses').some(row => row.placement.geographic);
  geographies.set(document, geographic);
  return geographic;
}

/** Each drawn table's rows in storage order. Bus and Signal always exist; marks may name them before any row does. */
const grouped = new WeakMap<CaseDocument, ReadonlyMap<string, readonly ElementRecord[]>>();
export function tables(document: CaseDocument): ReadonlyMap<string, readonly ElementRecord[]> {
  const kept = grouped.get(document);
  if (kept) return kept;
  const result = new Map<string, ElementRecord[]>([['Bus', []], ['Signal', []]]);
  for (const collection of collections) {
    const named = new Map<unknown, ElementRecord[] | null>();
    for (const row of document.rows(collection)) {
      let rows = named.get(row.value.class);
      if (rows === undefined) {
        const table = tableOf(targetOf(row));
        named.set(row.value.class, rows = table ? result.get(table) ?? result.set(table, []).get(table)! : null);
      }
      rows?.push(row);
    }
  }
  grouped.set(document, result);
  return result;
}

const id = (connection: Connection | undefined) => connection !== undefined && typeof connection !== 'number' ? connection.id : null;

/** A field's name and its values for rows given with their elements' fields. */
export type Column = readonly [name: string, values: (rows: readonly ElementRecord[]) => Fields[string]];

/** Compile the field lookup once, including parameter names that themselves contain dots. */
function reader(name: string): (row: ElementRecord) => unknown {
  if (name === 'displayLabel') return busDisplayLabel;
  if (name.startsWith('params.')) {
    const key = name.slice('params.'.length);
    return row => record(row.value.params)?.[key];
  }
  if (name.startsWith('placement.')) {
    const [, space, axis] = name.split('.');
    const index = axis === 'x' || axis === 'longitude' ? 0 : 1;
    return row => row.placement[space as keyof ElementRecord['placement']]?.[index];
  }
  return row => row.value[name];
}

/** Columns preserve scalar field kinds and connections by element identity. */
export function tableColumns(document: CaseDocument, table: string): Column[] {
  const columns: Column[] = [];
  for (const { id: name, kind } of document.fields(targetOfTable(table))) {
    if (name === 'uuid' || name.startsWith('ports.')) continue;
    const read = reader(name);
    if (kind === 'number') columns.push([name, rows => Float64Array.from(rows, row => { const value = read(row); return typeof value === 'number' ? value : NaN; })]);
    else if (kind === 'text') columns.push([name, rows => rows.map(row => { const value = read(row); return typeof value === 'string' ? value : null; })]);
    else if (kind === 'bool') columns.push([name, rows => rows.map(row => { const value = read(row); return typeof value === 'boolean' ? value : null; })]);
  }
  const port = (name: string, { target }: PortDefinition): Column =>
    [`ports.${name}`, rows => reference(target === 'buses' ? 'Bus' : 'Signal', rows.map(row => id(portsOf(row)[name])))];
  for (const [name, item] of Object.entries(elementCatalog.get(table)?.ports ?? {})) columns.push(port(name, item));
  return columns;
}

function fieldsOf(columns: readonly Column[], rows: readonly ElementRecord[]): Record<string, Fields[string]> {
  return Object.fromEntries(columns.map(([name, write]) => [name, write(rows)]));
}
/** Writes one immutable case table. */
export function writeRows(data: Data, table: string, columns: readonly Column[], rows: readonly ElementRecord[], mode: 'replace' | 'set' = 'replace') {
  data[mode](table, rows.map(row => row.ref.id), fieldsOf(columns, rows));
}

/** State values join the immutable case by the same element identities as recordings. */
export function stateData(document: CaseDocument, state: State): Data {
  const data = new Data('state');
  for (const [table, rows] of tables(document)) {
    const fields: Record<string, Fields[string]> = {};
    for (const field of stateFields(document, state, targetOfTable(table))) {
      if (!field.presence.present) continue;
      const key = field.id.slice('state.'.length);
      const values = rows.map(row => stateOf(state, row)?.[key]);
      if (values.some(value => typeof value === 'number')) fields[field.id] = Float64Array.from(values, v => typeof v === 'number' ? v : NaN);
      else if (values.some(value => typeof value === 'string')) fields[field.id] = values.map(v => typeof v === 'string' ? v : null);
      else if (values.some(value => typeof value === 'boolean')) fields[field.id] = values.map(v => typeof v === 'boolean' ? v : null);
    }
    if (Object.keys(fields).length) data.replace(table, rows.map(row => row.ref.id), fields);
  }
  return data;
}
