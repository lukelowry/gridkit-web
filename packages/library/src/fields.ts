import { freeze, type Collection } from './case.js';
import type { CaseDocument, ElementRecord } from './document.js';
import { busClasses } from './bus.js';

export interface ElementTarget { readonly collection: Collection; readonly class?: string }
/** What a field holds: a number, a flag, text, or a connection to another element. */
export type FieldKind = 'number' | 'bool' | 'text' | 'reference';
export interface FieldInfo {
  readonly id: string;
  readonly label: string;
  readonly kind: FieldKind | null;
  readonly unit?: string;
  readonly categories?: readonly string[];
  readonly semantic?: 'longitude' | 'latitude';
  readonly presence: { readonly present: number; readonly total: number };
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
export const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
/** Whether two JSON values are the same. */
export function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b))
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => equal(item, b[index]));
  const left = record(a), right = record(b);
  return !!left && !!right && Object.keys(left).length === Object.keys(right).length
    && Object.keys(left).every(key => Object.hasOwn(right, key) && equal(left[key], right[key]));
}

/** A bus's name and number, as titles, tags, and announcements name it; a bus named only by its number reads as one. */
export function busName(row: ElementRecord): string {
  const name = typeof row.value.name === 'string' ? row.value.name.trim() : '';
  return name && name !== String(row.value.number) ? `${name} (${row.value.number})` : `Bus ${row.value.number}`;
}

export function busDisplayLabel(row: ElementRecord): string {
  const model = busClasses.get(String(row.value.class));
  return `${busName(row)}${model && row.value.class !== 'Bus' ? `\n${model}` : ''}`;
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
export const valueKind = (id: string, value: unknown): FieldKind | null => id.startsWith('ports.') ? 'reference'
  : typeof value === 'number' && Number.isFinite(value) ? 'number'
  : typeof value === 'string' ? 'text' : typeof value === 'boolean' ? 'bool' : null;
type Metadata = Omit<FieldInfo, 'presence'>;
function declared(document: CaseDocument, target: ElementTarget): Metadata[] {
  const result: Metadata[] = [
    { id: 'uuid', label: 'Identity', kind: 'text' }, { id: 'name', label: 'Name', kind: 'text' },
    { id: 'class', label: 'Class', kind: 'text' },
    { id: target.collection === 'buses' ? 'number' : target.collection === 'signals' ? 'signal_id' : 'id',
      label: target.collection === 'buses' ? 'Bus number' : 'ID', kind: target.collection === 'devices' ? 'text' : 'number' },
  ];
  if (target.collection === 'buses') result.push({ id: 'displayLabel', label: 'Display label', kind: 'text' });
  for (const space of ['network', 'geographic']) {
    for (const axis of space === 'geographic' ? ['longitude', 'latitude'] as const : ['x', 'y'] as const) {
      result.push({ id: `placement.${space}.${axis}`, label: `${space} ${axis}`, kind: 'number',
        ...(axis === 'longitude' || axis === 'latitude' ? { semantic: axis, unit: '°' } : {}) });
    }
  }
  for (const [name, port] of Object.entries(document.ports(target)))
    result.push({ id: `ports.${name}`, label: port.label, kind: 'reference' });
  if (target.collection === 'buses') result.push({ id: 'params.kv', label: 'Nominal voltage', kind: 'number', unit: 'kV' });
  if (target.collection === 'devices' && target.class) {
    for (const field of document.models?.get(target.class)?.parameters ?? [])
      result.push({ id: `params.${field.name}`, label: field.description, kind: null, unit: field.units });
  }
  return result;
}
interface Counts { target: ElementTarget; total: number; fields: Map<string, Map<FieldKind | null, number>>; categories: Map<string, Set<string>>; cache?: readonly FieldInfo[] }
/** Field presence and kinds indexed once from the imported case. */
export class FieldIndex {
  #groups = new Map<string, Counts>();
  #collections = new Map<Collection, readonly FieldInfo[]>();
  #targets: readonly ElementTarget[] | undefined;

  constructor(rows: Iterable<ElementRecord> | FieldIndex, private readonly document: CaseDocument) {
    if (rows instanceof FieldIndex) {
      for (const [key, { cache, ...counts }] of rows.#groups) this.#groups.set(key, counts);
      this.#targets = rows.#targets;
      return;
    }
    for (const row of rows) {
      const target = targetOf(row), key = targetKey(target);
      let group = this.#groups.get(key);
      if (!group) { group = { target, total: 0, fields: new Map(), categories: new Map() }; this.#groups.set(key, group); }
      group.total++;
      const fields = elementFields(row);
      for (const id in fields) {
        const value = fields[id], kind = valueKind(id, value);
        let counts = group.fields.get(id);
        if (!counts) group.fields.set(id, counts = new Map());
        counts.set(kind, (counts.get(kind) ?? 0) + 1);
        if (id.startsWith('params.') && typeof value === 'string') {
          let categories = group.categories.get(id);
          if (!categories) group.categories.set(id, categories = new Set());
          categories.add(value);
        }
      }
    }
  }
  targets(): readonly ElementTarget[] { return this.#targets ??= freeze([...this.#groups.values()].map(group => group.target)); }
  fields(target: ElementTarget): readonly FieldInfo[] {
    if (target.class === undefined) {
      const cached = this.#collections.get(target.collection);
      if (cached) return cached;
      const groups = [...this.#groups.values()].filter(group => group.target.collection === target.collection && group.total);
      const total = groups.reduce((sum, group) => sum + group.total, 0);
      if (!groups.length) {
        const fields = freeze(declared(this.document, target).map(field => ({ ...field, presence: { present: 0, total: 0 } })));
        this.#collections.set(target.collection, fields);
        return fields;
      }
      const merged = new Map<string, FieldInfo>();
      for (const group of groups) for (const field of this.fields(group.target)) {
        const previous = merged.get(field.id);
        const { categories, unit, ...metadata } = field;
        const sharedUnit = previous && previous.unit !== unit ? undefined : unit;
        const kind = previous && previous.presence.present && field.presence.present && previous.kind !== field.kind
          ? null : previous?.presence.present && !field.presence.present ? previous.kind : field.kind;
        const values = kind === 'text' && (previous?.categories || categories)
          ? [...new Set([...(previous?.categories ?? []), ...(categories ?? [])])] : undefined;
        merged.set(field.id, { ...metadata, kind, ...(sharedUnit ? { unit: sharedUnit } : {}), ...(values ? { categories: values } : {}),
          presence: { present: (previous?.presence.present ?? 0) + field.presence.present, total } });
      }
      const fields = freeze([...merged.values()]);
      this.#collections.set(target.collection, fields);
      return fields;
    }
    const group = this.#groups.get(targetKey(target));
    if (group?.cache) return group.cache;
    const metadata = new Map(declared(this.document, target).map(field => [field.id, field]));
    for (const id of group?.fields.keys() ?? []) if (!metadata.has(id)) metadata.set(id, { id, label: id.slice(id.indexOf('.') + 1), kind: null });
    const fields = [...metadata.values()].map(field => {
      const counts = group?.fields.get(field.id);
      const present = [...counts?.values() ?? []].reduce((sum, count) => sum + count, 0);
      const kinds = [...counts?.keys() ?? []];
      const kind = kinds.length > 1 ? null : kinds.length === 1 ? kinds[0]! : field.kind;
      const categories = kind === 'text' && group?.categories.get(field.id);
      return { ...field, kind, ...(categories ? { categories: [...categories] } : {}),
        presence: { present, total: group?.total ?? 0 } };
    });
    if (group) group.cache = freeze(fields);
    return freeze(fields);
  }
}
