import { fieldsInState, queries } from '../app/case-queries.js';
import { reference, type Fields, type Row, type Rows } from 'latkit';
import { busDisplayLabel, portsOf, record, stateOf, type State, targetOf, type CaseDocument, type Connection, type ElementRecord, type ElementRef, type ElementTarget, type PortDefinition } from '@gridkit/library';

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
// Geographic placement is fixed for the lifetime of an imported document.
const geographies = new WeakMap<CaseDocument, boolean>();
export function isGeographic(document: CaseDocument): boolean {
  const kept = queries.get(document)?.summary.geographic ?? geographies.get(document);
  if (kept !== undefined) return kept;
  const geographic = document.rows('buses').some(row => row.placement.geographic);
  geographies.set(document, geographic);
  return geographic;
}

export function tableCounts(document: CaseDocument): ReadonlyMap<string, number> {
  const known = queries.get(document)?.summary.counts;
  if (known) return known;
  const counts = new Map([['Bus', 0], ['Signal', 0]]);
  for (const target of document.targets) {
    const table = tableOf(target);
    if (!table) continue;
    const count = document.fields(target).find(field => field.id === 'uuid')!.presence.total;
    counts.set(table, (counts.get(table) ?? 0) + count);
  }
  return counts;
}

const devices = new WeakMap<CaseDocument, Map<string, readonly ElementRecord[]>>();
export function tableRows(document: CaseDocument, table: string): readonly ElementRecord[] {
  const target = targetOfTable(table);
  if (target.collection !== 'devices') return document.rows(target.collection);
  let cache = devices.get(document);
  if (!cache) devices.set(document, cache = new Map());
  let rows = cache.get(table);
  if (!rows) cache.set(table, rows = document.rows('devices').filter(row => row.value.class === table));
  return rows;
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
/** A selected state's requested columns, indexed by the same row identities as the case. */
export function stateColumns(document: CaseDocument, state: State, table: string, wanted: ReadonlySet<string>): Column[] {
  const columns: Column[] = [];
  for (const field of fieldsInState(document, state, targetOfTable(table))) {
    if (!wanted.has(field.id) || !field.presence.present) continue;
    const key = field.id.slice('state.'.length);
    columns.push(...scalarColumn(field.id, field.kind, row => stateOf(state, row)?.[key]));
  }
  return columns;
}
