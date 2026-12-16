import { freeze, type ElementRef, type JsonObject } from './case.js';
import type { CaseDocument, ElementRecord } from './document.js';
import { targetKey, valueKind, type ElementTarget, type FieldInfo } from './fields.js';

export interface State {
  readonly header: Readonly<Record<string, unknown>>;
  readonly buses: Readonly<Record<string, JsonObject>>;
  readonly devices: Readonly<Record<string, JsonObject>>;
}
export interface StateIssue { readonly ref: ElementRef | null; readonly message: string }

/** What `state` gives `row`: a bus's values by its number, a device's by its id. */
export function stateOf(state: State, row: ElementRecord): JsonObject | undefined {
  if (row.ref.collection === 'signals') return undefined;
  const entries = row.ref.collection === 'buses' ? state.buses : state.devices;
  const key = String(row.ref.collection === 'buses' ? row.value.number : row.value.id);
  return Object.hasOwn(entries, key) ? entries[key] : undefined;
}

type Counts = { fields?: readonly FieldInfo[]; total: number; observed: Map<string, { present: number; kind: FieldInfo['kind'] }> };
const kept = new WeakMap<CaseDocument, WeakMap<State, Map<string, Counts>>>();

/** Index the class and collection together while visiting each element once. */
function countsOf(document: CaseDocument, state: State) {
  const byState = kept.get(document) ?? new WeakMap<State, Map<string, Counts>>();
  kept.set(document, byState);
  const indexed = byState.get(state);
  if (indexed) return indexed;
  const counts = new Map<string, Counts>();
  function group(target: ElementTarget): Counts {
    const key = targetKey(target), known = counts.get(key);
    if (known) return known;
    const count: Counts = { total: 0, observed: new Map() };
    counts.set(key, count);
    return count;
  }
  for (const collection of ['buses', 'devices'] as const) {
    const all = group({ collection });
    for (const row of document.rows(collection)) {
      const own = group({ collection, class: String(row.value.class) });
      own.total++; all.total++;
      const values = stateOf(state, row);
      for (const id in values) {
        const kind = valueKind(id, values[id]);
        for (const count of [own, all]) {
          const prior = count.observed.get(id);
          if (prior) { prior.present++; if (prior.kind !== kind) prior.kind = null; }
          else count.observed.set(id, { present: 1, kind });
        }
      }
    }
  }
  byState.set(state, counts);
  return counts;
}

export function stateFields(document: CaseDocument, state: State, target: ElementTarget): readonly FieldInfo[] {
  if (target.collection === 'signals') return [];
  const counts = countsOf(document, state), key = targetKey(target);
  let count = counts.get(key);
  if (!count) counts.set(key, count = { total: 0, observed: new Map() });
  if (count.fields) return count.fields;
  const targets = target.class === undefined ? document.targets.filter(item => item.collection === target.collection) : [target];
  const declared = target.collection === 'buses' ? document.network.busState : targets.flatMap(item => document.models?.get(item.class!)?.initial_values ?? []);
  const { total, observed } = count;
  const definitions = new Map(declared.map(field => [field.name, field]));
  return count.fields = freeze([...new Set([...definitions.keys(), ...observed.keys()])].map((id): FieldInfo => {
    const field = definitions.get(id), actual = observed.get(id);
    return { id: `state.${id}`, label: field?.description ?? id,
      kind: actual ? actual.kind : field && target.collection === 'buses' ? 'number' : null,
      ...(field?.units ? { unit: field.units } : {}), presence: { present: actual?.present ?? 0, total } };
  }));
}
