import type { EntriesQuery, Envelope, ResultReader, Samples } from '@gridkit/solver';
import { affine, type Affine } from '../domain/measure.js';
import type { TileSet } from './results.worker.js';

/** Frame or bucket windows, each read in column shards under the solver's reply limit. */
export async function* readEntries(reader: ResultReader, columns: readonly string[], level: number, first: number, count: number,
  packetBytes: number, signal: AbortSignal) {
  const bytesPerEntry = level ? 16 : 8;
  const maxColumns = Math.min(columns.length, Math.floor(packetBytes / bytesPerEntry) - 1);
  if (maxColumns < 1) throw new RangeError('No columns fit the tile packet.');
  const perRead = Math.floor(packetBytes / (bytesPerEntry * (maxColumns + 1)));
  const end = first + count;
  for (let at = first; at < end;) {
    let times: Float64Array | undefined, ends: Float64Array | undefined;
    const requested = Math.min(end - at, perRead);
    for (let offset = 0; offset < columns.length; offset += maxColumns) {
      signal.throwIfAborted();
      const shard = columns.slice(offset, offset + maxColumns);
      const length = times?.length ?? requested;
      const query: EntriesQuery = { columns: shard, level, first: at, count: length, maxBytes: length * bytesPerEntry * (1 + shard.length) };
      const { block } = await reader.entries(query, signal);
      signal.throwIfAborted();
      const coords = block.kind === 'samples' ? block.times : block.starts;
      const valid = block.kind === 'samples'
        ? level === 0 && block.first === at && block.values.length === coords.length * shard.length
        : level > 0 && block.ends.length === coords.length && block.minimum.length === coords.length * shard.length && block.maximum.length === block.minimum.length;
      if (!valid || coords.length > length || (times && (coords.length !== times.length || coords.some((value, i) => value !== times![i]))) ||
          (ends && block.kind === 'envelope' && block.ends.some((value, i) => value !== ends![i])))
        throw new Error('Inconsistent recording tile coordinates or shape.');
      if (!coords.length) return;
      times ??= coords;
      if (block.kind === 'envelope') ends ??= block.ends;
      yield { first: at, offset, width: shard.length, block, last: offset + shard.length === columns.length };
    }
    if (!times || times.length < requested) return;
    at += times.length;
  }
}

/** Read each channel's reference before converting any sample to Float32. */
export async function readShifts(reader: ResultReader, { columns, reference, basis }: TileSet, packetBytes: number, signal: AbortSignal) {
  const shifts: Affine[] = [], size = Math.floor(packetBytes / 8) - 1;
  for (let offset = 0; offset < columns.length; offset += size) {
    const shard = columns.slice(offset, offset + size);
    const { samples } = await reader.rows({ columns: shard, at: reference ?? -Number.MAX_VALUE, count: 1, maxBytes: 8 * (1 + shard.length) }, signal);
    signal.throwIfAborted();
    shard.forEach((_, i) => shifts.push(affine(basis, samples.values[i] ?? NaN)));
  }
  return shifts;
}

/** The one or two value planes a solver tile carries. */
export const planesOf = (block: Samples | Envelope) => block.kind === 'samples' ? [block.values] : [block.minimum, block.maximum];
