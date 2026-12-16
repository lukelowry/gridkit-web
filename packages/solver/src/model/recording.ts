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

export function recordableOutputs(document: CaseDocument, target: ElementTarget) {
  if (target.collection === 'buses') return document.network.busMonitors;
  return target.collection === 'devices' && target.class ? document.models.get(target.class)?.monitors ?? [] : [];
}

/** What a run records of a case: the outputs GridKit monitors of each element, and the column each is recorded in. */
export interface Recording {
  readonly channels: readonly Channel[];
  /** Each element's monitored outputs, by its identity: what GridKit reads as its `mon`. */
  readonly monitored: ReadonlyMap<string, readonly string[]>;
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

function recordedOutputs(document: CaseDocument, row: ElementRecord, wanted?: ReadonlyMap<string, string[]>) {
  const target = targetOf(row), bus = target.collection === 'buses';
  const key = (name: string) => bus ? name.toLowerCase() : name;
  // A view may select an output across many classes. Only a file's own requests survive a missing definition.
  const requested = new Map<string, string | null>();
  if (wanted) {
    for (const name of wanted.get(targetKey({ collection: target.collection })) ?? []) requested.set(key(name), null);
    for (const name of wanted.get(targetKey(target)) ?? []) requested.set(key(name), null);
  }
  if (bus) for (const name of [outputIds.voltage, outputIds.angle]) requested.set(key(name), name);
  if (Array.isArray(row.value.mon)) for (const name of row.value.mon)
    if (typeof name === 'string') requested.set(key(name), name);
  const all = row.value.monitorAll === true;
  const fields = recordableOutputs(document, target).filter(field => requested.delete(key(field.name)) || all);
  return { fields, undeclared: requested.values() };
}

/** Output names the case already monitors, by class and by collection. */
export function monitoredOutputs(document: CaseDocument): ReadonlyMap<string, ReadonlySet<string>> {
  const targets = new Map<string, Set<string>>();
  for (const collection of ['buses', 'devices'] as const) {
    const all = new Set<string>();
    targets.set(targetKey({ collection }), all);
    for (const row of document.rows(collection)) {
      const key = targetKey(targetOf(row));
      let names = targets.get(key);
      // Rows of the same class share their default outputs. Only an explicit mon can add to them.
      if (names && !row.value.monitorAll && !(Array.isArray(row.value.mon) && row.value.mon.length)) continue;
      if (!names) targets.set(key, names = new Set());
      for (const { name } of recordedOutputs(document, row).fields) {
        names.add(name);
        all.add(name);
      }
    }
  }
  return targets;
}

/** What GridKit records of `document` for views that read `wanted`. Refuses a case whose columns it could not tell apart. */
export function recordingOf(document: CaseDocument, wanted: readonly WantedOutput[]): Recording {
  const requests = indexOutputs(wanted);
  const channels: Channel[] = [], monitored = new Map<string, readonly string[]>();
  for (const collection of ['buses', 'devices'] as const) for (const row of document.rows(collection)) {
    const kind = String(row.value.class);
    if (collection === 'buses' && !document.network.busClasses.has(kind))
      throw new Error(`Unknown model: ${kind}.`);
    const label = String(collection === 'buses' ? row.value.number : row.value.id);
    if (/[,\r\n]/.test(label)) throw new Error(`GridKit cannot record ${label}: identifiers cannot contain commas or newlines.`);
    const { fields, undeclared } = recordedOutputs(document, row, requests);
    fields.sort((a, b) => a.name < b.name ? -1 : 1);
    const names = fields.map(field => field.name);
    for (const name of undeclared) if (name !== null) names.push(name);
    monitored.set(row.ref.id, names);
    // GridKit writes every bus class's columns under Bus.
    const scope = collection === 'buses' ? 'Bus' : String(row.value.class);
    for (const { name, units, description } of fields) channels.push({ column: `${scope}_${label}_${name}`, element: row.ref,
      output: name, unit: units, description, class: kind, label });
  }
  if (new Set(channels.map(channel => channel.column)).size !== channels.length) throw new Error('GridKit cannot record two elements under one identifier.');
  return { channels, monitored };
}
