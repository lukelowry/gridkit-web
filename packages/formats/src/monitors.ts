import * as z from 'zod';
import type { CaseDocument } from './document.js';
import { targetKey, type ElementTarget } from './elements.js';
import { busMonitors, outputIds } from './network.js';
import type { Models } from './models.js';

/** An output of the elements `target` names that a mapping reads: a run records it of all of them, whatever else it records. */
export interface WantedOutput extends ElementTarget { readonly output: string }

export function recordableOutputs(target: ElementTarget, models: Models) {
  if (target.collection === 'buses') return busMonitors;
  return target.collection === 'devices' && target.class ? models.get(target.class)?.monitors ?? [] : [];
}

const selectionSchema = z.record(z.string(), z.record(z.string(), z.array(z.string())));
/** A solver file's `monitors`. */
export type Monitors = z.infer<typeof selectionSchema>;

function defaults(collection: 'buses' | 'devices', available: ReturnType<typeof recordableOutputs>) {
  if (collection === 'buses') return [outputIds.angle, outputIds.voltage];
  return available.some(f => f.name === outputIds.speedDeviation)
    ? [outputIds.speedDeviation] : [];
}

export function monitoredOutputs(document: CaseDocument): ReadonlyMap<string, ReadonlySet<string>> {
  const targets = new Map<string, Set<string>>();
  for (const collection of ['buses', 'devices'] as const) {
    const all = new Set<string>();
    targets.set(targetKey({ collection }), all);
    for (const target of document.targets) {
      if (target.collection !== collection) continue;
      const names = new Set<string>(defaults(collection, recordableOutputs(target, document.models)));
      targets.set(targetKey(target), names);
      for (const name of names) all.add(name);
    }
  }
  return targets;
}

/** What a solver file calls the elements of `target`: every bus is a Bus, and a device its class. */
const scopeOf = ({ collection, class: kind }: ElementTarget) => collection === 'buses' ? 'Bus' : kind!;

/** What a run records where its solver file selects nothing. */
function defaultMonitors(document: CaseDocument, models: Models) {
  const selection: Monitors = Object.create(null);
  for (const target of document.targets) {
    const names = target.collection === 'signals' ? [] : defaults(target.collection, recordableOutputs(target, models));
    if (names.length) selection[scopeOf(target)] = { '*': names };
  }
  return selection;
}

/** The outputs `wanted` names that their elements can record, by scope. */
function wantedByScope(document: CaseDocument, wanted: readonly WantedOutput[], models: Models): ReadonlyMap<string, ReadonlySet<string>> {
  const scopes = new Map<string, Set<string>>();
  for (const target of document.targets) for (const { output } of wanted.filter(item => item.collection === target.collection && (!item.class || item.class === target.class))) {
    if (!recordableOutputs(target, models).some(({ name }) => name === output)) continue;
    const scope = scopeOf(target);
    (scopes.get(scope) ?? scopes.set(scope, new Set()).get(scope)!).add(output);
  }
  return scopes;
}

/** A class-wide change also applies to explicit IDs. Keep their overrides for every other variable. */
function toggle(selection: Monitors, scope: string, output: string, enable: boolean): Monitors {
  const next = { ...selection }, byId: Monitors[string] = Object.hasOwn(selection, scope) ? selection[scope]! : {};
  const change = (names: string[]) => enable
    ? names.includes(output) ? names : [...names, output].sort()
    : names.filter(name => name !== output);
  const standard = change(byId['*'] ?? []);
  const updated: Monitors[string] = Object.create(null);
  if (standard.length) updated['*'] = standard;
  for (const [id, names] of Object.entries(byId)) if (id !== '*') updated[id] = change(names);
  if (Object.keys(updated).length) next[scope] = updated;
  else delete next[scope];
  return next;
}

/** What a run records, by class: what its solver file selects or the defaults, and what is `wanted`, which stays. A wildcard covers the rows without overrides. */
export function monitorClasses(document: CaseDocument, wanted: readonly WantedOutput[], selection: unknown, models = document.models) {
  const chosen = selection === undefined ? defaultMonitors(document, models) : selectionSchema.safeParse(selection).data, always = wantedByScope(document, wanted, models);
  let current = chosen, columns = 0;
  for (const [scope, outputs] of always) for (const output of outputs) if (current) current = toggle(current, scope, output, true);
  /** A scope of the solver file, and the elements it names: buses of any class, or one class of devices. */
  const group = (scope: string, target: ElementTarget) => {
    const { collection } = target, fields = recordableOutputs(target, models);
    const byId: Monitors[string] = current && Object.hasOwn(current, scope) ? current[scope]! : {};
    const standard = byId['*'] ?? [];
    const total = document.count(target), nativeIds = document.identifiers(collection);
    const counts = new Map<string, number>();
    let inherited = total;
    const count = (i: number) => {
      const id = String(nativeIds[i]);
      if (!Object.hasOwn(byId, id)) return;
      inherited--;
      for (const field of fields) if (byId[id]!.includes(field.name)) counts.set(field.name, (counts.get(field.name) ?? 0) + 1);
    };
    if (Object.keys(byId).some(id => id !== '*')) {
      if (collection === 'devices') for (const i of document.indices(target)) count(i);
      else for (const label of Object.keys(byId)) {
        if (label === '*' || String(Number(label)) !== label) continue;
        const i = document.nativeIndex('buses', Number(label));
        if (i !== undefined && i >= 0) count(i);
      }
    }
    return { scope, variables: fields.map(field => {
      const n = (counts.get(field.name) ?? 0) + (standard.includes(field.name) ? inherited : 0);
      columns += n;
      const checked = n === 0 ? false : n < total ? 'mixed' as const : true, wanted = !!always.get(scope)?.has(field.name);
      return { ...field, checked, wanted, toggle: wanted || !chosen ? undefined : () => toggle(chosen, scope, field.name, checked !== true) };
    }) };
  };
  const groups = document.count({ collection: 'buses' }) ? [group('Bus', { collection: 'buses' })] : [];
  for (const target of document.targets) if (target.collection === 'devices') groups.push(group(target.class!, target));
  return { groups, selection: current, columns };
}

/** The solver file's `monitors`: its own or the defaults, with what is `wanted`. Refuses what a recording cannot hold. */
export function monitorsOf(document: CaseDocument, wanted: readonly WantedOutput[], monitors?: unknown, models = document.models): Monitors {
  const { selection, columns } = monitorClasses(document, wanted, monitors, models);
  if (!selection) throw new Error('Invalid monitors.');
  if (!columns) throw new Error('Select at least one signal.');
  for (const target of document.targets) {
    const { collection } = target, scope = scopeOf(target);
    if (collection === 'signals' || !Object.hasOwn(selection, scope) || !document.hasDuplicateIdentifiers(collection)) continue;
    const byId = selection[scope]!, ids = document.ids(collection), nativeIds = document.identifiers(collection);
    for (const i of document.indices(target)) {
      const label = String(nativeIds[i]), names = Object.hasOwn(byId, label) ? byId[label] : byId['*'];
      if (names?.length && document.identifierTaken(collection, nativeIds[i]!, { collection, id: ids[i]! }))
        throw new Error('GridKit cannot record two elements under one identifier.');
    }
  }
  return selection;
}
