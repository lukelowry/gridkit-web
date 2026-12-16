import { outputIds } from 'solver';
import { sampledName, originOf } from './signals.js';
import { derivedOutput, recordedField } from './derived.js';

/** What a measure shows of an output: as recorded, its difference from the run's reference, or that difference in percent of it. */
export type Basis = 'value' | 'change' | 'percent';
export interface Measure { readonly output: string; readonly basis: Basis }
/**
 * `(value - offset) * scale`, with `scale` above 0: a summary's minimum and maximum keep their order. A group's band applies it
 * to each of its series in full precision, before latkit's Float32, and then takes their least, greatest and mean. A series on
 * the plot and an output on the network read the same measure as a latkit expression of what the run records and its value at
 * the reference (`measured`), in Float32: finer than a trace, a color or a height shows of the per-unit and radian outputs
 * the solver records.
 */
export interface Affine { readonly offset: number; readonly scale: number }

/** A measure's sampled field: `Vm`, `Vm~change`, or `Vm~percent`. Output ids never hold a `~`. */
export const fieldOf = ({ output, basis }: Measure) => basis === 'value' ? output : `${output}~${basis}`;
/** The field beside an output that holds each element's value at the reference its deviations are measured from: `Vm~from`. */
export const referenceField = (output: string) => `${output}~from`;
export function measureOf(field: string): Measure {
  const [output, basis = 'value'] = field.split('~');
  return { output: output!, basis: basis as Basis };
}
/** The recorded output and measure `id` reads, whether a state holds it or a run records it: `Vm` of `state.Vm` and `mon.Vm~change`. */
export function outputMeasure(id: string): Measure {
  const measure = measureOf(sampledName(id) ?? id.replace(/^state\./, ''));
  const source = originOf(measure.output);
  return source?.kind === 'solver' ? { ...measure, output: source.output } : measure;
}
/** Whether `basis` reads from the run's reference, as a change does. */
export const referenced = (basis: Basis) => basis !== 'value';
/** A zero reference has no percent. */
export function affine(basis: Basis, reference: number): Affine {
  if (basis === 'change') return { offset: reference, scale: 1 };
  if (basis === 'percent') return reference ? { offset: reference, scale: 100 / Math.abs(reference) } : { offset: NaN, scale: 1 };
  return { offset: 0, scale: 1 };
}
/** Angles and deviations from a zero reference have no percentage scale. */
export function percentable(output: string, unit: string | undefined) {
  const source = originOf(output), name = source?.output ?? output;
  return source?.kind !== 'error' && unit !== 'rad' && name !== outputIds.speedDeviation && derivedOutput(name)?.band === undefined;
}
/** What each basis is called, and why an output, by its unit, has none of it. */
export const bases: Readonly<Record<Basis, { label: string; unavailable: (output: string, unit: string | undefined) => string }>> = {
  value: { label: 'Value', unavailable: () => '' },
  change: { label: 'Change', unavailable: () => '' },
  percent: { label: 'Percent change', unavailable: (output, unit) => percentable(output, unit) ? ''
    : unit === 'rad' ? 'Percent change is unavailable for angles.' : 'Percent change is unavailable for deviations.' },
};
export const measureUnit = (unit: string | undefined, basis: Basis) => basis === 'percent' ? '%' : unit ?? '';
/** Whether `measure` rests at zero, so it reads either way from none: a change, or an output that rests there itself. */
export function deviates({ output, basis }: Measure) {
  const source = originOf(output);
  if (basis !== 'value') return true;
  if (source?.kind === 'error') return source.measure === 'signed' || source.measure === 'margin';
  return derivedOutput(source?.output ?? output)?.band !== undefined;
}

/** Noise thresholds for change indicators and the minimum plot span. */
const bands: Readonly<Record<string, Partial<Record<Basis, number>>>> = {
  [outputIds.voltage]: { change: 0.1, percent: 10 },
  [outputIds.angle]: { change: 0.5 },
};
export const defaultBand = ({ output, basis }: Measure) =>
  bands[output]?.[basis] ?? (basis === 'percent' ? 5 : derivedOutput(output)?.band ?? 1);
/** Suppress solver noise on steady traces. Unknown quantities fit their data. */
export function leastSpan({ output, basis }: Measure): number | null {
  const derived = derivedOutput(recordedField(output));
  const band = bands[output]?.[basis === 'value' ? 'change' : basis] ?? (basis === 'percent' ? undefined : derived?.band);
  return band === undefined ? null : band / 10;
}

/**
 * Which way `output` runs along a branch, from its from bus to its to bus: −1 for one into the from bus (`p1`), which is positive
 * while power flows from the to bus.
 */
export const flowSign = (output: string) => /^(p|q|ir|ii)1$/.test(output) ? -1 : 1;
