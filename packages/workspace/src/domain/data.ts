import { reference, type Fields, type Row, type Rows } from 'latkit';
import {
  type FileIndex, busDisplayLabel, portsOf, record, targetOf, type CaseDocument, type Connection, type ElementRecord, type ElementRef,
  type ElementTarget, type FieldInfo, type PortDefinition, type State,
} from 'formats';

/** The dataset each view draws, a dataset of its own. Row ids are element identities, so a hit names its element directly. */
export const dataset = 'case';

// Data tables include unrendered models so Network expressions can still join their fields.
export function tableOf(target: ElementTarget): string | null {
  if (target.collection === 'signals') return 'Signal';
  if (target.collection === 'buses') return 'Bus';
  return target.class && target.class !== 'Bus' && target.class !== 'Signal' ? target.class : null;
}
/** The elements a table holds, whose fields it writes. */
export const targetOfTable = (table: string): ElementTarget => table === 'Bus' ? { collection: 'buses' } : table === 'Signal' ? { collection: 'signals' }
  : { collection: 'devices', class: table };
export const refOf = (row: Pick<Row, 'table' | 'id'>): ElementRef => ({ collection: targetOfTable(row.table).collection, id: String(row.id) });
export function rowsOf(document: CaseDocument, ref: ElementRef | null): Rows[] {
  const row = ref && document.get(ref), table = row && tableOf(targetOf(row));
  return table ? [{ data: dataset, table, ids: [row.ref.id] }] : [];
}
/** Whether the case places any bus on the earth. */
export const isGeographic = (document: CaseDocument) =>
  document.layout.coordinates['placement.geographic.longitude']!.some(Number.isFinite);

/** How many rows each case table holds, as the case's worker counts them into its summary. */
export function tableCounts(document: CaseDocument): ReadonlyMap<string, number> {
  const { buses, signals, devices } = document.layout.keys;
  const counts = new Map([['Bus', buses.ids.length], ['Signal', signals.ids.length]]);
  for (const [kind, rows] of devices.classes) {
    const table = tableOf({ collection: 'devices', class: kind });
    if (table) counts.set(table, rows.length);
  }
  return counts;
}

const id = (connection: Connection | undefined) => connection !== undefined && typeof connection !== 'number' ? connection.id : null;

/** A field's name and its values for rows given with their elements' fields. */
export type Column<T = ElementRecord> = readonly [name: string, values: (rows: readonly T[]) => Fields[string]];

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

function scalarColumn<T>(name: string, kind: string | null, read: (row: T) => unknown): Column<T>[] {
  if (kind === 'number') return [[name, rows => Float64Array.from(rows, row => { const value = read(row); return typeof value === 'number' ? value : NaN; })]];
  if (kind === 'text') return [[name, rows => rows.map(row => { const value = read(row); return typeof value === 'string' ? value : null; })]];
  if (kind === 'bool') return [[name, rows => rows.map(row => { const value = read(row); return typeof value === 'boolean' ? value : null; })]];
  return [];
}

/** Columns preserve scalar field kinds and connections by element identity. */
export function tableColumns(document: CaseDocument, table: string, wanted?: ReadonlySet<string>): Column[] {
  const columns: Column[] = [];
  for (const { id: name, kind } of document.fields(targetOfTable(table))) {
    if ((wanted && !wanted.has(name)) || name === 'uuid' || name.startsWith('ports.')) continue;
    columns.push(...scalarColumn(name, kind, reader(name)));
  }
  const port = (name: string, { target }: PortDefinition): Column =>
    [`ports.${name}`, rows => reference(target === 'buses' ? 'Bus' : 'Signal', rows.map(row => id(portsOf(row)[name])))];
  for (const [name, item] of Object.entries(document.ports(targetOfTable(table)))) if (!wanted || wanted.has(`ports.${name}`)) columns.push(port(name, item));
  return columns;
}

export function fieldsOf<T>(columns: readonly Column<T>[], rows: readonly T[]): Record<string, Fields[string]> {
  return Object.fromEntries(columns.map(([name, write]) => [name, write(rows)]));
}

type StateRow = ReturnType<State['read']>;

/** Each requested field reads the same decoded state rows. */
export function stateColumns(fields: readonly FieldInfo[], wanted: ReadonlySet<string>) {
  const columns: Column<StateRow>[] = [];
  for (const field of fields) {
    if (!wanted.has(field.id) || !field.presence.present) continue;
    const key = field.id.slice('state.'.length);
    columns.push(...scalarColumn<StateRow>(field.id, field.kind, row => row?.[key]));
  }
  return columns;
}

/** Common scene columns are already in the file. Other fields are read on demand by the case worker. */
export function indexedColumns(index: FileIndex, table: string, names: readonly string[], offset: number, batch: number) {
  const buses = table === 'Bus', branch = table === 'Branch';
  if (!buses && !branch) return;
  const { keys, coordinates } = index;
  const fields: Record<string, Fields[string]> = {};
  const rows = keys.devices.classes.get('Branch');
  if (branch && !rows) return;
  const held = (name: string) => buses ? Object.hasOwn(coordinates, name) || name === 'number' || name === 'name'
    : name === 'ports.bus1' || name === 'ports.bus2';
  const missing = names.filter(name => !held(name));
  // Columns the file holds are read to the table's end at once; beside others, a batch at a time as the worker reads those.
  const limit = missing.length ? batch : Infinity;
  for (const name of names) {
    if (!held(name)) continue;
    if (!buses) fields[name] = reference('Bus', Array.from((name === 'ports.bus1' ? index.from : index.to).subarray(offset, offset + limit),
      i => keys.buses.ids[i] ?? null));
    else if (name === 'number') fields[name] = Float64Array.from(keys.buses.nativeIds.slice(offset, offset + limit), Number);
    else if (name === 'name') fields[name] = index.names.buses.slice(offset, offset + limit);
    else fields[name] = coordinates[name]!.subarray(offset, offset + limit);
  }
  if (missing.length) return { fields, missing };
  const ids = buses ? keys.buses.ids.slice(offset, offset + limit)
    : Array.from(rows!.subarray(offset, offset + limit), i => keys.devices.ids[i]!);
  return { ids, fields, missing };
}
