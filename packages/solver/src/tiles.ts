import { transfer } from 'rpc';
import { load, Patch, TileWriter, type LiveUpdate, type TileStore } from 'latkit';
import type { Columns } from './columns.js';
import { measured, type Basis, type RowOf } from './measure.js';

/**
 * A field views draw. A value is each column as the run records it, as `field` of `table`; a negative column is a gap. A band is each
 * group's least, greatest and mean, of its columns as `basis` from `reference`, measured in full precision before it is stored.
 */
export type Plan =
  | { readonly kind: 'value'; readonly table: string; readonly field: string; readonly columns: Int32Array }
  | { readonly kind: 'band'; readonly table: string; readonly fields: { readonly least: string; readonly greatest: string; readonly mean: string };
      readonly groups: readonly Int32Array[]; readonly basis: Basis; readonly reference: RowOf };
/** How many bytes one batch reads of the run, and how many latkit keeps before they are archived. */
export interface TileLimits { readonly packetBytes: number; readonly pendingBytes: number }
/** What a reader applies next, after which it can draw each of `names` through that time. */
export interface TileBatch { readonly updates: readonly LiveUpdate[]; readonly names: readonly string[]; readonly through: number }

type Written = Record<string, Float32Array>;
interface Field { from: number; readonly table: string; readonly columns: Int32Array; write(values: Float64Array, count: number): Written }

async function fieldOf(run: Columns, plan: Plan, signal: AbortSignal): Promise<Field> {
  const { table } = plan;
  if (plan.kind === 'value') return { table, columns: plan.columns, from: 0, write: values => ({ [plan.field]: new Float32Array(values) }) };
  const { groups, fields, basis, reference } = plan, columns = Int32Array.from(groups.flatMap(group => [...group]));
  const measure = await measured(run, columns, basis, reference, signal), size = groups.length, across = columns.length;
  return { table, columns, from: 0, write(values, count) {
    const cells = count * size, least = new Float32Array(cells), greatest = new Float32Array(cells), mean = new Float32Array(cells);
    for (let t = 0, at = 0; t < count; t++) for (let g = 0, c = 0; g < size; g++, at++) {
      let low = Infinity, high = -Infinity, sum = 0, n = 0;
      for (const end = c + groups[g]!.length; c < end; c++) {
        const value = measure ? measure(values[t * across + c]!, c) : values[t * across + c]!;
        if (!Number.isFinite(value)) continue;
        low = Math.min(low, value); high = Math.max(high, value); sum += value; n++;
      }
      least[at] = n ? low : NaN; greatest[at] = n ? high : NaN; mean[at] = n ? sum / n : NaN;
    }
    return { [fields.least]: least, [fields.greatest]: greatest, [fields.mean]: mean };
  } };
}

/**
 * What views draw of a run, written as latkit's tiles. A field starts at the run's first row, so one asked for late covers every time,
 * and goes on where it stopped if asked for again. Each batch is written when the reader asks for it, so a slow page slows this alone.
 */
export class TileRecording {
  readonly #fields = new Map<string, Field>();
  #plans: ReadonlyMap<string, Plan> = new Map();
  #updates: LiveUpdate[] = [];

  private constructor(private readonly writer: TileWriter, private readonly store: TileStore, private readonly run: Columns,
    private readonly limits: TileLimits) {
    writer.on('update', update => { this.#updates.push(update); run.look(); });
  }
  /** Records tables of `base`, which holds the axis and their rows, in `store`. */
  static async open(base: Uint8Array, store: TileStore, run: Columns, limits: TileLimits) {
    await load({ rendering: false });
    return new TileRecording(await TileWriter.create(base, { store, maxPendingBytes: limits.pendingBytes }), store, run, limits);
  }

  /** Records these plans, by name, and no others. */
  follow(plans: ReadonlyMap<string, Plan>) {
    this.#plans = new Map([...plans].filter(([, plan]) => (plan.kind === 'value' ? [plan.columns] : plan.groups).some(columns => columns.some(column => column >= 0))));
    this.run.look();
  }
  file(path: string) { return this.store.read(path); }

  next(signal: AbortSignal): Promise<TileBatch> {
    return this.run.until(async () => {
      const written = await this.#write(signal), updates = this.#updates;
      if (!written && !updates.length) return null;
      this.#updates = [];
      return transfer({ updates, ...written ?? { names: [], through: 0 } },
        updates.flatMap(update => update.kind === 'frames' ? [update.bytes.buffer as ArrayBuffer] : []));
    }, signal);
  }
  /** Writes the next rows of the fields furthest behind, up to the row the others are at. Null once all have every row there is. */
  async #write(signal: AbortSignal) {
    const { run } = this, plans = this.#plans, { packetBytes } = this.limits;
    for (const [name, plan] of plans) if (!this.#fields.has(name)) this.#fields.set(name, await fieldOf(run, plan, signal));
    const fields = [...plans.keys()].map(name => ({ name, field: this.#fields.get(name)! }));
    const from = Math.min(...fields.map(({ field }) => field.from)), due = fields.filter(({ field }) => field.from === from);
    const ahead = Math.min(run.rows.extent.rows, ...fields.flatMap(({ field }) => field.from > from ? [field.from] : []));
    let count = Math.min(ahead - from, Math.max(1, Math.floor(packetBytes / (8 * due.reduce((n, { field }) => n + 1 + field.columns.length, 0)))));
    if (!(count > 0)) return null;
    const read: Float64Array[] = [];
    let times = new Float64Array(0) as Float64Array;
    for (const { field: { columns } } of due) {
      const samples = await run.read(from, count, columns, packetBytes);
      // A derived field can have fewer rows ready than the run has recorded.
      ({ times } = samples);
      count = times.length;
      if (!count) return null;
      read.push(samples.values);
    }
    signal.throwIfAborted();
    const tables = new Map<string, Written>(), patch = new Patch();
    due.forEach(({ field: { table, columns, write } }, i) => tables.set(table, { ...tables.get(table), ...write(read[i]!.subarray(0, count * columns.length), count) }));
    for (const [table, written] of tables) patch.append(table, times, written);
    await this.writer.append(patch);
    for (const { field } of due) field.from = from + count;
    return { names: due.map(({ name }) => name), through: times[count - 1]! };
  }
  close() { return this.writer.destroy(); }
}
