// Only types and data: the results worker reads this, and carries neither zod nor the manifest.
import type { ColormapName } from 'latkit';
import { derivedOutput } from '../simulation/derived.js';

/**
 * What a measure shows of an output: as recorded, its difference from the run's reference, that difference in percent of it, or
 * how fast it moves, per second across each recorded step.
 */
export type Basis = 'value' | 'change' | 'percent' | 'rate';
export interface Measure { readonly output: string; readonly basis: Basis }
/**
 * `(value - offset) * scale`, with `scale` above 0: a summary's minimum and maximum keep their order. The plot's recording
 * applies it in full precision, before latkit's Float32, so a small change on a large value keeps its detail. The network reads
 * the same measure as a latkit expression of each output's recording and its value at the reference (`sampledExpression`), in
 * Float32: finer than a color or height shows of the per-unit and radian outputs GridKit records.
 */
export interface Affine { readonly offset: number; readonly scale: number }

/** A measure's sampled field: `Vm`, `Vm~change`, `Vm~percent`, or `Vm~rate`. GridKit's output ids never hold a `~`. */
export const fieldOf = ({ output, basis }: Measure) => basis === 'value' ? output : `${output}~${basis}`;
/** The field beside an output that holds each element's value at the reference its deviations are measured from: `Vm~from`. */
export const referenceField = (output: string) => `${output}~from`;
export function measureOf(field: string): Measure {
  const [output, basis = 'value'] = field.split('~');
  return { output: output!, basis: basis as Basis };
}
/** The GridKit output and measure `id` reads, whether a state holds it or a run records it: `Vm` of `state.Vm` and `sim.Vm~change`. */
export const outputMeasure = (id: string) => measureOf(id.replace(/^(state|sim)\./, ''));
/** Whether `basis` reads from the run's reference: a change does, and a rate is a column of its own. */
export const referenced = (basis: Basis) => basis === 'change' || basis === 'percent';
/** A zero reference has no percent. */
export function affine(basis: Basis, reference: number): Affine {
  if (basis === 'change') return { offset: reference, scale: 1 };
  if (basis === 'percent') return reference ? { offset: reference, scale: 100 / Math.abs(reference) } : { offset: NaN, scale: 1 };
  return { offset: 0, scale: 1 };
}
/** An angle has no base to be a percent of. */
export const percentable = (unit: string | undefined) => unit !== 'rad';
/** An angle's rate is a frequency, which buses derive; a derived output has none. */
export const rateable = (output: string, unit: string | undefined) => unit !== 'rad' && !derivedOutput(output);
export function measureUnit(unit: string | undefined, basis: Basis) {
  if (basis === 'percent') return '%';
  return basis === 'rate' ? `${unit ?? ''}/s` : unit ?? '';
}
/** Whether `measure` rests at zero, so it reads either way from none: a change or a rate, or an output that rests there itself. */
export const deviates = ({ output, basis }: Measure) => basis !== 'value' || derivedOutput(output)?.band !== undefined;

/**
 * How an output reads on the network: as recorded through `map` over `domain`, standing as high as it lies in `height`, and as a
 * deviation across a symmetric `band`, so no change is always the middle of a diverging map. A `map` of `diverging` is the
 * network's diverging palette: a voltage reads either way from 1 p.u. as a deviation does from none.
 */
export const readings: Readonly<Record<string, { map: ColormapName | 'diverging'; domain: [number, number]; height: [number, number]; band: Partial<Record<Basis, number>> }>> = {
  Vm: { map: 'diverging', domain: [0.8, 1.2], height: [0, 1.3], band: { change: 0.1, percent: 10, rate: 0.5 } },
  Va: { map: 'twilight', domain: [-Math.PI, Math.PI], height: [-Math.PI, Math.PI], band: { change: 0.5 } },
};
/** The band `measure` reads across either way from none: its own, a resting output's own, else one of its unit. */
export const defaultBand = ({ output, basis }: Measure) =>
  readings[output]?.band[basis] ?? (basis === 'percent' ? 5 : basis === 'rate' ? 1 : derivedOutput(output)?.band ?? 1);
/**
 * The least range the plot shows of `measure`, so a steady value draws flat rather than filling the plot with the solver's noise: a
 * tenth of the band the network colors a deviation across, and as recorded, that of a change. `null` for an output whose scale is
 * not known, which the plot fits as closely as its values lie.
 */
export function leastSpan({ output, basis }: Measure): number | null {
  const derived = derivedOutput(output === 'busFrequency' ? 'frequencyDeviation' : output);
  const band = readings[output]?.band[basis === 'value' ? 'change' : basis] ?? (basis === 'percent' || basis === 'rate' ? undefined : derived?.band);
  return band === undefined ? null : band / 10;
}

/** A branch's power into the bus at either end, in per unit of the system base: what moves comets at full speed. */
const branchPower = 2;
const flowReaches: Readonly<Record<string, number>> = { p1: branchPower, p2: branchPower, q1: branchPower, q2: branchPower };
/**
 * How far `measure` reaches either way when it moves comets along a stroke: a branch's power as recorded, a deviation its band;
 * none for any other output.
 */
export const flowReach = (measure: Measure): number | undefined => deviates(measure) ? defaultBand(measure) : flowReaches[measure.output];
/**
 * Which way `output` runs along a branch, from its from bus to its to bus: −1 for one into the from bus (`p1`), which is positive
 * while power flows from the to bus.
 */
export const flowSign = (output: string) => /^(p|q|ir|ii)1$/.test(output) ? -1 : 1;

/** Default input range for a scale or numeric color mapping of one field. */
export function signalDomain(property: string, field: string, magnitude = false): [number, number] | 'all' | undefined {
  const measure = outputMeasure(field);
  if (deviates(measure)) {
    const band = defaultBand(measure);
    return [magnitude ? 0 : -band, band];
  }
  if (property === 'flow') {
    const reach = flowReach(measure);
    if (reach !== undefined) return [-reach, reach];
  }
  const known = readings[measure.output];
  return (property === 'elevation' ? known?.height : known?.domain) ?? (field.startsWith('sim.') && !magnitude ? 'all' : undefined);
}
