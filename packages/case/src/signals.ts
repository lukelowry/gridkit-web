import { outputIds, recordableOutputs, targetKey, type CaseDocument, type ElementTarget, type FieldInfo } from 'formats';
import { derivedOutput, derivedOutputs } from 'solver';

const sources = { params: 'Parameters', state: 'State', partition: 'Partition', mon: 'Monitor', derived: 'Derived' } as const;
const order = ['Case', ...Object.values(sources)] as const;
/** A signal's own name: `Vm` of `mon.Vm`. */
export const signalName = (id: string) => id.slice(id.indexOf('.') + 1);
export function signalLabel(id: string, unit?: string, compact = false) {
  if (id === 'partition.name') return 'Partition';
  const name = signalName(id), derived = derivedOutput(name);
  return derived ? `${compact ? derived.symbol : derived.label} (${unit ?? derived.unit})` : name;
}
/** Where a signal comes from: the case itself, its parameters, a state, a partition, or a run. */
export function signalSource(id: string) {
  const dot = id.indexOf('.');
  if (dot < 0) return 'Case';
  const prefix = id.slice(0, dot);
  return Object.hasOwn(sources, prefix) ? sources[prefix as keyof typeof sources] : 'Case';
}
/** The signal that reads `output` of a run. */
export const sampledField = (output: string) => (derivedOutput(output) ? 'derived.' : 'mon.') + output;
/** The monitor that records `output`: both frequencies are derived of a bus's angle. */
export const monitorOf = (output: string) => derivedOutput(output) ? outputIds.angle : output;
/** The output, and any measure of it, that a signal reads of a run; null for one that reads the case. */
export function sampledName(id: string) {
  const source = signalSource(id);
  return source === 'Monitor' || source === 'Derived' ? signalName(id) : null;
}
/** Derived signals become selectable only once a run has produced them for the target. */
export function signalAvailable(id: string, outputs: ReadonlySet<string> | undefined) {
  return signalSource(id) !== 'Derived' || !!outputs?.has(signalName(id));
}

/** `items` under the source of the signal each names, in the order sources are listed. */
export function grouped<T, Choice>(items: Iterable<T>, signalOf: (item: T) => string, choice: (item: T, source: string) => Choice) {
  const groups = new Map<string, Choice[]>();
  for (const item of items) {
    const source = signalSource(signalOf(item));
    let group = groups.get(source);
    if (!group) groups.set(source, group = []);
    group.push(choice(item, source));
  }
  return order.flatMap(label => {
    const items = groups.get(label);
    return items ? [{ label, items }] : [];
  });
}

type SignalLookup = (target: ElementTarget) => readonly FieldInfo[];
const lookups = new WeakMap<CaseDocument, SignalLookup>();
/**
 * The signals of a case: its fields, and every output a run of it can record, the same before, during and after one. A mapping can
 * name any of them at any time, and a run records what the mappings name.
 */
export function signalsOf(document: CaseDocument): SignalLookup {
  const kept = lookups.get(document);
  if (kept) return kept;
  const known = new Map<string, readonly FieldInfo[]>();
  const lookup: SignalLookup = target => {
    const key = targetKey(target);
    const cached = known.get(key);
    if (cached) return cached;
    const own = document.fields(target), total = own.find(field => field.id === 'uuid')?.presence.total ?? 0;
    const outputs = new Map<string, { label: string; unit: string; present: number }>();
    for (const item of target.class === undefined ? document.targets.filter(item => item.collection === target.collection) : [target]) {
      const count = document.count(item);
      if (!count) continue;
      for (const { name, units, description } of recordableOutputs(item, document.models)) {
        const entry = outputs.get(name);
        if (entry) {
          entry.present += count;
          if (entry.unit !== units) entry.unit = '';
          if (entry.label !== description) entry.label = name;
        } else outputs.set(name, { label: description || name, unit: units, present: count });
      }
    }
    const angle = target.collection === 'buses' ? outputs.get(outputIds.angle) : undefined;
    const fields: readonly FieldInfo[] = [...own,
      ...Array.from(outputs, ([name, { label, unit, present }]): FieldInfo =>
        ({ id: sampledField(name), label, kind: 'number', ...(unit && { unit }), presence: { present, total } })),
      ...angle ? derivedOutputs.map(({ output, label, unit }): FieldInfo =>
        ({ id: sampledField(output), label, kind: 'number', unit, presence: { present: angle.present, total } })) : []];
    known.set(key, fields);
    return fields;
  };
  lookups.set(document, lookup);
  return lookup;
}
