import { freeze } from './json.js';
import { targetKey, type Collection, type ElementTarget } from './elements.js';
import { nominalVoltage } from './network.js';
import type { CaseDocument } from './document.js';

/** What a field holds: a number, a flag, text, or a connection to another element. */
type FieldKind = 'number' | 'bool' | 'text' | 'reference';
export interface FieldInfo {
  readonly id: string;
  readonly label: string;
  readonly kind: FieldKind | null;
  readonly unit?: string;
  readonly categories?: readonly string[];
  readonly presence: { readonly present: number; readonly total: number };
}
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
        ...(space === 'geographic' ? { unit: '°' } : {}) });
    }
  }
  for (const [name, port] of Object.entries(document.ports(target)))
    result.push({ id: `ports.${name}`, label: port.label, kind: 'reference' });
  if (target.collection === 'buses') result.push({ id: nominalVoltage, label: 'Nominal voltage', kind: 'number', unit: 'kV' });
  if (target.collection === 'devices' && target.class) {
    for (const field of document.models.get(target.class)?.parameters ?? [])
      result.push({ id: `params.${field.name}`, label: field.description, kind: null, unit: field.units });
  }
  return result;
}
export interface Observed { kind: FieldKind | null; present: number; categories?: string[] }
/** Counts a value of the field `name`. A field of several kinds has none. */
export function observe(fields: Map<string, Observed>, name: string, kind: Observed['kind']) {
  const field = fields.get(name);
  if (!field) { fields.set(name, { kind, present: 1 }); return; }
  field.present++;
  if (field.kind !== kind) field.kind = null;
}
export interface FieldGroup { target: ElementTarget; total: number; fields: Record<string, Observed> }
interface Counts extends FieldGroup { cache?: readonly FieldInfo[] }
/** Field presence and kinds indexed once from the imported case. */
export class FieldIndex {
  #groups = new Map<string, Counts>();
  #collections = new Map<Collection, readonly FieldInfo[]>();
  #targets: readonly ElementTarget[] | undefined;

  constructor(private readonly document: CaseDocument, observed: readonly FieldGroup[]) {
    for (const group of observed) this.#groups.set(targetKey(group.target), { ...group });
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
    for (const id of Object.keys(group?.fields ?? {})) if (!metadata.has(id)) metadata.set(id, { id, label: id.slice(id.indexOf('.') + 1), kind: null });
    const fields = [...metadata.values()].map(field => {
      const actual = group?.fields[field.id];
      const kind = actual ? actual.kind : field.kind;
      const categories = kind === 'text' && actual?.categories;
      return { ...field, kind, ...(categories ? { categories } : {}),
        presence: { present: actual?.present ?? 0, total: group?.total ?? 0 } };
    });
    if (group) group.cache = fields;
    return freeze(fields);
  }
}
