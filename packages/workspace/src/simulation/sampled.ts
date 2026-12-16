import { sampledField, sampledName } from '../domain/signals.js';
import { field, type Expr, type ExprInput } from 'latkit';
import { record, targetKey, type CaseDocument, type ElementTarget, type FieldInfo } from '@gridkit/library';
import type { InspectedState } from '../case/protocol.js';
import type { MarkDefinition } from '../domain/views.js';
import { mapFieldReads, mapOptionExpressions, optionReads } from '../domain/expressions.js';
import { derivedInput, derivedOutput, derivedOutputs, frequencyOffset, recordedField } from './derived.js';
import { partitionFields } from '../rendering/partition.js';
import { recordableOutputs, type Partition, type WantedOutput } from '@gridkit/library/gridkit';
import { defaultBand, deviates, measureOf, referenceField, type Measure } from '../domain/measure.js';

/** A sampled field the network reads, of the elements `target` names: `Vm` or `Vm~change`. */
export interface SampledField extends ElementTarget { readonly field: string }
/** What the network records of every row of a case table: an output, which each of its measures reads. */
export interface RecordedOutput { readonly table: string; readonly output: string }
/**
 * The run's recording every view draws: each case table's rows, each output recorded of them as a field, and the groups a plot
 * draws as bands.
 */
export const runDataset = 'simulation';
/** The dataset that holds each recorded output's value at the reference, beside it by name (`Vm~from`), on its table's rows. */
export const referenceDataset = 'simulation:reference';
type FieldLookup = (target: ElementTarget) => readonly FieldInfo[];
const fieldLookups = new WeakMap<CaseDocument, FieldLookup>();

/**
 * A case's fields beside every output a run of it can record, the same before, during, and after one. A mapping can name any of
 * them at any time, and a run records what the mappings name (`wantedOutputs`); a basis belongs to the field that names it, not
 * to this list.
 */
export function monitorFields(document: CaseDocument): FieldLookup {
  const kept = fieldLookups.get(document);
  if (kept) return kept;
  const known = new Map<string, readonly FieldInfo[]>();
  const lookup: FieldLookup = target => {
    const key = targetKey(target);
    const cached = known.get(key);
    if (cached) return cached;
    const own = document.fields(target), total = own.find(field => field.id === 'uuid')?.presence.total ?? 0;
    const fields = [...own];
    const outputs = new Map<string, { label: string; unit: string; present: number }>();
    const classes = target.class === undefined ? document.targets.filter(item => item.collection === target.collection) : [target];
    for (const item of classes) {
      const count = document.fields(item).find(field => field.id === 'uuid')?.presence.total ?? 0;
      if (!count) continue;
      for (const { name, units, description } of recordableOutputs(document, item)) {
        const entry = outputs.get(name);
        if (entry) {
          entry.present += count;
          if (entry.unit !== units) entry.unit = '';
          if (entry.label !== description) entry.label = name;
        } else outputs.set(name, { label: description || name, unit: units, present: count });
      }
    }
    for (const [name, { label, unit, present }] of outputs)
      fields.push({ id: sampledField(name), label, kind: 'number', ...(unit && { unit }), presence: { present, total } });
    const angle = target.collection === 'buses' ? outputs.get(derivedInput) : undefined;
    if (angle) for (const { output, label, unit } of derivedOutputs)
      fields.push({ id: sampledField(output), label, kind: 'number', unit, presence: { present: angle.present, total } });
    known.set(key, fields);
    return fields;
  };
  fieldLookups.set(document, lookup);
  return lookup;
}

/** Fields a mark can read from the case, selected state, partition and a recording. */
export function networkFields(document: CaseDocument, state: InspectedState | null, partition: Partition | null): FieldLookup {
  const fields = monitorFields(document);
  if (!state && !partition) return fields;
  const combined = new Map<string, readonly FieldInfo[]>();
  return target => {
    const key = targetKey(target);
    let list = combined.get(key);
    if (!list) {
      const own = fields(target);
      const membership = partition ? partitionFields(partition, target, own.find(field => field.id === 'uuid')?.presence.total ?? 0) : [];
      combined.set(key, list = [...own, ...state?.fields.get(key) ?? [], ...membership]);
    }
    return list;
  };
}

export function mappingReads(mark: MarkDefinition) {
  const stateProperties = new Set<string>();
  const names = new Set<string>();
  for (const [key, value] of Object.entries(mark.options)) for (const id of optionReads(key, value).fields) {
    if (id.startsWith('state.')) stateProperties.add(key);
    const name = sampledName(id);
    if (name) names.add(name);
  }
  return { stateProperties, sampled: [...names].map(field => ({ ...mark.target, field })) };
}

/**
 * The outputs the network's mappings read, of the elements each reads them of: a run records them beside what it always does, so
 * a mapping of any output its elements' models have draws once a run has it.
 */
export function wantedOutputs(fields: readonly SampledField[]): WantedOutput[] {
  const wanted = new Map<string, WantedOutput>();
  const want = (output: WantedOutput) => wanted.set(JSON.stringify([output.collection, output.class ?? null, output.output]), output);
  for (const { field, ...target } of fields) {
    const output = measureOf(field).output;
    want({ ...target, output: derivedOutput(output) ? derivedInput : output });
  }
  return [...wanted.values()];
}

interface SampleTable {
  readonly table: string;
  readonly ends?: readonly [string, string] | null | undefined;
  readonly baseHz: number;
  readonly available: ReadonlySet<string>;
}

/** The plot reads its own rows. Network marks join the same samples to the case by ID.
 * Subtract deviations before adding any nominal frequency, preserving small changes in the recorded floats.
 */
export function measuredOutput({ output, basis }: Measure, { table, baseHz }: Pick<SampleTable, 'table' | 'baseHz'>, surface: 'plot' | 'network'): Expr {
  const name = recordedField(output), offset = frequencyOffset(output, baseHz);
  const value = surface === 'plot' ? field(name) : field(name).from([runDataset, table]);
  if (basis === 'value') return offset ? value.add(offset) : value;
  const from = field(referenceField(name)).from([referenceDataset, table]);
  const change = value.sub(from);
  return basis === 'change' ? change : change.mul(100).div((offset ? from.add(offset) : from).abs());
}

/** The deviation a mark's option reads, of an output `available` holds: its sampled field's name. */
function deviation(id: string, original: unknown, available: ReadonlySet<string>): string | null {
  const name = sampledName(id);
  if (!name || record(original)?.of != null) return null;
  const measure = measureOf(name);
  return deviates(measure) && available.has(recordedField(measure.output)) ? name : null;
}

/**
 * Whether each of `table`'s rows has changed, as `options` read it: whether any deviation they read has gone `share` of its band
 * from none, the domain its mapping spans, else its default band. `null` where they read none, or `share` is 0.
 */
export function changed(options: Readonly<Record<string, unknown>>, samples: SampleTable, share: number): Expr | null {
  const past = new Map<string, Expr>();
  if (share > 0) for (const [property, value] of Object.entries(options)) mapOptionExpressions(value, property, expr => {
    const domain = record(expr)?.domain;
    mapFieldReads(expr, (id, original) => {
      const name = deviation(id, original, samples.available);
      if (!name) return original;
      const band = Array.isArray(domain) ? Math.max(...domain.map(end => Math.abs(Number(end)))) : defaultBand(measureOf(name));
      past.set(`${name} ${band}`, measuredOutput(measureOf(name), samples, 'network').abs().ge(share * band));
      return original;
    });
    return expr;
  });
  const [first, ...rest] = past.values();
  return first ? rest.reduce((any, next) => any.or(next), first).fallback(false) : null;
}

/**
 * A sampled option of `table`'s rows, or `fallback` until its output is installed (`available`) and wherever its samples are
 * missing.
 */
export function networkOption(value: unknown, samples: SampleTable, fallback: ExprInput, property?: string, inherited?: unknown): unknown {
  return mapOptionExpressions(value, property ?? '', (expr, slot, nested, baseSlot) => {
    let sampled = false, missing = false, readsState = false;
    const mapped = mapFieldReads(expr, (id, original) => {
      if (id.startsWith('partition.')) {
        const bus = field(id).from(['partition', 'Bus']);
        // A branch belongs to the visible subnetwork when both of its buses do.
        return samples.ends ? bus.of(samples.ends[0]).and(bus.of(samples.ends[1])).toJSON() : bus.toJSON();
      }
      if (id.startsWith('state.') && record(original)?.of == null) {
        readsState = true;
        return field(id).from(['state', samples.table]).toJSON();
      }
      const name = sampledName(id);
      if (!name || record(original)?.of != null) return original;
      sampled = true;
      if (!samples.available.has(recordedField(measureOf(name).output))) missing = true;
      if (missing) return original;
      const read = measuredOutput(measureOf(name), samples, 'network');
      const sample = record(original)?.step === true ? read.step() : read;
      return sample.toJSON();
    });
    if (!sampled && !readsState) return mapped;
    // An inherited length in drawing units is bounded in pixels. Expressions here return pixel sizes.
    const length = record(baseSlot);
    const inheritedValue = length && 'units' in length ? length.atMost : baseSlot;
    // An expression has no text of its own: a label without its value reads none.
    const base = readsState && inheritedValue !== undefined ? inheritedValue : !nested ? fallback : slot === 'visible' ? false : slot === 'text' || slot === 'color' ? null : 0;
    return missing ? base : { fallback: [mapped, base] };
  }, inherited);
}
