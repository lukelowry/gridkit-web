/** Time constant of the first-order lag on the bus angle's rate, in seconds. */
export const frequencyLagSeconds = 0.020;
const laggedFrequency = `first-order lag (τ = ${frequencyLagSeconds * 1000} ms) of wrapped ΔVa / (2π Δt)`;

/**
 * Both frequencies share one filter for each recorded bus angle. A run's worker runs the filters
 * only when a view asks for frequency.
 */
export interface Derived {
  readonly output: string;
  readonly label: string;
  readonly symbol: string;
  readonly unit: string;
  /** How it is calculated, as its details show it. */
  readonly calculation: string;
  /** For an output that rests at zero, as a change does: how far either way it reads. */
  readonly band?: number;
}

export const derivedOutputs = [
  { output: 'busFrequency', label: 'Bus frequency', symbol: 'f', unit: 'Hz', calculation: 'f₀ + ' + laggedFrequency },
  { output: 'frequencyDeviation', label: 'Frequency deviation', symbol: 'Δf', unit: 'Hz', calculation: laggedFrequency, band: 0.2 },
] as const satisfies readonly Derived[];
const byOutput = new Map<string, Derived>(derivedOutputs.map(derived => [derived.output, derived]));
export const derivedOutput = (output: string): Derived | undefined => byOutput.get(output);

// The run records deviations once. Nominal frequency is a constant offset, even for a non-60 Hz case.
export const recordedField = (output: string) => output === 'busFrequency' ? 'frequencyDeviation' : output;
export const frequencyOffset = (output: string, baseHz: number) => output === 'busFrequency' ? baseHz : 0;
