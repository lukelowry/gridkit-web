import type { ElementTarget } from '@gridkit/library';
import type { Channel } from '@gridkit/library/gridkit';
import { derivedOutput } from './derived.js';
import type { RunResults } from './results.js';

/** What a run recorded of one class's elements at one time, in full precision. */
export interface RunValues {
  readonly target: ElementTarget;
  readonly at: number;
  /** The outputs it records of them, each once, in the order the run lists them. */
  readonly outputs: readonly string[];
  /** Element `id`'s value of `outputs[output]`; undefined where it records none, or none yet. */
  value(id: string, output: number): number | undefined;
}

/** Where a class's outputs lie among the columns read: each element a row of `outputs.length`, `null` where it records none. */
interface Layout {
  readonly target: ElementTarget;
  readonly outputs: readonly string[];
  readonly rows: ReadonlyMap<string, number>;
  readonly columns: readonly (string | null)[];
}
function layoutOf(target: ElementTarget, channels: readonly Channel[], derivedOutputs: readonly string[]): Layout | null {
  const own = channels.filter(channel => channel.element.collection === target.collection && channel.class === target.class &&
    (!derivedOutput(channel.output) || derivedOutputs.includes(channel.output)));
  if (!own.length) return null;
  const outputs = [...new Set(own.map(channel => channel.output))], rows = new Map<string, number>();
  for (const { element } of own) if (!rows.has(element.id)) rows.set(element.id, rows.size);
  const columns = new Array<string | null>(rows.size * outputs.length).fill(null);
  for (const { element, output, column } of own) columns[rows.get(element.id)! * outputs.length + outputs.indexOf(output)] = column;
  return { target, outputs, rows, columns };
}
const valuesOf = ({ target, outputs, rows }: Layout, at: number, values: Float64Array): RunValues => ({
  target, at, outputs,
  value(id, output) {
    const row = rows.get(id), value = row === undefined ? NaN : values[row * outputs.length + output]!;
    return Number.isNaN(value) ? undefined : value;
  },
});

/** The least time between reads while the time shown moves: four a second, as often as a table is read. */
const interval = 250;
const after = (ms: number) => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));

/**
 * What a run records of the class the State table shows, at the time shown: read whole from the run's results in full precision,
 * one read at a time, at most four a second while the time moves, and always at the newest time. A read that fails stops reading
 * until another class is shown.
 */
export class ValuesAt {
  /** The last read of the class shown; null while none is shown. */
  current = $state.raw<RunValues | null>(null);
  #layout: Layout | null = null;
  #asked = false;
  #reading = false;
  #life = new AbortController();

  get ready() { return !this.#layout || this.current?.target === this.#layout.target; }

  constructor(private results: RunResults, private time: () => number, private updated: () => void, private failed: (cause: unknown) => void) {}

  /** Reads what `channels` record of `target` from now on; null reads nothing. */
  show(target: ElementTarget | null, channels: readonly Channel[], derivedOutputs: readonly string[] = []) {
    this.#layout = target && layoutOf(target, channels, derivedOutputs);
    this.current = null;
    this.moved();
  }
  /** The time shown moved: reads there once the read before is in. */
  moved() {
    if (!this.#layout) return;
    this.#asked = true;
    if (!this.#reading) void this.#read();
  }
  async #read() {
    this.#reading = true;
    try {
      while (this.#asked && this.#layout) {
        this.#asked = false;
        const layout = this.#layout, at = this.time(), started = performance.now();
        try {
          const values = await this.results.valuesAt(layout.columns, at, this.#life.signal);
          if (layout !== this.#layout) continue;
          this.current = valuesOf(layout, at, values);
          this.updated();
        } catch (cause) {
          if (layout !== this.#layout) continue;
          this.#layout = null;
          this.current = null;
          this.failed(cause);
          return;
        }
        await after(started + interval - performance.now());
      }
    } finally { this.#reading = false; }
  }
  close() { this.#life.abort(); this.#layout = null; }
}
