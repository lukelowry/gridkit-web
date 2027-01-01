import { derivedOutput, recordedField, type Basis } from 'solver';
import { outputIds } from 'formats';
import { sampledName } from './signals.js';

/** What a measure shows of an output: as recorded, its difference from the run's reference, or that difference in percent of it. */
export interface Measure { readonly output: string; readonly basis: Basis }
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
  return measureOf(sampledName(id) ?? id.replace(/^state\./, ''));
}
/** Whether `basis` reads from the run's reference, as a change does. */
export const referenced = (basis: Basis) => basis !== 'value';
const isAngle = (unit: string | undefined) => unit === 'rad' || unit === 'deg';
/** Angles and deviations from a zero reference have no percentage scale. */
export function percentable(output: string, unit: string | undefined) {
  return !isAngle(unit) && output !== outputIds.speedDeviation && derivedOutput(output)?.band === undefined;
}
/** What each basis is called, and why an output, by its unit, has none of it. */
export const bases: Readonly<Record<Basis, { label: string; unavailable: (output: string, unit: string | undefined) => string }>> = {
  value: { label: 'Value', unavailable: () => '' },
  change: { label: 'Change', unavailable: () => '' },
  percent: { label: 'Percent change', unavailable: (output, unit) => percentable(output, unit) ? ''
    : isAngle(unit) ? 'Percent change is unavailable for angles.' : 'Percent change is unavailable for deviations.' },
};
export const measureUnit = (unit: string | undefined, basis: Basis) => basis === 'percent' ? '%' : unit ?? '';
/** Whether `measure` rests at zero, so it reads either way from none: a change, or an output that rests there itself. */
export function deviates({ output, basis }: Measure) {
  return basis !== 'value' || derivedOutput(output)?.band !== undefined;
}

/** Noise thresholds for change indicators. A plot spans at least a tenth of one. */
const bands: Readonly<Record<string, Partial<Record<Basis, number>>>> = {
  [outputIds.voltage]: { change: 0.1, percent: 10 },
  [outputIds.angle]: { change: 0.5 },
};
export const defaultBand = ({ output, basis }: Measure) =>
  bands[output]?.[basis] ?? (basis === 'percent' ? 5 : derivedOutput(output)?.band ?? 1);
/** Suppress solver noise on steady traces, which also keeps an axis to numbers its labels have room for. */
export function leastSpan({ output, basis }: Measure): number {
  const change = bands[output]?.change ?? derivedOutput(recordedField(output))?.band ?? 0.02;
  return (basis === 'percent' ? bands[output]?.percent ?? 5 : change) / 10;
}

/**
 * Which way `output` runs along a branch, from its from bus to its to bus: −1 for one into the from bus (`p1`), which is positive
 * while power flows from the to bus.
 */
export const flowSign = (output: string) => /^(p|q|ir|ii)1$/.test(output) ? -1 : 1;
