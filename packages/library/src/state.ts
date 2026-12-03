import { freeze, freezeJson, type ElementRef, type JsonObject } from './case.js';
import { elementCatalog, parameterIssues } from './catalog.js';
import type { CaseDocument, ElementRecord } from './document.js';
import { record, targetKey, type ElementTarget, type FieldInfo } from './fields.js';

/**
 * A state file, read: where a case starts. Each bus's values by its number, each device's by its id: what each model's state
 * lists (manifest.json), as GridKit's STATE.md describes. Its parsed JSON is its own index.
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
    const values = stateOf(state, row), definition = elementCatalog.get(String(row.value.class));
    if (!values || !definition?.state) continue;
    for (const issue of parameterIssues(definition.state, values)) {
      refused++;
      const field = String(issue.path[0]), label = definition.model.state.find(item => item.id === field)?.label ?? field;
      first ??= { ref: row.ref, message: `${row.value.class} ${row.ref.collection === 'buses' ? row.value.number : row.value.id}, ${label}: ${issue.message}` };
    }
  }
  if (first) issues.push(refused === 1 ? first : { ...first, message: `${first.message} (${counted(refused, 'value', 'values')} in all)` });
  return issues;
}

const kept = new WeakMap<CaseDocument, WeakMap<State, Map<string, readonly FieldInfo[]>>>();
/** The state of `target`'s elements as fields: each its model's state lists, and any other `state` gives, with how many have it. */
export function stateFields(document: CaseDocument, state: State, target: ElementTarget): readonly FieldInfo[] {
  if (target.collection === 'signals') return [];
  let byState = kept.get(document);
  if (!byState) kept.set(document, byState = new WeakMap());
  let byTarget = byState.get(state);
  if (!byTarget) byState.set(state, byTarget = new Map());
  const key = targetKey(target), found = byTarget.get(key);
  if (found) return found;
  const models = target.class === undefined ? document.targets.filter(item => item.collection === target.collection) : [target];
  const declared = models.flatMap(item => elementCatalog.get(item.class ?? '')?.model.state ?? []);
  const rows = document.rows(target.collection).filter(row => target.class === undefined || String(row.value.class) === target.class);
  const present = new Map<string, number>();
  for (const row of rows) for (const id of Object.keys(stateOf(state, row) ?? {})) present.set(id, (present.get(id) ?? 0) + 1);
  const fields = freeze([...new Set([...declared.map(field => field.id), ...present.keys()])].map((id): FieldInfo => {
    const field = declared.find(item => item.id === id);
    return { id: `state.${id}`, label: field?.label ?? id,
      kind: !field ? null : field.type === 'flag' ? 'bool' : field.type === 'string' ? 'text' : 'number',
      ...(field?.unit ? { unit: field.unit } : {}), presence: { present: present.get(id) ?? 0, total: rows.length } };
  }));
  byTarget.set(key, fields);
  return fields;
}
