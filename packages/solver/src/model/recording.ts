import * as z from 'zod';
import type { ElementRef } from './case.js';
import type { CaseDocument } from './document.js';
import { targetKey, type ElementTarget } from './fields.js';

/** Shared output IDs. An engine's column names are independent of these IDs. */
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
export interface Recording {
  readonly channels: readonly Channel[];
  readonly monitored_variables: Selection;
}

function defaults(collection: 'buses' | 'devices', nativeOutputs: boolean, available: ReturnType<typeof recordableOutputs>) {
  if (collection === 'buses') return [outputIds.angle, outputIds.voltage];
  return !nativeOutputs && available.some(f => f.name === outputIds.speedDeviation)
    ? [outputIds.speedDeviation] : [];
}

export function monitoredOutputs(document: CaseDocument): ReadonlyMap<string, ReadonlySet<string>> {
  const targets = new Map<string, Set<string>>(), { keys, outputs } = document.layout;
  for (const collection of ['buses', 'devices'] as const) {
    const all = new Set<string>();
    targets.set(targetKey({ collection }), all);
    for (const [kind, indices] of keys[collection].classes) {
      const target = { collection, class: kind }, available = recordableOutputs(document, target);
      const names = new Set<string>(defaults(collection, outputs !== null, available));
      if (outputs && collection === 'devices') for (const i of indices) {
        const selected = outputs.get(String(keys[collection].nativeIds[i]));
        if (selected) for (const { name } of available) if (selected.includes(null) || selected.includes(name)) names.add(name);
      }
      targets.set(targetKey(target), names);
      for (const name of names) all.add(name);
    }
  }
  return targets;
}

/** Choose a common set per solver scope and write only per-ID exceptions. */
function selectionOf(document: CaseDocument, wanted: readonly WantedOutput[], models: CaseDocument['models']) {
  const selection: Selection = Object.create(null), { keys, outputs } = document.layout;
  for (const collection of ['buses', 'devices'] as const) {
    const bus = collection === 'buses', { classes, nativeIds } = keys[collection];
    const choices = new Map<string, { names: string[]; indices: Uint32Array | number[] }[]>();
    for (const [kind, indices] of classes) {
      const scope = bus ? 'Bus' : kind;
      if (bus && !document.network.busClasses.has(kind)) throw new Error(`Unknown model: ${kind}.`);
      const available = recordableOutputs({ network: document.network, models }, { collection, class: kind });
      const names = new Set<string>(defaults(collection, outputs !== null, available));
      for (const item of wanted) if (item.collection === collection && (!item.class || item.class === kind))
        names.add(item.output);
      let groups = choices.get(scope);
      if (!groups) choices.set(scope, groups = []);
      const fields = available.map(field => field.name).sort();
      if (bus || !outputs) {
        groups.push({ names: fields.filter(name => names.has(name)), indices });
        continue;
      }
      // Native ANDES tables may supply different defaults per device.
      const variants = new Map<string, number[]>();
      for (const i of indices) {
        const extra = outputs.get(String(nativeIds[i]));
        const chosen = fields.filter(name => names.has(name) || extra?.includes(null) || extra?.includes(name));
        const key = JSON.stringify(chosen);
        let rows = variants.get(key);
        if (!rows) {
          variants.set(key, rows = []);
          groups.push({ names: chosen, indices: rows });
        }
        rows.push(i);
      }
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

function channelsOf(document: CaseDocument, selection: Selection, models: CaseDocument['models']) {
  const channels: Channel[] = [];
  for (const collection of ['buses', 'devices'] as const) {
    const bus = collection === 'buses', { classes, nativeIds, ids } = document.layout.keys[collection];
    const ambiguous = document.hasDuplicateIdentifiers(collection);
    for (const [kind, indices] of classes) {
      const scope = bus ? 'Bus' : kind;
      if (!Object.hasOwn(selection, scope)) continue;
      const byId = selection[scope]!, standard = byId['*'] ?? [];
      const overrides = Object.keys(byId).length > Number(Object.hasOwn(byId, '*'));
      const available = recordableOutputs({ network: document.network, models }, { collection, class: kind });
      const fields = [...available].sort((a, b) => a.name < b.name ? -1 : 1);
      const common = fields.filter(field => standard.includes(field.name));
      if (!common.length && !overrides) continue;
      for (let j = 0; j < indices.length; j++) {
        const i = indices[j]!, label = String(nativeIds[i]);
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

/** Background preparation needs only the solver settings. Expand the layout once, on the first run. */
export function recordingOf(document: CaseDocument, wanted: readonly WantedOutput[], selection?: unknown, models = document.models): Recording {
  const explicit = selection === undefined ? undefined : selectionSchema.safeParse(selection);
  if (explicit && !explicit.success) throw new Error('Invalid monitored_variables.');
  const monitored_variables = explicit?.data ?? selectionOf(document, wanted, models);
  let channels: Channel[] | undefined;
  return { monitored_variables, get channels() { return channels ??= channelsOf(document, monitored_variables, models); } };
}
