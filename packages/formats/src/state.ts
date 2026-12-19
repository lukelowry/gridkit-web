import * as z from 'zod';
import { type CompiledFile, bytesSchema, compiled, unpack, words } from './messagepack.js';
import { freeze, type JsonObject } from './case.js';
import type { FileIndex } from './case-file.js';
import type { CaseDocument, RowAddress } from './document.js';
import { observedSchema, targetKey, type ElementTarget, type FieldInfo, type Observed } from './fields.js';

/** The index gconnect writes beside a state's values. */
const indexSchema = z.object({
  kind: z.literal('state'), digest: z.string(), caseDigest: z.string(),
  buses: bytesSchema.exactOptional(), devices: bytesSchema.exactOptional(),
  offline: z.array(z.string()), issues: z.array(z.string()),
  groups: z.array(z.object({ collection: z.enum(['buses', 'devices']), name: z.string(), fields: z.record(z.string(), observedSchema) })),
});

type Counts = { total: number; observed: Map<string, Observed> };

export interface State {
  readonly offline: readonly string[];
  readonly issues: readonly string[];
  readonly counts: ReadonlyMap<string, Counts>;
  read(at: RowAddress | undefined): JsonObject | undefined;
}

export async function readState(file: CompiledFile, owner: FileIndex) {
  const { index, data } = await compiled(file, 'state', indexSchema, owner.digest);
  const offsets = { buses: index.buses && words(index.buses), devices: index.devices && words(index.devices) };
  const counts = new Map<string, Counts>();
  for (const collection of ['buses', 'devices'] as const) {
    const keys = owner.keys[collection], column = offsets[collection];
    if (column && column.length !== 2 * keys.ids.length) throw new Error('Invalid state index.');
    counts.set(targetKey({ collection }), { total: keys.ids.length, observed: new Map() });
    for (const [name, indices] of keys.classes)
      counts.set(targetKey({ collection, class: name }), { total: indices.length, observed: new Map() });
  }
  for (const { collection, name, fields } of index.groups) {
    const all = counts.get(targetKey({ collection }))!, own = counts.get(targetKey({ collection, class: name }))!;
    for (const [key, field] of Object.entries(fields)) {
      own.observed.set(key, field);
      const prior = all.observed.get(key);
      if (!prior) all.observed.set(key, { ...field });
      else { prior.present += field.present; if (prior.kind !== field.kind) prior.kind = null; }
    }
  }
  const value: State = {
    issues: index.issues, offline: index.offline, counts,
    read(at) {
      if (!at || at.collection === 'signals') return;
      const column = offsets[at.collection];
      if (!column) return;
      const first = column[at.index * 2]!, end = column[at.index * 2 + 1]!;
      if (end) return unpack<JsonObject>(data.subarray(first, end));
    },
  };
  return { digest: index.digest, size: data.length, value };
}

export function stateFields(document: CaseDocument, state: State, target: ElementTarget): readonly FieldInfo[] {
  const count = state.counts.get(targetKey(target));
  if (!count) return [];
  const targets = target.class === undefined ? document.targets.filter(item => item.collection === target.collection) : [target];
  const declared = target.collection === 'buses' ? document.network.busState : targets.flatMap(item => document.models.get(item.class!)?.initial_values ?? []);
  const { total, observed } = count;
  const definitions = new Map(declared.map(field => [field.name, field]));
  return freeze([...new Set([...definitions.keys(), ...observed.keys()])].map((id): FieldInfo => {
    const field = definitions.get(id), actual = observed.get(id);
    return { id: `state.${id}`, label: field?.description ?? id,
      kind: actual ? actual.kind : field && target.collection === 'buses' ? 'number' : null,
      ...(field?.units ? { unit: field.units } : {}), presence: { present: actual?.present ?? 0, total } };
  }));
}
