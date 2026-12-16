import type { Channel, ElementTarget, TimeRange } from 'solver';
import type { ResultSource } from './client.js';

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
interface Part {
  reader: TableReader;
  layout: Layout;
}

/** Project each reader onto the same case IDs. Missing elements stay empty even when the sources disagree on order. */
function windowOfParts(all: readonly Part[], ids: readonly string[] | null) {
  const parts = all.map(({ reader, layout }) => ({ reader, layout: windowOf(layout, ids) }));
  const first = parts[0];
  if (!first) return null;
  if (parts.length === 1) return { ...first.layout, parts };
  const rows = new Map<string, number>();
  for (const { layout } of parts)
    for (const id of layout.rows.keys()) if (!rows.has(id)) rows.set(id, rows.size);
  return { target: first.layout.target, rows, outputs: parts.flatMap(p => p.layout.outputs), parts };
}

/** One clock and one read in flight per State table. A slow reader cannot mix frames from different timestamps. */
export class ValuesAt {
  current = $state.raw<RunValues | null>(null);
  #all: Part[] = [];
  #window: ReturnType<typeof windowOfParts> = null;
  #shown = new Map<TableReader, readonly Channel[]>();
  #target: ElementTarget | null = null;
  #ids: readonly string[] | null = null;
  #asked = false;
  #reading = false;
  #life = new AbortController();

  get ready() { return !this.#window || this.current?.rows === this.#window.rows; }
  constructor(private time: () => number, private updated: () => void) {}

  show(target: ElementTarget | null, columns: Map<TableReader, readonly Channel[]>, ids: readonly string[] | null = null) {
    if (target === this.#target && columns.size === this.#shown.size && [...columns].every(([reader, channels]) => {
      const previous = this.#shown.get(reader);
      return previous === channels || (previous?.length === channels.length &&
        channels.every(({ column, output }, i) => column === previous[i]!.column && output === previous[i]!.output));
    })) {
      if (ids !== this.#ids) this.window(ids);
      return;
    }
    this.#target = target;
    this.#shown = columns;
    this.#all = [];
    if (target) for (const [reader, channels] of columns) {
      const layout = layoutOf(target, channels);
      if (layout) this.#all.push({ reader, layout });
    }
    this.current = null;
    this.window(ids);
  }

  window(ids: readonly string[] | null) {
    this.#ids = ids;
    this.#window = windowOfParts(this.#all, ids);
    this.moved();
  }
  moved(reader?: TableReader) {
    if (!this.#window || (reader && !this.#shown.has(reader))) return;
    this.#asked = true;
    if (!this.#reading) void this.#read();
  }

  async #read() {
    this.#reading = true;
    try {
      while (this.#asked && this.#window) {
        this.#asked = false;
        const view = this.#window, at = this.time(), started = performance.now();
        const { target, outputs, rows, parts } = view;
        const frames = await Promise.all(parts.map(async ({ reader, layout }) => {
          const range = reader.range();
          if (range && (at < range[0] || at > range[1])) return;
          try { return await reader.results.tableValues(layout.columns, { at }, this.#life.signal); }
          catch (cause) {
            if (view !== this.#window) return;
            this.#all = this.#all.filter(p => p.reader !== reader);
            reader.failed(cause);
          }
        }));
        if (view !== this.#window) continue;
        let values = parts.length === 1 ? frames[0] : undefined;
        if (!values) {
          values = new Float64Array(rows.size * outputs.length).fill(NaN);
          let column = 0;
          for (const [i, { layout }] of parts.entries()) {
            const width = layout.outputs.length, frame = frames[i];
            if (frame) for (const [id, index] of layout.rows)
              values.set(frame.subarray(index * width, (index + 1) * width), rows.get(id)! * outputs.length + column);
            column += width;
          }
        }
        this.current = { target, outputs, rows, at, values };
        this.updated();
        if (this.#all.length !== parts.length) this.#window = windowOfParts(this.#all, this.#ids);
        // At most four reads a second, always sampling the newest requested time.
        await new Promise(resolve => setTimeout(resolve, Math.max(0, started + 250 - performance.now())));
      }
    } finally { this.#reading = false; }
  }
  close() { this.#life.abort(); this.#window = null; this.#all = []; this.#shown.clear(); }
}
