import type { ElementTarget } from 'formats';

/** What a run recorded of one class's elements at one time, in full precision. */
export interface RunValues {
  readonly target: ElementTarget;
  readonly at: number;
  /** Whether it holds every element recorded, or only those asked for. */
  readonly whole: boolean;
  /** The outputs it records of them, each once, in the order the run lists them. */
  readonly outputs: readonly string[];
  /** Each element's row of `values`, by its id. */
  readonly rows: ReadonlyMap<string, number>;
  /** A row of `outputs` for each element. */
  readonly values: Float64Array;
}

/** Element `id`'s value of `outputs[output]`; undefined where the run records none, or none yet. */
export function recordedValue({ rows, outputs, values }: RunValues, id: string, output: number) {
  const row = rows.get(id);
  if (row === undefined) return;
  const value = values[row * outputs.length + output];
  return Number.isFinite(value) ? value : undefined;
}
