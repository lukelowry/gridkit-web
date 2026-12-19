import * as z from 'zod';
import type { ElementRef } from './case.js';
import type { CaseDocument, ElementRecord } from './document.js';
import { targetKey, targetOf, type ElementTarget } from './fields.js';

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

function indexOutputs(wanted: readonly WantedOutput[]) {
  const byTarget = new Map<string, string[]>();
  for (const item of wanted) {
    const key = targetKey(item);
    const names = byTarget.get(key);
    if (names) names.push(item.output);
    else byTarget.set(key, [item.output]);
  }
  return byTarget;
}

// Resolve each class's repeated selection once, including a case's own monitors.
function outputsFor(document: OutputSource, wanted: readonly WantedOutput[], explicit: boolean) {
  const requests = indexOutputs(wanted);
  const last = new Map<string, { mon: readonly string[]; all: boolean; fields: ReturnType<typeof recordableOutputs>; names: string[]; key: string }>();
  const empty: string[] = [];
  return (row: ElementRecord, selected?: string[]) => {
    const kind = String(row.value.class);
    const mon: readonly string[] = selected ?? (Array.isArray(row.value.mon) ? row.value.mon : empty);
    const all = !explicit && row.value.monitorAll === true;
    const previous = last.get(kind);
    if (previous && previous.all === all && previous.mon.length === mon.length && mon.every((name, i) => previous.mon[i] === name))
      return previous;
    const target = targetOf(row);
    const available = recordableOutputs(document, target), names = new Set(mon);
    if (!explicit) {
      if (target.collection === 'buses') { names.add(outputIds.voltage); names.add(outputIds.angle); }
      for (const key of [targetKey({ collection: target.collection }), targetKey(target)]) {
        for (const output of requests.get(key) ?? [])
          if (available.some(field => field.name === output)) names.add(output);
      }
    }
    const fields = available.filter(field => all || names.has(field.name));
    fields.sort((a, b) => a.name < b.name ? -1 : 1);
    if (all) for (const field of fields) names.add(field.name);
    const sorted = [...names].sort();
    const result = { mon, all, fields, names: sorted, key: JSON.stringify(sorted) };
    last.set(kind, result);
    return result;
  };
}

/** Output names the case already monitors, by class and by collection. */
export function monitoredOutputs(document: CaseDocument): ReadonlyMap<string, ReadonlySet<string>> {
  const targets = new Map<string, Set<string>>(), outputs = outputsFor(document, [], false);
  for (const collection of ['buses', 'devices'] as const) {
    const all = new Set<string>();
    targets.set(targetKey({ collection }), all);
    for (const row of document.rows(collection)) {
      const key = targetKey(targetOf(row));
      let names = targets.get(key);
      // Rows of the same class share their default outputs. Only an explicit mon can add to them.
      if (names && !row.value.monitorAll && !(Array.isArray(row.value.mon) && row.value.mon.length)) continue;
      if (!names) targets.set(key, names = new Set());
      for (const { name } of outputs(row).fields) {
        names.add(name);
        all.add(name);
      }
    }
  }
  return targets;
}

/** Generate the solver selection and channel metadata together. An explicit solver selection replaces all defaults. */
export function recordingOf(document: CaseDocument, wanted: readonly WantedOutput[], selection?: unknown, models = document.models): Recording {
  const explicit = selection === undefined ? undefined : selectionSchema.safeParse(selection);
  if (explicit && !explicit.success) throw new Error('Invalid monitored_variables.');
  const selected = explicit?.data;
  const outputs = outputsFor({ network: document.network, models }, wanted, !!selected);
  const empty: string[] = [];
  const channels: Channel[] = [], columns = new Set<string>();
  const groups = new Map<string, Map<string, { names: string[]; ids: string[] }>>();
  for (const collection of ['buses', 'devices'] as const) for (const row of document.rows(collection)) {
    const kind = String(row.value.class), bus = collection === 'buses';
    if (bus && !document.network.busClasses.has(kind)) throw new Error(`Unknown model: ${kind}.`);
    const scope = bus ? 'Bus' : kind, label = String(bus ? row.value.number : row.value.id);
    if (/[,\r\n]/.test(label) || label === '*') throw new Error(`GridKit cannot record ${label}.`);
    const byId = selected && Object.hasOwn(selected, scope) ? selected[scope] : undefined;
    const override = byId && Object.hasOwn(byId, label) ? byId[label] : byId?.['*'];
    const { names, fields, key } = outputs(row, selected && (override ?? empty));
    if (!selected) {
      let group = groups.get(scope);
      if (!group) groups.set(scope, group = new Map());
      let choice = group.get(key);
      if (!choice) group.set(key, choice = { names, ids: [] });
      choice.ids.push(label);
    }
    for (const { name, units, description } of fields) {
      const column = `${scope}_${label}_${name}`;
      if (columns.has(column)) throw new Error('GridKit cannot record two elements under one identifier.');
      columns.add(column);
      channels.push({ column, element: row.ref, output: name, unit: units, description, class: kind, label });
    }
  }
  const monitored_variables: Selection = selected ?? Object.create(null);
  for (const [scope, group] of groups) {
    const common = [...group.values()].reduce((a, b) => a.ids.length >= b.ids.length ? a : b).names;
    if (!common.length && group.size === 1) continue;
    const byId: Record<string, string[]> = Object.create(null);
    if (common.length) byId['*'] = common;
    for (const { names, ids } of group.values()) if (names !== common) for (const id of ids) byId[id] = names;
    monitored_variables[scope] = byId;
  }
  return { channels, monitored_variables };
}
