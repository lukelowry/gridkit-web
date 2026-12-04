import { field, type Expr, type ExprInput } from 'latkit';
import { record, stateFields, targetKey, type State, type CaseDocument, type ElementTarget, type FieldInfo } from '@gridkit/library';
import { scaleInput, type MarkDefinition } from '../domain/views.js';
import { mapFieldReads, mapOptionExpressions, optionReads } from '../domain/expressions.js';
import { derivedOutput, derivedOutputs } from './derived.js';
import { recordableOutputs, type WantedOutput } from '@gridkit/library/gridkit';
import { defaultBand, deviates, signalDomain, measureOf, referenceField, type Measure } from '../domain/measure.js';

/** A sampled field the network reads, of the elements `target` names: `Vm` or `Vm~change`. */
export interface SampledField extends ElementTarget { readonly field: string }
/**
 * What the network records of every row of a case table: an output, which each of its measures but a rate reads, or its rate
 * (`p1~rate`), a recording of its own.
 */
export interface RecordedOutput { readonly table: string; readonly output: string }
/** What the network records for `measure`: its output, or its rate. */
export const recordedOf = ({ output, basis }: Measure) => basis === 'rate' ? `${output}~rate` : output;
/** The dataset that records `output` of `table`'s rows, by time. */
export const outputDataset = ({ table, output }: RecordedOutput) => `simulation:${table}:${output}`;
/** The dataset that holds each recorded output's value at the reference, beside it by name (`Vm~from`), on its table's rows. */
export const referenceDataset = 'simulation:reference';
/** The sampled field `id` names, without its `sim.`, or `null` for any other field. */
export const sampledName = (id: string) => id.startsWith('sim.') ? id.slice('sim.'.length) : null;

type FieldLookup = (target: ElementTarget) => readonly FieldInfo[];
const fieldLookups = new WeakMap<CaseDocument, FieldLookup>();

/**
 * A case's fields beside every output a run of it can record, the same before, during, and after one. A mapping can name any of
 * them at any time, and a run records what the mappings name (`wantedOutputs`); a basis belongs to the field that names it, not
 * to this list.
 */
export function simulationFields(document: CaseDocument): FieldLookup {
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
      fields.push({ id: 'sim.' + name, label, kind: 'number', ...(unit && { unit }), presence: { present, total } });
    for (const derived of derivedOutputs) if (derived.collection === target.collection) {
      const groups = classes.filter(item => derived.collection === 'buses' || item.class === 'Branch');
      let present = 0;
      for (const item of groups) {
        const monitors = recordableOutputs(document, item);
        if (derived.inputs.every(input => 'port' in input || monitors.some(field => field.name === input.output)))
          present += document.fields(item).find(field => field.id === 'uuid')?.presence.total ?? 0;
      }
      if (present) fields.push({ id: 'sim.' + derived.output, label: derived.label, kind: 'number', unit: derived.unit,
        presence: { present, total } });
    }
    known.set(key, fields);
    return fields;
  };
  fieldLookups.set(document, lookup);
  return lookup;
}

/** Fields a mark can read from the case, selected state and a recording. */
export function networkFields(document: CaseDocument, state: State | null): FieldLookup {
  const fields = simulationFields(document);
  if (!state) return fields;
  const combined = new Map<string, readonly FieldInfo[]>();
  return target => {
    const key = targetKey(target);
    let list = combined.get(key);
    if (!list) combined.set(key, list = [...fields(target), ...stateFields(document, state, target)]);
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
    const output = measureOf(field).output, derived = derivedOutput(output);
    if (!derived) { want({ ...target, output }); continue; }
    for (const input of derived.inputs) want(input.port ? { collection: 'buses', output: input.output } : { ...target, output: input.output });
  }
  return [...wanted.values()];
}

/**
 * What sampled field `name` reads of `table`'s rows: an output or its rate as recorded, or its deviation from its value at the
 * reference, as `affine` reads it for the plot. A zero reference has no percent: dividing by 0 is missing.
 */
export function sampledExpression(name: string, table: string): Expr {
  const measure = measureOf(name), { output, basis } = measure, recorded = recordedOf(measure);
  const value = field(recorded).from([outputDataset({ table, output: recorded }), table]);
  if (basis === 'value' || basis === 'rate') return value;
  const from = field(referenceField(output)).from([referenceDataset, table]), change = value.sub(from);
  return basis === 'change' ? change : change.mul(100).div(from.abs());
}

/** The deviation a mark's option reads, of an output `available` holds: its sampled field's name. */
function deviation(id: string, original: unknown, available: ReadonlySet<string>): string | null {
  const name = sampledName(id);
  if (!name || record(original)?.of != null) return null;
  const measure = measureOf(name);
  return deviates(measure) && available.has(recordedOf(measure)) ? name : null;
}

/**
 * Whether each of `table`'s rows has changed, as `options` read it: whether any deviation they read has gone `share` of its band
 * from none, the domain its mapping spans, else its default band. `null` where they read none, or `share` is 0.
 */
export function changed(options: Readonly<Record<string, unknown>>, available: ReadonlySet<string>, table: string, share: number): Expr | null {
  const past = new Map<string, Expr>();
  if (share > 0) for (const [property, value] of Object.entries(options)) mapOptionExpressions(value, property, expr => {
    const domain = record(expr)?.domain;
    mapFieldReads(expr, (id, original) => {
      const name = deviation(id, original, available);
      if (!name) return original;
      const band = Array.isArray(domain) ? Math.max(...domain.map(end => Math.abs(Number(end)))) : defaultBand(measureOf(name));
      past.set(`${name} ${band}`, sampledExpression(name, table).abs().ge(share * band));
      return original;
    });
    return expr;
  });
  const [first, ...rest] = past.values();
  return first ? rest.reduce((any, next) => any.or(next), first).fallback(false) : null;
}

/**
 * A sampled option of `table`'s rows, or `fallback` until its output is installed (`available`) and wherever its samples are
 * missing. A scale or color map of one field uses its physical range, deviation band or recording-wide range.
 */
export function networkOption(value: unknown, available: ReadonlySet<string>, table: string, fallback: ExprInput, property?: string, inherited?: unknown): unknown {
  return mapOptionExpressions(value, property ?? '', (expr, slot, nested, baseSlot) => {
    let sampled = false, missing = false, readsState = false;
    const mapped = mapFieldReads(expr, (id, original) => {
      if (id.startsWith('state.') && record(original)?.of == null) {
        readsState = true;
        return field(id).from(['state', table]).toJSON();
      }
      const name = sampledName(id);
      if (!name || record(original)?.of != null) return original;
      sampled = true;
      if (!available.has(recordedOf(measureOf(name)))) missing = true;
      if (missing) return original;
      const read = sampledExpression(name, table);
      const sample = record(original)?.step === true ? read.step() : read;
      return sample.toJSON();
    });
    if (!sampled && !readsState) return expr;
    // An inherited length in drawing units is bounded in pixels. Expressions here return pixel sizes.
    const length = record(baseSlot);
    const inheritedValue = length && 'units' in length ? length.atMost : baseSlot;
    const base = readsState && inheritedValue !== undefined ? inheritedValue : !nested ? fallback : slot === 'visible' ? false : slot === 'text' ? '' : slot === 'color' ? null : 0;
    if (missing) return base;
    const node = record(expr);
    if (node && ('scale' in node || 'colormap' in node) && node.domain === undefined && record(node.colormap)?.kind !== 'categorical') {
      const input = scaleInput(node.value);
      const domain = input && signalDomain(slot, input.field, input.magnitude);
      if (domain) return { fallback: [{ ...record(mapped), domain }, base] };
    }
    return { fallback: [mapped, base] };
  }, inherited);
}
