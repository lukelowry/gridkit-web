import type { Channel, ElementTarget } from 'formats';
import type { TimeRange, ResultSource } from 'solver';

/** What a run recorded of one class's elements at one time, in full precision. */
export interface RunValues {
  readonly target: ElementTarget;
  readonly at: number;
  /** The outputs it records of them, each once, in the order the run lists them. */
  readonly outputs: readonly string[];
  /** Element `id`'s value of `outputs[output]`; undefined where it records none, or none yet. */
  readonly rows: ReadonlyMap<string, number>;
  readonly values: Float64Array;
}

/** Where a class's outputs lie among the columns read: each element a row of `outputs.length`, `null` where it records none. */
interface Layout {
  readonly target: ElementTarget;
  readonly outputs: readonly string[];
  readonly rows: ReadonlyMap<string, number>;
  readonly columns: readonly (string | null)[];
}
function layoutOf(target: ElementTarget, channels: readonly Channel[]): Layout | null {
  const own = channels.filter(channel => channel.element.collection === target.collection && channel.class === target.class);
  if (!own.length) return null;
  const outputs = [...new Set(own.map(channel => channel.output))], rows = new Map<string, number>();
  const places = new Map(outputs.map((output, i) => [output, i]));
  for (const { element } of own) if (!rows.has(element.id)) rows.set(element.id, rows.size);
  const columns = new Array<string | null>(rows.size * outputs.length).fill(null);
  for (const { element, output, column } of own) columns[rows.get(element.id)! * outputs.length + places.get(output)!] = column;
  return { target, outputs, rows, columns };
}
/** Project the class layout onto the virtual table. A recorded-column sort needs the entire class. */
function windowOf(layout: Layout, ids: readonly string[] | null): Layout {
  if (!ids) return layout;
  const rows = new Map<string, number>(), columns: (string | null)[] = [];
  for (const id of ids) {
    const index = layout.rows.get(id);
    if (index === undefined || rows.has(id)) continue;
    rows.set(id, rows.size);
    const start = index * layout.outputs.length;
    for (let i = 0; i < layout.outputs.length; i++) columns.push(layout.columns[start + i]!);
  }
  return { ...layout, rows, columns };
}
export function recordedValue(frame: RunValues, id: string, output: number) {
  const row = frame.rows.get(id);
  if (row === undefined) return;
  const value = frame.values[row * frame.outputs.length + output];
  return Number.isFinite(value) ? value : undefined;
}

export interface TableReader {
  results: ResultSource;
  range(): TimeRange | undefined;
  failed(cause: unknown): void;
}

/** One read in flight, always sampling the most recently requested time. */
export class ValuesAt {
  current = $state.raw<RunValues | null>(null);
  #reader: TableReader | undefined;
  #channels?: readonly Channel[];
  #all: Layout | null = null;
  #window: Layout | null = null;
  #ids: readonly string[] | null = null;
  #asked = false;
  #reading = false;
  #life = new AbortController();

  constructor(private time: () => number) {}

  show(target: ElementTarget | null, reader: TableReader | undefined, channels: readonly Channel[], ids: readonly string[] | null = null) {
    if (this.#reader !== reader || this.#channels !== channels || this.#all?.target !== target) {
      this.#reader = reader;
      this.#channels = channels;
      this.#all = target && reader ? layoutOf(target, channels) : null;
      this.current = null;
    } else if (this.#ids === ids) return;
    this.#ids = ids;
    this.#window = this.#all && windowOf(this.#all, ids);
    this.moved();
  }

  moved() {
    if (!this.#window) return;
    this.#asked = true;
    if (!this.#reading) void this.#read();
  }

  async #read() {
    this.#reading = true;
    try {
      while (this.#asked && this.#window && this.#reader) {
        this.#asked = false;
        const view = this.#window, at = this.time(), started = performance.now();
        const { target, outputs, rows, columns } = view;
        const reader = this.#reader, range = reader.range();
        try {
          const values = range && (at < range[0] || at > range[1]) ? new Float64Array(columns.length).fill(NaN)
            : await reader.results.tableValues(columns, { at }, this.#life.signal);
          if (view === this.#window) this.current = { target, outputs, rows, at, values };
        } catch (cause) {
          if (view !== this.#window) continue;
          this.#window = null;
          this.current = null;
          reader.failed(cause);
        }
        await new Promise(resolve => setTimeout(resolve, Math.max(0, started + 250 - performance.now())));
      }
    } finally { this.#reading = false; }
  }
  close() { this.#life.abort(); this.#window = this.#all = null; }
}
