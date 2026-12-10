import { freeze, freezeJson, type ElementRef, type JsonObject } from './case.js';
import { busState } from './bus.js';
import type { CaseDocument, ElementRecord } from './document.js';
import { record, targetKey, valueKind, type ElementTarget, type FieldInfo } from './fields.js';

/**
 * A state file, read: where a case starts. Each bus's values by its number, each device's by its id: what each model's state
 * lists, as GridKit's STATE.md describes. Its parsed JSON is its own index.
 */
export interface State {
  readonly header: Readonly<Record<string, unknown>>;
  readonly buses: Readonly<Record<string, JsonObject>>;
  readonly devices: Readonly<Record<string, JsonObject>>;
}
export interface StateIssue { readonly ref: ElementRef | null; readonly message: string }

/** A state file's text as a state: checked, and deeply frozen where it lies, never copied. */
export function parseState(text: string): State {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('The state file does not contain valid JSON.'); }
  const state = record(value);
  if (!state) throw new Error('state: Expected an object.');
  if (!record(state.header)) throw new Error('header: Expected an object.');
  for (const group of ['buses', 'devices'] as const) {
    const entries = record(state[group] ??= {});
    if (!entries) throw new Error(`${group}: Expected an object.`);
    for (const key in entries) if (!record(entries[key])) throw new Error(`${group}.${key}: Expected an object.`);
  }
  return freezeJson(state) as unknown as State;
}

/** What `state` gives `row`: a bus's values by its number, a device's by its id. */
export function stateOf(state: State, row: ElementRecord): JsonObject | undefined {
  if (row.ref.collection === 'signals') return undefined;
  const entries = row.ref.collection === 'buses' ? state.buses : state.devices;
  const key = String(row.ref.collection === 'buses' ? row.value.number : row.value.id);
  return Object.hasOwn(entries, key) ? entries[key] : undefined;
}

const counted = (count: number, one: string, many: string) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

/** Where `state` would not start `document` as it says: buses it leaves flat, entries for no element, values models refuse. */
export function stateIssues(document: CaseDocument, state: State): StateIssue[] {
  const issues: StateIssue[] = [], buses = document.rows('buses'), devices = document.rows('devices');
  const flat = buses.filter(row => !Object.hasOwn(state.buses, String(row.value.number)));
  if (flat.length) issues.push({ ref: flat[0]!.ref, message: `${counted(flat.length, 'bus has', 'buses have')} no state.` });

  const numbers = new Set(buses.map(row => String(row.value.number))), ids = new Set(devices.map(row => String(row.value.id)));
  const strangers = [...Object.keys(state.buses).filter(key => !numbers.has(key)).map(key => `bus ${key}`),
    ...Object.keys(state.devices).filter(key => !ids.has(key)).map(key => `device ${key}`)];
  if (strangers.length) issues.push({ ref: null,
    message: `${counted(strangers.length, 'entry names', 'entries name')} no element of this case, such as ${strangers[0]}.` });

  let refused = 0, first: StateIssue | undefined;
  for (const row of [...buses, ...devices]) {
    const values = stateOf(state, row);
    if (!values) continue;
    const kind = String(row.value.class), isBus = row.ref.collection === 'buses';
    const fields = isBus ? busState : document.models?.get(kind)?.initial_values ?? [];
    for (const field of fields) {
      const value = values[field.name];
      if (!isBus && value === undefined) continue;
      let message: string | undefined;
      if (isBus && typeof value !== 'number') message = 'Enter a number.';
      else if (!isBus && kind === 'Branch' && field.name === 'in_service' && typeof value !== 'boolean') message = 'Enter a boolean.';
      else if (!isBus && kind === 'Branch' && field.name === 'tap' && !(typeof value === 'number' && value > 0)) message = 'Tap ratio must be greater than zero.';
      else if (typeof value !== 'number' && typeof value !== 'boolean') message = 'Enter a number or boolean.';
      if (message) {
        refused++;
        first ??= { ref: row.ref, message: `${kind} ${isBus ? row.value.number : row.value.id}, ${field.description}: ${message}` };
      }
    }
  }
  if (first) issues.push(refused === 1 ? first : { ...first, message: `${first.message} (${counted(refused, 'value', 'values')} in all)` });
  return issues;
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
  const declared = target.collection === 'buses' ? busState : targets.flatMap(item => document.models?.get(item.class!)?.initial_values ?? []);
  const { total, observed } = count;
  const definitions = new Map(declared.map(field => [field.name, field]));
  return count.fields = freeze([...new Set([...definitions.keys(), ...observed.keys()])].map((id): FieldInfo => {
    const field = definitions.get(id), actual = observed.get(id);
    return { id: `state.${id}`, label: field?.description ?? id,
      kind: actual ? actual.kind : field && target.collection === 'buses' ? 'number' : null,
      ...(field?.units ? { unit: field.units } : {}), presence: { present: actual?.present ?? 0, total } };
  }));
}
