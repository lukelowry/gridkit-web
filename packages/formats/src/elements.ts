import type { Bus, Signal } from './case-file.js';
import { record, type JsonObject } from './json.js';

export type Collection = 'buses' | 'devices' | 'signals';
export const collections: readonly Collection[] = ['buses', 'devices', 'signals'];
export interface ElementRef<C extends Collection = Collection> { readonly collection: C; readonly id: string }
/** The elements of one class, or all of a collection. */
export interface ElementTarget { readonly collection: Collection; readonly class?: string }

export type Connection = ElementRef | number;
export interface ConnectedDevice {
  readonly class: string;
  readonly id: string;
  readonly ports: Readonly<Record<string, Connection>>;
  readonly params: JsonObject;
  readonly [key: string]: unknown;
}
type ConnectedBus = Bus & { readonly ports: Readonly<Record<string, Connection>> };
interface Elements { buses: ConnectedBus; devices: ConnectedDevice; signals: Signal }
export type Position = readonly [number, number];
export type Space = 'network' | 'geographic';
type Placement = Readonly<Partial<Record<Space, Position>>>;
export interface ElementRecord<C extends Collection = Collection> {
  readonly ref: ElementRef<C>;
  readonly value: Elements[C];
  readonly placement: Placement;
  readonly classLabel?: string;
}

/** The key GridKit knows each collection's elements by. */
export const identifiers = { buses: 'number', devices: 'id', signals: 'signal_id' } as const;
export const identifierOf = (collection: Collection, value: JsonObject) => value[identifiers[collection]] as string | number;

/** The row of each native identifier, or -1 where several share it. */
export function rowsByIdentifier(ids: readonly (string | number)[]) {
  const rows = new Map<string | number, number>();
  ids.forEach((id, i) => rows.set(id, rows.has(id) ? -1 : i));
  return rows;
}

const targetKeys = new Map<Collection, Map<string | undefined, string>>();
/** A target's key, written once per collection and class: tables and indexes key every row by it. */
export function targetKey({ collection, class: kind }: ElementTarget): string {
  const keys = targetKeys.get(collection) ?? targetKeys.set(collection, new Map()).get(collection)!;
  let key = keys.get(kind);
  if (key === undefined) keys.set(kind, key = JSON.stringify([collection, kind ?? null]));
  return key;
}
export const targetOf = (row: ElementRecord): ElementTarget => ({ collection: row.ref.collection,
  class: row.ref.collection === 'signals' ? 'Signal' : String(row.value.class) });
/** Whether `row` is one of the elements `target` names. */
export const matches = ({ collection, class: kind }: ElementTarget, row: ElementRecord) =>
  row.ref.collection === collection && (kind === undefined || targetOf(row).class === kind);
export const portsOf = (row: ElementRecord): Readonly<Record<string, Connection>> =>
  row.ref.collection === 'signals' ? {} : row.value.ports as Readonly<Record<string, Connection>>;

/** A bus's name and number, as titles, tags, and announcements name it; a bus named only by its number reads as one. */
export function busName(row: ElementRecord): string {
  const name = typeof row.value.name === 'string' ? row.value.name.trim() : '';
  return name && name !== String(row.value.number) ? `${name} (${row.value.number})` : `Bus ${row.value.number}`;
}

export function busDisplayLabel(row: ElementRecord): string {
  const model = row.classLabel;
  return `${busName(row)}${model && row.value.class !== 'Bus' ? `\n${model}` : ''}`;
}

/** How to read the field `id` of a row. The lookup is made once, and a parameter's own name may hold dots. */
export function fieldReader(id: string): (row: ElementRecord) => unknown {
  if (id === 'uuid') return row => row.ref.id;
  if (id === 'displayLabel') return busDisplayLabel;
  if (id.startsWith('params.')) { const key = id.slice('params.'.length); return row => record(row.value.params)?.[key]; }
  if (id.startsWith('ports.')) { const key = id.slice('ports.'.length); return row => portsOf(row)[key]; }
  if (id.startsWith('placement.')) {
    const [, space, axis] = id.split('.'), index = axis === 'x' || axis === 'longitude' ? 0 : 1;
    return row => row.placement[space as Space]?.[index];
  }
  return row => row.value[id];
}

/** Canonical field paths. Reading values is separate from discovering metadata. */
export function elementFields(row: ElementRecord): Record<string, unknown> {
  const result: Record<string, unknown> = { uuid: row.ref.id }, value: Record<string, unknown> = row.value;
  for (const key of ['number', 'id', 'signal_id', 'class', 'name']) if (value[key] !== undefined) result[key] = value[key];
  if (row.ref.collection === 'buses') result.displayLabel = busDisplayLabel(row);
  for (const group of ['ports', 'params']) {
    const fields = record(value[group]);
    if (fields) for (const key in fields) result[`${group}.${key}`] = fields[key];
  }
  for (const [space, point] of Object.entries(row.placement)) if (point) {
    const axes = space === 'geographic' ? ['longitude', 'latitude'] : ['x', 'y'];
    axes.forEach((axis, index) => { result[`placement.${space}.${axis}`] = point[index]; });
  }
  return result;
}
