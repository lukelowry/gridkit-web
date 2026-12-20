import * as z from 'zod';
import type { ElementRef } from './case.js';
import type { CaseDocument } from './document.js';
import { targetKey, type ElementTarget } from './fields.js';

/** GridKit monitors used by default. */
export const outputIds = {
  voltage: 'Vm',
  angle: 'Va',
  speedDeviation: 'omega',
} as const;

/** An output of the elements `target` names that a view reads: a run records it beside what it always records. */
export interface WantedOutput extends ElementTarget { readonly output: string }

/** One output of one element, and the column containing its samples. */
export interface Channel {
  readonly column: string;
  readonly row: number;
  readonly element: ElementRef;
  readonly output: string;
  readonly label: string;
  readonly description?: string;
  readonly unit: string;
  readonly class?: string | undefined;
}

type OutputSource = Pick<CaseDocument, 'network' | 'models'>;

export function recordableOutputs(document: OutputSource, target: ElementTarget) {
  if (target.collection === 'buses') return document.network.busMonitors;
  return target.collection === 'devices' && target.class ? document.models.get(target.class)?.monitors ?? [] : [];
}

const selectionSchema = z.record(z.string(), z.record(z.string(), z.array(z.string())));
type Selection = z.infer<typeof selectionSchema>;
export interface Monitors {
  readonly channels: readonly Channel[];
  readonly monitored_variables: Selection;
}

function defaults(collection: 'buses' | 'devices', available: ReturnType<typeof recordableOutputs>) {
  if (collection === 'buses') return [outputIds.angle, outputIds.voltage];
  return available.some(f => f.name === outputIds.speedDeviation)
    ? [outputIds.speedDeviation] : [];
}

export function monitoredOutputs(document: CaseDocument): ReadonlyMap<string, ReadonlySet<string>> {
  const targets = new Map<string, Set<string>>(), { keys } = document.layout;
  for (const collection of ['buses', 'devices'] as const) {
    const all = new Set<string>();
    targets.set(targetKey({ collection }), all);
    for (const kind of keys[collection].classes.keys()) {
      const target = { collection, class: kind }, available = recordableOutputs(document, target);
      const names = new Set<string>(defaults(collection, available));
      targets.set(targetKey(target), names);
      for (const name of names) all.add(name);
    }
  }
  return targets;
}

/** Choose a common set per solver scope and write only per-ID exceptions. */
function selectionOf(document: CaseDocument, wanted: readonly WantedOutput[], models: CaseDocument['models'], includeDefaults = true) {
  const selection: Selection = Object.create(null), { keys } = document.layout;
  for (const collection of ['buses', 'devices'] as const) {
    const bus = collection === 'buses', { classes, nativeIds } = keys[collection];
    const choices = new Map<string, { names: string[]; indices: Uint32Array }[]>();
    for (const [kind, indices] of classes) {
      const scope = bus ? 'Bus' : kind;
      if (bus && !document.network.busClasses.has(kind)) throw new Error(`Unknown model: ${kind}.`);
      const available = recordableOutputs({ network: document.network, models }, { collection, class: kind });
      const names = new Set<string>(includeDefaults ? defaults(collection, available) : []);
      for (const item of wanted) if (item.collection === collection && (!item.class || item.class === kind))
        names.add(item.output);
      let groups = choices.get(scope);
      if (!groups) choices.set(scope, groups = []);
      const fields = available.map(field => field.name).sort();
      groups.push({ names: fields.filter(name => names.has(name)), indices });
    }
    for (const [scope, groups] of choices) {
      const common = groups.reduce((a, b) => a.indices.length >= b.indices.length ? a : b);
      const byId: Record<string, string[]> = Object.create(null);
      if (common.names.length) byId['*'] = common.names;
      for (const group of groups) {
        if (group.names.length === common.names.length && group.names.every((name, i) => name === common.names[i])) continue;
        for (const i of group.indices) byId[String(nativeIds[i])] = group.names;
      }
      if (Object.keys(byId).length) selection[scope] = byId;
    }
  }
  return selection;
}

/** Explicit choices use GridKit's own monitor selection, just like imported solver files. */
export function mappedMonitors(document: CaseDocument, wanted: readonly WantedOutput[]) {
  return selectionOf(document, wanted, document.models, false);
}

export function busMonitors(document: CaseDocument, numbers: readonly number[]): Selection {
  const byId: Selection[string] = Object.create(null);
  if (!numbers.length) throw new Error('Enter at least one bus number.');
  for (const number of numbers) {
    if (!Number.isSafeInteger(number) || !document.find('buses', number)) throw new Error(`Cannot find a unique bus numbered ${number}.`);
    byId[String(number)] = [outputIds.angle, outputIds.voltage];
  }
  return { Bus: byId };
}

/** Class indices are in file order. Look up sparse bus requests without walking a million unselected rows. */
function selectedBuses(document: CaseDocument, byId: Selection[string]) {
  const indices: number[] = [];
  for (const label of Object.keys(byId)) {
    if (label === '*' || !byId[label]!.length || String(Number(label)) !== label) continue;
    const i = document.nativeIndex('buses', Number(label));
    if (i === -1) throw new Error('GridKit cannot record two elements under one identifier.');
    if (i !== undefined) indices.push(i);
  }
  return indices.sort((a, b) => a - b);
}

function contains(indices: Uint32Array, i: number) {
  let lo = 0, hi = indices.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (indices[mid]! < i) lo = mid + 1;
    else hi = mid;
  }
  return indices[lo] === i;
}

function channelsOf(document: CaseDocument, selection: Selection, models: CaseDocument['models']) {
  const channels: Channel[] = [];
  for (const collection of ['buses', 'devices'] as const) {
    const bus = collection === 'buses', { classes, nativeIds, ids } = document.layout.keys[collection];
    if (bus && !selection.Bus || !bus && ![...classes.keys()].some(kind => Object.hasOwn(selection, kind))) continue;
    const ambiguous = document.hasDuplicateIdentifiers(collection);
    const sparse = bus && selection.Bus && !selection.Bus['*']?.length ? selectedBuses(document, selection.Bus) : null;
    for (const [kind, indices] of classes) {
      const scope = bus ? 'Bus' : kind;
      if (!Object.hasOwn(selection, scope)) continue;
      const byId = selection[scope]!, standard = byId['*'] ?? [];
      const overrides = Object.keys(byId).length > Number(Object.hasOwn(byId, '*'));
      const available = recordableOutputs({ network: document.network, models }, { collection, class: kind });
      const fields = [...available].sort((a, b) => a.name < b.name ? -1 : 1);
      const common = fields.filter(field => standard.includes(field.name));
      if (!common.length && !overrides) continue;
      const rows = sparse ?? indices;
      for (let j = 0; j < rows.length; j++) {
        const i = rows[j]!;
        if (sparse && classes.size > 1 && !contains(indices, i)) continue;
        const label = String(nativeIds[i]);
        const chosen = overrides && Object.hasOwn(byId, label) ? fields.filter(f => byId[label]!.includes(f.name)) : common;
        if (!chosen.length) continue;
        if (!bus && (/[,\r\n]/.test(label) || label === '*')) throw new Error(`GridKit cannot record ${label}.`);
        const element = { collection, id: ids[i]! };
        if (ambiguous && document.identifierTaken(collection, nativeIds[i]!, element))
          throw new Error('GridKit cannot record two elements under one identifier.');
        const prefix = scope + '_' + label + '_';
        for (const { name, units, description } of chosen)
          channels.push({ column: prefix + name, row: bus ? i : j, element, output: name, unit: units, description, class: kind, label });
      }
    }
  }
  return channels;
}

function selected(document: CaseDocument, wanted: readonly WantedOutput[], selection: unknown, models = document.models) {
  return selection === undefined ? selectionOf(document, wanted, models) : selectionSchema.safeParse(selection).data;
}

/** A class-wide change also applies to explicit IDs. Keep their overrides for every other variable. */
function toggle(selection: Selection, scope: string, output: string, enable: boolean): Selection {
  const next = { ...selection }, byId: Selection[string] = Object.hasOwn(selection, scope) ? selection[scope]! : {};
  const change = (names: string[]) => enable
    ? names.includes(output) ? names : [...names, output].sort()
    : names.filter(name => name !== output);
  const standard = change(byId['*'] ?? []);
  const updated: Selection[string] = Object.create(null);
  if (standard.length) updated['*'] = standard;
  for (const [id, names] of Object.entries(byId)) if (id !== '*') updated[id] = change(names);
  if (Object.keys(updated).length) next[scope] = updated;
  else delete next[scope];
  return next;
}

const encoder = new TextEncoder();
const labelSizes = new WeakMap<object, number>();
// Account for quoted JSON column names in the native page header, including escaped device IDs.
function bytes(label: string | number) {
  if (typeof label === 'number') return String(label).length;
  const escaped = JSON.stringify(label).replace(/[<>&\u2028\u2029]/g, '______');
  return encoder.encode(escaped).length - 2;
}
function labelBytes(ids: readonly (string | number)[], indices?: Uint32Array) {
  const key = indices ?? ids;
  const cached = labelSizes.get(key);
  if (cached !== undefined) return cached;
  let total = 0;
  if (indices) for (const i of indices) total += bytes(ids[i]!);
  else for (const id of ids) total += bytes(id);
  labelSizes.set(key, total);
  return total;
}

/** Count the actual columns before allocating any channels. A wildcard covers the rows without overrides. */
export function monitorClasses(document: CaseDocument, wanted: readonly WantedOutput[], selection: unknown) {
  const current = selected(document, wanted, selection);
  const { buses, devices } = document.layout.keys;
  let columns = 0, headerBytes = 0;
  const group = (scope: string, collection: 'buses' | 'devices', indices?: Uint32Array) => {
    const fields = recordableOutputs(document, { collection, class: scope });
    const byId: Selection[string] = current && Object.hasOwn(current, scope) ? current[scope]! : {};
    const standard = byId['*'] ?? [];
    const total = indices?.length ?? buses.ids.length;
    const { nativeIds } = document.layout.keys[collection];
    const counts = new Map<string, number>();
    let inherited = total, inheritedBytes = standard.length ? labelBytes(nativeIds, indices) : 0;
    const count = (i: number) => {
      const id = String(nativeIds[i]);
      if (!Object.hasOwn(byId, id)) return;
      inherited--;
      const size = bytes(nativeIds[i]!);
      inheritedBytes -= size;
      for (const field of fields) if (byId[id]!.includes(field.name)) {
        counts.set(field.name, (counts.get(field.name) ?? 0) + 1);
        headerBytes += size;
      }
    };
    if (Object.keys(byId).some(id => id !== '*')) {
      if (indices) for (const i of indices) count(i);
      else for (const label of Object.keys(byId)) {
        if (label === '*' || String(Number(label)) !== label) continue;
        const i = document.nativeIndex('buses', Number(label));
        if (i !== undefined && i >= 0) count(i);
      }
    }
    return { scope, variables: fields.map(field => {
      const common = standard.includes(field.name);
      const n = (counts.get(field.name) ?? 0) + (common ? inherited : 0);
      columns += n;
      // Two underscores, two quotes and the separator beside each name.
      headerBytes += n * (bytes(scope) + bytes(field.name) + 5) + (common ? inheritedBytes : 0);
      const checked = n === 0 ? false : n < total ? 'mixed' as const : true;
      return { ...field, checked, toggle: current && (() => toggle(current, scope, field.name, checked !== true)) };
    }) };
  };
  const groups = buses.ids.length ? [group('Bus', 'buses')] : [];
  for (const [kind, indices] of devices.classes) groups.push(group(kind, 'devices', indices));
  // Only describe a short, uniform, explicit bus selection as a list of buses.
  const busesOnly = current?.Bus && !current.Bus['*'] && Object.keys(current).length === 1 ? Object.keys(current.Bus) : [];
  const busNumbers = busesOnly.length <= 8 && busesOnly.every(id => {
    const names = current!.Bus![id]!;
    return names.length === 2 && names.includes(outputIds.angle) && names.includes(outputIds.voltage);
  }) ? busesOnly : [];
  return { groups, valid: !!current, columns, headerBytes, busNumbers };
}

export function monitorsOf(document: CaseDocument, wanted: readonly WantedOutput[], selection?: unknown, models = document.models): Monitors {
  const monitored_variables = selected(document, wanted, selection, models);
  if (!monitored_variables) throw new Error('Invalid monitored_variables.');
  return { monitored_variables, channels: channelsOf(document, monitored_variables, models) };
}
