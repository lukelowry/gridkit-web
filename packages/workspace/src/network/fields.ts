import { outputIds, record, targetKey, type CaseDocument, type ElementTarget, type FieldInfo, type Partition, type WantedOutput } from 'formats';
import { sampledName } from '../domain/signals.js';
import { field, type Expr, type ExprInput } from 'latkit';
import type { InspectedState } from '../case/protocol.js';
import type { MarkDefinition } from './marks.js';
import { drawEncoding } from './encoding.js';
import { extentOf, type Curve } from './curve.js';
import { mapFieldReads, mapOptionExpressions, optionReads } from './expressions.js';
import { derivedOutput, recordedField } from 'solver';
import { partitionFields } from './partition.js';
import { defaultBand, deviates, measureOf } from '../domain/measure.js';
import { monitorFields, measuredOutput, type SampledField } from '../simulation/sampled.js';

/** Fields a mark can read from the case, selected state, partition and a recording. */
export function networkFields(document: CaseDocument, state: InspectedState | null, partition: Partition | null): (target: ElementTarget) => readonly FieldInfo[] {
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
    want({ ...target, output: derivedOutput(output) ? outputIds.angle : output });
  }
  return [...wanted.values()];
}

interface SampleTable {
  readonly table: string;
  readonly ends?: readonly [string, string] | null | undefined;
  readonly baseHz: number;
  readonly available: ReadonlySet<string>;
}

function readSample(name: string, samples: SampleTable) {
  const measure = measureOf(name);
  if (!samples.available.has(recordedField(measure.output))) return;
  return measuredOutput(measure, samples, 'network');
}

/** The deviation a mark's option reads, of an output `available` holds: its sampled field's name. */
function deviation(id: string, original: unknown, available: SampleTable['available']): string | null {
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
    const curve = record(expr)?.curve as Curve | undefined;
    const domain = curve?.domain === 'fixed' ? extentOf(curve) : record(expr)?.domain;
    mapFieldReads(expr, (id, original) => {
      const name = deviation(id, original, samples.available);
      if (!name) return original;
      const band = Array.isArray(domain) ? Math.max(...domain.map(end => Math.abs(Number(end)))) : defaultBand(measureOf(name));
      past.set(`${name} ${band}`, readSample(name, samples)!.abs().ge(share * band));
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
      const read = readSample(name, samples);
      if (!read) { missing = true; return original; }
      const sample = record(original)?.step === true ? read.step() : read;
      return sample.toJSON();
    });
    if (!sampled && !readsState) return drawEncoding(mapped);
    // An inherited length in drawing units is bounded in pixels. Expressions here return pixel sizes.
    const length = record(baseSlot);
    const inheritedValue = length && 'units' in length ? length.atMost : baseSlot;
    // An expression has no text of its own: a label without its value reads none.
    const base = readsState && inheritedValue !== undefined ? inheritedValue : !nested ? fallback : slot === 'visible' ? false : slot === 'text' || slot === 'color' ? null : 0;
    return missing ? base : { fallback: [drawEncoding(mapped), base] };
  }, inherited);
}
