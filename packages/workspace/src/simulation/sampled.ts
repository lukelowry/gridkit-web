import { sampledField } from '../domain/signals.js';
import { field, type Expr } from 'latkit';
import { targetKey, type CaseDocument, type ElementTarget, type FieldInfo } from '@gridkit/library';
import { derivedInput, derivedOutputs, frequencyOffset, recordedField } from '../domain/derived.js';
import { recordableOutputs } from '@gridkit/library/gridkit';
import { referenceField, type Measure } from '../domain/measure.js';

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

/** The plot reads its own rows. Network marks join the same samples to the case by ID.
 * Subtract deviations before adding any nominal frequency, preserving small changes in the recorded floats.
 */
export function measuredOutput({ output, basis }: Measure, { table, baseHz }: { table: string; baseHz: number }, surface: 'plot' | 'network'): Expr {
  const name = recordedField(output), offset = frequencyOffset(output, baseHz);
  const value = surface === 'plot' ? field(name) : field(name).from([runDataset, table]);
  if (basis === 'value') return offset ? value.add(offset) : value;
  const from = field(referenceField(name)).from([referenceDataset, table]);
  const change = value.sub(from);
  return basis === 'change' ? change : change.mul(100).div((offset ? from.add(offset) : from).abs());
}
