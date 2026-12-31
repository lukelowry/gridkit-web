import type { ElementTarget } from 'formats';
import { field, type Expr } from 'latkit';
import { frequencyOffset, recordedField } from 'solver';
import { referenceField, type Measure } from './measure.js';

/** A field of a run's recording, of the elements `target` names: `Vm` or `Vm~change`. */
export interface SampledField extends ElementTarget { readonly field: string }
/** An output recorded of every row of a case table, which each of its measures reads. */
export interface RecordedOutput { readonly table: string; readonly output: string }

/** The dataset a run is recorded into, and the one beside it that holds each output's value at the reference time. */
export const recordingName = 'simulation', referenceName = recordingName + ':reference';

/**
 * What a measure draws. A plot reads the recording's own rows; a network joins the same samples to the case by element. A
 * deviation is taken before any nominal frequency is added, so small changes keep the precision they were recorded in.
 */
export function measuredOutput({ output, basis }: Measure, { table, baseHz }: { table: string; baseHz: number }, surface: 'plot' | 'network'): Expr {
  const name = recordedField(output), offset = frequencyOffset(output, baseHz);
  const value = surface === 'plot' ? field(name) : field(name).from([recordingName, table]);
  if (basis === 'value') return offset ? value.add(offset) : value;
  const from = field(referenceField(name)).from([referenceName, table]);
  const change = value.sub(from);
  return basis === 'change' ? change : change.mul(100).div((offset ? from.add(offset) : from).abs());
}
