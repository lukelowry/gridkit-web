import { untrack } from 'svelte';
import { field, type Expr, type ExprInput } from 'latkit';
import { record, stateFields, targetKey, type State, type CaseDocument, type ElementTarget, type FieldInfo } from '@gridkit/library';
import { defaultMarks, type MarkDefinition } from '../domain/views.js';
import { mapFieldReads, mapOptionExpressions, optionReads } from '../domain/expressions.js';
import { resolveMappings, type NetworkLayers } from '../mappings/resolve.js';
import { derivedOutput, derivedOutputs } from './derived.js';
import { outputLabel } from './channels.js';
import { recordableOutputs, type WantedOutput } from '@gridkit/library/gridkit';
import { defaultBand, deviates, measureOf, referenceField, type Measure } from '../domain/measure.js';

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
 * them at any time, and a run records what the mappings name (`mappedOutputs`); a basis belongs to the field that names it, not
 * to this list.
 */
export function simulationFields(document: CaseDocument): FieldLookup {
  const kept = fieldLookups.get(document);
  if (kept) return kept;
  const known = new Map<string, readonly FieldInfo[]>();
  const scanned = new Set<string>();
  const recorded = new Map<string, Map<string, { unit?: string | undefined; present: number }>>();
  const lookup: FieldLookup = target => {
    const key = targetKey(target);
    let fields = known.get(key);
    if (fields) return fields;
    const own = document.fields(target), total = own.reduce((n, field) => Math.max(n, field.presence.total), 0);
    // Build collection and class counts together, once for this immutable document.
    if (target.collection !== 'signals' && !scanned.has(target.collection)) untrack(() => {
      scanned.add(target.collection);
      for (const row of document.rows(target.collection)) {
        const keys = [targetKey({ collection: target.collection }), targetKey({ collection: target.collection, class: String(row.value.class) })];
        for (const { id, unit } of recordableOutputs(row)) {
          for (const group of keys) {
            let outputs = recorded.get(group);
            if (!outputs) recorded.set(group, outputs = new Map());
            const output = outputs.get(id) ?? { unit, present: 0 };
            output.present++; outputs.set(id, output);
          }
        }
      }
    });
    const outputs = recorded.get(key) ?? new Map<string, { unit?: string | undefined; present: number }>();
    fields = [...own, ...[...outputs].map(([output, { unit, present }]) => ({ id: `sim.${output}`, label: outputLabel(output), kind: 'number' as const,
      ...unit && { unit }, presence: { present, total } }))];
    // A derived output, of the elements with its own inputs: a bus at a port records its voltage, as every bus does.
    for (const derived of derivedOutputs) if (derived.collection === target.collection) {
      const own = derived.inputs.flatMap(input => 'port' in input ? [] : [outputs.get(input.output)?.present ?? 0]);
      const present = Math.min(...own);
      if (present) fields = [...fields, { id: 'sim.' + derived.output, label: derived.label, kind: 'number' as const, unit: derived.unit,
        presence: { present, total } }];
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
  return state ? target => [...fields(target), ...stateFields(document, state, target)] : fields;
}

export function sampledFields(mark: MarkDefinition): SampledField[] {
  const names = new Set<string>();
  for (const [key, value] of Object.entries(mark.options)) for (const id of optionReads(key, value).fields) {
    const name = sampledName(id);
    if (name) names.add(name);
  }
  return [...names].map(field => ({ ...mark.target, field }));
}

/**
 * The outputs the network's mappings read, of the elements each reads them of: a run records them beside what it always does, so
 * a mapping of any output its elements' models have draws once a run has it.
 */
export function mappedOutputs(document: CaseDocument, layers: NetworkLayers, state: State | null = null): WantedOutput[] {
  const { marks } = resolveMappings(defaultMarks(document.targets), layers, networkFields(document, state), true);
  const wanted = new Map<string, WantedOutput>();
  const want = (output: WantedOutput) => wanted.set(JSON.stringify([output.collection, output.class ?? null, output.output]), output);
  for (const mark of marks) for (const { field, ...target } of sampledFields(mark)) {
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

/** `value` of `property` as it reads a row whose every deviation is none. */
export const atRest = (value: unknown, property: string, available: ReadonlySet<string>) => mapOptionExpressions(value, property,
  expr => mapFieldReads(expr, (id, original) => deviation(id, original, available) ? 0 : original));

/**
 * A sampled option of `table`'s rows, or `fallback` until its output is installed (`available`) and wherever its samples are
 * missing, so a missing radius never hides a good color or elevation. A sampled scale or colormap without a domain holds still
 * as time moves: a deviation across its symmetric band, so no change stays the middle of the map, anything else over every
 * recorded value.
 */
export function networkOption(value: unknown, available: ReadonlySet<string>, table: string, fallback: ExprInput, property?: string, inherited?: unknown): unknown {
  return mapOptionExpressions(value, property ?? '', (expr, slot, nested, baseSlot) => {
    let first: string | undefined, missing = false, readsState = false;
    let mapped = mapFieldReads(expr, (id, original) => {
      if (id.startsWith('state.') && record(original)?.of == null) {
        readsState = true;
        return field(id).from(['state', table]).toJSON();
      }
      const name = sampledName(id);
      if (!name || record(original)?.of != null) return original;
      first ??= name;
      if (!available.has(recordedOf(measureOf(name)))) missing = true;
      if (missing) return original;
      const read = sampledExpression(name, table);
      return (record(original)?.step === true ? read.step() : read).toJSON();
    });
    if (!first && !readsState) return expr;
    // An inherited length in drawing units is bounded in pixels. Expressions here return pixel sizes.
    const length = record(baseSlot);
    const inheritedValue = length && 'units' in length ? length.atMost : baseSlot;
    const base = readsState && inheritedValue !== undefined ? inheritedValue : !nested ? fallback : slot === 'visible' ? false : slot === 'text' ? '' : slot === 'color' ? null : 0;
    if (missing) return base;
    const node = record(mapped);
    if (first && node && ('scale' in node || 'colormap' in node) && record(node.colormap)?.kind !== 'categorical' && node.domain === undefined) {
      // A deviation spans its band either way from none, or out from none as far as it goes either way.
      const measure = measureOf(first), band = deviates(measure) ? defaultBand(measure) : null;
      mapped = { ...node, domain: band ? [record(node.value)?.abs ? 0 : -band, band] : 'all' };
    }
    return { fallback: [mapped, base] };
  }, inherited);
}
