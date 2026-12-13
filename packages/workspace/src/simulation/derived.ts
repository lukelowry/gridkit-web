// Only data: the results worker reads this, and carries neither zod nor the manifest.

/** Time constant of the first-order lag on the bus angle's rate, in seconds. */
export const frequencyLagSeconds = 0.020;
const laggedFrequency = `first-order lag (τ = ${frequencyLagSeconds * 1000} ms) of wrapped ΔVa / (2π Δt)`;

/**
 * An output the app derives of a bus's recorded angle once a run has ended, and only when asked: both derive in one pass, and then
 * read as recorded outputs do. A derived column names the angle after its output: `@frequencyDeviation:Bus_1_Va`.
 */
export interface Derived {
  readonly output: string;
  readonly label: string;
  readonly symbol: string;
  readonly unit: string;
  /** How it is calculated, as its column's details show it. */
  readonly calculation: string;
  /** For an output that rests at zero, as a change does: how far either way it reads. */
  readonly band?: number;
}

export const derivedOutputs = [
  { output: 'busFrequency', label: 'Bus frequency', symbol: 'f', unit: 'Hz', calculation: 'f₀ + ' + laggedFrequency },
  { output: 'frequencyDeviation', label: 'Frequency deviation', symbol: 'Δf', unit: 'Hz', calculation: laggedFrequency, band: 0.2 },
] as const satisfies readonly Derived[];
export type DerivedName = typeof derivedOutputs[number]['output'];
/** The bus output every derived output reads. */
export const derivedInput = 'Va';
const byOutput = new Map<string, Derived>(derivedOutputs.map(derived => [derived.output, derived]));
export const derivedOutput = (output: string): Derived | undefined => byOutput.get(output);

// The run records deviations once. Nominal frequency is a constant offset, even for a non-60 Hz case.
export const recordedField = (output: string) => output === 'busFrequency' ? 'frequencyDeviation' : output;
export const frequencyOffset = (output: string, baseHz: number) => output === 'busFrequency' ? baseHz : 0;

export const derivedColumn = (output: DerivedName, angle: string) => `@${output}:${angle}`;
/** What a derived column reads: its output, and the angle column it derives from. */
export interface DerivedRead { readonly output: DerivedName; readonly angle: string }
/** What `column` derives, or null for a column the run records. */
export function derivedRead(column: string): DerivedRead | null {
  if (!column.startsWith('@')) return null;
  const split = column.indexOf(':'), output = column.slice(1, split);
  return split > 0 && byOutput.has(output) ? { output: output as DerivedName, angle: column.slice(split + 1) } : null;
}

/** What derived outputs read of the run beside its columns: the case's frequency, and the times of the study's events. */
export interface DerivedContext { readonly baseHz: number; readonly events: readonly number[] }
