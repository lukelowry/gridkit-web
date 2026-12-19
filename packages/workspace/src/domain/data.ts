import { reference, type Fields, type Row, type Rows } from 'latkit';
import { type FileIndex, busDisplayLabel, portsOf, record, targetOf, type CaseDocument, type Connection, type ElementRecord, type ElementRef, type ElementTarget, type FieldInfo, type PortDefinition, type State } from 'solver';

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
/** Whether the case places any bus on the earth. Its worker reads every bus once, into its summary. */
export const isGeographic = (document: CaseDocument) =>
  document.layout.coordinates['placement.geographic.longitude']!.some(Number.isFinite);

/** How many rows each case table holds, as the case's worker counts them into its summary. */
export function tableCounts(document: CaseDocument): ReadonlyMap<string, number> {
  const counts = new Map([['Bus', 0], ['Signal', 0]]);
  for (const target of document.targets) {
    const table = tableOf(target);
    if (!table) continue;
    const count = document.fields(target).find(field => field.id === 'uuid')!.presence.total;
    counts.set(table, (counts.get(table) ?? 0) + count);
  }
  return counts;
}

export function tableRows(document: CaseDocument, table: string): readonly ElementRecord[] {
  const target = targetOfTable(table);
  return target.collection === 'devices' ? document.devicesOf(table) : document.rows(target.collection);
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

function scalarColumn(name: string, kind: string | null, read: (row: ElementRecord) => unknown): Column[] {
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

export function fieldsOf(columns: readonly Column[], rows: readonly ElementRecord[]): Record<string, Fields[string]> {
  return Object.fromEntries(columns.map(([name, write]) => [name, write(rows)]));
}
/** The `wanted` columns of a selected state's `fields` of one table, indexed by the same row identities as the case. */
export function stateColumns(document: CaseDocument, state: State, fields: readonly FieldInfo[], wanted: ReadonlySet<string>): Column[] {
  const columns: Column[] = [];
  for (const field of fields) {
    if (!wanted.has(field.id) || !field.presence.present) continue;
    const key = field.id.slice('state.'.length);
    columns.push(...scalarColumn(field.id, field.kind, row => state.read(document, row.ref.id)?.[key]));
  }
  return columns;
}

/** Common scene columns are already in the file. Other fields are read on demand by the case worker. */
export function indexedColumns(index: FileIndex, table: string, names: readonly string[], offset: number, limit: number) {
  const buses = table === 'Bus', branch = table === 'Branch';
  if (!buses && !branch) return;
  const { keys, coordinates } = index;
  const fields: Record<string, Fields[string]> = {};
  const rows = keys.devices.classes.get('Branch');
  if (branch && !rows) return;
  for (const name of names) {
    if (buses && Object.hasOwn(coordinates, name)) fields[name] = coordinates[name]!.subarray(offset, offset + limit);
    else if (buses && name === 'number') fields[name] = Float64Array.from(keys.buses.nativeIds.slice(offset, offset + limit), Number);
    else if (buses && name === 'name') fields[name] = index.names.buses.slice(offset, offset + limit);
    else if (branch && (name === 'ports.bus1' || name === 'ports.bus2')) {
      const ends = name === 'ports.bus1' ? index.from : index.to;
      fields[name] = reference('Bus', Array.from(ends.subarray(offset, offset + limit), i => keys.buses.ids[i] ?? null));
    } else return;
  }
  const ids = buses ? keys.buses.ids.slice(offset, offset + limit)
    : Array.from(rows!.subarray(offset, offset + limit), i => keys.devices.ids[i]!);
  return { ids, fields };
}
