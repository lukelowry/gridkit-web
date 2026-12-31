import { durationOf, intervalOf, outputIds, type SolverFile } from 'formats';
import { derivedOutputs } from './derived.js';
import type { RecordedFields } from './engine.js';

/** The columns a row records, after time. */
export const columnCount = (fields: RecordedFields) => fields.reduce((n, { variables, ids }) => n + variables.length * ids.length, 0);

/** One variable of one class: consecutive columns from `first`, one for each of `ids`. */
export interface Block {
  readonly class: string;
  readonly variable: string;
  readonly ids: readonly string[];
  readonly first: number;
}

/** Every block recorded, in row order, then those the solver derives from the bus angles. Columns count from the one after time. */
export function blocksOf(fields: RecordedFields): Block[] {
  const blocks: Block[] = [];
  let first = 0;
  const add = (kind: string, variable: string, ids: readonly string[]) => {
    blocks.push({ class: kind, variable, ids, first });
    first += ids.length;
  };
  for (const { class: kind, variables, ids } of fields) for (const variable of variables) add(kind, variable, ids);
  const angles = anglesOf(blocks);
  if (angles) for (const { output } of derivedOutputs) add(angles.class, output, angles.ids);
  return blocks;
}

export const anglesOf = (blocks: readonly Block[]) => blocks.find(block => block.class === 'Bus' && block.variable === outputIds.angle);

const maxRowBytes = 16 << 20;
/** Whether a row of time and `columns` values is one a run can record. */
export const recordingFits = (columns: number) => 8 * (columns + 1) <= maxRowBytes;
/** The bytes a recording takes: time and each signal of a row, in double precision. Events can add rows. Null where no one can say. */
export function recordingBytes(file: SolverFile, columns: number) {
  const duration = durationOf(file), interval = intervalOf(file);
  if (!duration || !interval) return null;
  const bytes = (1 + Math.ceil(duration / interval)) * (columns + 1) * Float64Array.BYTES_PER_ELEMENT;
  return Number.isFinite(bytes) ? bytes : null;
}
