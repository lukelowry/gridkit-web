// Only data: the results worker reads this, and carries neither zod nor the manifest.

/**
 * An output the app derives frame by frame from what a run records, in the results worker. A derived column names its inputs
 * after its output, in order: `@frequencyDeviation:Bus_1_Va`. GridKit's columns hold no commas, so several inputs are a list.
 */
export interface Derived {
  readonly output: string;
  readonly label: string;
  readonly unit: string;
  /** The elements that have it. */
  readonly collection: 'buses' | 'devices';
  /** Each an output of the element itself, or of the bus at one of its ports. */
  readonly inputs: readonly { readonly output: string; readonly port?: string }[];
  /** How it is calculated, as its column's details show it. */
  readonly calculation: string;
  /** Whether it reads a frame against the one before, which the first frame and a scheduled event leave without. */
  readonly stepped: boolean;
  /** For an output that rests at zero, as a change does: how far either way it reads. */
  readonly band?: number;
}

/** Time constant of the first-order lag on the bus angle's rate, in seconds. */
export const frequencyLagSeconds = 0.020;
const laggedFrequency = `first-order lag (τ = ${frequencyLagSeconds * 1000} ms) of wrapped ΔVa / (2π Δt)`;

export const derivedOutputs = [
  { output: 'busFrequency', label: 'Bus frequency', unit: 'Hz', collection: 'buses', inputs: [{ output: 'Va' }],
    calculation: 'f₀ + ' + laggedFrequency, stepped: true },
  { output: 'frequencyDeviation', label: 'Frequency deviation', unit: 'Hz', collection: 'buses', inputs: [{ output: 'Va' }],
    calculation: laggedFrequency, stepped: true, band: 0.2 },
  { output: 'loss', label: 'Losses', unit: 'p.u.', collection: 'devices', inputs: [{ output: 'p1' }, { output: 'p2' }],
    calculation: '−(p1 + p2)', stepped: false },
  // Energy leaving the from bus into the branch, as the dissipating energy flow method measures it, each Δ from the first row.
  // Its band is about the 99th percentile of ACTIVSg70k's branches through a line outage, which most branches stay far below.
  { output: 'dissipatingEnergy', label: 'Dissipating energy flow', unit: 'p.u./s', collection: 'devices',
    inputs: [{ output: 'p1' }, { output: 'q1' }, { output: 'Va', port: 'bus1' }, { output: 'Vm', port: 'bus1' }],
    calculation: '−(Δp1 wrapped ΔVa₁ + Δq1 Δln Vm₁) / Δt', stepped: true, band: 0.1 },
] as const satisfies readonly Derived[];
export type DerivedName = typeof derivedOutputs[number]['output'];
const byOutput = new Map<string, Derived>(derivedOutputs.map(derived => [derived.output, derived]));
export const derivedOutput = (output: string): Derived | undefined => byOutput.get(output);

export const derivedColumn = (output: DerivedName, inputs: readonly string[]) => `@${output}:${inputs.join(',')}`;
/** The column of `column`'s rate per second, which the results worker derives as it derives an output. */
export const rateColumn = (column: string) => `@rate:${column}`;

export function steppedColumn(column: string): boolean {
  if (!column.startsWith('@')) return false;
  const output = column.slice(1, column.indexOf(':'));
  return output === 'rate' || derivedOutput(output)?.stepped === true;
}

/** What derived outputs read of the run beside its columns: the case's frequency, and the times of the study's events. */
export interface DerivedContext { readonly baseHz: number; readonly events: readonly number[] }
