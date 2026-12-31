import { Reader, unpack, type Bytes } from './messagepack.js';
import type { CaseDocument, RowAddress } from './document.js';
import { targetKey, type ElementTarget } from './elements.js';
import { observe, type FieldInfo, type Observed } from './fields.js';
import { freeze, type JsonObject } from './json.js';
import { busState } from './network.js';

type Counts = { total: number; observed: Map<string, Observed> };

/** A state's file, and where each element's values start and end in it, by the element's row in the case. */
export interface StateRows { readonly bytes: Bytes; readonly buses?: Uint32Array; readonly devices?: Uint32Array }
export interface State {
  readonly offline: readonly string[];
  readonly issues: readonly string[];
  readonly counts: ReadonlyMap<string, Counts>;
  readonly rows: StateRows;
}

/** What a state gives the element at `at`. */
export function stateRow(rows: StateRows, at: RowAddress | undefined): JsonObject | undefined {
  const places = at && at.collection !== 'signals' ? rows[at.collection] : undefined;
  if (!at || !places) return;
  const start = places[at.index * 2]!, end = places[at.index * 2 + 1]!;
  if (end) return unpack<JsonObject>(rows.bytes.subarray(start, end));
}

/** Reads a state against its case, matching rows by identifier as GridKit does. */
export function indexState(bytes: Bytes, owner: CaseDocument): State {
  const reader = new Reader(bytes), offline: string[] = [], issues: string[] = [], counts = new Map<string, Counts>();
  const places: { buses?: Uint32Array; devices?: Uint32Array } = {};
  for (const target of [{ collection: 'buses' }, { collection: 'devices' }, ...owner.targets] as const)
    if (target.collection !== 'signals') counts.set(targetKey(target), { total: owner.count(target), observed: new Map() });

  function indexRows(collection: 'buses' | 'devices') {
    const nativeIds = owner.identifiers(collection), given: string[] = [], spans: number[] = [];
    for (let n = reader.map(); n > 0; n--) {
      given.push(reader.text());
      spans.push(reader.at);
      reader.skip();
      spans.push(reader.at);
    }
    const end = reader.at, place = places[collection] = new Uint32Array(nativeIds.length * 2), all = counts.get(targetKey({ collection }))!.observed;
    // A state that lists its case's rows in their order needs no lookup.
    const entries = given.length === nativeIds.length && given.every((id, i) => id === String(nativeIds[i]))
      ? undefined : new Map(given.map((id, i) => [id, i]));
    const matched = new Uint8Array(given.length);
    let missing = 0;
    for (const target of owner.targets) {
      if (target.collection !== collection) continue;
      const { observed } = counts.get(targetKey(target))!;
      for (const row of owner.indices(target)) {
        const entry = entries ? entries.get(String(nativeIds[row])) : row;
        if (entry === undefined) { missing++; continue; }
        matched[entry] = 1;
        reader.at = place[row * 2] = spans[entry * 2]!;
        place[row * 2 + 1] = spans[entry * 2 + 1]!;
        for (let n = reader.map(); n > 0; n--) {
          const key = reader.key();
          observe(observed, key, reader.kind());
          if (key === 'in_service' && reader.isFalse) offline.push(given[entry]!);
          reader.skip();
        }
      }
      for (const [key, { present, kind }] of observed) {
        const field = all.get(key);
        if (!field) all.set(key, { present, kind });
        else { field.present += present; if (field.kind !== kind) field.kind = null; }
      }
    }
    reader.at = end;
    if (collection === 'buses' && missing) issues.push(missing === 1 ? '1 bus has no state.' : `${missing} buses have no state.`);
    const unknown = given[matched.indexOf(0)];
    if (unknown !== undefined) issues.push(`State contains unknown ${collection}, such as ${collection === 'buses' ? 'bus' : 'device'} ${unknown}.`);
  }

  for (let n = reader.map(); n > 0; n--) {
    const key = reader.key();
    if (key === 'buses' || key === 'devices') indexRows(key);
    else reader.skip();
  }
  reader.end();
  if (!places.buses && owner.count({ collection: 'buses' })) issues.push('No buses have state.');
  return { offline, issues, counts, rows: { bytes, ...places } };
}

export function stateFields(document: CaseDocument, state: State, target: ElementTarget): readonly FieldInfo[] {
  const count = state.counts.get(targetKey(target));
  if (!count) return [];
  const targets = target.class === undefined ? document.targets.filter(item => item.collection === target.collection) : [target];
  const declared = target.collection === 'buses' ? busState : targets.flatMap(item => document.models.get(item.class!)?.initial_values ?? []);
  const { total, observed } = count;
  const definitions = new Map(declared.map(field => [field.name, field]));
  return freeze([...new Set([...definitions.keys(), ...observed.keys()])].map((id): FieldInfo => {
    const field = definitions.get(id), actual = observed.get(id);
    return { id: `state.${id}`, label: field?.description ?? id,
      kind: actual ? actual.kind : field && target.collection === 'buses' ? 'number' : null,
      ...(field?.units ? { unit: field.units } : {}), presence: { present: actual?.present ?? 0, total } };
  }));
}
